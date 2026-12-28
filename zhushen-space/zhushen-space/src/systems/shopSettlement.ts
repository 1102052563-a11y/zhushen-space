import { useItems, ITEM_CATEGORIES, type ItemCategory, type InventoryItem } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { lkItemField, useLocks } from '../store/lockStore';
import { isLoanItem } from './mpExchangeGuard';
import { receivedItemEvent } from './ledger/itemCore';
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
  return () => active() && useMisc.getState().worldName === worldName &&
    useMisc.getState().localCurrencyName === localCurrencyName;
}

// 商店回收按整叠报价。堆叠、强化、物品替换等操作都会产生新的背包对象。
export function validSaleQuote(quote?: SaleQuote) {
  if (!quote || !quote.current() || !Number.isSafeInteger(quote.price) || quote.price <= 0) return false;
  const item = quote.item;
  return !item.locked && !item.equipped && !item.archived && !isLoanItem(item) &&
    !useLocks.getState().locksWithPrefix(lkItemField(item.id, '')).length &&
    Number.isSafeInteger(quote.qty) && quote.qty > 0 &&
    item.quantity === quote.qty && useItems.getState().items.find(x => x.id === item.id) === item;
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

// 面板每次确认产生独立订单。同一订单回调复用身份，重新补货或重新选购会生成新订单。
const orders = new WeakMap<ShopItem[], string>();
export function buyShopItems(batch: ShopItem[], current: () => boolean, orderId?: string) {
  if (!batch.length || !current()) throw Error('商品已过期，请重新补货');
  const localName = useMisc.getState().localCurrencyName;
  const receipt = orderId || orders.get(batch) || globalThis.crypto?.randomUUID?.() ||
    Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  if (receipt.length > 128) throw Error('订单标识过长');
  orders.set(batch, receipt);
  const eventId = 'shop:buy:' + receipt;
  if (useItems.getState().shopOrders.includes(receipt) || receivedItemEvent(eventId)) return;
  runStateTransaction('系统商店购买', () => {
    let need当地 = 0;
    const bought: string[] = [];
    for (const it of batch) {
      const price = Number(it.price);
      const qty = Number(it.qty ?? 1);
      if (!it.name?.trim() || !Number.isSafeInteger(price) || price < 0 || !Number.isSafeInteger(qty) || qty < 1) {
        throw Error('商品价格或数量有误，请重新补货');
      }
      const kind = curKind(it.currency, localName);
      if (kind === 'local') need当地 += price;
      pay(kind, -price, `系统商店·购买 ${it.name}`);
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
    useItems.setState(s => ({ shopOrders: [...s.shopOrders.slice(-499), receipt] }));
    onStateCommit(() => reportFacilityOutcome({
      source: '系统商店',
      summary: `主角在系统商店购入 ${bought.slice(0, 6).map((x) => `「${x}」`).join('、')}${bought.length > 6 ? ' 等' : ''}${need当地 > 0 ? `（其中部分以${localName || '当地货币'}支付 ${need当地}）` : ''}，已入背包`,
      granted: bought,
    }));
  });
}

export function sellShopItems(batch: SaleQuote[]) {
  if (!batch.length || !batch.every(validSaleQuote)) throw Error('物品或数量已变化，请重新询价');
  const localName = useMisc.getState().localCurrencyName;
  runStateTransaction('系统商店出售', () => {
    const sold: string[] = [];
    for (const quote of batch) {
      const { item, price, currency } = quote;
      if (!validSaleQuote(quote)) throw Error('报价已失效，请重新询价');
      const before = count();
      useItems.getState().removeItem(item.id);
      if (count() !== before - quote.qty || useItems.getState().items.some(x => x.id === item.id)) throw Error('物品未正确转出');
      pay(curKind(currency, localName), price, `系统商店·出售 ${item.name}`);
      sold.push(item.name);
    }
    onStateCommit(() => reportFacilityOutcome({
      source: '系统商店',
      summary: `主角把 ${sold.slice(0, 6).map((x) => `「${x}」`).join('、')}${sold.length > 6 ? ' 等' : ''}卖给了系统回收（货款已入账）`,
      guard: '这些物品已离开背包、归系统所有，勿在正文当作仍持有',
    }));
  });
}
