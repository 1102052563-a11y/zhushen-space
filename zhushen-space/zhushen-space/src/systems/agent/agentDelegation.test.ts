import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentRun } from '../../store/agentRunStore';
import { useAgentSkills } from '../../store/agentSkillStore';
import { runAgentNarrative, type AgentTransport } from './agentRuntime';
import { AGENT_DEFAULTS, type AgentModelTurn, type AgentMsg, type AgentNarrativeSettings, type RawToolCallOut } from './agentTypes';

const call = (name: string, args: Record<string, unknown> = {}, id = name): RawToolCallOut =>
  ({ id, name, argsRaw: JSON.stringify(args) });
const delegate = (objective: string, agentId = 'a') => call('agent_delegate', { agentId, task: { objective } }, objective);
const turn = (...toolCallsRaw: RawToolCallOut[]): AgentModelTurn => ({ content: '', toolCallsRaw });
const textTurn = (...calls: RawToolCallOut[]): AgentModelTurn => ({
  content: calls.map(c => `<tool_call>{"name":"${c.name}","arguments":${c.argsRaw}}</tool_call>`).join('\n'),
  toolCallsRaw: [],
});
const done = (summary: string) => turn(call('task_return', { summary }));
const draft = call('workspace_write_file', { path: 'output/main.md', content: '正文' });
const publish = [call('workspace_commit'), call('workspace_finish')];
const results = (messages: AgentMsg[]) => messages.filter(m => m.role === 'tool').map(m => ({
  id: m.tool_call_id, ...JSON.parse(String(m.content)) as { ok: boolean; content: string; errorCode: string | null },
}));

function run(calls: RawToolCallOut[], child: AgentTransport, settings: Partial<AgentNarrativeSettings> = {}, ctrl = new AbortController()) {
  let rounds = 0;
  let feedback: ReturnType<typeof results> = [];
  let text = '';
  const reply = settings.protocol === 'text' ? textTurn : turn;
  const onCommit = vi.fn();
  const running = runAgentNarrative({
    baseMessages: [{ role: 'user', content: '写作' }], signal: ctrl.signal, onCommit,
    chain: [{ baseUrl: 'https://mock.invalid', apiKey: 'mock', modelId: 'test', temperature: 0.7, maxTokens: 1024, topP: 1 }],
    inputs: { history: [], wbHits: [], userText: '写作' },
    settings: { ...AGENT_DEFAULTS, enabled: true, protocol: 'native', maxRounds: 2, ...settings },
    transport: async (body, api, signal) => {
      const messages = body.messages as AgentMsg[];
      if (String(messages[1].content).startsWith('# 委派任务')) return child(body, api, signal);
      if (!rounds++) return reply(...calls);
      text = String(messages.at(-1)?.content);
      feedback = results(messages);
      return reply(...(calls.includes(draft) ? [] : [draft]), ...publish);
    },
  });
  return { running, onCommit, feedback: () => feedback, text: () => text };
}

describe('Agent 委派队列', () => {
  beforeEach(() => {
    useAgentRun.setState({ runs: [], active: null, persistFiles: { 'persist/n.md': '原记忆' }, pendingGuidance: [] });
    useAgentSkills.setState({ skills: [], writerNotes: {}, subagents: [
      { id: 'a', name: '审稿', desc: '', maxInvocationsPerRun: 2 },
      { id: 'b', name: '润色', desc: '', maxInvocationsPerRun: 4 },
      { id: 'c', name: '关闭', desc: '', enabled: false },
    ] });
  });

  it('旧设置缺省串行，非委派工具隔开两组任务', async () => {
    for (const parallelDelegates of [undefined, true]) {
      const actions: string[] = [];
      let i = 0;
      const r = run([delegate('1'), delegate('2'), draft, delegate('3', 'b')], async () => {
        const n = ++i;
        actions.push(`开始${n}`);
        await Promise.resolve();
        actions.push(`完成${n}`);
        return done(String(n));
      }, { parallelDelegates });
      expect((await r.running).status).toBe('completed');
      expect(actions).toEqual(parallelDelegates
        ? ['开始1', '开始2', '完成1', '完成2', '开始3', '完成3']
        : ['开始1', '完成1', '开始2', '完成2', '开始3', '完成3']);
    }
  });

  it('并行上限 2，空闲时领取下一项，失败隔离，回填遵循调用顺序', async () => {
    let started = 0;
    const release: Array<() => void> = [];
    const r = run([delegate('1'), delegate('2'), delegate('3', 'b')], async () => {
      const n = started++;
      await new Promise<void>(resolve => { release[n] = resolve; });
      if (n === 1) throw new Error('接口失败');
      return done(`任务${n + 1}`);
    }, { parallelDelegates: true });
    await vi.waitFor(() => expect(started).toBe(2));
    release[1]();
    await vi.waitFor(() => expect(started).toBe(3));
    release[2]();
    release[0]();
    expect(await r.running).toMatchObject({ status: 'completed', commits: 1, toolCalls: 6 });
    expect(r.feedback()).toMatchObject([
      { id: '1', content: expect.stringContaining('任务1') },
      { id: '2', errorCode: 'agent.delegate_failed' },
      { id: '3', content: expect.stringContaining('任务3') },
    ]);
    const types = useAgentRun.getState().runs[0].events.map(e => e.type);
    expect(types).toContain('delegate_batch');
    expect(types.filter(t => t === 'delegate_done')).toHaveLength(2);
    expect(types.filter(t => t === 'delegate_fail')).toHaveLength(1);
  });

  it('主代理、兄弟任务的文件和已读记录隔离，禁用工具和主代理权限不可越过', async () => {
    const path = 'scratch/n.md';
    const original = 'persist/n.md';
    const read = (path: string) => call('workspace_read_file', { path }, path);
    const write = (path: string, content: string) => call('workspace_write_file', { path, content }, content);
    const seen: Array<ReturnType<typeof results>> = [];
    const schemas: string[] = [];
    const r = run([draft, write(path, '主笔记'), delegate('甲'), delegate('乙'), read(path), write(original, '主覆盖')], async body => {
      const messages = body.messages as AgentMsg[];
      const name = String(messages[1].content).includes('甲') ? '甲' : '乙';
      if (messages.length === 2) {
        schemas.push((body.tools as { function: { name: string } }[]).map(t => t.function.name).join(','));
        return turn(write(path, name), read(path), write(path, name + '私有'), read('output/main.md'),
          write('output/main.md', '越权'), read(original),
          call('workspace_apply_patch', { path: original, old_string: '原记忆', new_string: '篡改' }),
          call('chat_search', { query: '条目' }), ...publish, delegate('再委派'), call('dice_roll'));
      }
      seen.push(results(messages));
      return done(name);
    }, { parallelDelegates: true, toolToggles: { chat_search: false, dice_roll: true } });
    expect(await r.running).toMatchObject({ status: 'completed', narrative: '正文', commits: 1 });
    expect(seen).toHaveLength(2);
    for (const schema of schemas) {
      expect(schema).toContain('task_return');
      expect(schema).not.toMatch(/workspace_commit|workspace_finish|chat_search|agent_delegate|dice_roll/);
    }
    for (const rows of seen) {
      expect(rows[0].errorCode).toBe('workspace.write_requires_read');
      expect(rows[1].content).toContain('主笔记');
      expect(rows[2].ok).toBe(true);
      expect(rows[3].content).toContain('正文');
      expect(rows[5].content).toContain('原记忆');
      for (const i of [4, 6, 7, 8, 9, 10, 11]) expect(rows[i].errorCode).toBe('agent.tool_policy_denied');
    }
    expect(r.feedback().at(-2)?.content).toContain('主笔记');
    expect(r.feedback().at(-1)?.errorCode).toBe('workspace.write_requires_read');
    expect(useAgentRun.getState().persistFiles).toEqual({ [original]: '原记忆' });
  });

  it('先预留同一子代理和整次运行的预算，无效委派不占委派名额', async () => {
    const child = vi.fn(async () => done('完成'));
    const r = run([delegate('关', 'c'), delegate('1'), delegate('2'), delegate('3'),
      delegate('4', 'b'), delegate('5', 'b'), delegate('6', 'b')], child, { parallelDelegates: true });
    expect(await r.running).toMatchObject({ status: 'completed', toolCalls: 10 });
    expect(child).toHaveBeenCalledTimes(4);
    expect(r.feedback().map(row => row.errorCode)).toEqual([
      'agent.delegate_target_not_found', null, null, 'agent.delegation_budget_exhausted',
      null, null, 'agent.delegation_budget_exhausted',
    ]);
  });

  it('总工具预算及单工具上限在发起调用前执行，子任务独立计数', async () => {
    let childFeedback: ReturnType<typeof results> = [];
    const child = vi.fn(async (body: Record<string, unknown>) => {
      const messages = body.messages as AgentMsg[];
      if (messages.length === 2) return turn(call('skill_list', {}, 'a'), call('skill_list', {}, 'b'));
      childFeedback = results(messages);
      return done('结束');
    });
    for (const settings of [{ maxToolCalls: 1 }, { maxCallsPerTool: { agent_delegate: 1, skill_list: 1 } }]) {
      const r = run([delegate('1'), delegate('2')], child, { parallelDelegates: true, ...settings });
      const result = await r.running;
      expect(result.toolCalls).toBe('maxToolCalls' in settings ? 1 : 4);
      expect(child).toHaveBeenCalledTimes(2);
      expect(childFeedback.map(row => row.errorCode)).toEqual([null, 'agent.tool_budget_exhausted']);
      expect(r.feedback().map(row => row.errorCode)).toEqual([null, 'agent.tool_budget_exhausted']);
      child.mockClear();
    }
  });

  it('取消后不启动队列余项、提交成稿或接受迟到结果', async () => {
    const ctrl = new AbortController();
    let started = 0;
    const r = run([draft, delegate('1'), delegate('2'), delegate('3', 'b'), ...publish], async (_, __, signal) => {
      if (++started === 2) ctrl.abort();
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      return done('迟到');
    }, { parallelDelegates: true }, ctrl);
    expect(await r.running).toMatchObject({ status: 'cancelled', commits: 0 });
    expect(started).toBe(2);
    expect(r.onCommit).not.toHaveBeenCalled();
    expect(useAgentRun.getState().runs[0].events.some(e => e.type === 'delegate_done')).toBe(false);
  });

  it('过期任务不得启动下一项或写入新任务的时间线', async () => {
    let started = 0;
    let newId = '';
    const r = run([draft, delegate('1'), delegate('2'), delegate('3', 'b'), ...publish], async () => {
      if (++started === 2) newId = useAgentRun.getState().startRun();
      return done('已过期');
    }, { parallelDelegates: true });
    expect(await r.running).toMatchObject({ status: 'cancelled', commits: 0 });
    expect(started).toBe(2);
    expect(r.onCommit).not.toHaveBeenCalled();
    expect(useAgentRun.getState().active).toMatchObject({ id: newId, events: [], toolCalls: 0 });
  });

  it('文本协议只示范 task_return，显式失败按原位回填，兼容 agent_await', async () => {
    const prompts: string[] = [];
    const r = run([delegate('甲'), delegate('乙'), call('agent_await')], async body => {
      const messages = body.messages as AgentMsg[];
      prompts.push(String(messages[0].content));
      const failed = String(messages[1].content).includes('甲');
      return textTurn(call('task_return', { summary: failed ? '甲未完成' : '乙已完成', status: failed ? 'failed' : 'completed' }));
    }, { parallelDelegates: true, protocol: 'text' });
    expect((await r.running).status).toBe('completed');
    expect(prompts).toHaveLength(2);
    for (const prompt of prompts) {
      expect(prompt).toContain('"name":"task_return"');
      expect(prompt).not.toMatch(/"name":"workspace_(write_file|commit|finish)"/);
    }
    expect(r.text()).toMatch(/agent_delegate" ok="false"[\s\S]+甲未完成[\s\S]+agent_delegate" ok="true"[\s\S]+乙已完成[\s\S]+agent_await/);
    expect(useAgentRun.getState().runs[0].events.some(e => e.type === 'delegate_fail')).toBe(true);
  });
});
