import { afterEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from './ledger/itemCore';
import { prepareMvuSettlement } from './mvu/narrative';
import { panelGuard } from './panelGuard';
import type { PanelEntry } from './panelHistory';
import { runStateTransaction } from './stateTransaction';

const id = 'I_B1_11', name = '烂木谷溃兵木箱';
const chest: InventoryItem = { id, name, category: '特殊物品', subType: '宝箱', gradeDesc: '绿色',
  quantity: 5, effect: '开启后获得物品', tags: [], equipped: false, addedAt: 1 };
const receipt: PanelEntry = { id: 'P1-1', source: '开箱入库', coins: [], items: [
  { id, name, delta: -2, left: 3 }, { id: 'I_B1_12', name: '止血草', delta: 1, left: 1 },
] };
afterEach(() => {
  useItems.setState(useItems.getInitialState());
  itemCoreReset();
  localStorage.clear();
});

it.each([false, true])('五箱已开两箱再回顾，整行删除和归零都不扣掉余下三箱，原生 %s', native => {
  const guard = panelGuard([receipt], '看看山谷', '你回想刚才开箱获得的止血草。');
  for (const table of ['背包', '装备']) {
    const before = { [table]: { [id]: { 名称: name, 数量: 3 } } };
    for (const change of [undefined, { 数量: 0 }, { 数量: '0' }, { 数量: 1 }, { 数量: 2 }, ...(native ? [{ 移除: true }] : [])]) {
      const next = { [table]: change ? { [id]: { ...before[table][id], ...change } } : {} };
      expect(guard.stripMvu(before, next, [], native)).toHaveLength(1);
      expect(next).toEqual(before);
    }
  }
  const before = { 装备: { [id]: { 名称: name, 数量: 3 } } };
  const next = { 装备: { [id]: { 名称: name, 数量: 0, 备注: '暂存' } }, 新增物品: [{ 名称: '止血草', 数量: 1 }] };
  expect(guard.stripMvu(before, next, [], native)).toHaveLength(2);
  expect(next).toEqual({ 装备: { [id]: { 名称: name, 数量: 3, 备注: '暂存' } }, 新增物品: [] });
});

it.each([false, true])('再次开启与回顾、拒绝、同名异号分开处理，原生 %s', native => {
  const before = { 装备: { [id]: { 名称: name, 数量: 3 } } };
  function left(input: string, story = '') {
    const next = { 装备: { [id]: { 名称: name, 数量: 1 } } };
    panelGuard([receipt], input, story).stripMvu(before, next, [], native);
    return next.装备[id].数量;
  }
  expect(left('再开两个' + name)).toBe(1);
  expect(left('继续开启两个宝箱')).toBe(1);
  expect(left('打开两个' + name)).toBe(1);
  expect(left('看看山谷', '你回顾刚才的战利品，随后又打开两个' + name + '。')).toBe(1);
  expect(left('再开两个' + name, '你没有打开' + name + '。')).toBe(3);
  expect(left('回顾上次打开的' + name, '你打开了两个' + name + '。')).toBe(3);
  expect(left('不再开两个' + name)).toBe(3);
  expect(left('不要再开启两个宝箱')).toBe(3);
  expect(left('别再打开两个' + name, '你又打开了两个' + name + '。')).toBe(3);
  expect(left('再开启两个' + name + ' I_B1_110')).toBe(3);
  const second = 'I_B1_13';
  const event = { ...receipt, items: [...receipt.items, { ...receipt.items[0], id: second }] };
  const both = { 装备: { ...before.装备, [second]: { 名称: name, 数量: 3 } } };
  const next = { 装备: { [id]: { 名称: name, 数量: 1 }, [second]: { 名称: name, 数量: 1 } } };
  panelGuard([event], '再开两个' + name + '（' + second + '）').stripMvu(both, next, [], native);
  expect(next.装备[id].数量).toBe(3);
  expect(next.装备[second].数量).toBe(1);
});

it('普通物品命令同样区分回放和再次开箱，其他来源仍按实际数额比较', () => {
  useItems.setState({ items: [{ ...chest, quantity: 3 }] });
  const command = { type: 'consumeItem' as const, data: { itemId: id, quantity: 2 }, raw: '' };
  expect(panelGuard([receipt], '去山谷').blocked(command)).toBe(true);
  expect(panelGuard([receipt], '再开两个' + name).blocked(command)).toBe(false);
  const before = { 装备: { [id]: { 名称: name, 数量: 3 } } };
  const next = { 装备: {} };
  const guard = panelGuard([{ ...receipt, source: '系统商店出售' }]);
  expect(guard.stripMvu(before, next, [], true)).toEqual([]);
  expect(next.装备).toEqual({});
});

it.each([false, true])('三开二余一，跨表回显按真实回执去重，原生 %s', native => {
  useItems.setState({ items: [{ ...chest, quantity: 3 }], panelEvents: [], recentlyDeleted: [] });
  seedItemsIfEmpty(useItems.getState().items);
  runStateTransaction('开箱入库', () => useItems.getState().consumeItem(id, 2));
  const path = '/物品/' + id + '/数量';
  for (const op of [{ op: 'delta', path, value: -2 }, { op: 'replace', path, value: 1 }]) {
    const result = prepareMvuSettlement('你回顾刚才面板已开的两只' + name + '。', {
      update: '<UpdateVariable><Analysis>开箱</Analysis><JSONPatch>' + JSON.stringify([op]) + '</JSONPatch></UpdateVariable>',
    }, '回顾开箱结果', [], { native, strict: true });
    expect(result.plan.pending).toBeUndefined();
    if (native) expect(result.receipt?.checks).toEqual([]);
    if (op.op === 'delta') expect(result.panelSkips).toHaveLength(1);
    runStateTransaction('回顾', result.apply!);
    expect(useItems.getState().items[0].quantity).toBe(1);
  }
  expect(reconcileItems(useItems.getState().items)).toEqual([]);
});

it.each([false, true])('开箱事务记录余量后，真实 MVU 不重复扣箱，明确再次开箱仍可结算，原生 %s', native => {
  const bag = () => useItems.getState();
  useItems.setState({ items: [{ ...chest }], panelEvents: [], recentlyDeleted: [] });
  seedItemsIfEmpty(bag().items);
  runStateTransaction('开箱入库', () => bag().consumeItem(id, 2));
  expect(bag().panelEvents[0].items).toEqual([{ id, name, delta: -2, left: 3 }]);
  const plan = (op: object, input: string, story: string) => prepareMvuSettlement(story, {
    update: '<UpdateVariable><Analysis>检查开箱</Analysis><JSONPatch>' + JSON.stringify([op]) + '</JSONPatch></UpdateVariable>',
  }, input, [], { native, strict: true });
  const path = '/装备/' + id;
  const replay = plan({ op: 'remove', path }, '走上山坡', '你回想刚才打开的两只' + name + '。');
  expect(replay.plan.pending).toBeUndefined();
  expect(replay.panelSkips).toHaveLength(1);
  runStateTransaction('核验开箱', replay.apply!);
  expect(bag().items[0].quantity).toBe(3);
  const fresh = plan({ op: 'delta', path: path + '/数量', value: -2 },
    '继续打开两个烂木谷溃兵木箱。', '你又打开了两个烂木谷溃兵木箱，只剩一个。你获得了十枚乐园币。');
  expect(fresh.plan.pending).toBeUndefined();
  expect(fresh.panelSkips).toHaveLength(0);
  runStateTransaction('核验开箱', fresh.apply!);
  expect(bag().items).toMatchObject([{ id, name, quantity: 1 }]);
  expect(bag().recentlyDeleted).toEqual([]);
  expect(reconcileItems(bag().items)).toEqual([]);
});
