import { beforeEach, expect, it, vi } from 'vitest';
import { openAgentHistory } from './agentHistory';
import { buildAgentTools } from './agent/agentTools';
import { AgentWorkspace } from './agent/agentWorkspace';
import { needsFrozenHistory, PromptHistoryCache } from './promptHistory';
import type { RegexScript } from '../store/settingsStore';

const sql = vi.hoisted(() => vi.fn());
vi.mock('../platform/sqlite', () => ({ sqlite: sql }));

const bounds = { anchorId: 30003, lastId: 30000, length: 10000 };
const scripts: RegexScript[] = [{
  id: '1', scriptName: '测试', findRegex: 'text', flags: 'g', replaceString: 'new text',
  trimStrings: [], placement: [2], disabled: false, maxDepth: 5,
}];
const render = vi.fn((text, role, depth, baked) => [role, depth, baked, text].join(' '));
const view = () => new PromptHistoryCache().open([], {
  global: scripts, locked: true, dynamic: false, depthSensitive: true,
}, render);
const reply = { session: 'guard', digest: 'sha' };
const open = () => openAgentHistory(bounds, 'v1', scripts, true, view().page);
beforeEach(() => {
  sql.mockReset().mockResolvedValueOnce(reply);
  render.mockClear();
});

it('万楼 Agent 不预读正文，检索和按号读取共用整局深度及原文正则', async () => {
  const { history, historySource, historyRef } = await open();
  expect(history).toEqual([]);
  expect(historyRef).toMatchObject({ ...bounds, digest: reply.digest });
  expect(sql).toHaveBeenCalledExactlyOnceWith({ op: 'agentHistoryOpen', ...bounds, expected: 'v1', digest: undefined });
  expect(render).not.toHaveBeenCalled();
  sql.mockResolvedValueOnce([
    { id: 369, role: 'assistant', raw: 'text' }, { id: 372, role: 'user', content: '行动' },
    { id: 375, role: 'system', content: '系统' }, { id: 378, role: 'assistant', content: '显示正文' },
  ]).mockResolvedValueOnce([{ id: 30000, role: 'assistant', raw: '结尾' }]);
  expect(await historySource.page(122, 96)).toEqual([
    { role: 'assistant', content: 'assistant 9877 false text' },
    { role: 'user', content: 'user 9876 false 行动' },
    { role: 'system', content: '系统' },
    { role: 'assistant', content: 'assistant 9874 true 显示正文' },
  ]);
  expect(sql).toHaveBeenLastCalledWith({ op: 'agentHistoryPage', session: 'guard', start: 122, limit: 96 });
  expect(await historySource.page(9999, 1)).toEqual([{ role: 'assistant', content: 'assistant 0 false 结尾' }]);
});

it('重新启动只接受相同历史和提示词规则，脚本显示名称及随机 id 不影响结果', async () => {
  const { historyRef } = await open();
  const restore = (rules: RegexScript[]) => openAgentHistory(bounds, undefined, rules, true, view().page, historyRef);
  await expect(restore([{ ...scripts[0], maxDepth: 6 }])).rejects.toThrow('规则已变化');
  expect(sql).toHaveBeenCalledTimes(1);
  sql.mockResolvedValueOnce({ ...reply, session: 'new' }).mockResolvedValueOnce({ ...reply, digest: 'changed' });
  const restored = await restore([{ ...scripts[0], scriptName: '改名', id: '2' }]);
  expect(restored.historyRef).toEqual(historyRef);
  expect(sql).toHaveBeenLastCalledWith({ op: 'agentHistoryOpen', ...bounds, digest: 'sha', expected: undefined });
  await expect(restore(scripts)).rejects.toThrow('校验失败');
});

it('Agent 搜索索引只使用本回合提示词视图，跨页命中保留绝对深度，隐藏原文不返回', async () => {
  const opened = await openAgentHistory(bounds, 'v1', scripts, true, new PromptHistoryCache().open([], {
    global: scripts, locked: true, dynamic: false, depthSensitive: true,
  }, (source, _role, depth) => source === '隐藏原文' ? '线索所在深度' + depth : source).page);
  sql.mockImplementation(({ start, limit }) => Array.from({ length: limit }, (_, offset) => ({
    id: (start + offset + 1) * 3, role: 'assistant', raw: start + offset === 122 ? '隐藏原文' : '背景',
  })));
  const search = buildAgentTools({
    ws: new AgentWorkspace(), inputs: { ...opened, userText: '观察', wbHits: [] },
  }, {}).find(tool => tool.name === 'chat.search')!;
  expect(await search.run({ query: '背景' })).toMatchObject({ ok: true });
  expect(sql).toHaveBeenCalledTimes(1 + Math.ceil(bounds.length / 96));
  sql.mockClear();
  expect(await search.run({ query: '线索所在深度9877' })).toMatchObject({
    ok: true, structured: { hits: [{ index: 122, snippet: '线索所在深度9877' }] },
  });
  expect(sql).toHaveBeenCalledExactlyOnceWith({ op: 'agentHistoryPage', session: 'guard', start: 122, limit: 1 });
  expect(await search.run({ query: '隐藏原文' })).toMatchObject({ ok: true, structured: { hits: [] } });
});

it('拒绝过期、乱序、误带当前输入或越界的页面', async () => {
  const { historySource } = await open();
  await expect(historySource.page(9999, 97)).rejects.toThrow('范围');
  await expect(historySource.page(10000, 1)).rejects.toThrow('范围');
  const row = { id: 5, role: 'user', content: '旧楼层' };
  for (const page of [[], [row, row], [{ ...row, id: bounds.anchorId }], [{ ...row, id: bounds.lastId }]]) {
    sql.mockResolvedValueOnce(page);
    await expect(historySource.page(0, 2)).rejects.toThrow('不连续');
  }
  sql.mockRejectedValueOnce(new Error('已过期'));
  await expect(historySource.page(123, 1)).rejects.toThrow('已过期');
});

it('动态提示词宏需要先固定结果，纯展示规则和匹配占位符可分页', () => {
  const macro = { ...scripts[0], replaceString: '{{user}}' };
  expect(needsFrozenHistory([macro])).toBe(true);
  expect(needsFrozenHistory([{ ...macro, markdownOnly: true }])).toBe(false);
  expect(needsFrozenHistory([{ ...macro, replaceString: '{{match}}' }])).toBe(false);
  expect(needsFrozenHistory([{ ...scripts[0], findRegex: '{{char}}', substituteRegex: 1 }])).toBe(true);
});
