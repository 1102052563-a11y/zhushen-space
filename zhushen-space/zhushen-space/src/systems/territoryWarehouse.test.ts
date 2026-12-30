import { afterEach, beforeEach, expect, it } from 'vitest';
import { useTerritory } from '../store/territoryStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { useLedger } from './ledger/ledgerStore';
import { applyTerritoryCommands } from './stateParser';
import { settleTerritoryEvolution } from './groupEvolutionSettlement';
import { depositTerritory, withdrawTerritory } from './territoryWarehouse';

const reset = [useTerritory, useItems, useNpc, useTurnChanges, useLedger].map(store => {
  const before = store.getState();
  return () => store.setState(before as never, true);
});
const land = useTerritory.getState;
const bag = useItems.getState;
const block = (calls: string) => '<upstore>' + calls + '</upstore>';
const material = (id: string, patch: Partial<InventoryItem> = {}): InventoryItem => ({
  id, name: '琥珀', quantity: 4, category: '材料', effect: '提纯', gradeDesc: '蓝色',
  tags: ['树脂'], equipped: false, addedAt: 1, ...patch,
});
beforeEach(() => { land().clearTerritory(); land().unlock({ name: '山城' }); });
afterEach(() => reset.forEach(fn => fn()));

it('相同材料只按同品级同类别累加，按名称取出遇到歧义不猜测', () => {
  land().storeItem({ name: '晶石', category: '材料', gradeDesc: '蓝色', quantity: 2 });
  land().storeItem({ name: '晶石（微量）', category: '材料', gradeDesc: '蓝色', quantity: 3 });
  land().storeItem({ name: '晶石', category: '材料', gradeDesc: '紫色', quantity: 7 });
  land().storeItem({ name: '晶石', category: '工具', gradeDesc: '紫色', quantity: 2 });
  land().dedupeStorage();
  land().takeItem('晶石', 1);
  expect(land().storageItems.map(it => it.quantity)).toEqual([5, 7, 2]);
  land().takeItem(land().storageItems[1].id, 6);
  expect(land().storageItems.map(it => it.quantity)).toEqual([5, 1, 2]);
});

it('拒绝非法、溢出和超量出入库，不为跳过项记账', () => {
  land().storeItem({ name: '晶石', quantity: 5 });
  for (const quantity of [0, -1, NaN, Infinity, 1.2, Number.MAX_SAFE_INTEGER]) {
    land().storeItem({ name: '晶石', quantity });
    land().takeItem('晶石', quantity);
  }
  const rejected = block('storeItem({name:"晶石",quantity:null}) takeItem("晶石", -4) takeItem("晶石", 6) takeItem("晶石", 0)');
  expect(applyTerritoryCommands(rejected)).toBe(0);
  expect(land().storageItems).toMatchObject([{ name: '晶石', quantity: 5 }]);
});

it('背包批量存取和分堆取出不覆盖原有同名条目，锁定快照可转移但不可销毁', () => {
  const locked = material('I_B1_11', { locked: true, affix: '霜火', enhanceLevel: 3 });
  const normal = material('I_B1_12');
  const old = material('I_B1_13', { quantity: 8, affix: '明光' });
  useItems.setState({ items: [old, locked, normal] });
  depositTerritory([locked, normal]);
  const [first, second] = land().storageItems;
  expect(bag().items).toEqual([old]);
  land().takeItem(first.id);
  expect(land().storageItems).toHaveLength(2);
  withdrawTerritory([{ row: first, quantity: 2 }, { row: second, quantity: 1 }]);
  expect(bag().items).toMatchObject([old, { quantity: 2, affix: '霜火', enhanceLevel: 3, locked: true }, { quantity: 1 }]);
  expect(land().storageItems).toMatchObject([{ quantity: 2, item: { quantity: 2 } }, { quantity: 3 }]);
  land().clearStorage();
  expect(land().storageItems).toMatchObject([{ quantity: 2, item: { locked: true } }]);
  expect(() => withdrawTerritory([{ row: first, quantity: 1 }])).toThrow('库存已变化');
  expect(bag().items).toHaveLength(3);
});

it('批量取出中途异常时背包、仓库和日志同时回滚', () => {
  land().storeItem({ name: '砂' });
  land().storeItem({ name: '土' });
  const write = bag().addItem;
  useItems.setState({ addItem: (...args) => { write(...args); if (args[0].name === '土') throw Error('测试异常'); } });
  const originalBag = bag(), originalLand = land();
  expect(() => withdrawTerritory(land().storageItems.map(row => ({ row, quantity: 1 })))).toThrow('测试异常');
  expect(bag()).toBe(originalBag);
  expect(land()).toBe(originalLand);
});

it('重复请求、穿戴装备和错误数量不能造成物品丢失', () => {
  const one = material('I_B1_11'), two = material('I_B1_12', { equipped: true });
  useItems.setState({ items: [one, two] });
  expect(() => depositTerritory([one, two])).toThrow();
  expect(bag().items).toEqual([one, two]);
  expect(land().storageItems).toHaveLength(0);
  depositTerritory([one]);
  const row = land().storageItems[0];
  expect(() => withdrawTerritory([{ row, quantity: 1 }, { row, quantity: 1 }])).toThrow();
  expect(() => withdrawTerritory([{ row, quantity: 5 }])).toThrow();
  expect(bag().items).toEqual([two]);
  expect(land().storageItems).toEqual([row]);
});

it('满建筑时依次拆建、升级、刷新效果，已跳过的重发和无目标指令不计数', () => {
  for (const name of ['温室', '工坊', '工坊分部']) land().upsertBuilding({ name });
  land().upsertEffect({ name: '照明', source: '温室 Lv.1', desc: '光照' });
  land().upsertEffect({ name: '手艺', source: '工坊分部', desc: '锻造' });
  expect(applyTerritoryCommands(block('deBuilding("温室") addBuilding({name:"铸台",effect:"旧描述"}) upgradeBuilding({name:"铸台",level:2,effect:"淬火(改)"}) deBuilding("不存在") upgradeBuilding({name:"铸台",level:2})'))).toBe(3);
  expect(land().buildings.at(-1)).toMatchObject({ name: '铸台', level: 2, effect: '淬火(改)' });
  land().removeBuilding('工坊');
  expect(land().effects.map(it => it.name)).toEqual(['手艺']);
});

it('混合 state、edit、upstore 块依照原文次序结算', () => {
  const raw = '<state>territory.level = 2</state><edit>territory.addBuilding {name:"营房"}</edit>' +
    block('deBuilding("营房")') + '<state>territory.progress += 199.6</state>';
  expect(settleTerritoryEvolution({ turn: 1, current: () => true }, raw)).toBe(4);
  expect(land()).toMatchObject({ buildings: [], level: 4, buildProgress: 0 });
});

it('成员需要唯一匹配的有效人物，已故人物与主角不可入驻', () => {
  useNpc.setState({ npcs: {
    C1: { ...defaultNpcRecord('C1'), name: '秦月' },
    C2: { ...defaultNpcRecord('C2'), name: '小云', isDead: true },
  } });
  expect(applyTerritoryCommands(block('addMember("B1") addMember("C9") addMember("C2") addMember("秦月", {role:"主管"}) addMember("C1")'))).toBe(1);
  expect(land().members).toEqual([{ id: 'C1', role: '主管' }]);
});
