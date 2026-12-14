import { describe, expect, it, vi } from 'vitest';
import { branchNode, buildBranchPage, DEFAULT_LIMIT, splitTurns, turnPage, type SlotLite } from './branchTree';
import { readBranchWindow } from './branchWindow';
import type { MessageWindow } from './messageWindow';

const sql = vi.hoisted(() => vi.fn());
vi.mock('../platform/sqlite', () => ({ sqlite: sql }));

const messages = Array.from({ length: 10000 }, (_, index) => ({
  id: (index + 1) * 3, role: index % 2 === 0 ? 'user' as const : 'assistant' as const, content: '正文' + index,
}));
const all = splitTurns(messages);
const current: MessageWindow = { rows: messages.slice(-96), total: 10000, start: 9904, version: 'a' };
const last = turnPage(all, {});
const branch = (parentMsgId: number): SlotLite => ({
  id: 'branch_' + parentMsgId, name: '支线', updatedAt: 30,
  branch: { origin: 'manual', parentMsgId },
});

describe('分支树分页', () => {
  it('逐页遍历非连续主键，所有楼层只出现一次，只有整段历史末尾标记当前进度', () => {
    let page = last;
    const tips = [];
    do {
      const model = buildBranchPage(page, []);
      expect(model.turnCount).toBe(5000);
      expect(model.shown).toBeLessThanOrEqual(DEFAULT_LIMIT);
      expect(model.nodes.filter(n => n.current)).toHaveLength(page === last ? 1 : 0);
      tips.unshift(...model.nodes.map(n => n.tipMsgId));
      if (!page.start) break;
      page = turnPage(all, { end: page.start });
    } while (page.rows.length > 0);
    expect(page.rows).toHaveLength(40);
    expect(tips).toEqual(all.map(r => r.tipMsgId));
    expect(turnPage(all, { end: page.rows.length + DEFAULT_LIMIT }).start).toBe(40);
  });

  it('按分叉点定位最早一页，后页支线不会错挂到本页末端', () => {
    const first = turnPage(all, { parentId: 6 });
    const model = buildBranchPage(first, [branch(6), branch(245), branch(246), branch(30000), branch(-1)], [
      { id: 'manual', name: '手动存档', updatedAt: 5, tipMsgId: 6 },
    ]);
    expect(model.nodes[0].slotId).toBe('manual');
    expect(model.nodes.filter(n => n.kind === 'branch').map(n => n.key)).toEqual(['branch_6', 'branch_245']);
    expect(turnPage(all, { parentId: 246 }).start).toBe(40);
    expect(turnPage(all, { parentId: 30000 })).toEqual(last);
    expect(branchNode(model.orphans.find(b => b.id === 'branch_-1')!).slotId).toBe('branch_-1');
  });

  it('分页面板只请求指定版本的回合摘要，旧支线定位不读完整消息', async () => {
    const early = { ...turnPage(all, { parentId: 6 }), messageCount: 10000, version: 'a' };
    sql.mockResolvedValueOnce(early);
    expect(await readBranchWindow(current, { parentId: 6 })).toEqual(early);
    expect(sql).toHaveBeenCalledExactlyOnceWith({ op: 'branchWindow', expected: 'a', limit: 80, parentId: 6 });
  });

  it('拒绝过期版本、错误边界、缺失楼层、倒序回复和不连续回合', async () => {
    const data = { ...last, messageCount: 10000, version: 'a' };
    for (const fields of [
      { version: 'b' }, { messageCount: 10001 }, { rows: last.rows.slice(1) },
      { rows: last.rows.slice().reverse() }, { start: 0 }, { nextTipId: 40000 },
      { rows: [...last.rows.slice(0, -1), { ...last.rows.at(-1), turn: 6000 }] },
      { rows: [...last.rows.slice(0, -1), { ...last.rows.at(-1), tipMsgId: 99999 }] },
    ]) {
      sql.mockResolvedValueOnce({ ...data, ...fields });
      await expect(readBranchWindow(current, {})).rejects.toThrow();
    }
  });
});
