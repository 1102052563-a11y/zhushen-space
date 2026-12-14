import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentRun } from '../../store/agentRunStore';
import { runAgentNarrative, type AgentTransport, type RunAgentParams } from './agentRuntime';
import { agentCheckpoints, anchorHash, validateResume, type AgentMeta, type AgentSnapshot, type CheckpointAction } from './agentCheckpoint';
import { AgentWorkspace, normalizePath } from './agentWorkspace';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../platform/sqlite', async importOriginal => ({
  ...await importOriginal<typeof import('../../platform/sqlite')>(), sqlite: request,
}));

const row = { id: 20, role: 'user' as const, content: '去钟楼' };
const anchor = { anchorId: 20, floorId: 21, turnCount: 9, anchorHash: anchorHash(row), draftKey: 'local-draft' };
const args = (transport: AgentTransport, ac = new AbortController()): RunAgentParams => ({
  chain: [{ baseUrl: 'https://model.example', apiKey: 'SECRET-NOT-IN-CHECKPOINT', modelId: 'm', temperature: 0.6, maxTokens: 1024, topP: 0.9 }],
  settings: { enabled: true, protocol: 'native', useTextApi: true, toolToggles: {}, maxRounds: 6, maxToolCalls: 10 },
  checkpoint: anchor, presetName: '测试', signal: ac.signal, transport,
  baseMessages: [{ role: 'user', content: '原始输入' }], inputs: { userText: row.content, history: [], wbHits: [] },
});
const call = (name: string, params = {}) => ({ id: name, name, argsRaw: JSON.stringify(params) });
const turn = (...toolCallsRaw: ReturnType<typeof call>[]) => ({ content: '', toolCallsRaw });
const write = (path: string, content: string) => call('workspace_write_file', { path, content });
const commit = call('workspace_commit');
const finish = call('workspace_finish');
const main = 'output/main.md';
let meta: AgentMeta | undefined;
let saved: AgentSnapshot;
const actions: string[] = [];

beforeEach(() => {
  meta = undefined;
  actions.length = 0;
  useAgentRun.getState().clearAll();
  request.mockReset().mockImplementation(async ({ op, action: a }: { op: string; action: CheckpointAction }) => {
    expect(op).toBe('agent');
    actions.push(a.kind);
    if (a.kind === 'peek') return meta;
    if (a.kind === 'start' || a.kind === 'save') {
      saved = JSON.parse(JSON.stringify(a.snapshot));
      const { round, toolCalls, commits, anchorId, floorId, presetName, draftKey } = saved;
      meta = { id: 'native', revision: (meta?.revision ?? 0) + 1, updatedAt: 1, round, toolCalls, commits, anchorId, floorId, presetName, draftKey };
      return meta;
    }
    if (!meta || meta.revision !== a.revision || meta.id !== a.id) throw new Error('检查点过期');
    if (a.kind === 'claim') {
      meta = { ...meta, revision: meta.revision + 1 };
      return { meta, snapshot: structuredClone(saved) };
    }
    if (a.kind === 'plan') {
      if (a.round !== meta.round + 1) throw new Error('轮次错误');
      return { decisions: a.tools.map(() => 'allow'), parallelism: 1 };
    }
    meta = undefined;
  });
});

describe('桌面 Agent 检查点', () => {
  async function interrupt() {
    const ac = new AbortController();
    let step = 0;
    const outcome = await runAgentNarrative(args(async () => {
      if (++step === 1) return turn(write(main, '初稿'), write('persist/notes.md', '新记忆'), commit);
      ac.abort('agent-pause');
      return turn(finish);
    }, ac));
    expect(outcome.status).toBe('cancelled');
    expect(useAgentRun.getState().persistFiles).toEqual({});
    expect(saved.round).toBe(1);
    expect(saved.toolCalls).toBe(3);
    expect(saved.files[main]).toBe('初稿');
    expect(saved.perToolUsed.workspace_write_file).toBe(2);
    expect(JSON.stringify(saved)).not.toContain('SECRET-NOT-IN-CHECKPOINT');
    expect(JSON.stringify(saved)).not.toContain('model.example');
    expect(actions).toEqual(['start', 'plan', 'save']);
    return agentCheckpoints.claim(meta!);
  }

  it('续写只发送剩余轮次，保留上下文、读记录和计数，完成后只允许使用一次', async () => {
    const resume = await interrupt();
    const old = resume.meta;
    let requests = 0;
    const p = args(async body => {
      requests++;
      expect(JSON.stringify(body.messages)).toContain('原始输入');
      expect(JSON.stringify(body.messages)).not.toContain('被更换的输入');
      return turn(call('workspace_apply_patch', { path: main, old_string: '初稿', new_string: '成稿' }), commit, finish);
    });
    p.baseMessages = [{ role: 'user', content: '被更换的输入' }];
    p.settings.maxRounds = 1;
    const outcome = await runAgentNarrative({ ...p, resume });
    expect(outcome).toMatchObject({ status: 'completed', rounds: 2, commits: 2, toolCalls: 6, narrative: '成稿' });
    expect(requests).toBe(1);
    expect(useAgentRun.getState().persistFiles).toEqual({ 'persist/notes.md': '新记忆' });
    expect(await agentCheckpoints.peek()).toBeUndefined();
    await expect(agentCheckpoints.finish(old)).rejects.toThrow('过期');
    await expect(agentCheckpoints.claim(old)).rejects.toThrow('过期');
  });

  it('只允许续写原预设和预留楼层，编辑、同号替换及追加新消息都会阻止恢复', async () => {
    const state = await interrupt();
    const preview = { id: 21, role: 'assistant', content: '预览', agentDraft: 'local-draft' };
    expect(() => validateResume(state, [row, preview], '测试')).not.toThrow();
    expect(state.meta.draftKey).toBe(preview.agentDraft);
    const legacy = { ...state.meta };
    delete legacy.draftKey;
    expect(() => validateResume({ ...state, meta: legacy }, [row, preview], '测试')).not.toThrow();
    expect(() => validateResume({ ...state, meta: { ...state.meta, draftKey: 'other' } }, [row, preview], '测试')).toThrow('格式');
    expect(() => validateResume(state, [row], '其他')).toThrow('预设');
    expect(() => validateResume(state, [{ ...row, content: '改写' }], '测试')).toThrow('楼层');
    expect(() => validateResume(state, [row, { ...preview, agentDraft: 'other' }], '测试')).toThrow('楼层');
    expect(() => validateResume(state, [row, preview, { ...row, id: 22 }], '测试')).toThrow('楼层');
  });

  it.each(['finish', 'discard'] as const)('%s 只发当次票据，旧票据和重复终结都不能再次消费', async kind => {
    const first = await interrupt();
    const second = await agentCheckpoints.claim(first.meta);
    await expect(agentCheckpoints[kind](first.meta)).rejects.toThrow('过期');
    expect(await agentCheckpoints.peek()).toEqual(second.meta);
    await agentCheckpoints[kind](second.meta);
    expect(request).toHaveBeenLastCalledWith({
      op: 'agent', action: { kind, id: second.meta.id, revision: second.meta.revision },
    });
    expect(await agentCheckpoints.peek()).toBeUndefined();
    await expect(agentCheckpoints.finish(second.meta)).rejects.toThrow('过期');
    await expect(agentCheckpoints.discard(second.meta)).rejects.toThrow('过期');
    await expect(agentCheckpoints.claim(second.meta)).rejects.toThrow('过期');
  });

  it('原生拒绝终态时不允许宿主结算或提升分支记忆', async () => {
    const p = args(async () => {
      request.mockResolvedValueOnce({ decisions: ['allow', 'allow', 'allow', 'allow'], parallelism: 1 })
        .mockRejectedValueOnce(new Error('已切档'));
      return turn(write('persist/x', '不可见'), write(main, '临时稿'), commit, finish);
    });
    expect(await runAgentNarrative(p)).toMatchObject({ status: 'failed', errorCode: 'agent.checkpoint' });
    expect(useAgentRun.getState().persistFiles).toEqual({});
  });

  it('原生工具预算可以拦截执行，主动停止不保留检查点', async () => {
    const ac = new AbortController();
    let n = 0;
    const result = await runAgentNarrative(args(async () => {
      if (n++ === 0) {
        request.mockResolvedValueOnce({ decisions: ['total'], parallelism: 1 });
        return turn(write(main, '不该写入'));
      }
      ac.abort();
      return turn();
    }, ac));
    expect(saved.files).toEqual({});
    expect(saved.toolCalls).toBe(0);
    expect(result.status).toBe('cancelled');
    expect(await agentCheckpoints.peek()).toBeUndefined();
  });

  it('检查点写失败后不发起下一轮，不结算未完成的提交', async () => {
    const p = args(async () => {
      request.mockResolvedValueOnce({ decisions: ['allow', 'allow'], parallelism: 1 })
        .mockRejectedValueOnce(new Error('空间不足'));
      return turn(write(main, '一段'), commit);
    });
    expect(await runAgentNarrative(p)).toMatchObject({ status: 'failed', errorCode: 'agent.checkpoint' });
    expect(meta?.round).toBe(0);
    expect(saved.files).toEqual({});
  });

  it('工作区不允许伪造根目录或失效的读取记录', () => {
    for (const path of ['output', 'output//x', 'output/./x', 'output/C:x', 'output/x /y', 'scratch/a\nb']) expect(normalizePath(path)).toBeNull();
    const ws = new AgentWorkspace();
    ws.writeFile({ path: main, content: '前一稿' });
    const reads = ws.snapshotReads();
    ws.restore({ [main]: '新稿' }, reads);
    expect(ws.writeFile({ path: main, content: '覆盖' }).ok).toBe(false);
  });
});
