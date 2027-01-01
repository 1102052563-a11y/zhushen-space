import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { lkItemField, useLocks } from '../../store/lockStore';
import { useNpc } from '../../store/npcStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { runStateTransaction } from '../stateTransaction';
import { clearTurnChanges } from '../turnChanges';
import { prepareMvuSettlement } from './narrative';

const med = (id: string, quantity: number, gradeDesc = '白色'): InventoryItem => ({
  id, name: '止血药', category: '消耗品', gradeDesc, effect: '止血', quantity, equipped: false, tags: [], addedAt: 1,
});
const a = 'I_B1_11', b = 'I_B1_12', x = 'I_C1_01', y = 'I_C1_02';
const side = (编号: string, 数量: number, 对方物品编号?: string) => ({ 编号, 数量, 对方物品编号 });
const give = (...交出: ReturnType<typeof side>[]) => ({ op: 'insert', path: '/交易事件/-', value: { 类型: '赠送', 对方: 'C1', 交出 } });
const take = (...收到: ReturnType<typeof side>[]) => ({ op: 'insert', path: '/交易事件/-', value: { 类型: '转移', 对方: 'C1', 收到 } });
const delta = (id: string, value: number) => ({ op: 'delta', path: '/物品/' + id + '/数量', value });
const story = '你把两瓶止血药交给林川。';
const hero = () => useItems.getState().items;
const npc = () => useNpc.getState().npcs.C1.items;
const counts = (rows: { id: string; quantity: number }[]) => Object.fromEntries(rows.map(row => [row.id, row.quantity]));
const setup = (...items: InventoryItem[]) => useNpc.getState().upsertNpc('C1', { name: '林川', onScene: true, items });
function plan(text: string, ops: object[], relaxed: boolean) {
  return prepareMvuSettlement(text, { update: '<UpdateVariable><Analysis>交付</Analysis><JSONPatch>' +
    JSON.stringify(ops) + '</JSONPatch></UpdateVariable>' }, '', [], { strict: true, relaxed });
}
function settle(text: string, ops: object[], relaxed: boolean) {
  const result = plan(text, ops, relaxed);
  expect(result.plan.pending).toBeUndefined();
  runStateTransaction('交付', result.apply!);
  expect(useItems.getState().recentlyDeleted).toEqual([]);
  expect(reconcileItems(hero())).toEqual([]);
}
beforeEach(() => {
  useItems.setState({ items: [med(a, 5), med(b, 8)], recentlyDeleted: [], panelEvents: [] });
  useNpc.setState({ npcs: {} });
  seedItemsIfEmpty(hero());
});
afterEach(() => {
  itemCoreReset();
  clearTurnChanges();
  useItems.setState(useItems.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it.each([true, false])('两边都有同名堆，按两端原编号分批交接，宽松=%s', relaxed => {
  setup(med(x, 8), med(y, 3));
  settle(story, [give(side(b, 2, y))], relaxed);
  expect(counts(hero())).toEqual({ [a]: 5, [b]: 6 });
  expect(counts(npc())).toEqual({ [x]: 8, [y]: 5 });
  settle('林川向你归还了一瓶止血药。', [take(side(a, 1, x))], relaxed);
  expect(counts(hero())).toEqual({ [a]: 6, [b]: 6 });
  expect(counts(npc())).toEqual({ [x]: 7, [y]: 5 });
});

it('同名异品级时只向唯一兼容的目标堆交付，不按排列或空余量猜测', () => {
  setup(med(x, 8, '绿色'), med(y, 3));
  settle(story, [give(side(a, 2))], false);
  expect(counts(npc())).toEqual({ [x]: 8, [y]: 5 });
  expect(counts(hero())).toEqual({ [a]: 3, [b]: 8 });
});

it.each([true, false])('两组物品赠送同一人，分行和分笔共用接收余量，原有目标堆=%s', existing => {
  setup(...(existing ? [med(x, 4)] : []));
  settle('你把三瓶止血药赠给林川。', [give(side(a, 2), side(b, 1))], true);
  expect(counts(hero())).toEqual({ [a]: 3, [b]: 7 });
  expect(counts(npc())).toEqual({ [x]: existing ? 7 : 3 });
  settle('你又给林川三瓶止血药。', [give(side(a, 1)), give(side(b, 2))], false);
  expect(counts(hero())).toEqual({ [a]: 2, [b]: 5 });
  expect(counts(npc())).toEqual({ [x]: existing ? 10 : 6 });
});

it('同名两堆分开写明目标时，分别核对实际入库数', () => {
  setup(med(x, 1), med(y, 8));
  settle(story, [give(side(a, 1, y), side(b, 1, x))], true);
  expect(counts(npc())).toEqual({ [x]: 2, [y]: 9 });
  expect(counts(hero())).toEqual({ [a]: 4, [b]: 7 });
});

it('对方库存用尽只删除选中行，相同名字的剩余行不参与用尽检查', () => {
  setup(med(x, 1), med(y, 8));
  settle('林川向你归还了一瓶止血药。', [take(side(a, 1, x))], false);
  expect(counts(npc())).toEqual({ [y]: 8 });
  expect(counts(hero())).toEqual({ [a]: 6, [b]: 8 });
});

it.each([story, '你把两瓶止血药（I_B1_12）赠送给林川。', '你把两瓶I_B1_12交给林川。'])(
  '正文和唯一扣减原编号相符，自动交付按该堆执行 · %s', text => {
    setup();
    settle(text, [delta(b, -2)], true);
    expect(counts(hero())).toEqual({ [a]: 5, [b]: 6 });
    expect(counts(npc())).toEqual({ [x]: 2 });
  });

it('对方同名目标不明确、错号、锁、库存不足及重复直改对方时不交付', () => {
  setup(med(x, 8), med(y, 1));
  const mirror = (id: string) => ({ op: 'delta', path: '/NPC/C1/物品/' + id + '/数量', value: 2 });
  for (const ops of [[give(side(b, 2))], [give(side(b, 2, 'I_C2_02'))], [give(side(b, 2, 'I_C1_03'))],
    [give(side(b, 2, a))], [take(side(b, 2, y))], [give(side(a, 1, x), side(a, 1, y))],
    [give(side(b, 2, x)), mirror(x)], [give(side(b, 2, x)), mirror(y)]]) {
    expect(plan(story, ops, true).apply, JSON.stringify(ops)).toBeUndefined();
  }
  useLocks.getState().lock(lkItemField(x, 'quantity'));
  expect(plan(story, [give(side(b, 2, x))], true).apply).toBeUndefined();
  expect(counts(hero())).toEqual({ [a]: 5, [b]: 8 });
  expect(counts(npc())).toEqual({ [x]: 8, [y]: 1 });
});

it('多组交出超出同一接收堆上限时，不截断成交数量或部分扣减', () => {
  setup(med(x, 999998));
  for (const ops of [[give(side(a, 2))], [give(side(a, 1), side(b, 1))], [give(side(a, 6))]]) {
    expect(plan(story, ops, true).apply).toBeUndefined();
  }
  expect(counts(hero())).toEqual({ [a]: 5, [b]: 8 });
  expect(counts(npc())).toEqual({ [x]: 999998 });
  settle('你把一瓶止血药赠给林川。', [give(side(a, 1))], false);
  expect(counts(npc())).toEqual({ [x]: 999999 });
});

it('不同编号、相似编号或多堆同时扣减时，不从同一件交付事实重复推断', () => {
  setup();
  for (const key of [a, 'I_B1_120']) {
    const result = plan('你把两瓶止血药（' + key + '）交给林川。', [delta(b, -2)], true);
    expect(result.apply).toBeUndefined();
  }
  expect(plan(story, [delta(a, -2), delta(b, -2)], true).apply).toBeUndefined();
  expect(counts(hero())).toEqual({ [a]: 5, [b]: 8 });
  expect(npc()).toEqual([]);
});

it('同名来源合计超过对方库存时，整笔转移中止', () => {
  setup(med(x, 3), med(y, 6));
  const text = '林川向你转交了四瓶止血药。';
  expect(plan(text, [take(side(a, 2, x), side(b, 2, x))], true).apply).toBeUndefined();
  expect(counts(npc())).toEqual({ [x]: 3, [y]: 6 });
  expect(counts(hero())).toEqual({ [a]: 5, [b]: 8 });
  settle(text, [take(side(a, 2, y), side(b, 2, y))], false);
  expect(counts(npc())).toEqual({ [x]: 3, [y]: 2 });
  expect(counts(hero())).toEqual({ [a]: 7, [b]: 10 });
});
