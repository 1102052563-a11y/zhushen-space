import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { applyItemCommands, type ItemCommand } from './stateParser';
import { addProduct } from './manufacturingCommon';
import { panelGuard } from './panelGuard';
import { runStateTransaction } from './stateTransaction';
import { buyShopItems, redeemShopItem, sellShopItems, shopScope } from './shopSettlement';
import { seedItemsIfEmpty, itemCoreReset, reconcileItems } from './ledger/itemCore';
import { seedWalletIfEmpty, walletReset, reconcileWallet } from './ledger/walletCore';

const bag = useItems.getState;
const herb: InventoryItem = { id: 'I_B1_01', name: '银叶草', category: '材料', effect: '制药', gradeDesc: '白色',
  quantity: 9998, equipped: false, tags: [], addedAt: 1 };
const shop = (n: number) => buyShopItems([{ name: herb.name, category: herb.category, effect: herb.effect,
  gradeDesc: herb.gradeDesc, price: 20, currency: '乐园币', qty: n }], shopScope());
const row = (品级 = '白色', 效果 = '制药', 数量 = 3) => ({ 名称: herb.name, 类型: herb.category, 品级, 效果, 数量 });
const trade = (i: number) => ({ 类型: '购买', 货币: '乐园币', 金额: 20, 收到: [{ 编号: '/新增物品/' + i, 数量: 3 }] });
const audit = () => {
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
  expect(new Set(bag().items.map(it => it.id)).size).toBe(bag().items.length);
};
beforeEach(() => {
  useItems.setState({ items: [herb], shopOrders: [], shopBuybacks: [], panelEvents: [],
    currency: { ...bag().currency, 乐园币: 100 } });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
});
afterEach(() => {
  itemCoreReset();
  walletReset();
  useItems.setState(useItems.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
});

it('同笔购物补满再分组，整单失败时撤回已入库的部分和货款', () => {
  expect(() => buyShopItems([{ name: herb.name, category: herb.category, gradeDesc: '白色', effect: herb.effect, price: 1, qty: 3 },
    { name: '铁矿', price: 2, qty: Number.MAX_SAFE_INTEGER, category: '材料' }], shopScope())).toThrow();
  expect(bag().items).toEqual([herb]);
  expect(bag().currency.乐园币).toBe(100);
  expect(bag().panelEvents).toEqual([]);
  shop(3);
  expect(bag().items.map(it => it.quantity)).toEqual([9999, 2]);
  expect(bag().currency.乐园币).toBe(80);
  audit();
});

it('部分卖出后重新补货，赎回只能回填原组，超限再分组', () => {
  sellShopItems([{ item: herb, price: 20, currency: '乐园币', qty: 4, current: shopScope() }]);
  shop(3);
  redeemShopItem(bag().shopBuybacks[0]);
  expect(bag().items.map(it => it.quantity)).toEqual([9999, 2]);
  expect(bag().currency.乐园币).toBe(80);
  audit();
});

it.each([false, true])('商店多组收据按合计去重，保留同名不同属性的新交易并重排索引，原生=%s', native => {
  shop(3);
  const before = { 主角: { 乐园币: 80 } };
  const submitted = [trade(0), trade(2)];
  const next = { 主角: { 乐园币: 40 }, 交易事件: submitted, 新增物品: [row(), row('白色', '强化'), row('绿色')] };
  panelGuard(bag().panelEvents, '核对面板交易').stripMvu(before, next, [], native);
  expect(next.新增物品).toEqual([row('白色', '强化'), row('绿色')]);
  expect(next.交易事件).toEqual([trade(1)]);
  expect(submitted).toEqual([trade(0), trade(2)]);
  expect(next.主角.乐园币).toBe(60);
});

it.each([false, true])('满堆后只引用原编号的合计购买回显也只能结算一次，原生=%s', native => {
  shop(3);
  const before = { 主角: { 乐园币: 80 }, 背包: { [herb.id]: row('白色', '制药', 9999) } };
  const event = trade(0);
  event.收到[0].编号 = herb.id;
  const next = { 主角: { 乐园币: 60 }, 背包: { [herb.id]: row('白色', '制药', 10002) }, 交易事件: [event] };
  panelGuard(bag().panelEvents, '核对面板交易').stripMvu(before, next, [], native);
  expect(next).toEqual({ ...before, 交易事件: [] });
});

it.each([false, true])('开箱补满、同名异品级和效果分组，回显不吞其他组，原生=%s', native => {
  runStateTransaction('开箱入库', () => addProduct({ ...herb, quantity: 3 }));
  expect(bag().items.map(it => it.quantity)).toEqual([9999, 2]);
  const next = { 新增物品: [row(), row('蓝色'), row('白色', '炼丹')] };
  panelGuard(bag().panelEvents).stripMvu({}, next, [], native);
  expect(next.新增物品).toEqual([row('蓝色'), row('白色', '炼丹')]);
  audit();
});

it.each(['B1', 'C1'])('普通拾取和奖励同批次不得吞掉同名异品级、异效果或超限数量，持有者 %s', owner => {
  if (owner === 'C1') useNpc.getState().upsertNpc(owner, { name: '林川', onScene: true, items: [] });
  const gain = (gradeDesc: string, effect: string, quantity: number): ItemCommand => ({
    type: 'createItem', data: { owner, item: { name: '月露', category: '材料', gradeDesc, effect, quantity } }, raw: '',
  });
  const reports = applyItemCommands([gain('白色', '提纯', 10000), gain('绿色', '提纯', 10000), gain('绿色', '萃取', 1)]);
  expect(reports.every(r => r.ok && !r.skipped)).toBe(true);
  const items = (owner === 'B1' ? bag().items : useNpc.getState().npcs.C1.items ?? []).filter(it => it.name === '月露');
  expect(items.map(it => [it.gradeDesc, it.effect, it.quantity])).toEqual([
    ['白色', '提纯', 9999], ['白色', '提纯', 1], ['绿色', '提纯', 9999], ['绿色', '提纯', 1], ['绿色', '萃取', 1],
  ]);
  expect(new Set(items.map(it => it.id)).size).toBe(5);
  audit();
});
