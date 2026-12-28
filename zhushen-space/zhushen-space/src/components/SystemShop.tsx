import { PanelMark } from './PanelChrome';
import { ForgeEmpty } from './ForgeKit';
import { useEffect, useMemo, useState } from 'react';
import { useItems, gradeNameClass, gradeBadgeClass } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { buyShopItems, curKind, sellShopItems, shopScope, validSaleQuote, type SaleQuote, type ShopItem } from '../systems/shopSettlement';
export type { ShopItem } from '../systems/shopSettlement';

function formatTotal(entries: Pick<ShopItem, 'price' | 'currency'>[], localName: string) {
  const totals = new Map<string, number>();
  for (const e of entries) {
    const kind = curKind(e.currency, localName);
    const unit = kind === 'local' ? localName : kind;
    totals.set(unit, (totals.get(unit) ?? 0) + Number(e.price ?? 0));
  }
  return [...totals].map(([unit, n]) => `${n} ${unit}`).join(' + ') || '0';
}

/* 系统商店：买(AI 生成 20 件，批量购买) / 卖(背包物品 AI 报价，批量出售)。商品/报价由上层(App)注入 AI 函数。 */
export default function SystemShop({ onGenShop, onQuoteSell, onClose }: {
  onGenShop: () => Promise<ShopItem[]>;
  onQuoteSell: (items: { id: string; name: string; gradeDesc: string; category: string; effect?: string; qty: number }[]) => Promise<Record<string, { price: number; currency: string }>>;
  onClose: () => void;
}) {
  const items         = useItems((s) => s.items);
  const currency      = useItems((s) => s.currency);
  const localName     = useMisc((s) => s.localCurrencyName);   // 任务世界当地货币（离世清零）
  const localBal      = useMisc((s) => s.localCurrency);

  const [tab, setTab] = useState<'buy' | 'sell'>('buy');
  const [stock, setStock] = useState<{ shop: ShopItem[]; current: () => boolean }>({ shop: [], current: () => false });
  const shop = stock.shop;
  const [loading, setLoading] = useState(false);
  const [quotes, setQuotes] = useState<Record<string, SaleQuote>>({});
  const [quoting, setQuoting] = useState(false);
  const [sel, setSel] = useState<Set<number | string>>(new Set());
  const [toast, setToast] = useState('');
  function flash(t: string) { setToast(t); setTimeout(() => setToast(''), 3500); }

  const sellable = items.filter((it) => !it.equipped && !it.locked);

  async function refreshShop() {
    const current = shopScope();
    setLoading(true);
    setSel(new Set());
    try {
      const batch = await onGenShop();
      if (current()) setStock({ shop: batch, current });
    } catch { flash('补货失败，请重试'); }
    finally { setLoading(false); }
  }
  useEffect(() => { refreshShop(); /* 首次进入自动补货 */ }, []);   // eslint-disable-line

  function toggle(key: number | string) { setSel((s) => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n; }); }
  function switchTab(t: 'buy' | 'sell') { setTab(t); setSel(new Set()); }

  const selected = [...sel];
  const order = useMemo(() => [...sel].flatMap(i => typeof i === 'number' && shop[i] ? [shop[i]] : []), [sel, shop]);
  const sales = selected.flatMap(id => typeof id === 'string' && validSaleQuote(quotes[id]) ? [quotes[id]] : []);
  const canSell = sales.length > 0 && sales.length === sel.size;

  function doBuy() {
    if (loading || order.length !== sel.size) return;
    try {
      buyShopItems(order, stock.current);
      setStock({ ...stock, shop: shop.filter((_, i) => !sel.has(i)) });
      setSel(new Set());
      flash(`已购买 ${order.length} 件`);
    } catch (error) { flash(error instanceof Error ? error.message : '购买失败'); }
  }

  async function doQuote() {
    const picked = sellable.filter(it => sel.has(it.id));
    if (!picked.length || picked.length !== sel.size) {
      setSel(new Set());
      flash('背包物品已变化，请重新选择');
      return;
    }
    const current = shopScope();
    const list = picked.map(it => ({
      id: it.id, name: it.name, gradeDesc: it.gradeDesc, category: it.category, effect: it.effect, qty: it.quantity,
    }));
    setQuoting(true);
    setQuotes(prev => {
      const next = { ...prev };
      for (const it of picked) delete next[it.id];
      return next;
    });
    try {
      const response = await onQuoteSell(list);
      if (!current()) return;
      const next: Record<string, SaleQuote> = {};
      picked.forEach((item, index) => {
        const quote = { ...response[item.id], item, qty: list[index].qty, current };
        if (validSaleQuote(quote)) next[item.id] = quote;
      });
      setQuotes(prev => ({ ...prev, ...next }));
      if (Object.keys(next).length < picked.length) flash('部分物品已变化或未获有效报价，请重新询价');
    } catch { flash('估价失败，请重试'); }
    finally { setQuoting(false); }
  }

  function doSell() {
    if (quoting || !canSell) return;
    try {
      sellShopItems(sales);
      setSel(new Set());
      setQuotes(prev => {
        const next = { ...prev };
        for (const { item } of sales) delete next[item.id];
        return next;
      });
      flash(`已出售 ${sales.length} 件`);
    } catch (error) { flash(error instanceof Error ? error.message : '出售失败'); }
  }

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="SystemShop" className="forge-desk forge-shop w-full max-w-xl h-[86dvh] flex flex-col rounded-2xl border border-edge bg-void shadow-[0_0_60px_rgba(0,0,0,0.8)] overflow-hidden">
        <header data-sheet-head="" className="shrink-0 flex items-center gap-3 px-5 py-3 border-b border-edge bg-panel">
          <PanelMark id="shop" />
          <div className="shrink-0 font-bold text-slate-100">系统商店</div>

          <button data-sheet-close="" title="关闭" onClick={onClose} className="ml-auto shrink-0 text-dim hover:text-blood text-lg">✕</button>
        </header>
        <div className="forge-balances">
          <span>乐园币<b>{currency.乐园币.toLocaleString()}</b></span>
          <span>灵魂钱币<b>{currency.灵魂钱币.toLocaleString()}</b></span>
          {localName && <span>{localName}<b>{localBal}</b></span>}
        </div>
        {/* 买 / 卖 tab */}
        <div className="forge-strip shrink-0 border-b border-edge bg-panel">
          <button onClick={() => switchTab('buy')} className={`px-3 py-1 rounded text-sm font-mono border transition-colors ${tab === 'buy' ? 'border-god/50 text-god bg-god/10' : 'border-edge text-dim hover:text-slate-200'}`}>购买</button>
          <button onClick={() => switchTab('sell')} className={`px-3 py-1 rounded text-sm font-mono border transition-colors ${tab === 'sell' ? 'border-god/50 text-god bg-god/10' : 'border-edge text-dim hover:text-slate-200'}`}>回收</button>
          <span className="flex-1" />
          {tab === 'buy' && <button onClick={refreshShop} disabled={loading} className="px-2.5 py-1 rounded text-sm font-mono border border-amber-600/40 text-amber-300 hover:bg-amber-900/20 disabled:opacity-40">{loading ? '补货中…' : '补货'}</button>}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {tab === 'buy' ? (
            loading ? <div className="py-16 text-center text-dim/40 text-sm font-mono">系统正在补货（生成 20 件商品）…</div>
              : shop.length === 0 ? <ForgeEmpty id="shop" heading="货架暂无商品">点击「补货」生成商品。</ForgeEmpty>
              : shop.map((it, i) => (
                <label key={i} className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border cursor-pointer transition-colors ${sel.has(i) ? 'border-god/50 bg-god/10' : 'border-edge bg-panel/50 hover:border-god/30'}`}>
                  <input type="checkbox" checked={sel.has(i)} onChange={() => toggle(i)} className="accent-god" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-sm font-semibold ${gradeNameClass(it.gradeDesc ?? '')}`}>{it.name}</span>
                      {it.gradeDesc && <span className={gradeBadgeClass(it.gradeDesc)}>{it.gradeDesc}</span>}
                      <span className="text-[11px] text-dim/50">{it.category}{it.subType ? `·${it.subType}` : ''}</span>
                      {it.qty && it.qty > 1 && <span className="text-[11px] text-dim/50">×{it.qty}</span>}
                    </div>
                    {(it.effect || it.combatStat) && <div className="text-[12px] text-dim/60 leading-snug break-words">{it.combatStat ? `[${it.combatStat}] ` : ''}{it.effect}</div>}
                    {(it.affix || it.requirement) && <div className="text-[11px] text-dim/45 leading-snug break-words mt-0.5">{it.affix ? `词缀:${it.affix}　` : ''}{it.requirement ? `需求:${it.requirement}` : ''}</div>}
                  </div>
                  <span className="shrink-0 text-sm font-bold font-mono text-amber-300">{it.price} {curKind(it.currency, localName) === 'local' ? (localName || '当地货币') : curKind(it.currency, localName)}</span>
                </label>
              ))
          ) : (
            sellable.length === 0 ? <ForgeEmpty id="backpack" heading="背包没有可出售的物品">已装备或锁定的物品不可出售。</ForgeEmpty>
              : sellable.map((it) => {
                const q = validSaleQuote(quotes[it.id]) ? quotes[it.id] : undefined;
                return (
                  <label key={it.id} className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border cursor-pointer transition-colors ${sel.has(it.id) ? 'border-god/50 bg-god/10' : 'border-edge bg-panel/50 hover:border-god/30'}`}>
                    <input type="checkbox" checked={sel.has(it.id)} onChange={() => toggle(it.id)} className="accent-god" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-sm font-semibold ${gradeNameClass(it.gradeDesc)}`}>{it.name}</span>
                        {it.gradeDesc && <span className={gradeBadgeClass(it.gradeDesc)}>{it.gradeDesc}</span>}
                        <span className="text-[11px] text-dim/50">{it.category}</span>
                        {it.quantity > 1 && <span className="text-[11px] text-dim/50">×{it.quantity}</span>}
                      </div>
                    </div>
                    {q ? <span className="shrink-0 text-sm font-bold font-mono text-emerald-300">{q.price} {q.currency}</span>
                       : <span className="shrink-0 text-[11px] font-mono text-dim/40">未估价</span>}
                  </label>
                );
              })
          )}
        </div>

        {toast && <div className="shrink-0 px-4 py-2 text-[13px] font-mono border-t border-god/30 text-god/80 bg-god/5">{toast}</div>}

        {/* 底部操作 */}
        <div className="shrink-0 flex flex-wrap items-center gap-2 px-4 py-3 border-t border-edge bg-panel">
          <span className="text-[12px] font-mono text-dim/60">已选 {sel.size} 件</span>
          <span className="flex-1" />
          {tab === 'buy' ? (
            <button onClick={doBuy} disabled={loading || sel.size === 0} className="px-4 py-1.5 rounded text-sm font-mono border border-emerald-600/50 text-emerald-300 hover:bg-emerald-900/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
              购买选中（{formatTotal(order, localName)}）
            </button>
          ) : (
            <>
              <button onClick={doQuote} disabled={sel.size === 0 || quoting} className="px-3 py-1.5 rounded text-sm font-mono border border-amber-600/50 text-amber-300 hover:bg-amber-900/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                {quoting ? '询价中…' : '🔍 询价'}
              </button>
              <button onClick={doSell} disabled={!canSell || quoting} className="px-4 py-1.5 rounded text-sm font-mono border border-emerald-600/50 text-emerald-300 hover:bg-emerald-900/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                确认出售（+{formatTotal(sales, localName)}）
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
