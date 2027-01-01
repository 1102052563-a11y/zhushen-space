import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useLocks, lkItemField } from '../store/lockStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { usePlayer } from '../store/playerStore';
import { cancelBackground } from './backgroundTasks';
import { moveStorage } from './personalVault';
import { shopScope, shopBuybackStatus, tradeShopItems, quoteShopPurchase, redeemShopItem, validSaleQuote, sellShopItems } from './shopSettlement';
import { itemCoreReset, seedItemsIfEmpty, reconcileItems } from './ledger/itemCore';
import { walletReset, seedWalletIfEmpty, reconcileWallet } from './ledger/walletCore';
import { runStateTransaction } from './stateTransaction';
import { snapshotImages, hydrateImages, isSnapshotImageKey, liveEntityImageKeys, captureTurnImages } from './imageSync';
import * as imageDb from './imageDb';

const bag = useItems.getState;
const misc = useMisc.getState;
const metal: InventoryItem = { id: 'I_B1_01', name: '灰铁', gradeDesc: '白色', quantity: 20,
  tags: [], category: '材料', equipped: false, effect: '冶金', addedAt: 1 };
const sword: InventoryItem = { ...metal, id: 'I_B1_02', category: '武器', quantity: 1, name: '长刀',
  enhanceLevel: 10, maxEnhanceLevel: 12, killCount: '56', durability: '6/12', affix: '碎甲', sockets: 1,
  gems: [{ name:'海石', statText:'体质+1' } as NonNullable<InventoryItem['gems']>[number]], numeric: { rank: 8 } };
const stock = { name: '药粉', price: 11, currency:'乐园币', qty: 8, category: '消耗品', gradeDesc: '白色' };
const price = (item = metal, qty = 5, currency = '乐园币', n = 50) => ({ item, qty, currency, price: n, current:shopScope() });
const latest = () => bag().shopBuybacks[0];
const coin = () => bag().currency.乐园币;
const left = () => shopBuybackStatus(latest()).remaining;
const sell = () => sellShopItems([price()]);
const snap = () => JSON.stringify([bag().items, bag().shopBuybacks, bag().currency, misc().localCurrency, bag().shopOrders, bag().panelEvents]);
const reset = [useItems, useMisc, useLocks, useWorldRecord, usePlayer].map(s => {
  const start = s.getState();
  return () => s.setState(start as never, true);
});
beforeEach(() => {
  useMisc.setState({ worldName:'渡口', worldTime:'第六日 08:05', paradiseTime:'轮回乐园适应期 第六日 08:05',
    turnCount:9, localCurrencyName:'铁币', localCurrency: 50 });
  useItems.setState({ items:[metal, sword], currency:{ ...bag().currency, 乐园币:30, 灵魂钱币:4 }, shopBuybacks:[], panelEvents:[], shopOrders:[] });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
});
afterEach(() => { vi.restoreAllMocks(); reset.forEach(f => f()); itemCoreReset(); walletReset(); });

it('20 卖 5，卖款抵同单购买 6 份，三种货币单独清算，重复回调只过账一次', () => {
  const buy = [quoteShopPurchase(stock, 6), { name:'灯油', price:10, currency:'铁币' }, { name:'玉片', price:2, currency:'魂币' }];
  const sales = [price()];
  expect(tradeShopItems(buy, sales, shopScope(), 'A1')).toBe(true);
  expect(coin()).toBe(14);
  expect(misc().localCurrency).toBe(40);
  expect(bag().currency.灵魂钱币).toBe(2);
  expect(bag().items.map(i => i.quantity)).toEqual([15,1,6,1,1]);
  expect(latest()).toMatchObject({ price:50, currency:'乐园币', item:{ id:metal.id, quantity:5 } });
  expect(bag().panelEvents).toHaveLength(1);
  const saved = snap();
  expect(tradeShopItems(buy, sales, shopScope(), 'A1')).toBe(false);
  expect(snap()).toBe(saved);
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
  expect(() => redeemShopItem(latest())).toThrow(/不足/);
  expect(snap()).toBe(saved);
});

it('拆卖后原价赎回复原同一堆；同名、不同编号的物件不受影响', () => {
  const other = { ...metal, id: 'I_B1_03', quantity:1 };
  useItems.setState({ items: [other, metal, sword] });
  sell();
  const ticket = latest();
  expect(bag().items.map(i => i.quantity)).toEqual([1,15,1]);
  redeemShopItem(ticket);
  expect(() => redeemShopItem(ticket)).toThrow();
  expect(bag().items).toEqual([other, metal, sword]);
  expect(coin()).toBe(30);
  expect(bag().shopBuybacks).toEqual([]);
  expect(bag().panelEvents.map(x => x.source)).toEqual(['系统商店出售','系统商店赎回']);
});

it('拆售后余货封存、存读档再赎回，保留两张图片和独立编号', async () => {
  useMisc.setState({worldName:'轮回乐园'});
  const shown = {...metal,image:'data:image/webp;base64,BB'};
  useItems.setState({items:[shown,sword]});
  sellShopItems([price(shown)]);
  moveStorage([bag().items[0]],'vault');
  const {partialize,merge}=useItems.persist.getOptions();
  const snapshot=JSON.parse(JSON.stringify(partialize!(bag())));
  const images=snapshotImages();
  const vaultKey='item:'+metal.id, ticketKey='item:buyback:'+latest().id;
  expect(images[vaultKey]).toBe(shown.image);
  expect(images[ticketKey]).toBe(shown.image);
  expect(liveEntityImageKeys().has(vaultKey)).toBe(true);
  expect(snapshot.personalVault[0].image).toBeUndefined();
  bag().clearAll();
  expect(bag().personalVault).toEqual([]);
  expect(bag().shopBuybacks).toEqual([]);
  useItems.setState(merge!(snapshot,bag()));
  vi.spyOn(imageDb,'getAllImg').mockResolvedValue(images);
  vi.spyOn(imageDb,'putImg').mockResolvedValue(undefined);
  vi.spyOn(imageDb,'delImg').mockResolvedValue(undefined);
  await hydrateImages();
  expect(bag().personalVault[0].image).toBe(shown.image);
  const restore=captureTurnImages({'drpg-items':'{}'},false);
  useItems.setState(merge!(snapshot,bag()));
  await restore();
  const sealed=bag().personalVault[0];
  expect(sealed.image).toBe(shown.image);
  expect(sealed).toMatchObject({id:metal.id,quantity:15});
  expect(validSaleQuote(price(sealed))).toBe(false);
  redeemShopItem(latest());
  expect(bag().personalVault[0]).toBe(sealed);
  const returned=bag().items.find(i=>i.name===metal.name)!;
  expect(returned.quantity).toBe(5);
  expect(returned.image).toBe(shown.image);
  expect(returned.id).not.toBe(metal.id);
  expect(coin()).toBe(30);
  moveStorage([sealed],'carry');
  expect(new Set(bag().items.map(i=>i.id)).size).toBe(3);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('职业传承绑定武器即使旧档缺少普通锁也不可出售', () => {
  const bound:InventoryItem={...sword,molianBinding:'relic',locked:false};
  useItems.setState({items:[metal,bound]});
  const quote=price(bound,1);
  expect(validSaleQuote(quote)).toBe(false);
  expect(()=>sellShopItems([quote])).toThrow();
  expect(bag().items[1]).toBe(bound);
  expect(bag().shopBuybacks).toEqual([]);
  expect(coin()).toBe(30);
});

it('整件装备跨读档保持原编号、耐久、强化、工艺与宝石，可赎回一次', () => {
  sellShopItems([price(sword,1,'铁币',100)]);
  const ticket = latest();
  const json = JSON.parse(JSON.stringify(bag()));
  const merge = useItems.persist.getOptions().merge!;
  bag().clearAll();
  expect(bag().shopBuybacks).toEqual([]);
  useItems.setState(merge(json,bag()));
  expect(() => redeemShopItem(ticket)).toThrow();
  redeemShopItem(latest());
  expect(bag().items).toEqual([metal,sword]);
  expect(misc().localCurrency).toBe(50);
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(merge({}, { ...bag(), shopBuybacks:[ticket] }).shopBuybacks).toEqual([]);
});

it('已被另一件物品占用的原编号不能覆盖，变更后不能把旧货塞进新堆', () => {
  sellShopItems([price(sword,1)]);
  const held = { ...sword, name: '同号旧装备', affix:'闪电' };
  useItems.setState({items:[metal,held]});
  redeemShopItem(latest());
  expect(bag().items[1]).toBe(held);
  expect(bag().items[2]).toEqual({ ...sword, id:expect.not.stringMatching(/^I_B1_02$/) });
});

it('自定义插图随赎回凭证单独保存，读档和回退后归还原物，不在本地文字存储中重复存图', async () => {
  const shown = { ...sword, image:'data:image/webp;base64,AA' };
  useItems.setState({ items:[metal,shown] });
  sellShopItems([price(shown,1)]);
  const key = 'item:buyback:' + latest().id;
  const saved = snapshotImages();
  expect(saved[key]).toBe(shown.image);
  expect(isSnapshotImageKey(key)).toBe(true);
  const { partialize, merge } = useItems.persist.getOptions();
  const raw = JSON.parse(JSON.stringify(partialize!(bag())));
  expect(raw.shopBuybacks[0].item.image).toBeUndefined();
  useItems.setState(merge!(raw,bag()));
  expect(liveEntityImageKeys().has(key)).toBe(true);
  vi.spyOn(imageDb,'getAllImg').mockResolvedValue(saved);
  vi.spyOn(imageDb,'putImg').mockResolvedValue(undefined);
  vi.spyOn(imageDb,'delImg').mockResolvedValue(undefined);
  await hydrateImages();
  expect(latest().item.image).toBe(shown.image);
  const restore = captureTurnImages({ 'drpg-items':'{}' },false);
  useItems.setState(merge!(raw,bag()));
  await restore();
  redeemShopItem(latest());
  expect(snapshotImages()['item:' + sword.id]).toBe(shown.image);
  expect(liveEntityImageKeys().has(key)).toBe(false);
});

it.each([0,-1,1.5,21,NaN,Infinity])('非法或超出库存数量 %s 禁止买卖', n => {
  expect(() => quoteShopPurchase(stock,n)).toThrow();
  expect(validSaleQuote(price(metal,n))).toBe(false);
});

it.each(['伪币','其他世界的铁币','当地货币券'])('未认识的币种不能误扣乐园币 %s', unknown => {
  const before=snap();
  expect(() => quoteShopPurchase({ ...stock, currency:unknown }, 1)).toThrow();
  expect(() => tradeShopItems([{...stock,currency:unknown}], [price()], shopScope())).toThrow();
  expect(validSaleQuote(price(metal,1,unknown))).toBe(false);
  expect(snap()).toBe(before);
});

it('同单任一币种凑不齐、物品掉包、重复卖同一项、入库中断都原子回滚', () => {
  const before = snap(), sales=[price()], purchases=[quoteShopPurchase(stock,1)];
  expect(() => tradeShopItems([...purchases,{name:'贵重',price:100,currency:'魂币'}],sales,shopScope())).toThrow();
  expect(() => tradeShopItems(purchases,[...sales,...sales],shopScope())).toThrow();
  expect(() => tradeShopItems(purchases,[price({...metal})],shopScope())).toThrow();
  expect(() => runStateTransaction('故障模拟', () => {
    tradeShopItems(purchases,sales,shopScope());
    throw Error('中断');
  })).toThrow(/中断/);
  expect(snap()).toBe(before);
  tradeShopItems(purchases, sales, shopScope());
  expect(coin()).toBe(69);
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
});

it('数量、锁定字段、角色归属、来访记录或进度改变，旧报价均作废', () => {
  const q = price();
  useLocks.getState().lock(lkItemField(metal.id, 'effect'));
  expect(validSaleQuote(q)).toBe(false);
  useLocks.getState().clearLocks();
  bag().updateItem(metal.id, { quantity: 21 });
  expect(validSaleQuote(q)).toBe(false);
  useItems.setState({ items:[metal,sword] });
  useWorldRecord.setState({activeId:'v2'});
  expect(validSaleQuote(q)).toBe(false);
  const next = price();
  usePlayer.getState().setProfile({homeParadise:'自定义七号'});
  expect(validSaleQuote(next)).toBe(false);
  const another = price();
  cancelBackground();
  expect(validSaleQuote(another)).toBe(false);
});

it.each([
  ['第六日 23:45','第七日 00:44','第七日 00:45'],
  ['轮回乐园适应期 第六日 08:05','轮回乐园适应期 第六日 09:04','轮回乐园适应期 第六日 09:05'],
  ['2024年02月29日 23:15','2024年03月01日 00:14','2024年03月01日 00:15'],
  ['2025-12-31 23:45','2026-01-01 00:44','2026-01-01 00:45'],
  ['23:45','00:44','00:45'],
])('赎回按游戏钟 %s 计算，当第60分钟届满不可赎回', (at, plus59, plus60) => {
  useMisc.setState({worldTime:at,paradiseTime:at});
  sell();
  const old = latest();
  misc().setTime({worldTime:plus59, paradiseTime:plus59});
  expect(left()).toBe(1);
  misc().setTime({worldTime:plus60, paradiseTime:plus60});
  expect(bag().shopBuybacks).toHaveLength(0);
  expect(() => redeemShopItem(old)).toThrow();
});

it('从任务回归、进入另一年份的任务世界，计时不重置，旧本地钱包关闭', () => {
  sellShopItems([price(),price(sword,1,'铁币')]);
  misc().setTime({ worldTime:'第六日 08:25' });
  expect(left()).toBe(40);
  misc().setTime({ worldName:'轮回乐园', worldTime:misc().paradiseTime });
  expect(bag().shopBuybacks).toHaveLength(1);
  expect(left()).toBe(40);
  misc().setTime({ worldName:'西方', worldTime:'1949年11月12日 05:05' }, true);
  expect(left()).toBe(40);
  misc().setTime({ worldTime:'1949年11月12日 05:40' });
  expect(left()).toBe(5);
  redeemShopItem(latest());
  expect(coin()).toBe(30);
});

it('世界钟和乐园钟分步更新同一段时间不重复扣时，子地点更名仍计时', () => {
  sell();
  misc().setTime({ worldName:'渡口·港务局', worldTime:'第六日 08:45' });
  expect(left()).toBe(20);
  misc().setTime({ paradiseTime:'轮回乐园适应期 第六日 08:45' });
  expect(left()).toBe(20);
  misc().setTime({ worldName:'渡口·码头', worldTime:'第六日 09:05' });
  expect(bag().shopBuybacks).toHaveLength(0);
});

it('入场无世界时间时不沿用旧世界时钟，后续跨午夜跳过整小时也会到期', () => {
  sell();
  misc().setTime({worldName:'第二世界'},true);
  misc().setTime({worldTime:'22:51'});
  expect(left()).toBe(60);
  misc().setTime({worldTime:'00:01'});
  expect(bag().shopBuybacks).toHaveLength(0);
});

it('回购后外部存储中断，原凭证、币款及背包仍在，重试恢复原物', () => {
  sell();
  const ticket = latest(), before=snap();
  expect(() => runStateTransaction('中断', () => {
    redeemShopItem(ticket);
    throw Error('中断');
  })).toThrow();
  expect(snap()).toBe(before);
  redeemShopItem(ticket);
  expect(coin()).toBe(30);
  expect(bag().items).toEqual([metal,sword]);
});
