import { afterEach, beforeEach, expect, it } from 'vitest';
import { canStackItems, generateId, ITEM_STACK_LIMIT, MAX_ITEM_GAIN, stackItemGain, useItems, type InventoryItem } from './itemStore';
import { useLocks, lkItemField } from './lockStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../systems/ledger/itemCore';
import { digestOf } from '../systems/ledger/itemLedger';

const bag = useItems.getState;
const herb: InventoryItem = { id: 'I_B1_01', quantity: 9998, name: '银叶草', category: '材料', gradeDesc: '绿色',
  effect: '生命+10', tags: [], equipped: false, addedAt: 1 };
const gain = { ...herb, id: undefined, quantity: 4 };
beforeEach(() => {
  useItems.setState({ items: [{ ...herb }], personalVault: [], recentlyDeleted: [], panelEvents: [] });
  seedItemsIfEmpty(bag().items);
});
afterEach(() => {
  itemCoreReset();
  useItems.setState(useItems.getInitialState(), true);
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it.each([{}, { id: herb.id }])('先补满再拆新行，编号冲突不覆盖，账本只记一次 %j', id => {
  bag().addItem({ ...gain, ...id, quantity: 10001 }, 'shop', 'shop:one');
  expect(bag().items.map(it => [it.id, it.quantity])).toEqual([[herb.id, 9999], ['I_B1_02', 9999], ['I_B1_03', 1]]);
  expect(() => bag().addItem(gain, 'shop', 'shop:one')).toThrow();
  expect(bag().dedupeByName()).toBe(0);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it.each([{ gradeDesc: '白色' }, { effect: '生命-10' }, { activeEffect: '隐身' }, { subType: '种子' },
  { category: '消耗品' as const }, { affix: '抗毒' }, { tags: ['战利品'] }, { numeric: { grade: 8 } },
  { alchemy: { batch: 'b1' } as InventoryItem['alchemy'] }])('入库与整理均不吞掉同名异属性 %j', extra => {
  bag().addItem({ ...gain, ...extra, id: herb.id });
  expect(bag().dedupeByName()).toBe(0);
  expect(bag().items).toMatchObject([herb, { ...extra, id: 'I_B1_02', quantity: 4 }]);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('跳过归档、锁定、借用、超量旧行和回收站编号', () => {
  const old = [herb, { ...herb, id: 'I_B1_02', locked: true }, { ...herb, id: 'I_B1_03', archived: true },
    { ...herb, id: 'I_B1_04__mp_loan_1' }, { ...herb, id: 'I_B1_05', quantity: 10001 }];
  useLocks.getState().lock(lkItemField(herb.id, 'quantity'));
  useLocks.getState().lock(lkItemField('I_B1_08', 'effect'));
  useItems.setState({ items: old, personalVault: [{ ...herb, id: 'I_B1_06' }],
    recentlyDeleted: [{ ...herb, id: 'I_B1_07', deletedTurn: 1 }] });
  bag().addItem({ ...gain, id: 'I_B1_07' });
  expect(bag().dedupeByName()).toBe(0);
  expect(bag().items).toMatchObject([...old, { id: 'I_B1_09', quantity: 4 }]);
});

it('指定补满第二组，入库不重排其他编号', () => {
  const rows = [herb, { ...herb, id: 'I_B1_02' }];
  expect(stackItemGain(rows, gain, generateId, it => it.id === rows[1].id).map(it => it.quantity)).toEqual([9998, 9999, 3]);
  expect(rows.map(it => it.quantity)).toEqual([9998, 9998]);
  bag().addItem({ ...gain, id: 'I_B1_08' }, 'mvu');
  expect(bag().items.map(it => it.id)).toEqual([herb.id, 'I_B1_08']);
  expect(bag().items[0]).toEqual(herb);
});

it('整理不越过上限，满堆和余量保留不同编号', () => {
  useItems.setState({ items: [herb, { ...herb, id: 'I_B1_02', quantity: 4 }, { ...herb, id: 'I_B1_03', quantity: 1 }] });
  expect(bag().dedupeByName()).toBe(1);
  expect(bag().items.map(it => [it.id, it.quantity])).toEqual([[herb.id, ITEM_STACK_LIMIT], ['I_B1_02', 4]]);
});

it('异来源宝箱不能合并，异常数量在入账前拒绝', () => {
  const box = { ...herb, name: '宝箱', acquisition: '商店' };
  expect(canStackItems(box, { ...box, acquisition: '猎场' })).toBe(false);
  for (const quantity of [0, -1, 1.5, MAX_ITEM_GAIN + 1]) expect(() => bag().addItem({ ...gain, quantity })).toThrow();
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('同批入库按属性、类别、品级和实收数量去重', () => {
  const key = (data: object) => digestOf({ type: 'createItem', data: { ...gain, ...data } });
  expect(new Set([{}, { effect: '生命-10' }, { category: '消耗品' }, { quantity: 2 }, { gradeDesc: '紫色' },
    { attrBonus: '敏捷+3' }, { combat: { heal: 15 } }].map(key)).size).toBe(7);
});
