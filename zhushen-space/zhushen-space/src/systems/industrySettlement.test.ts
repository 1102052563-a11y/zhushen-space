import { beforeEach, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useShop, type ShopEntity, type ShopGood } from '../store/shopStore';
import { purchaseGoods, enhanceAtSmithy, collectIndustryRevenue, payAdmission, smithPrice } from './industrySettlement';
import { panelGuard } from './panelGuard';

const bag = useItems.getState;
const report = vi.fn();
const sword: InventoryItem = { id: 'I_B1_1', name: '长剑', category: '武器', effect: '锋利', quantity: 1, equipped: false,
  tags: [], gradeDesc: '蓝色', score: '20', addedAt: 1 };
const smith: ShopEntity = { id: 'shop1', name: '星火', createdAt: 0, currency: '乐园币', type: 'smithy',
  smith: { boss: { id: 'a', name: '铁匠', gender: '', persona: '', costMul: 1, rateAdd: 1, displayLie: 0, critJump: 0 } } };
const good: ShopGood = { id: 'a', name: '晶石', category: '材料', price: 200, stock: 1 };
const store: ShopEntity = { ...smith, id: 'shop2', type: 'store', goods: [good] };
beforeEach(() => {
  report.mockReset();
  useItems.setState({ items: [sword], panelEvents: [], currency: { 乐园币: 1000000, 灵魂钱币: 50, 技能点: 0, 黄金技能点: 0 } });
  useShop.setState({ shops: [smith, store], earnings: {} });
});

it('铁匠铺强化以实际等级和价格入账，拒绝同一件旧装备再次提交', () => {
  const price = smithPrice(smith.smith!, sword);
  expect(enhanceAtSmithy(smith, sword, 0, report).toLevel).toBe(1);
  expect(() => enhanceAtSmithy(smith, sword, 0, report)).toThrow();
  expect(bag().items[0].enhanceLevel).toBe(1);
  expect(bag().currency.乐园币).toBe(1000000 - price);
  expect(bag().panelEvents).toMatchObject([{ source: '铁匠铺强化', coins: [{ delta: -price }], items: [{ from: 0, to: 1 }] }]);
  const next = { 背包: { I_B1_1: { 名称: '长剑', 评分: '26' } }, 主角: { 乐园币: 1000000 - 2 * price } };
  expect(panelGuard(bag().panelEvents).stripMvu({ 背包: { I_B1_1: { 名称: '长剑', 评分: '23' } }, 主角: { 乐园币: 1000000 - price } }, next)).toHaveLength(2);
  expect(next.背包.I_B1_1.评分).toBe('23');
  expect(next.主角.乐园币).toBe(bag().currency.乐园币);
  expect(report).not.toHaveBeenCalled();
});

it('魂币铁匠铺使用折算报价，堆叠只强化一件且保留本次新跨的词缀档', () => {
  const soulShop = { ...smith, currency: '魂币' };
  const stack = { ...sword, quantity: 2, enhanceLevel: 2, score: undefined };
  useItems.setState({items:[stack]});
  useShop.setState({shops:[soulShop]});
  const price = smithPrice(smith.smith!, stack, '魂币');
  expect(price).toBe(Math.ceil(smithPrice(smith.smith!, stack) / 150000));
  expect(price).toBe(1);
  expect(enhanceAtSmithy(soulShop, stack, 0, report).toLevel).toBe(3);
  expect(bag().currency).toMatchObject({ 灵魂钱币: 49, 乐园币: 1000000 });
  expect(bag().items.find(i => i.id === stack.id)).toMatchObject({quantity:1, enhanceLevel:3, maxEnhanceLevel:3, affixLevel:2, score:'59'});
  expect(bag().items.find(i => i.id !== stack.id)).toMatchObject({quantity:1, enhanceLevel:2});
});

it('铁匠铺禁止加工借来的物品', () => {
  const loan = { ...sword, id: 'a__mp_loan_1' };
  useItems.setState({items:[loan]});
  expect(()=>enhanceAtSmithy(smith,loan,0,report)).toThrow();
  expect(bag().currency.乐园币).toBe(1000000);
});

it('装备写入失败时回滚扣款和收据，不发送云端营收通知', () => {
  const remote = { ...smith, remote: true, marketId: 'remote' };
  useShop.setState({ shops: [remote] });
  const stop = useItems.subscribe(s => { if (s.items[0]?.enhanceLevel) { stop(); throw Error('写入异常'); } });
  try { expect(() => enhanceAtSmithy(remote, sword, 0, report)).toThrow(); } finally { stop(); }
  expect(bag().items[0]).toBe(sword);
  expect(bag().currency.乐园币).toBe(1000000);
  expect(bag().panelEvents).toEqual([]);
  expect(report).not.toHaveBeenCalled();
});

it('产业商店库存与营收随本地事务一起回滚，已售罄的旧详情无法再次购买', () => {
  const stop = useShop.subscribe(s => { if (s.earnings[store.id]) { stop(); throw Error('营收失败'); } });
  try { expect(() => purchaseGoods(store, good, undefined, report)).toThrow(); } finally { stop(); }
  expect(useShop.getState().shops[1]).toBe(store);
  expect(bag().currency.乐园币).toBe(1000000);
  expect(bag().panelEvents).toEqual([]);
  purchaseGoods(store, good, undefined, report);
  expect(() => purchaseGoods(store, good, undefined, report)).toThrow();
  expect(bag().items).toHaveLength(2);
  expect(bag().currency.乐园币).toBe(999800);
  const live = useShop.getState().shops[1];
  expect(live.goods![0].stock).toBe(0);
  collectIndustryRevenue(live);
  collectIndustryRevenue(live);
  expect(bag().currency.乐园币).toBe(1000000);
  expect(bag().panelEvents.map(e => e.source)).toEqual(['产业购买', '产业营收']);
});

it('随从未建档退款，门票按实际魂币扣款登记', () => {
  const npc = { ...good, kind: 'npc' as const };
  const market = { ...store, goods: [npc] };
  const hall: ShopEntity = { ...smith, type: 'brothel', remote: true, marketId: 'm', entryFee: 7, currency: '魂币' };
  useShop.setState({ shops: [market, hall] });
  expect(() => purchaseGoods(market, npc, () => {}, report)).toThrow();
  expect(bag().currency.乐园币).toBe(1000000);
  payAdmission(hall, report);
  expect(bag().currency.灵魂钱币).toBe(43);
  expect(bag().panelEvents).toMatchObject([{ source: '产业门票', coins: [{ name: '灵魂钱币', delta: -7 }] }]);
  expect(report).toHaveBeenCalledWith('m', 7, '灵魂钱币');
});
