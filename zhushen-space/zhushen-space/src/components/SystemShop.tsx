import { PanelMark } from './PanelChrome';
import { ForgeEmpty } from './ForgeKit';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useItems, gradeNameClass, gradeBadgeClass, type InventoryItem, type ShopBuyback } from '../store/itemStore';
import { useLocks } from '../store/lockStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { realmIdentity } from '../systems/realmIdentity';
import { canSellItem, curKind, exchangeResale, quoteShopPurchase, tradeShopItems, redeemShopItem, shopBuybackStatus,
  shopScope, validSaleQuote, type SaleQuote, type ShopItem } from '../systems/shopSettlement';
import { ExchangeArchive } from './WorldExchange';
import './SystemShop.css';
export type { ShopItem } from '../systems/shopSettlement';

const tabs = { buy: '购买', sell: '回收', redeem: '赎回', exchange: '世界兑换' };
type Tab = keyof typeof tabs;
type Picked = { item: InventoryItem; qty: number; quote?: SaleQuote };

function Quantity({ name, max, qty, setQty }: {
  name: string; max: number; qty: number; setQty: (n: number) => void;
}) {
  const [empty, setEmpty] = useState(false);
  function choose(n: number) {
    setEmpty(false);
    setQty(Math.max(1, Math.min(n, max)));
  }
  return <div className="market-qty">
    <button aria-label={'减少' + name + '数量'} disabled={qty <= 1} onClick={() => choose(qty - 1)}>−</button>
    <input aria-label={name + '数量'} type="number" inputMode="numeric" min={1} max={max} value={empty ? '' : qty}
      onFocus={e => e.currentTarget.select()} onBlur={() => setEmpty(false)}
      onChange={e => {
        if (!e.target.value) setEmpty(true);
        else if (Number.isSafeInteger(Number(e.target.value))) choose(Number(e.target.value));
      }} />
    <button aria-label={'增加' + name + '数量'} disabled={qty >= max} onClick={() => choose(qty + 1)}>＋</button>
    <button onClick={() => choose(Math.floor(max / 2))}>一半</button>
    <button onClick={() => choose(max)}>全部</button>
  </div>;
}

function ItemTitle({ item, qty }: { item: ShopItem; qty: number }) {
  return <span className="market-goods">
    <span className="market-name">
      <strong className={gradeNameClass(item.gradeDesc ?? '')}>{item.name}</strong>
      {item.gradeDesc && <span className={gradeBadgeClass(item.gradeDesc)}>{item.gradeDesc}</span>}
    </span>
    <small>{[item.category, item.subType].filter(Boolean).join(' · ')}　×{qty}</small>
  </span>;
}

export default function SystemShop({ onGenShop, onQuoteSell, onClose }: {
  onGenShop: () => Promise<ShopItem[]>;
  onQuoteSell: (items: { id: string; name: string; gradeDesc: string; category: string; effect?: string; qty: number }[]) => Promise<Record<string, { price: number; currency: string }>>;
  onClose: () => void;
}) {
  const items = useItems(s => s.items);
  const currency = useItems(s => s.currency);
  const receipts = useItems(s => s.shopBuybacks);
  const localName = useMisc(s => s.localCurrencyName);
  const localBal = useMisc(s => s.localCurrency);
  useLocks(s => s.locks);
  useMisc(s => s.worldTime);
  useMisc(s => s.paradiseTime);
  const realm = realmIdentity(usePlayer(s => s.profile.homeParadise));
  const [tab, setTab] = useState<Tab>(() => receipts.some(r => shopBuybackStatus(r).remaining > 0)
    ? 'redeem' : useWorldRecord.getState().exchanges?.some(s => s.slots.some(x => !x.redeemed)) ? 'exchange' : 'buy');
  const [stock, setStock] = useState<{ shop: ShopItem[]; current: () => boolean }>({ shop: [], current: () => false });
  const [buy, setBuy] = useState(new Map<number, number>());
  const [sell, setSell] = useState(new Map<string, Picked>());
  const [loading, setLoading] = useState(false);
  const [restockError, setRestockError] = useState('');
  const [quoting, setQuoting] = useState(false);
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const started = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<ShopBuyback | null>(null);

  function flash(t: string) {
    clearTimeout(timer.current);
    setToast(t);
    timer.current = setTimeout(() => setToast(''), 4600);
  }
  const shop = stock.shop;
  const stale = shop.length > 0 && !stock.current();
  const sellable = items.filter(canSellItem);
  const quotes = [...sell.values()].flatMap(s => s.quote && s.quote.qty === s.qty && validSaleQuote(s.quote) ? [s.quote] : []);
  const needsQuote = sell.size !== quotes.length;
  const order: ShopItem[] = [];
  let error = '';
  try {
    for (const [idx, qty] of buy) order.push(quoteShopPurchase(shop[idx], qty));
  } catch { error = '库存或单价已变化，请重新选择'; }
  if ([...sell.values()].some(s => !sellable.includes(s.item))) error = '物品已变化，请清空重选';
  if (buy.size && !stock.current()) error = '货架已失效，请清空并补货';
  const unit = (cur?: string) => {
    const kind = curKind(cur, localName);
    return kind === 'local' ? localName : kind;
  };
  const totals = new Map<string, { buy: number; sell: number; balance: number }>();
  function total(line: ShopItem | SaleQuote, side: 'buy' | 'sell') {
    const key = unit(line.currency), kind = curKind(line.currency, localName);
    const entry = totals.get(key) ?? { buy: 0, sell: 0, balance: kind === 'local' ? localBal : currency[kind] };
    entry[side] += Number(line.price);
    totals.set(key, entry);
  }
  order.forEach(it => total(it, 'buy'));
  quotes.forEach(q => total(q, 'sell'));
  const short = [...totals.values()].some(n => n.buy > n.sell + n.balance);
  const tickets = receipts.map(entry => ({ entry, ...shopBuybackStatus(entry) })).filter(x => x.remaining > 0);

  const refreshShop = useCallback(async () => {
    if (buy.size || loading) return;
    const current = shopScope();
    setLoading(true);
    setRestockError('');
    try {
      const batch = await onGenShop();
      if (!current()) { setRestockError('进度已更新，请重新补货。'); return; }
      const goods = batch.filter(it => {
        try { quoteShopPurchase(it, 1); return true; } catch { return false; }
      });
      if (goods.length) setStock({ shop: goods, current });
      else setRestockError('没有收到有效商品，请检查频道接口或重新补货。');
    } catch { setRestockError('补货失败，请重试。'); }
    finally { setLoading(false); }
  }, [buy.size, loading, onGenShop]);
  useEffect(() => {
    if (tab === 'buy' && !started.current) { started.current = true; void refreshShop(); }
  }, [tab, refreshShop]); // 只在第一次进入购买页请求，赎回和兑换无需补货
  useEffect(() => () => clearTimeout(timer.current), []);
  function pickBuy(id: number, qty: number) {
    const next = new Map(buy);
    if (qty) next.set(id, qty); else next.delete(id);
    setBuy(next);
  }
  function pickSell(item: InventoryItem, qty: number) {
    const next = new Map(sell);
    const price = exchangeResale(item);
    if (qty) next.set(item.id, { item, qty, quote: price ? { ...price, item, qty, current:shopScope() } : undefined });
    else next.delete(item.id);
    setSell(next);
  }
  function clear() { setBuy(new Map()); setSell(new Map()); }
  async function doQuote() {
    const current = shopScope();
    const picked = [...sell.values()].filter(row => !row.quote || !validSaleQuote(row.quote));
    if (!picked.length || quoting || error) return;
    const inputs = picked.filter(({ item }) => item.exchangeCost === undefined).map(({ item, qty }) => ({
      id: item.id, name: item.name, gradeDesc: item.gradeDesc, category: item.category, effect: item.effect, qty,
    }));
    setQuoting(true);
    try {
      const prices = inputs.length ? await onQuoteSell(inputs) : {};
      if (!current()) { flash('进度已变化，请重新选择'); return; }
      const replies = picked.map(({ item, qty }) => ({
        ...(item.exchangeCost === undefined ? prices[item.id] : exchangeResale(item) ?? { price:0, currency:'' }), item, qty, current,
      }));
      setSell(now => {
        const next = new Map(now);
        replies.forEach((q, i) => {
          if (now.get(q.item.id) === picked[i] && validSaleQuote(q)) next.set(q.item.id, { ...picked[i], quote: q });
        });
        return next;
      });
      if (!replies.every(validSaleQuote)) flash('部分物品未获有效报价，请重新询价');
    } catch { flash('估价失败，请重试'); }
    finally { setQuoting(false); }
  }
  function submit() {
    if (error || needsQuote || quoting || short || !(buy.size + sell.size)) return;
    try {
      if (!tradeShopItems(order, quotes, order.length ? stock.current : shopScope())) return;
      if (buy.size) setStock({ ...stock, shop: shop.flatMap((it, idx) => {
        const left = Number(it.qty ?? 1) - (buy.get(idx) ?? 0);
        return left ? [{ ...it, qty: left }] : [];
      }) });
      clear();
      const summary = [buy.size && '买入 ' + buy.size + ' 种', sell.size && '卖出 ' + sell.size + ' 种'].filter(Boolean).join('，');
      flash(summary + (sell.size ? '。可在赎回页原价取回' : '，已入背包'));
    } catch (e) { flash(e instanceof Error ? e.message : '交易未完成，请重试'); }
  }
  function redeem(entry: ShopBuyback) {
    if (pending !== entry) { setPending(entry); return; }
    try {
      redeemShopItem(entry);
      flash('已赎回 ' + entry.item.name + ' ×' + entry.item.quantity);
    } catch (e) { flash(e instanceof Error ? e.message : '赎回未完成'); }
    finally { setPending(null); }
  }

  return <div data-sheet-veil="" className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3"
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div data-sheet="SystemShop" role="dialog" aria-label="系统商店"
      className="forge-desk forge-shop w-full max-w-xl h-[88dvh] flex flex-col rounded-2xl border border-edge bg-void shadow-2xl overflow-hidden">
      <header data-sheet-head="" className="shrink-0 flex items-center gap-3 px-4 py-3 border-b border-edge bg-panel">
        <PanelMark id="shop" />
        <div className="min-w-0"><strong>系统商店 · {realm.shop}</strong>
          <small className="block text-dim">{realm.name} · {realm.specialty}</small></div>
        <button data-sheet-close="" title="关闭" onClick={onClose} className="ml-auto shrink-0 text-dim hover:text-blood text-lg">✕</button>
      </header>
      <div className="forge-balances">
        <span>乐园币<b>{currency.乐园币.toLocaleString()}</b></span>
        <span>灵魂钱币<b>{currency.灵魂钱币.toLocaleString()}</b></span>
        {localName && <span>{localName}<b>{localBal.toLocaleString()}</b></span>}
      </div>
      <nav className="forge-strip market-tabs shrink-0 border-b border-edge">
        {(Object.keys(tabs) as Tab[]).map(t => {
          const n = t === 'buy' ? buy.size : t === 'sell' ? sell.size : t === 'redeem' ? tickets.length : 0;
          return <button key={t} aria-pressed={tab === t} onClick={() => {
            setTab(t); setPending(null); if (list.current) list.current.scrollTop = 0;
          }}>{tabs[t]}{n > 0 && <sup>{n}</sup>}</button>;
        })}
      </nav>
      <div ref={list} className="market-list flex-1 overflow-y-auto">
        {tab === 'buy' && <>
          <div className="market-line"><span>{loading ? '正在补货…' : buy.size ? '清空待购清单后可补货' : '按份标价 · 选择商品可调整数量'}</span>
            <button onClick={refreshShop} disabled={loading || !!buy.size}>补货</button></div>
          {!loading && (stale || restockError) && <p className="market-hint" role="status">
            {stale ? '进度已更新，原货架失效，请清空选择并重新补货。' : restockError + (shop.length ? '当前显示上次库存。' : '')}
          </p>}
          {!shop.length && <ForgeEmpty id="shop" heading={loading ? '正在准备货架' : '货架暂无商品'}>
            {loading ? '可以先回收、赎回或查看世界兑换。' : '点击补货重新生成商品。'}</ForgeEmpty>}
          {!loading && !stale && shop.map((it, idx) => {
            const qty = buy.get(idx) ?? 0;
            const limit = Number(it.qty ?? 1);
            return <article className="market-row" key={idx} data-picked={!!qty}>
              <label><input type="checkbox" aria-label={'购买' + it.name} checked={!!qty} onChange={() => pickBuy(idx, qty ? 0 : 1)} />
                <ItemTitle item={it} qty={limit} /><b>{it.price} {unit(it.currency)}{limit > 1 && ' / 份'}</b></label>
              {(it.combatStat || it.effect) && <p>{[it.combatStat, it.effect].filter(Boolean).join(' · ')}</p>}
              {(it.affix || it.requirement) && <p>{[it.affix, it.requirement].filter(Boolean).join(' · ')}</p>}
              {!!qty && limit > 1 && <><Quantity name={it.name} max={limit} qty={qty} setQty={n => pickBuy(idx, n)} />
                <p>购买 {qty} 份，合计 {Number(it.price) * qty} {unit(it.currency)}</p></>}
            </article>;
          })}
        </>}
        {tab === 'sell' && <>
          <p className="market-hint">只对选中数量报价，改数量需重新询价。成交后可在游戏内 1 小时内原价赎回。</p>
          {items.some(it => it.exchangeCost !== undefined) &&
            <p className="market-hint">世界兑换品按实付币种七折回收，选中即可结算。勋章限定品不回收。</p>}
          {!sellable.length && <ForgeEmpty id="backpack" heading="没有可出售的物品">已装备、锁定、借用或归档的物品无法出售。</ForgeEmpty>}
          {sellable.map(it => {
            const row = sell.get(it.id);
            const qty = row?.qty ?? 0;
            const q = row?.quote && validSaleQuote(row.quote) ? row.quote : undefined;
            const resale = exchangeResale(it);
            return <article className="market-row" key={it.id} data-picked={!!row}>
              <label><input type="checkbox" aria-label={'出售' + it.name} checked={!!row} onChange={() => pickSell(it, row ? 0 : 1)} />
                <ItemTitle item={it} qty={it.quantity} />
                {q ? <b className="market-in">+{q.price} {unit(q.currency)}</b> : <small>{row ? '待询价' : it.id}</small>}</label>
              {resale && <p>{it.origin} · 实付 {it.exchangeCost!.price} {resale.currency} · 回收 {resale.price} {resale.currency}</p>}
              {!!row && <>
                <p>{[it.id, it.affix, it.durability, it.effect].filter(Boolean).join(' · ')}</p>
                {it.quantity > 1 && <Quantity name={it.name} max={it.quantity} qty={qty} setQty={n => pickSell(it, n)} />}
                <p>卖出 {qty} 份，剩余 {it.quantity - qty} 份{q && curKind(q.currency, localName) === 'local' && ' · 离开本世界后不可赎回'}</p>
              </>}
            </article>;
          })}
        </>}
        {tab === 'redeem' && <>
          <p className="market-hint">按游戏时间保留 60 分钟，按原币种和成交总价赎回。使用当地货币的交易限本次世界停留期间。</p>
          {!tickets.length && <ForgeEmpty id="shop" heading="暂无可赎回的物品">时限内卖给系统的物品会显示在这里。</ForgeEmpty>}
          {tickets.map(({ entry, remaining, reason }) => <article className="market-row" key={entry.id}>
            <div className="market-line"><ItemTitle item={entry.item} qty={entry.item.quantity} />
              <b>{entry.price} {entry.currency}</b></div>
            <p>{[entry.item.id, entry.item.enhanceLevel && '强化 +' + entry.item.enhanceLevel, entry.item.durability,
              entry.item.affix, entry.item.effect].filter(Boolean).join(' · ')}</p>
            <div className="market-line">
              <span>剩余 {remaining} 分钟</span>
              {pending === entry && <button onClick={() => setPending(null)}>取消</button>}
              <button disabled={!!reason} className="market-submit" onClick={() => redeem(entry)}>
                {reason || (pending === entry ? '确认赎回' : '原价赎回')}</button>
            </div>
          </article>)}
        </>}
        {tab === 'exchange' && <ExchangeArchive expanded />}
      </div>
      {toast && <div className="market-message" role="status">{toast}</div>}
      {(tab === 'buy' || tab === 'sell') && !!(buy.size + sell.size) && <div className="market-footer">
        <div className="market-bill">
          {error ? <span role="alert">{error}</span> : [...totals].map(([key, n]) => {
            const left = n.balance + n.sell - n.buy;
            return <div key={key}><span>{key}</span><span>{n.buy > 0 && '−' + n.buy.toLocaleString()} {n.sell > 0 && '+' + n.sell.toLocaleString()}</span>
              <b className={left < 0 ? 'text-blood' : ''}>{left < 0 ? '差 ' : '余 '}{Math.abs(left).toLocaleString()}</b></div>;
          })}
          {needsQuote && !error && <span>还有 {sell.size - quotes.length} 种待询价</span>}
        </div>
        <div className="market-line">
          <button onClick={clear}>清空</button>
          {needsQuote && <button onClick={doQuote} disabled={quoting || !!error}>{quoting ? '询价中…' : '询价'}</button>}
          <button className="market-submit" onClick={submit} disabled={!!error || quoting || needsQuote || short}>
            {buy.size && sell.size ? '确认买卖' : buy.size ? '确认购买' : '确认出售'}</button>
        </div>
      </div>}
    </div>
  </div>;
}
