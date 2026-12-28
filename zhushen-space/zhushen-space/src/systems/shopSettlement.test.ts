import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useLocks, lkItemField } from '../store/lockStore';
import { LOAN_MARK } from './mpExchangeGuard';
import { reportFacilityOutcome } from './facilityBridge';
import { cancelBackground } from './backgroundTasks';
import { buyShopItems, sellShopItems, shopScope, validSaleQuote } from './shopSettlement';

vi.mock('./facilityBridge', () => ({ reportFacilityOutcome: vi.fn() }));

const restore = [useItems, useMisc, useLocks].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});
const item: InventoryItem = {
  id: 'potion', name: '活力药剂', quantity: 2, effect: '恢复', category: '消耗品',
  equipped: false, tags: [], gradeDesc: '绿色', addedAt: 1,
};
const batch = [
  { name: '地图', price: 30, currency: '银币' },
  { name: '指南针', price: 40, currency: '乐园币' },
];
const quote = () => ({ current: shopScope(), item, qty: 2, currency: '银币', price: 8 });

beforeEach(() => {
  useMisc.setState({ localCurrency: 50, localCurrencyName: '银币' });
  useItems.setState({ items: [item], currency: { ...useItems.getState().currency, 乐园币: 60 } });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  restore.forEach(reset => reset());
});

it.each([{ quantity: 3 }, { name: '另一件物品' }, { locked: true }, { equipped: true }, { addedAt: 2 }])(
  '原报价不再适用时不会收走整叠或错误入账 %o', patch => {
    const old = quote();
    const next = { ...item, ...patch };
    useItems.setState({ items: [next] });
    expect(validSaleQuote(old)).toBe(false);
    expect(() => sellShopItems([old])).toThrow();
    expect(useItems.getState().items).toEqual([next]);
    expect(useMisc.getState().localCurrency).toBe(50);
  });

it.each(['quantity', 'effect'])('报价后锁定物品字段 %s，拒绝整叠出售', field => {
  const old = quote();
  expect(validSaleQuote(old)).toBe(true);
  useLocks.getState().lock(lkItemField(item.id, field));
  expect(validSaleQuote(old)).toBe(false);
  expect(() => sellShopItems([old])).toThrow();
  expect(useItems.getState().items).toEqual([item]);
  expect(useMisc.getState().localCurrency).toBe(50);
  expect(reportFacilityOutcome).not.toHaveBeenCalled();
});

it.each([{ archived: true }, { id: LOAN_MARK + 'potion' }])('归档或借用物品不能在商店变现 %o', patch => {
  const held = { ...item, ...patch };
  useItems.setState({ items: [held] });
  const offer = { ...quote(), item: held };
  expect(validSaleQuote(offer)).toBe(false);
  expect(() => sellShopItems([offer])).toThrow();
  expect(useItems.getState().items).toEqual([held]);
  expect(useMisc.getState().localCurrency).toBe(50);
});

it('批量购物后一个商品入库失败，两种货币和先前入库的物品都回滚', () => {
  const add = useItems.getState().addItem;
  vi.spyOn(useItems.getState(), 'addItem').mockImplementation(it => {
    if (it.name === '地图') add(it);
  });
  expect(() => buyShopItems(batch, shopScope())).toThrow();
  expect(useMisc.getState().localCurrency).toBe(50);
  expect(useItems.getState().currency.乐园币).toBe(60);
  expect(useItems.getState().items).toEqual([item]);
  expect(reportFacilityOutcome).not.toHaveBeenCalled();
});

it('出售入账失败时不能丢失物品', () => {
  vi.spyOn(useMisc.getState(), 'adjustLocalCurrency').mockImplementation(() => {});
  expect(() => sellShopItems([quote()])).toThrow();
  expect(useItems.getState().items).toEqual([item]);
  expect(useMisc.getState().localCurrency).toBe(50);
  expect(reportFacilityOutcome).not.toHaveBeenCalled();
});

it('混合币种按各自余额结算，回收报价整叠只入账一次', () => {
  const old = quote();
  buyShopItems(batch, shopScope());
  expect(useMisc.getState().localCurrency).toBe(20);
  expect(useItems.getState().currency.乐园币).toBe(20);
  sellShopItems([old]);
  expect(() => sellShopItems([old])).toThrow();
  expect(useMisc.getState().localCurrency).toBe(28);
  expect(useItems.getState().items.map(it => it.name)).toEqual(['地图', '指南针']);
  expect(reportFacilityOutcome).toHaveBeenCalledTimes(2);
});

it('换档时原进度的商品和报价一起失效', () => {
  const old = quote();
  const current = shopScope();
  cancelBackground();
  expect(() => sellShopItems([old])).toThrow();
  expect(() => buyShopItems(batch, current)).toThrow();
});
