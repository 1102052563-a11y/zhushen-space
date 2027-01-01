import { afterEach, beforeEach, expect, it } from 'vitest';
import { clearAccountedRemovals, useItems, type InventoryItem } from '../../store/itemStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { reconcileWallet, seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { applyNativeAssets, nativeInventory } from './nativeAssets';
import { nativePatch } from './nativePatch';

const a = 'I_B1_01', b = 'I_B1_02';
const bag = useItems.getState;
const material = { 名称: '铁砂', 类型: '材料', 品级: '白色', 效果: '锻造', 数量: 2 };
const item: InventoryItem = { id: a, name: '铁砂', category: '材料', gradeDesc: '白色',
  effect: '锻造', quantity: 9998, equipped: false, tags: [], addedAt: 1 };
const before = {
  背包: { [a]: { ...material, 数量: item.quantity, _编号: a } }, 装备: {}, 新增物品: [], 新增装备: [],
  主角: { 乐园币: 50 }, 世界: {}, 交易事件: [],
};
const put = (value: object) => ({ op: 'insert', path: '/物品/-', value });
const buy = (...收到: object[]) => ({ op: 'insert', path: '/交易事件/-',
  value: { 类型: '购买', 收到, 金额: 20, 货币: '乐园币' } });
const original = bag();
beforeEach(() => {
  useItems.setState({ items: [item], personalVault: [], recentlyDeleted: [], panelEvents: [],
    currency: { ...bag().currency, 乐园币: 50 } });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
});
afterEach(() => {
  itemCoreReset();
  walletReset();
  clearAccountedRemovals();
  useItems.setState(original, true);
});
function run(...ops: object[]) {
  const { after, errors } = nativePatch(before, ops);
  expect(errors).toEqual([]);
  applyNativeAssets(before, after);
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
  return bag().items.map(i => [i.id, i.gradeDesc, i.effect, i.quantity]);
}

it('原生购买同名异品级或不同属性的新物品不覆盖旧组，也不吞掉同轮其他物品', () => {
  const blue = { ...material, 品级: '蓝色' };
  const fine = { ...material, 效果: '精炼' };
  expect(run(buy(blue, fine))).toEqual([[a, '白色', '锻造', 9998], [b, '蓝色', '锻造', 2], ['I_B1_03', '白色', '精炼', 2]]);
  expect(bag().currency.乐园币).toBe(30);
});

it('原生购买同名物品按新增索引对应实际品级，超量行拆组不改变下一个新增索引', () => {
  const blue = { ...material, 品级: '蓝色', 数量: 20001 };
  const green = { ...material, 品级: '绿色' };
  expect(run(put(blue), put(green), buy({ 编号: '/物品/0', 数量: 20001 }, { 编号: '/物品/1', 数量: 2 })))
    .toEqual([[a, '白色', '锻造', 9998], [b, '蓝色', '锻造', 9999], ['I_B1_04', '蓝色', '锻造', 9999],
      ['I_B1_05', '蓝色', '锻造', 3], ['I_B1_03', '绿色', '锻造', 2]]);
  expect(bag().currency.乐园币).toBe(30);
});

it('原生购买已有编号，补满后新分组，显式余量与交易只记一次', () => {
  expect(run({ op: 'delta', path: '/物品/' + a + '/数量', value: 3 }, buy({ 编号: a, 数量: 3 })))
    .toEqual([[a, '白色', '锻造', 9999], [b, '白色', '锻造', 2]]);
  expect(bag().currency.乐园币).toBe(30);
});

it('原生购买声明旧编号但指向不同属性时中止扣款', () => {
  for (const mismatch of [{ 品级: '绿色' }, { 效果: '精炼' }, { 类型: '消耗品' }])
    expect(() => run(buy({ 编号: a, 数量: 1, ...mismatch }))).toThrow(/属性/);
  expect(bag().currency.乐园币).toBe(50);
  expect(bag().items).toEqual([item]);
});

it('原生新增队列与存量同名不能凭名称修改第一组，数字索引只修改对应新增行', () => {
  const blue = put({ ...material, 品级: '蓝色' });
  const edit = { op: 'delta', path: '/物品/铁砂/数量', value: 1 };
  expect(() => nativePatch(before, [buy({ 编号: a, 数量: 1 }), { ...blue, path: '/物品/' + a }])).toThrow(/已在物品/);
  expect(() => nativePatch(before, [blue, edit])).toThrow(/同名/);
  expect(() => nativePatch({ ...before, 背包: {} }, [blue, put(material), edit])).toThrow(/同名/);
  expect(run(blue, { ...edit, path: '/物品/0/数量' }))
    .toEqual([[a, '白色', '锻造', 9998], [b, '蓝色', '锻造', 3]]);
});

it('原生拾取、开箱、任务奖励按新增行保留来源和效果，分配编号避开仓库及本轮已用编号', () => {
  useItems.setState({ personalVault: [{ ...item, id: b }] });
  const gain = { ...material, 效果: '精炼', 数量: 10001, 获得途径: '任务奖励' };
  const list = nativeInventory('B1', [item], before, { ...before, 背包: {}, 新增物品: [
    { ...material, 获得途径: '拾取' }, { ...material, 品级: '绿色', 获得途径: '开箱' }, gain,
  ] });
  expect(list.map(i => [i.id, i.acquisition, i.effect, i.quantity])).toEqual([
    ['I_B1_03', '拾取', '锻造', 2], ['I_B1_04', '开箱', '锻造', 2],
    ['I_B1_05', '任务奖励', '精炼', 9999], ['I_B1_06', '任务奖励', '精炼', 2],
  ]);
});
