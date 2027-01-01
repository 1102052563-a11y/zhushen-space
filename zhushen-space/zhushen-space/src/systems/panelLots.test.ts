import { afterEach, expect, it } from 'vitest';
import { useDm, type DmDeal, type DmThread } from '../store/dmStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { settleDmDeal } from './dmTrade';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from './ledger/itemCore';
import { prepareMvuSettlement } from './mvu/narrative';
import { panelGuard } from './panelGuard';
import { panelEntries, panelSummary, type PanelEntry } from './panelHistory';
import { runStateTransaction } from './stateTransaction';

const a = 'I_B1_11', b = 'I_B1_110', name = '止血草';
const bag = () => useItems.getState();
const stack: InventoryItem = { id: a, name, category: '材料', quantity: 5, gradeDesc: '白色',
  effect: '止血', equipped: false, addedAt: 1, tags: [] };
const line = (id: string) => ({ id, name, delta: -2, left: 3 });
const used: PanelEntry = { id: 'P1-1', source: '背包使用', items: [line(a)], coins: [] };
const sold: PanelEntry = { ...used, source: '系统商店出售', coins: [{ name: '乐园币', delta: 20, left: 120 }] };
const sale = (id: string) => ({ 类型: '出售', 货币: '乐园币', 金额: 20, 交出: [{ 编号: id, 数量: 2 }] });
const old = { 背包: { [a]: { _编号: a, 名称: name, 类型: '材料', 数量: 3 }, [b]: { _编号: b, 名称: name, 类型: '材料', 数量: 3 } },
  主角: { 乐园币: 120 }, 世界: { 当地货币名: '银币', 当地货币: 20 } };
const both = () => {
  const next = structuredClone(old);
  next.背包[a].数量--;
  next.背包[b].数量--;
  return next;
};
afterEach(() => {
  itemCoreReset();
  useItems.setState(useItems.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  useDm.setState(useDm.getInitialState(), true);
  localStorage.clear();
});

it.each([true, false])('同名两组仅放行点名的一组，不吞掉明确新操作，原生 %s', native => {
  const records = [used, { ...used, id: 'P1-2', items: [line(b)] }];
  for (const act of ['继续使用', '再服用', '转移', '转交', '再赠送', '卖出']) {
    const next = both();
    panelGuard(records, act + b, '你' + act + '一份止血草。').stripMvu(old, next, [], native);
    expect([next.背包[a].数量, next.背包[b].数量], act).toEqual([3, 2]);
  }
  const next = both();
  panelGuard(records, '回顾上一次使用', '你服用了两份止血草。').stripMvu(old, next, [], native);
  expect(next).toEqual(old);
  const refused = both();
  panelGuard(records, '继续使用' + b, '你没有使用止血草。').stripMvu(old, refused, [], native);
  expect(refused).toEqual(old);
});

it.each([false, true])('精确核对原编号、价格、数量，不能把新成交和回执混为同一笔，原生 %s', native => {
  const next = { ...structuredClone(old), 交易事件: [sale(a), sale(b)] };
  next.主角.乐园币 += 40;
  const matches: PanelEntry[] = [];
  panelGuard([sold], '出售两份止血草（' + b + '）', '你出售两份止血草，收入20乐园币。').stripMvu(old, next, matches, native);
  expect(next.交易事件).toEqual([sale(b)]);
  expect(next.主角.乐园币).toBe(140);
  expect(matches).toEqual([sold]);
  const current = { ...structuredClone(old), 交易事件: [sale(a)] };
  panelGuard([sold], '继续出售' + a).stripMvu(old, current, [], native);
  expect(current.交易事件).toEqual([sale(a)]);
  const previous = { ...structuredClone(old), 交易事件: [sale(a)] };
  previous.背包[a].数量 = 1;
  previous.主角.乐园币 += 20;
  panelGuard([sold], '回顾刚才的交易', '你出售了两份止血草。').stripMvu(old, previous, [], native);
  expect(previous).toEqual({ ...old, 交易事件: [] });
});

it.each([false, true])('系统商店出售的本地货币与同笔实物回执一起去重，原生 %s', native => {
  const record = { ...sold, coins: [], facts: [{ text: '银币 +20' }] };
  const next = { ...structuredClone(old), 交易事件: [{ ...sale(a), 货币: '银币' }] };
  next.世界.当地货币 += 20;
  panelGuard([record], '回顾刚才的交易').stripMvu(old, next, [], native);
  expect(next).toEqual({ ...old, 交易事件: [] });
  const other = { ...structuredClone(old), 交易事件: [{ ...sale(b), 货币: '银币' }] };
  other.世界.当地货币 += 20;
  expect(panelGuard([record]).stripMvu(old, other, [], native)).toEqual([]);
});

it('普通指令原编号已经用尽，不按名称串到同名库存，也不能用编号里的数字充当收款', () => {
  useItems.setState({ items: [{ ...stack, id: b }] });
  const guard = panelGuard([{ ...used, items: [{ ...line(a), left: 0 }] }, sold].reverse(), '再出售' + b);
  expect(guard.blocked({ type: 'consumeItem', raw: '', data: { itemId: a, name } })).toBe(true);
  expect(guard.blocked({ type: 'consumeItem', raw: '', data: { itemId: b, name } })).toBe(false);
  expect(panelGuard([sold], '出售 I_B1_20').state({ key: '乐园币', op: '+=', value: 20, raw: '' }, 120)).toBe(true);
});

it.each([false, true])('普通物品面板用两份后误删整组仍余三份，真实再次使用按原编号扣，原生 %s', native => {
  useItems.setState({ items: [stack, { ...stack, id: b, gradeDesc: '绿色' }], recentlyDeleted: [], panelEvents: [] });
  seedItemsIfEmpty(bag().items);
  runStateTransaction('背包使用', () => bag().consumeItem(a, 2));
  const plan = (input: string, story: string, op: object) => prepareMvuSettlement(story, {
    update: '<UpdateVariable><Analysis>用量</Analysis><JSONPatch>' + JSON.stringify([op]) + '</JSONPatch></UpdateVariable>',
  }, input, [], { strict: true, relaxed: true, native });
  const path = '/物品/' + a;
  const replay = plan('回顾刚才的操作', '你回想刚才用掉两份止血草。', { op: 'remove', path });
  expect(replay.plan.pending).toBeUndefined();
  expect(replay.panelSkips).toHaveLength(1);
  runStateTransaction('回顾', replay.apply!);
  expect(bag().items.map(i => i.quantity)).toEqual([3, 5]);
  const fresh = plan('继续使用' + a, '你又用掉一份止血草。', { op: 'delta', path: path + '/数量', value: -1 });
  expect(fresh.plan.pending).toBeUndefined();
  runStateTransaction('继续', fresh.apply!);
  expect(bag().items.map(i => i.quantity)).toEqual([2, 5]);
  expect(bag().recentlyDeleted).toEqual([]);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('真实私信交付回执只核对同一人、同一组、同一用量，不公开对方编号', () => {
  const partner = 'C42', targetName = '雾岚';
  const deal: DmDeal = { id: 'offer', kind: 'sell', giveItem: { itemId: a, name, category: '材料', qty: 2 },
    status: 'pending', ts: 1 };
  const thread: DmThread = { id: 'thread', targetId: partner, targetName, createdAt: 1, updatedAt: 1, unread: 0,
    messages: [{ id: 'order', from: 'npc', text: '', ts: 1, deal }] };
  useDm.setState({ threads: { [thread.id]: thread } });
  useNpc.setState({ npcs: { [partner]: { ...defaultNpcRecord(partner), name: targetName } } });
  useItems.setState({ items: [stack, { ...stack, id: b, gradeDesc: '绿色' }], panelEvents: [] });
  seedItemsIfEmpty(bag().items);
  expect(settleDmDeal(thread, deal).ok).toBe(true);
  const entries = panelEntries(structuredClone(bag().panelEvents));
  expect(entries).toMatchObject([{ source: '私信成交', dmPartner: partner, items: [line(a)] }]);
  expect(panelSummary(entries)).not.toContain(partner);
  expect(bag().items.map(i => i.quantity)).toEqual([3, 5]);
  expect(useNpc.getState().npcs[partner].items).toMatchObject([{ name, quantity: 2 }]);
  const before = { ...old, 在场NPC: { [partner]: { 姓名: targetName } } };
  for (const native of [false, true]) for (const 类型 of ['赠送', '转移']) {
    const event = { 类型, 交出: sale(a).交出, 对方: partner };
    const others = [{ ...event, 对方: 'C43' }, { ...event, 交出: sale(b).交出 },
      { ...event, 交出: [{ 编号: a, 数量: 1 }] }, { ...event, 交出: [{ 编号: a, 数量: 2, 对方物品编号: 'I_C42_12' }] }];
    const next = { ...before, 交易事件: [event, ...others] };
    panelGuard(entries, '回顾刚才的交付').stripMvu(before, next, [], native);
    expect(next.交易事件).toEqual(others);
    const again = { ...before, 交易事件: [event] };
    panelGuard(entries, '继续转交' + a).stripMvu(before, again, [], native);
    expect(again.交易事件).toEqual([event]);
  }
});
