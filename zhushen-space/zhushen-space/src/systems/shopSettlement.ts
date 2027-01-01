import { useItems, generateId, ITEM_CATEGORIES, stackItemGain, type ItemCategory, type InventoryItem, type ShopBuyback } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { exchangeReturn } from './worldExchangeData';
import { shopMinutesLeft } from './shopWindow';
import { recordPanelFact } from './panelHistory';
import { useMisc } from '../store/miscStore';
import { lkItemField, useLocks } from '../store/lockStore';
import { isLoanItem } from './mpExchangeGuard';
import { isBoundScythe } from './molianBinding';
import { itemCreate, receivedItemEvent } from './ledger/itemCore';
import { captureBackground } from './backgroundTasks';
import { onStateCommit, runStateTransaction } from './stateTransaction';
import { reportFacilityOutcome } from './facilityBridge';

export interface ShopItem {
  name: string; category?: string; subType?: string; gradeDesc?: string;
  price?: number; currency?: string; effect?: string; combatStat?: string;
  durability?: string; requirement?: string; affix?: string; origin?: string;
  intro?: string; appearance?: string; score?: string; qty?: number;
}
function normCur(c?: string): '乐园币' | '灵魂钱币' { return (c === '魂币' || c === '灵魂钱币') ? '灵魂钱币' : '乐园币'; }
/** P3：币种三路归一——当地货币（任务世界流通币·此前无任何玩法接口）从这里第一次接进真实买卖。 */
export function curKind(c: string | undefined, localName: string): 'local' | '灵魂钱币' | '乐园币' {
  const s = String(c || '').trim();
  if (localName && (s === localName || /当地货币|本地货币/.test(s))) return 'local';
  return normCur(s);
}

type Price = { price: number; currency: string };
export type SaleQuote = Price & { item: InventoryItem; qty: number; current: () => boolean };

export function shopScope() {
  const active = captureBackground();
  const { localCurrencyName, worldName } = useMisc.getState();
  const home = usePlayer.getState().profile.homeParadise;
  const visit = useWorldRecord.getState().activeId;
  return () => active() && useMisc.getState().worldName === worldName &&
    usePlayer.getState().profile.homeParadise === home && useWorldRecord.getState().activeId === visit &&
    useMisc.getState().localCurrencyName === localCurrencyName;
}

// 兑换实物一单一件。普通物品没有成本凭据，照旧询价；勋章限定品不折现。
export function exchangeResale(item: InventoryItem): Price | null | undefined {
  const paid = item.exchangeCost;
  if (paid === undefined) return undefined;
  if (!paid || typeof paid.purchaseId !== 'string' || !paid.purchaseId.startsWith('world-exchange:') ||
      item.quantity !== 1) return null;
  return exchangeReturn(paid);
}

export function canSellItem(item: InventoryItem) {
  return exchangeResale(item) !== null && !!item.id && !item.locked && !item.equipped && !item.archived && !isLoanItem(item) && !isBoundScythe(item) &&
    Number.isSafeInteger(item.quantity) && item.quantity > 0 &&
    !useLocks.getState().locksWithPrefix(lkItemField(item.id, '')).length;
}

function validUnit(currency?: string) {
  const local = useMisc.getState().localCurrencyName;
  return currency == null || ['乐园币', '魂币', '灵魂钱币'].includes(currency) ||
    !!(local && [local, '当地货币', '本地货币'].includes(currency));
}

// 报价针对同一份背包快照和选定数量。数量改变必须由面板发起新询价。
export function validSaleQuote(quote?: SaleQuote) {
  if (!quote || !quote.current() || !Number.isSafeInteger(quote.price) || quote.price <= 0 ||
      !quote.currency || !validUnit(quote.currency)) return false;
  const item = quote.item;
  const resale = exchangeResale(item);
  if (resale && (quote.qty !== 1 || quote.currency !== resale.currency || quote.price !== resale.price ||
      curKind(quote.currency, useMisc.getState().localCurrencyName) !== resale.currency)) return false;
  return canSellItem(item) && Number.isSafeInteger(quote.qty) && quote.qty > 0 &&
    item.quantity >= quote.qty && useItems.getState().items.find(x => x.id === item.id) === item;
}

function balance(kind: ReturnType<typeof curKind>) {
  return kind === 'local' ? useMisc.getState().localCurrency : useItems.getState().currency[kind];
}

function pay(kind: ReturnType<typeof curKind>, delta: number, reason: string) {
  const expected = balance(kind) + delta;
  if (expected < 0) throw Error(`${kind === 'local' ? useMisc.getState().localCurrencyName : kind}不足`);
  if (!Number.isSafeInteger(expected)) throw Error('金额有误，请重新询价');
  if (kind === 'local') useMisc.getState().adjustLocalCurrency(delta);
  else useItems.getState().adjustCurrency(kind, delta, reason);
  if (balance(kind) !== expected) throw Error('货款未正确入账');
}

function count() {
  return useItems.getState().items.reduce((sum, it) => sum + (it.quantity ?? 1), 0);
}

// 货架按每份标价，结算入口兼容旧版已计算总价的行。两者只在这里换算一次。
export function quoteShopPurchase(product: ShopItem, qty: number): ShopItem {
  const stock = Number(product.qty ?? 1), price = Number(product.price);
  if (!Number.isSafeInteger(qty) || qty < 1 || !Number.isSafeInteger(stock) || qty > stock ||
      !Number.isSafeInteger(price) || price <= 0 || !Number.isSafeInteger(price * qty) || !validUnit(product.currency))
    throw Error('库存、单价或币种有误，请重新补货');
  return { ...product, price: price * qty, qty };
}

export function shopBuybackStatus(entry: ShopBuyback) {
  const m = useMisc.getState();
  const remaining = shopMinutesLeft(entry, m);
  let reason = '';
  if (!useItems.getState().shopBuybacks.includes(entry)) reason = '凭证已更新或已赎回';
  else if (remaining <= 0) reason = '已超过赎回时限';
  else if (entry.local && (entry.world !== m.worldName || entry.visit !== useWorldRecord.getState().activeId ||
      entry.currency !== m.localCurrencyName)) reason = '原世界的当地钱包已关闭';
  else if (!entry.local && !['乐园币', '灵魂钱币'].includes(entry.currency)) reason = '缺少原币种';
  else if (balance(entry.local ? 'local' : normCur(entry.currency)) < entry.price) reason = entry.currency + '不足';
  return { remaining, reason };
}

function ensureCount(expected: number) {
  if (!Number.isSafeInteger(expected) || count() !== expected) throw Error('背包数量核对失败');
}

// 原物快照不走常规同名堆叠，防止丢掉手工词条、宝石、强化和耐久。
// 拆卖后原堆仍在时精确比对；若原编号已被占用，单独分配新编号而不覆盖另一件。
export function redeemShopItem(entry: ShopBuyback) {
  runStateTransaction('系统商店赎回', () => {
    const { reason } = shopBuybackStatus(entry);
    if (reason) throw Error(reason);
    const { item, currency, price } = entry;
    if (!canSellItem(item) || !Number.isSafeInteger(price) || price <= 0) throw Error('物品锁定或凭证无效');
    const before = count();
    pay(entry.local ? 'local' : normCur(currency), -price, '系统商店·赎回 ' + item.name);
    const posted = itemCreate(item.name, item.gradeDesc, item.quantity, { source: 'shop', id: 'shop:restore:' + entry.id });
    if (posted.applied !== 1) throw Error('赎回流水重复或未通过核对');
    useItems.setState(s => {
      const held = s.items.find(x => x.id === item.id);
      const signature = (x: InventoryItem) => JSON.stringify({ ...x, quantity: 0 });
      // 拆卖后剩余的原堆可能已经封箱。赎回只能放回背包，不能占用仓库编号或更改封箱数量。
      const inVault = s.personalVault.some(x => x.id === item.id);
      const merge = held && !inVault && !item.settlementChestId && !item.exchangeCost &&
        canSellItem(held) && signature(held) === signature(item);
      // 售出后的原堆可能又补满。仅回补原编号，溢出单独编号，绝不覆盖其他同名组。
      const reserved = [...s.personalVault, ...s.recentlyDeleted];
      const items = stackItemGain(s.items, inVault ? { ...item, id: undefined } : item,
        rows => generateId([...rows, ...reserved]), row => !!merge && row === held);
      return { items, shopBuybacks: s.shopBuybacks.filter(x => x.id !== entry.id) };
    });
    ensureCount(before + item.quantity);
    if (entry.local) recordPanelFact('系统商店赎回', currency + ' -' + price);
    onStateCommit(() => reportFacilityOutcome({ source: '系统商店',
      summary: '按原价 ' + price + ' ' + currency + ' 赎回「' + item.name + '」×' + item.quantity + '，原物已归还背包',
      granted: [item.name] }));
  });
}

const orders = new WeakMap<ShopItem[], string>();
export function buyShopItems(batch: ShopItem[], current: () => boolean, orderId?: string) {
  tradeShopItems(batch, [], current, orderId);
}

export function sellShopItems(batch: SaleQuote[]) {
  tradeShopItems([], batch, shopScope());
}

// 卖款先入对应币种，再按币种支付。任一环节失败，钱、物、凭证及账本一起撤回。
export function tradeShopItems(batch: ShopItem[], sales: SaleQuote[], current: () => boolean, orderId?: string) {
  if ((!batch.length && !sales.length) || !current()) throw Error('订单已过期，请重新选择');
  const receipt = orderId || orders.get(batch) || globalThis.crypto?.randomUUID?.() ||
    Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  if (receipt.length > 128) throw Error('订单标识过长');
  orders.set(batch, receipt);
  const eventId = 'shop:buy:' + receipt;
  if (useItems.getState().shopOrders.includes(receipt) || receivedItemEvent(eventId)) return false;
  if (new Set(sales.map(q => q.item.id)).size !== sales.length || !sales.every(validSaleQuote))
    throw Error('出售物品重复或已变化，请重新询价');
  const label = batch.length ? (sales.length ? '系统商店买卖' : '系统商店购买') : '系统商店出售';
  const m = useMisc.getState();
  const localName = m.localCurrencyName;
  const visit = useWorldRecord.getState().activeId;
  const localBefore = m.localCurrency;
  runStateTransaction(label, () => {
    const bought: string[] = [], sold: string[] = [];
    const tickets: ShopBuyback[] = [];
    for (const quote of sales) {
      if (!validSaleQuote(quote)) throw Error('报价已失效，请重新询价');
      const { item, qty, price, currency } = quote;
      const before = count();
      const kind = curKind(currency, localName);
      tickets.push({
        id: receipt + ':' + tickets.length, item: structuredClone({ ...item, quantity: qty }),
        price, currency: kind === 'local' ? localName : kind, local: kind === 'local',
        remaining: 60, world: m.worldName, visit, worldTime: m.worldTime, paradiseTime: m.paradiseTime,
      });
      if (item.quantity === qty) useItems.getState().removeItem(item.id);
      else useItems.getState().consumeItem(item.id, qty);
      ensureCount(before - qty);
      const left = useItems.getState().items.find(x => x.id === item.id);
      if ((left?.quantity ?? 0) !== item.quantity - qty || left?.quantity === 0) throw Error('物品未正确转出');
      pay(kind, price, '系统商店·出售 ' + item.name + ' ×' + qty);
      sold.push('「' + item.name + '」×' + qty);
    }
    for (const it of batch) {
      const price = Number(it.price);
      const qty = Number(it.qty ?? 1);
      if (!it.name?.trim() || !Number.isSafeInteger(price) || price <= 0 ||
          !Number.isSafeInteger(qty) || qty < 1 || !validUnit(it.currency)) {
        throw Error('商品价格、币种或数量有误，请重新补货');
      }
      pay(curKind(it.currency, localName), -price, '系统商店·购买 ' + it.name + ' ×' + qty);
      const before = count();
      const cat = ITEM_CATEGORIES.includes(it.category as ItemCategory) ? it.category as ItemCategory : '特殊物品';
      useItems.getState().addItem({
        name: it.name, category: cat, gradeDesc: it.gradeDesc ?? '', effect: it.effect ?? '', quantity: qty,
        equipped: false, tags: [], subType: it.subType, combatStat: it.combatStat, durability: it.durability,
        requirement: it.requirement, affix: it.affix, origin: it.origin ?? '系统商店', intro: it.intro,
        appearance: it.appearance, score: it.score, acquisition: '系统商店购买',
      }, 'shop', bought.length === 0 ? eventId : undefined);
      if (!Number.isSafeInteger(before + qty) || count() !== before + qty) throw Error('商品入库失败');
      bought.push(it.name);
    }
    if (!current()) throw Error('当前进度已变化，请重新选择');
    const localDelta = useMisc.getState().localCurrency - localBefore;
    if (localDelta) recordPanelFact(label, localName + (localDelta > 0 ? ' +' : ' ') + localDelta);
    useItems.setState(s => ({
      shopOrders: [...s.shopOrders.slice(-499), receipt],
      shopBuybacks: [...tickets, ...s.shopBuybacks.filter(entry => shopMinutesLeft(entry, m) > 0)],
    }));
    const text = [
      sold.length && '出售 ' + sold.slice(0, 6).join('、'),
      bought.length && '购入 ' + batch.slice(0, 6).map(it => '「' + it.name + '」×' + (it.qty ?? 1)).join('、'),
      localDelta && localName + '净变动 ' + localDelta,
    ].filter(Boolean).join('，');
    onStateCommit(() => reportFacilityOutcome({ source: '系统商店', summary: text + '，钱货都已结清', granted: bought }));
  });
  return true;
}
