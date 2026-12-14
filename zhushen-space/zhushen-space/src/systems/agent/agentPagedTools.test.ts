import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAgentTools } from './agentTools';
import { AgentWorkspace } from './agentWorkspace';
import { runAgentNarrative, type RunAgentParams } from './agentRuntime';
import { agentCheckpoints, type ClaimedAgent } from './agentCheckpoint';
import type { AgentHistoryRef, AgentHistorySource, AgentRunInputs } from './agentTypes';

const runTool = (inputs: Partial<AgentRunInputs>, signal?: AbortSignal) => {
  const tools = buildAgentTools({
    ws: new AgentWorkspace(), inputs: { history: [], userText: '观察', wbHits: [], ...inputs }, signal,
  }, {});
  return (name: 'chat.search' | 'chat.read_messages', args: Record<string, unknown>) =>
    tools.find(tool => tool.name === name)!.run(args);
};

const ref: AgentHistoryRef = { anchorId: 20001, length: 10000, lastId: 20000, digest: 'history', rules: 'prompt' };
const row = (i: number) => ({
  role: i % 2 ? 'user' : 'assistant',
  content: i === 9998 ? '远'.repeat(75) + 'NORTH，雾塔\n north  NORTH ' + '光'.repeat(160)
    : i === 9999 ? 'north'.repeat(7) : '第' + i + '楼 雾塔',
});
const searchArgs = { query: 'north，雾塔', role: 'assistant', limit: 3 };

describe('Agent 分页历史工具', () => {
  afterEach(() => vi.restoreAllMocks());

  it('万楼按返回行数连续扫描，单次最多 96 楼。同分按旧楼优先，晚到的高分可以进入前三', async () => {
    let expected = 0;
    let max = 0;
    let calls = 0;
    const source: AgentHistorySource = {
      length: ref.length,
      async page(start, limit) {
        if (start !== expected || start + limit > ref.length) throw new Error('分页范围不连续');
        max = Math.max(max, limit);
        const size = Math.min(limit, ++calls % 2 ? 17 : 96);
        expected += size;
        return Array.from({ length: size }, (_, i) => row(start + i));
      },
    };
    const run = runTool({ historySource: source, historyRef: ref });
    expect(calls).toBe(0);
    const result = await run('chat.search', searchArgs);
    expect(expected).toBe(10000);
    expect(max).toBe(96);
    expect(calls).toBeGreaterThan(100);
    expect(result).toMatchObject({ ok: true, structured: { hits: [
      { index: 9998, role: 'assistant', score: 5, chars: row(9998).content.length,
        snippet: row(9998).content.slice(35, 195).replace(/\s+/g, ' ') },
      { index: 0, score: 1 }, { index: 2, score: 1 },
    ] } });
    const old = runTool({ history: Array.from({ length: 10000 }, (_, i) => row(i)) });
    expect(result).toEqual(await old('chat.search', searchArgs));
    const all = await old('chat.search', { query: '雾塔', limit: 9000 });
    expect((all.structured as { hits: unknown[] }).hits).toHaveLength(30);
  });

  it('万楼首次遍历建索引，换角色搜索稀有词时只取一楼。无候选也必须检查会话有效性', async () => {
    let stale = false;
    const page = vi.fn(async (start: number, limit: number) => {
      if (stale) throw new Error('过期');
      return Array.from({ length: Math.min(limit, 37) }, (_, i) => row(start + i));
    });
    const inputs = { historySource: { length: ref.length, page }, historyRef: ref };
    const run = runTool(inputs);
    await run('chat.search', { query: '起始', role: 'user' });
    expect(page).toHaveBeenCalledTimes(Math.ceil(ref.length / 37));
    page.mockClear();
    // 同一回合的子代理另建工具实例，仍使用同一份提示词历史。
    const found = await runTool(inputs)('chat.search', { query: '光', role: 'assistant' });
    expect(found).toMatchObject({ ok: true, structured: { hits: [{ index: 9998, score: 160 }] } });
    expect(page.mock.calls).toEqual([[9998, 1]]);
    page.mockClear();
    const absent = await run('chat.search', { query: '不存在的词' });
    expect(absent).toMatchObject({ ok: true, structured: { hits: [] } });
    expect(page.mock.calls).toEqual([[0, 1]]);
    stale = true;
    expect(await run('chat.search', { query: '不存在的词' })).toMatchObject({ errorCode: 'chat.history_unavailable' });
    expect(await run('chat.search', { query: '光' })).toMatchObject({ errorCode: 'chat.history_unavailable' });
  });

  it('索引合并相邻楼时仍逐条精确匹配，多词、单字、表情、大小写与整表结果一致', async () => {
    const history = Array.from({ length: 16385 }, (_, index) => ({
      role: index % 2 ? 'assistant' : 'user',
      content: index === 0 ? '甲乙' : index === 1 ? '乙丙' : index === 101 ? '🍂 İCE a\u0301' :
        index === 103 ? '甲乙丙 甲乙丙' : index === 16384 ? '甲乙丙 🍂' : '静',
    }));
    const page = vi.fn(async (start: number, limit: number) => history.slice(start, start + Math.min(limit, 41)));
    const run = runTool({ historySource: { length: history.length, page } });
    const all = runTool({ history });
    for (const query of ['静', '甲乙丙', '乙', '🍂', 'i\u0307ce', 'A\u0301', '甲乙丙、🍂,İce', '🍂 甲乙丙', '静静']) {
      expect(await run('chat.search', { query })).toEqual(await all('chat.search', { query }));
    }
  });

  it('并行或中断的建索引不会把未处理楼层判为空，重开同长度历史时丢弃旧索引', async () => {
    const ac = new AbortController();
    let calls = 0;
    const page = async (start: number, limit: number) => {
      if (++calls === 2) ac.abort();
      return Array.from({ length: Math.min(limit, 11) }, (_, offset) => row(start + offset));
    };
    const inputs = { historySource: { length: 10000, page } };
    const interrupted = runTool(inputs, ac.signal);
    expect(await interrupted('chat.search', searchArgs)).toMatchObject({ errorCode: 'chat.history_cancelled' });
    const run = runTool(inputs);
    const results = await Promise.all(['第11楼', 'north'].map(query => run('chat.search', { query })));
    expect(results[0]).toMatchObject({ ok: true, structured: { hits: [{ index: 11 }] } });
    expect(results[1]).toMatchObject({ ok: true, structured: { hits: [{ index: 9999 }, { index: 9998 }] } });
    const reopened = runTool({ historySource: {
      length: 10000,
      async page(start, limit) {
        return Array.from({ length: limit }, (_, i) => start + i === 78 ? { role: 'user', content: '新分支' } : row(start + i));
      },
    } });
    expect(await reopened('chat.search', { query: '新分支' })).toMatchObject({ ok: true, structured: { hits: [{ index: 78 }] } });
  });

  it('按绝对楼层直取，保留请求顺序与片段边界，到达总字符预算后停止读取', async () => {
    const page = vi.fn(async (start: number, _limit: number) => [
      start === 19 ? row(19) : { role: 'assistant', content: '长'.repeat(9000) },
    ]);
    const run = runTool({ historySource: { length: ref.length, page }, historyRef: ref });
    const result = await run('chat.read_messages', { messages: [
      { index: 19, start_char: 1, max_chars: 2 },
      { index: 10000 }, { index: -1 },
      { index: 9999, max_chars: 9000 }, { index: 12 }, { index: 275 },
    ] });
    expect(page.mock.calls).toEqual([[19, 1], [9999, 1], [12, 1]]);
    expect(result.content).toContain('#19 [user] chars 1-3 of 7:\n19');
    expect(result.content).toContain('#10000: (not found; valid range 0-9999)');
    expect(result.content).toContain('#-1: (not found; valid range 0-9999)');
    expect(result.content).toContain('#9999 [assistant] chars 0-8000 of 9000:');
    expect(result.content).toContain('#12 [assistant] chars 0-3998 of 9000:');
    expect(result.content).toContain('(total read budget reached)');
  });

  it('非法参数和无效楼层不查询数据库，每次最多读十条', async () => {
    const page = vi.fn(async (start: number) => [row(start)]);
    const run = runTool({ historySource: { length: ref.length, page } });
    expect((await run('chat.search', { query: '  ' })).errorCode).toBe('tool.invalid_arguments');
    expect((await run('chat.read_messages', { messages: [] })).errorCode).toBe('tool.invalid_arguments');
    expect((await run('chat.read_messages', { messages: [{ index: -1 }, {}] })).content).toContain('not found');
    expect(page).not.toHaveBeenCalled();
    const messages = Array.from({ length: 12 }, (_, index) => ({ index }));
    const limited = await run('chat.read_messages', { messages });
    expect(page).toHaveBeenCalledTimes(10);
    expect(limited).toEqual(await runTool({ history: messages.map(m => row(m.index)) })('chat.read_messages', { messages }));
  });

  it('没有绑定读取器、历史长度不一致、遇到空洞或跨版本时不提交部分结果', async () => {
    const wrongLength = vi.fn(async () => [row(0)]);
    for (const historySource of [
      undefined, { length: 1, page: wrongLength },
      { length: ref.length, page: async (start: number) => start === 0 ? [row(0)] : [] },
      { length: ref.length, page: async (start: number) => { if (start) throw new Error('stale'); return [row(0)]; } },
    ]) {
      const run = runTool({ historyRef: ref, historySource, history: [row(0)] });
      const search = await run('chat.search', searchArgs);
      const read = await run('chat.read_messages', { messages: [{ index: 0 }, { index: 1 }] });
      for (const result of [search, read]) {
        expect(result).toMatchObject({ ok: false, errorCode: 'chat.history_unavailable' });
        expect(result.content).not.toContain('第0楼');
      }
    }
    expect(wrongLength).not.toHaveBeenCalled();
  });

  it('取消时等待正在读的页退出，不再发起下一次分页读取', async () => {
    const ac = new AbortController();
    const page = vi.fn(async () => { ac.abort(); return [row(0)]; });
    const run = runTool({ historySource: { length: ref.length, page } }, ac.signal);
    expect(await run('chat.search', searchArgs)).toMatchObject({ ok: false, errorCode: 'chat.history_cancelled' });
    expect(page).toHaveBeenCalledOnce();
  });

  it('暂停时只存历史描述符，绑定读取器恢复后按需访问旧楼并再次保存检查点', async () => {
    const ac = new AbortController();
    const page = vi.fn(async (start: number) => [row(start)]);
    const historySource = { length: ref.length, page, cache: '仅运行时持有' };
    const params: RunAgentParams = {
      chain: [{ baseUrl: 'https://model.example', apiKey: 'test', modelId: 'm', temperature: 0.6, maxTokens: 1024, topP: 0.9 }],
      settings: { enabled: true, protocol: 'native', useTextApi: true, toolToggles: {}, maxRounds: 6, maxToolCalls: 10 },
      checkpoint: { anchorId: ref.anchorId, floorId: ref.anchorId + 1, turnCount: 5001, anchorHash: 'anchor', draftKey: 'draft' },
      baseMessages: [{ role: 'user', content: '观察' }], signal: ac.signal,
      inputs: { userText: '观察', history: [row(185)], historySource, historyRef: ref, wbHits: [] },
      transport: async () => { ac.abort('agent-pause'); return { content: '', toolCallsRaw: [] }; },
    };
    const meta = { id: 'desktop', revision: 1, updatedAt: 1, presetName: '', round: 0, toolCalls: 0, commits: 0,
      anchorId: ref.anchorId, floorId: ref.anchorId + 1 };
    const start = vi.spyOn(agentCheckpoints, 'start').mockResolvedValue(meta);
    const save = vi.spyOn(agentCheckpoints, 'save').mockResolvedValue({ ...meta, revision: 2 });
    vi.spyOn(agentCheckpoints, 'plan').mockResolvedValue({ decisions: ['allow'], parallelism: 1 });
    expect((await runAgentNarrative(params)).status).toBe('cancelled');
    expect(page).not.toHaveBeenCalled();
    const snapshot = structuredClone(start.mock.calls[0][0]);
    expect(snapshot.inputs).toEqual({ userText: '观察', history: [], historyRef: ref, wbHits: [] });
    const resume: ClaimedAgent = { meta, snapshot };
    resume.snapshot.inputs.historySource = historySource;
    const retry = new AbortController();
    let rounds = 0;
    const result = await runAgentNarrative({
      ...params, resume, inputs: { userText: '忽略', history: [], wbHits: [] }, signal: retry.signal,
      transport: async () => {
        if (++rounds === 1) return { content: '', toolCallsRaw: [
          { name: 'chat_read_messages', id: 'c1', argsRaw: '{"messages":[{"index":789}]}' },
        ] };
        retry.abort('agent-pause');
        return { content: '', toolCallsRaw: [] };
      },
    });
    expect(result.status).toBe('cancelled');
    expect(page.mock.calls).toEqual([[789, 1]]);
    const next = structuredClone(save.mock.calls[0][1]);
    expect(next.inputs).toEqual({ userText: '观察', history: [], historyRef: ref, wbHits: [] });
    expect(JSON.stringify(next.messages)).toContain('第789楼');
  });
});
