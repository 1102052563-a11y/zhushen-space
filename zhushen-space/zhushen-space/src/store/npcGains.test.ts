import { afterEach, expect, it } from 'vitest';
import { useNpc, type NpcOwnedItem } from './npcStore';

const original = useNpc.getState();
afterEach(() => useNpc.setState(original, true));
const supply = (n: number, quantity = 1, extra: Partial<NpcOwnedItem> = {}): NpcOwnedItem => ({
  id: 'I_C1_' + String(n).padStart(2, '0'), name: '灵露', quantity, category: '消耗品', effect: '恢复10生命',
  gradeDesc: '白色', equipped: false, addedAt: n, ...extra,
});
const give = (item: NpcOwnedItem) => useNpc.getState().addNpcItem('C1', item);
const items = () => useNpc.getState().npcs.C1.items;
const seed = (...goods: NpcOwnedItem[]) => useNpc.getState().upsertNpc('C1', { name: '林川', items: goods });

it('人物入库和去重按完整名称、类型、品级、效果与数值区分，保留装备、宝石和锁定物', () => {
  const variants: Partial<NpcOwnedItem>[] = [{}, { name: '灵之露' }, { category: '材料' }, { gradeDesc: '绿色' },
    { effect: '恢复100生命' }, { activeEffect: '恢复20生命' }, { numeric: { grade: 5 } }, { locked: true },
    { category: '宝石' }, { category: '宝石' }, { category: '饰品' }, { category: '饰品' }, { equipSlot: 'weapon:main' }];
  const rows = variants.map((extra, i) => supply(i + 1, 1, extra));
  for (const item of rows) give(item);
  expect(items()).toEqual(rows);
  useNpc.getState().dedupeNpcItems();
  expect(items()).toEqual(rows);
});

it('人物入库遇到旧编号，只有同属性且可堆叠时才允许向原组追加', () => {
  seed(supply(1, 2), supply(2, 4));
  give(supply(2, 3));
  give(supply(2, 1, { effect: '恢复30生命' }));
  give(supply(2, 2, { category: '武器' }));
  expect(items().map(it => [it.id, it.quantity])).toEqual([
    ['I_C1_01', 2], ['I_C1_02', 7], ['I_C1_03', 1], ['I_C1_04', 2],
  ]);
  expect(items()[2].effect).toBe('恢复30生命');
  expect(items()[3].category).toBe('武器');
});

it('玩家转交普通材料时补足同属性组，满后保持独立编号，重复去重不再合并', () => {
  seed(supply(1, 9998));
  give(supply(2, 3));
  expect(items().map(it => it.quantity)).toEqual([9999, 2]);
  useNpc.getState().dedupeNpcItems('C1');
  expect(items().map(it => [it.id, it.quantity])).toEqual([['I_C1_01', 9999], ['I_C1_02', 2]]);
});

it('人物旧库存中已拆分行保留上限，独立大组及旧档超量行不参与自动整理', () => {
  seed(supply(1, 9998), supply(2, 9999), supply(3, 6), supply(4, 999999), supply(5, 1000001));
  useNpc.getState().dedupeNpcItems();
  const snapshot = items();
  expect(snapshot.map(it => it.quantity)).toEqual([9999, 9999, 5, 999999, 1000001]);
  useNpc.getState().dedupeNpcItems();
  expect(items()).toBe(snapshot);
});

it('人物入库保留 MVU 允许的 999999 单组，超过人物上限再分配空闲编号', () => {
  give(supply(1, 999999));
  give(supply(1, 1000001));
  expect(items().map(it => [it.id, it.quantity])).toEqual([
    ['I_C1_01', 999999], ['I_C1_02', 999999], ['I_C1_03', 2],
  ]);
});

it('非法新数量不能污染已有库存', () => {
  seed(supply(1, 2));
  for (const n of [0, -1, 1.2, Number.MAX_SAFE_INTEGER]) expect(() => give(supply(1, n))).toThrow();
  expect(items()).toEqual([supply(1, 2)]);
});
