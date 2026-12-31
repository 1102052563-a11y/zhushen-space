import { moveStorage, vaultLocked, type StoragePosition } from '../systems/personalVault';
import { useCombat } from '../store/combatStore';
import { runStateTransaction } from '../systems/stateTransaction';
import { isLoanItem } from '../systems/mpExchangeGuard';
import { isBoundScythe, SCYTHE_LOCK } from '../systems/molianBinding';
import { discardInventoryItem } from '../systems/inventoryActions';
import { SLOT_DEFS } from '../systems/equipSlots';
import { useEffect, useMemo, useState } from 'react';
import { observeCodexTarget } from '../systems/codexFocus';
import { useItems, ITEM_CATEGORIES, gradeBadgeClass, gradeNameClass, getItemLog, type InventoryItem, type ItemCategory, type CurrencyWallet } from '../store/itemStore';
import { walletLedger, type WalletTxn } from '../systems/ledger/walletCore';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';   // 当地货币（世界级·世界限定）
import { useTerritory } from '../store/territoryStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useTreeWallet } from './TreeGrowth';
import { openGrowthPanel, useGrowthFocus } from '../systems/growthLinks';
import { useCharacters } from '../store/characterStore';
import { learnedMode, recipeParts } from '../systems/craftLearned';
import { Ico, ICO_LOCK_CLOSED, ICO_LOCK_OPEN, ICO_EDIT, ICO_TRASH } from './ItemVisuals';
import { ItemDetailModal } from './ItemDetailModal';
import { depositTerritory } from '../systems/territoryWarehouse';
import { ItemIcon } from './itemEffects/ItemIcon';
import { AtlasButton } from './resonance/AtlasButton';
import { ForgeMark } from './resonance/ForgeMark';

import './BackpackModal.css';

const BAG = 'M3 8l3-4h12l3 4v11a1 1 0 01-1 1H4a1 1 0 01-1-1zM3 8h18M3 12h6m6 0h6m-12 0 3-3 3 3-3 4zM7 4v4m10-4v4';
const SEARCH = 'M17 10A7 7 0 113 10a7 7 0 0114 0zm-2 5 6 6';
const ARCHIVE = 'M3 4h18v5H3zm2 5v11h14V9m-9 4h4';
const HISTORY = 'M3 12a9 9 0 119 9 9 9 0 01-7-3m-2-6-1-5m1 5 5-2m4-3v5l3 2';
const COIN = 'M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-5 4 5-4 5-4-5z';
const GEM = 'M3 10l5-6h8l5 6-9 10zm0 0h18M10 4l-1 6 3 10 3-10-1-6';
const STAR = 'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z';
const BOTTLE = 'M9 3h6m-5 0v6l-5 8a3 3 0 002 4h10a3 3 0 002-4l-5-8V3M8 14h8';
const CATEGORY_MARKS: Partial<Record<ItemCategory, string>> = {
  武器: 'M8 13 17 4l4-1-1 5-9 9m-6-6 8 8m-4-4-5 5m-1-1 2 2',
  防具: 'M12 2l9 4-1 8q-1 4-8 8-7-4-8-8L3 6zM12 3v18',
  载具: 'M4 11l3-6h10l3 6m-16 0h16v7H4zm2 7v2m12-2v2M7 14h2m6 0h2',
  饰品: 'M15 8a7 7 0 11-6 0m0-6h6l2 3-5 6-5-6z',
  宝石: GEM, 消耗品: BOTTLE, 丹药: BOTTLE, 特殊物品: STAR,
  材料: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M8 5l9 5',
  工具: 'M14 4a6 6 0 00-4 8l-7 7 2 2 7-7a6 6 0 008-7l-4 4-3-3 4-4z',
  重要物品: 'M5 4h13v15H6a2 2 0 010-4h12M5 4v11m4-7h6m-6 3h4',
  凡物: 'M9 4a3 3 0 006 0l6 4-2 5-3-2v9H8v-9l-3 2-2-5z',
};

const CURRENCY_CFG: Record<keyof CurrencyWallet, { sub: string; icon: string }> = {
  乐园币: { sub: '通用货币', icon: COIN },
  灵魂钱币: { sub: '稀有货币', icon: GEM },
  技能点: { sub: '技能升级点', icon: STAR },
  黄金技能点: { sub: '高阶技能升级点', icon: 'M12 2l9 10-9 10-9-10zm0 6 3 4-3 4-3-4z' },
};

type SortKey = 'original' | 'category' | 'name';

function ItemCard({ item, onOpen, selectable = false, selected = false, onToggleSelect }:
  { item: InventoryItem; onOpen: () => void; selectable?: boolean; selected?: boolean; onToggleSelect?: () => void }) {
  const updateItem = useItems((s) => s.updateItem);
  const bound = isBoundScythe(item);
  return (
    <div className="bp-tile" data-equipped={!!item.equipped} data-selected={selectable && selected}>
      <button type="button" onClick={selectable ? onToggleSelect : onOpen}
        aria-pressed={selectable ? selected : undefined} className="bp-open" title={bound ? item.name + ' · ' + SCYTHE_LOCK : item.name}>
        {selectable && <span aria-hidden="true" className="bp-check">{selected && '✓'}</span>}
        <span className="bp-glyph" aria-hidden="true">
          <ItemIcon item={item} size="100%" fallback={<Ico size={24} d={CATEGORY_MARKS[item.category] ?? BAG} />}/>
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5">
            <span className={`text-sm font-semibold truncate ${gradeNameClass(item.gradeDesc)}`}>{item.name}</span>
            <ForgeMark item={item} compact/>
            {item.quantity !== 1 && <span className="bp-qty truncate" title={String(item.quantity)}>×{item.quantity}</span>}
          </span>
          <span className="bp-meta">
            <span className="shrink-0">{item.category}</span>
            {item.gradeDesc && <span className={`truncate ${gradeBadgeClass(item.gradeDesc)}`}>{item.gradeDesc}</span>}
            {item.equipped && <span className="truncate text-god">{SLOT_DEFS.find(slot=>slot.key===item.equipSlot)?.label ?? '装备中'}</span>}
            {selectable && item.locked && <Ico d={ICO_LOCK_CLOSED} />}
            {bound && <span className="text-amber-300">传承绑定</span>}
          </span>
          {item.effect && <span className="bp-effect truncate">{item.effect}</span>}
        </span>
      </button>
      {!selectable && !isLoanItem(item) && !bound && <div className="bp-tools">
        <button onClick={() => updateItem(item.id, { locked: !item.locked })} aria-pressed={!!item.locked} title={item.locked ? '解锁' : '锁定'}>
          <Ico d={item.locked ? ICO_LOCK_CLOSED : ICO_LOCK_OPEN} size={16} />
        </button>
        <button onClick={onOpen} title="编辑"><Ico d={ICO_EDIT} size={16} /></button>
        {!item.locked && !item.equipped && (
          <button className="bp-danger" title="丢弃"
            onClick={() => discardInventoryItem(item)}>
            <Ico d={ICO_TRASH} size={16} />
          </button>
        )}
      </div>}
    </div>
  );
}

/* ── 可点击编辑的数字（货币/点数手动修正用：AI 有时漏发结算奖励，玩家可在此对账调整）── */
function EditableNum({ value, onSave, className = '' }: { value: number; onSave: (v: number) => void; className?: string }) {
  const [editing, setEditing] = useState(false);
  const [local, setLocal] = useState(String(value));
  if (editing) {
    const commit = () => { onSave(Math.max(0, Math.round(Number(local) || 0))); setEditing(false); };
    return (
      <input autoFocus type="number" value={local}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setLocal(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape') setEditing(false); }}
        className={`w-24 max-w-[60%] bg-void border border-god/50 rounded px-1.5 py-0.5 text-base font-bold font-mono text-right outline-none tabular-nums ${className}`}
      />
    );
  }
  return (
    <button onClick={(e) => { e.stopPropagation(); setLocal(String(value)); setEditing(true); }} title="点击修改"
      className={`text-base font-bold font-mono shrink-0 tabular-nums hover:underline decoration-dotted underline-offset-2 cursor-text ${className}`}>
      {value.toLocaleString()}
    </button>
  );
}

/* ── 货币面板 ── */
function CurrencyBar({ wallet }: { wallet: CurrencyWallet }) {
  const attrPoints = usePlayer((s) => s.profile.attrPoints ?? 0);
  const realAttrPoints = usePlayer((s) => s.profile.realAttrPoints ?? 0);
  const { available: potPoints, detail } = useTreeWallet();
  const setCurrency = useItems((s) => s.setCurrency);
  const localCurrencyName = useMisc((s) => s.localCurrencyName);   // 当地货币（世界级·世界限定·离世归零）
  const localCurrency = useMisc((s) => s.localCurrency);
  const setProfile = usePlayer((s) => s.setProfile);
  const grantBonusPP = useSkillTree((s) => s.grantBonusPP);
  const [showReal, setShowReal] = useState(false);
  const [ledgerOpen, setLedgerOpen] = useState(false);   // 乐园币流水弹层
  // 未显式选择之前小屏先展示余额摘要，让物品在首屏可见。
  const [open, setOpen] = useState(() => {
    const defaultOpen = typeof window !== 'undefined' && !!window.matchMedia?.('(min-width: 760px)').matches;
    try { return (localStorage.getItem('drpg-bp-cur-open') ?? (defaultOpen ? '1' : '0')) !== '0'; }
    catch { return defaultOpen; }
  });
  const toggle = () => {
    setOpen(!open);
    try { localStorage.setItem('drpg-bp-cur-open', open ? '0' : '1'); } catch { /* 会话内生效 */ }
  };
  return (
    <div className="bp-wallet">
      <button className="bp-collapse" onClick={toggle} aria-expanded={open} title={open ? '收起货币列表' : '展开货币列表'}>
        <span>货币与点数</span>
        {!open && <span className="bp-balance truncate" title="乐园币"><Ico d={COIN}/>{wallet.乐园币.toLocaleString()}</span>}
        <Ico d="M6 9l6 6 6-6" size={15} />
      </button>
      {open && <div className="bp-balances">
        {(Object.keys(CURRENCY_CFG) as (keyof CurrencyWallet)[]).map((type) => (
          <div key={type} className="bp-resource" title={CURRENCY_CFG[type].sub}>
            <Ico d={CURRENCY_CFG[type].icon} size={17} />
            <span>{type}</span>
            <EditableNum value={wallet[type]} onSave={(v) => setCurrency({ [type]: v })} />
          </div>
        ))}
        {localCurrencyName && <div className="bp-resource" title={`当地货币 · ${localCurrencyName}（离世归零）`}>
          <Ico d={COIN} size={17} />
          <span className="truncate">{localCurrencyName} · 离世归零</span>
          <EditableNum value={localCurrency} onSave={(v) => useMisc.getState().setLocalCurrency(v)} />
        </div>}
        <div className="bp-resource">
          <Ico d={GEM} size={17} />
          <button onClick={() => setShowReal((v) => !v)} title="点击切换属性点 / 真实属性点" className="hover:text-god">
            {showReal ? '真实属性点' : '属性点'} ⇄
          </button>
          <EditableNum value={showReal ? realAttrPoints : attrPoints}
            onSave={(v) => setProfile(showReal ? { realAttrPoints: v } : { attrPoints: v })} />
        </div>
        <div className="bp-resource" title={detail}>
          <Ico d={STAR} size={17} />
          <span>潜能点</span>
          <EditableNum value={potPoints} onSave={(v) => grantBonusPP('B1', v - potPoints)} />
        </div>
      </div>}
      <div className="bp-economy">
        <button onClick={() => setLedgerOpen(true)} title="查看每一笔货币增减与缘由（乐园币 / 灵魂钱币）">
          <Ico d={HISTORY} />货币流水
        </button>
        <CurrencyConverter wallet={wallet} />
      </div>
      {ledgerOpen && <CurrencyLedgerModal type="乐园币" onClose={() => setLedgerOpen(false)} />}
    </div>
  );
}

/* ── 货币流水弹层（读 walletCore 事件日志·每笔增减 + 缘由 + 当时余额，最新在前；乐园币 / 灵魂钱币 可切换）── */
export function CurrencyLedgerModal({ type, onClose }: { type: string; onClose: () => void }) {
  const wallet = useItems(s => s.currency);
  const [cur, setCur] = useState<'乐园币' | '灵魂钱币'>(type === '灵魂钱币' ? '灵魂钱币' : '乐园币');
  const txns = walletLedger(cur, 300);
  const fmt = (n: number) => n.toLocaleString();
  const tabCls = (t: string) => `px-2 py-0.5 rounded text-[12px] font-mono transition-colors ${cur === t ? (t === '乐园币' ? 'bg-amber-400/20 text-amber-200' : 'bg-violet-400/20 text-violet-200') : 'text-dim hover:text-slate-300'}`;
  return (
    <div className="fixed inset-0 z-[85] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="Backpack" data-escape-layer="" role="dialog" aria-modal="true" aria-label="钱包流水" className="w-full max-w-md max-h-[80dvh] flex flex-col rounded-xl border border-god/30 bg-panel shadow-2xl overflow-hidden">
        <div data-sheet-head="" className="flex items-center justify-between px-2 py-3 border-b border-edge bg-panel2">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-mono text-dim">流水</span>
            <button onClick={() => setCur('乐园币')} className={tabCls('乐园币')}>乐园币</button>
            <button onClick={() => setCur('灵魂钱币')} className={tabCls('灵魂钱币')}>灵魂钱币</button>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim hover:text-blood text-lg leading-none">✕</button>
        </div>
        <p className="px-4 py-3 text-sm text-god border-b border-edge">当前余额　{fmt(wallet[cur] ?? 0)} {cur}</p>
        {txns.length === 0 ? (
          <div className="p-8 text-center text-dim text-[13px] font-mono">暂无{cur}流水记录<div className="text-[11px] mt-1 text-dim">旧存档可能只保存了余额。新收支会从这里开始记录。</div></div>
        ) : (
          <div className="flex-1 overflow-y-auto divide-y divide-edge/25">
            <div className="text-xs text-dim px-4 py-2">当前存档 · 最近 {txns.length} 笔 · 每种货币最多保留 300 笔</div>
            {txns.map((t: WalletTxn) => (
              <div key={t.seq} className="flex items-center gap-2 px-4 py-2">
                <span className={`font-mono font-bold text-sm shrink-0 w-24 text-right ${t.delta >= 0 ? 'text-emerald-400' : 'text-blood'}`}>{t.delta >= 0 ? '+' : ''}{fmt(t.delta)}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-[12px] text-slate-300 truncate" title={t.reason}>{t.reason}</div>
                  <div className="text-[10px] text-dim font-mono">回合 {t.turn} · 余额 {fmt(t.balance)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="px-4 py-2 border-t border-edge/50 bg-panel2/40 text-[10px] text-dim font-mono text-center">共 {txns.length} 笔（最新在前）· 来自事件溯源账本</div>
      </div>
    </div>
  );
}

/* ── 乐园币 ⇄ 灵魂钱币 兑换（1 灵魂钱币 = 150,000 乐园币）── */
const SOUL_RATE = 150000;
function CurrencyConverter({ wallet }: { wallet: CurrencyWallet }) {
  const adjustCurrency = useItems((s) => s.adjustCurrency);
  const [amt, setAmt] = useState(1);
  const n = Math.max(1, Math.floor(Number(amt) || 1));
  const cost = n * SOUL_RATE;
  const canBuy = wallet.乐园币 >= cost;
  const canSell = wallet.灵魂钱币 >= n;
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(!open)} aria-expanded={open}>
        <Ico d="M3 8h18l-5-5m5 13H3l5 5"/>货币兑换
      </button>
      <div className="bp-exchange" hidden={!open}>
        <label>灵魂钱币
          <input aria-label="兑换数量" type="number" min={1} value={amt}
            onChange={(e) => setAmt(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
            className="w-20 bg-void border border-edge rounded px-2 py-1 text-base tabular-nums" />
        </label>
        <p>每枚 150,000 乐园币</p>
        <p>合计 {cost.toLocaleString()} 乐园币</p>
        <div className="grid grid-cols-2 gap-2 mt-2">
          <button disabled={!canBuy} className="bp-control"
            onClick={() => runStateTransaction('货币兑换', () => { adjustCurrency('乐园币', -cost, `货币兑换·买入 ${n} 灵魂钱币`); adjustCurrency('灵魂钱币', n, '货币兑换·由乐园币换入'); })}
            title={canBuy ? `花 ${cost.toLocaleString()} 乐园币换 ${n} 灵魂钱币` : '乐园币不足'}>买入</button>
          <button disabled={!canSell} className="bp-control"
            onClick={() => runStateTransaction('货币兑换', () => { adjustCurrency('灵魂钱币', -n, `货币兑换·卖出 ${n} 灵魂钱币`); adjustCurrency('乐园币', cost, '货币兑换·由灵魂钱币换出'); })}
            title={canSell ? `${n} 灵魂钱币换 ${cost.toLocaleString()} 乐园币` : '灵魂钱币不足'}>兑出</button>
        </div>
      </div>
    </>
  );
}

function GroupHeader({ title, count }: { title: string; count: number }) {
  return <h3 className="bp-group">{title}<span>{count}</span></h3>;
}

function EmptyBag({ archived, clear }: { archived: boolean; clear?: () => void }) {
  return (
    <div className="bp-empty">
      <svg aria-hidden="true" width="150" height="120" viewBox="0 0 150 120" fill="none" stroke="currentColor" strokeLinejoin="round">
        <circle cx="75" cy="58" r="52" opacity=".14" />
        <circle cx="75" cy="58" r="45" strokeDasharray="2 6" opacity=".42" />
        <path opacity=".36" d="M7 88h136M25 94h100M50 100h50M25 37h10m-5-5v10m82 7h13m-6-6v12" />
        <path fill="rgb(var(--c-panel2))" strokeWidth="1.5" d="M44 58 38 38h11l6 17h40l6-17h11l-6 20v30H44z"/>
        <path d="M44 58h62M44 68h24m14 0h24M53 58v30m44-30v30M75 61l7 7-7 9-7-9z"/>
        <path className="text-gold" d="M75 13l12 17-12 18-12-18zm0 0v35M63 30h24m-33-8h8m-4-4v8m35 6h5m-2-3v6"/>
      </svg>
      <strong>{clear ? '无匹配物品' : archived ? '不常用空间是空的' : '背包空空如也'}</strong>
      {clear ? <button onClick={clear} className="bp-control">清除筛选</button>
        : <p>{archived ? '在物品详情中选择「放入不常用空间」即可收纳。' : '获得物品后，可在这里查看和整理。'}</p>}
    </div>
  );
}

export default function BackpackModal({
  onClose,
  onManualUpdate,
  manualBlocked = false,
  itemPhaseRunning = false,
  itemPhaseLog = '',
}: {
  onClose: () => void;
  onManualUpdate?: () => void;
  manualBlocked?: boolean;
  itemPhaseRunning?: boolean;
  itemPhaseLog?: string;
}) {
  const items       = useItems((s) => s.items);
  const currency    = useItems((s) => s.currency);
  const clearBag    = useItems((s) => s.clearBag);
  const recentlyDeleted     = useItems((s) => s.recentlyDeleted);
  const itemTurn            = useItems((s) => s.itemTurn);
  const restoreDeleted      = useItems((s) => s.restoreDeleted);
  const clearRecentlyDeleted = useItems((s) => s.clearRecentlyDeleted);
  const binItems            = useItems((s) => s.binItems);
  const territoryUnlocked   = useTerritory((s) => s.unlocked);

  const focus = useGrowthFocus('backpack');
  const jobs = useCharacters(s => s.characters.B1?.subProfessions);
  const materials = useMemo(() => {
    type Reference = { profession: string; recipeId: string; label: string; qty: number; category?: string; subType?: string; gradeDesc?: string };
    const links = new Map<string, Reference[]>();
    for (const sp of jobs ?? []) {
      if (!learnedMode(sp.name)) continue;
      for (const r of sp.recipes ?? []) {
        for (const part of recipeParts(r)) {
          const entries = links.get(part.name) ?? [];
          entries.push({ ...part, profession: sp.name, recipeId: r.id, label: r.name });
          links.set(part.name, entries);
        }
      }
    }
    return links;
  }, [jobs]);
  const [searchQ,      setSearchQ]      = useState(focus?.itemName ?? '');
  const [filterCat,    setFilterCat]    = useState<ItemCategory | 'all'>('all');
  const [catOpen,      setCatOpen]      = useState(() => { try { return localStorage.getItem('drpg-bp-cat-open') !== '0'; } catch { return true; } });
  const [sortBy,       setSortBy]       = useState<SortKey>('original');
  const [detailItemId, setDetailItemId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [showDeleted,  setShowDeleted]  = useState(false);
  const [confirmClearDel, setConfirmClearDel] = useState(false);
  const [tab,setTab] = useState<StoragePosition | 'archive'>('carry');
  const vault = useItems(s=>s.personalVault);
  const locked = vaultLocked(useMisc(s=>s.worldName),useCombat(s=>s.battle.active));
  const showArchived = tab === 'archive';
  const isVault = tab === 'vault';
  const roster = isVault ? vault : items;
  const tacticalCount = items.filter(it=>it.tactical && !it.equipped && !it.archived).length;   // 「不常用空间」：主背包 ↔ 不常用空间 切换视图
  const [selectMode,   setSelectMode]   = useState(false);           // 多选模式（批量存入领地 / 批量删除共用）
  const [selectedIds,  setSelectedIds]  = useState<Set<string>>(new Set());
  const [confirmBatchDel, setConfirmBatchDel] = useState(false);     // 批量删除二次确认
  useEffect(() => observeCodexTarget('backpack', id => {
    const item = useItems.getState().items.find(it => it.id === id && it.quantity > 0);
    if (!item) return;
    setTab(item.equipped ? 'carry' : item.archived ? 'archive' : item.tactical ? 'tactical' : 'carry');
    setDetailItemId(item.id);
  }), []);

  const clearableCount = items.filter((it) => !it.equipped && !it.locked && !it.archived && !it.tactical).length;
  const archivedCount  = items.filter((it) => it.archived && !it.equipped).length;   // 不常用空间物品数（已装备的不算·恒在主视图）

  const detailItem = detailItemId ? items.find((it) => it.id === detailItemId) ?? null : null;

  /* 过滤（含「不常用空间」视图切换：主视图排除不常用物品，不常用视图只显不常用物品；
     已装备物品恒在主视图显示、绝不进不常用空间——防归档物品被装备后整个消失）*/
  const inView = (it: InventoryItem) => isVault || (it.equipped ? tab === 'carry'
    : it.archived ? showArchived : it.tactical ? tab === 'tactical' : tab === 'carry');
  const filtered = roster.filter((it) => {
    if (!inView(it)) return false;
    const q = searchQ.toLowerCase();
    const matchQ = !q
      || it.name.toLowerCase().includes(q)
      || it.effect.toLowerCase().includes(q)
      || it.gradeDesc.toLowerCase().includes(q)
      || (it.notes ?? '').toLowerCase().includes(q);
    const matchCat = filterCat === 'all' || it.category === filterCat;
    return matchQ && matchCat;
  });

  /* 排序 */
  const sorted = [...filtered].sort((a, b) => {
    if (sortBy === 'name') return a.name.localeCompare(b.name);
    if (sortBy === 'category') return a.category.localeCompare(b.category);
    return 0; // original
  });

  const equipped = sorted.filter((it) => it.equipped);
  const inBag    = sorted.filter((it) => !it.equipped);

  /* 批量存入领地：未装备的物品均可存入，锁定只限制删除。 */
  const eligibleInBag = inBag.filter(it => !isLoanItem(it) && !isBoundScythe(it));   // 普通自有锁定物仍可入库
  const selectedCount = eligibleInBag.filter((it) => selectedIds.has(it.id)).length;
  const toggleSelect = (id: string) => setSelectedIds((prev) => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const exitSelect = () => { setSelectMode(false); setSelectedIds(new Set()); setConfirmBatchDel(false); };
  const selectAllEligible = () => setSelectedIds(new Set(eligibleInBag.map((it) => it.id)));
  const batchDeposit = () => {
    const chosen = eligibleInBag.filter((it) => selectedIds.has(it.id));
    if (chosen.length === 0) return;
    try { depositTerritory(chosen); }
    catch (error) { alert(error instanceof Error ? error.message : '存入失败'); return; }
    exitSelect();
  };
  /* 批量删除：勾选的物品里，跳过锁定物（保护贵重物），一次性移入「最近删除」回收站（3 回合内可恢复）*/
  const deletableSelected = eligibleInBag.filter((it) => selectedIds.has(it.id) && !it.locked);
  const batchDelete = () => {
    if (deletableSelected.length === 0) return;
    binItems(deletableSelected, { reason: '储存空间·批量删除' });
    exitSelect();
  };

  /* 分类统计（只统计当前视图：主视图=非不常用+已装备，不常用视图=不常用未装备）*/
  const catCounts = roster.reduce<Record<string, number>>((acc, it) => {
    if (!inView(it)) return acc;
    acc[it.category] = (acc[it.category] ?? 0) + 1;
    return acc;
  }, {});

  const visibleCount = roster.filter(inView).length;
  const resetFilters = () => { setSearchQ(''); setFilterCat('all'); };
  const transfer = (target: StoragePosition, rows = eligibleInBag.filter(it=>selectedIds.has(it.id))) => {
    try { moveStorage(rows,target); exitSelect(); } catch (e) { alert((e as Error).message); }
  };
  const switchView = (next: typeof tab) => {
    if (next === tab) return;
    exitSelect();
    resetFilters();
    setTab(next);
  };
  return (
    <div className="bp-overlay fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bp-window" data-escape-layer="" role="dialog" aria-modal="true" aria-label="储存空间">
        <header className="bp-head">
          <div className="bp-title">
            <span className="bp-emblem"><Ico d={BAG} size={24} /></span>
            <div>
              <h2>储存空间</h2>
              <small>{showArchived ? '已收纳' : '共'} {visibleCount} 种 · {roster.reduce((n, it) => inView(it) ? n + it.quantity : n, 0)} 件
                {tab === 'carry' && ` · 已装备 ${items.filter(i => i.equipped).length} 件`}</small>
            </div>
            <AtlasButton/>
          </div>
          <div className="bp-tabs" role="group" aria-label="物品空间">
            <button aria-pressed={tab==='carry'} onClick={() => switchView('carry')}>随身背包</button>
            <button aria-pressed={tab==='tactical'} onClick={() => switchView('tactical')}>战术 <small>{tacticalCount}</small></button>
            <button aria-pressed={isVault} onClick={() => switchView('vault')}>专属储藏箱 <small>{vault.length}</small></button>
            <button aria-pressed={showArchived} onClick={() => switchView('archive')} title="收纳不常用物品，不影响装备和属性">
              <Ico d={ARCHIVE} />不常用空间{archivedCount > 0 && <small>{archivedCount}</small>}
            </button>
            <button onClick={() => setShowDeleted(true)} title="物品进入最近删除后 3 回合内可恢复">
              <Ico d={HISTORY} />最近删除{recentlyDeleted.length > 0 && <small>{recentlyDeleted.length}</small>}
            </button>
          </div>
          <button onClick={onClose} className="bp-close" data-escape-close="" title="关闭储存空间">✕</button>
          <div className="bp-filters">
            <div className="bp-find">
              <Ico d={SEARCH} size={16}/>
              <input aria-label="搜索物品" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder="搜索名称、效果、品阶…" />
              {searchQ && <button aria-label="清空搜索" onClick={() => setSearchQ('')}>✕</button>}
            </div>
            <select aria-label="物品排序" className="bp-control" value={sortBy} onChange={(e) => setSortBy(e.target.value as SortKey)}>
              <option value="original">原始顺序</option>
              <option value="name">按名称</option>
              <option value="category">按分类</option>
            </select>
            {!(isVault && locked) && <button className="bp-control" aria-pressed={selectMode}
              onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
              title="批量整理选中物品">
              <Ico d="M4 4h16v16H4zm4 8 3 3 6-6" />{selectMode ? '退出多选' : '批量'}
            </button>}
          </div>
        </header>

        <div className="bp-body">
          <aside className="bp-side">
            <CurrencyBar wallet={currency} />
            <div className="bp-cats">
              <button onClick={() => { setCatOpen(!catOpen); try { localStorage.setItem('drpg-bp-cat-open', catOpen ? '0' : '1'); } catch { /* 会话内生效 */ } }}
                title={catOpen ? '收起分类' : '展开分类'} aria-expanded={catOpen} className="bp-collapse">
                <span>分类筛选</span>
                {!catOpen && filterCat !== 'all' && <span className="text-god">{filterCat}</span>}
                <Ico d="M6 9l6 6 6-6" size={15}/>
              </button>
              {catOpen && <div role="group" aria-label="分类筛选" className="bp-categories">
                <button aria-pressed={filterCat === 'all'} onClick={() => setFilterCat('all')}>全部<small>{visibleCount}</small></button>
                {ITEM_CATEGORIES.filter((c) => catCounts[c]).map((c) => (
                  <button key={c} aria-pressed={filterCat === c} onClick={() => setFilterCat(filterCat === c ? 'all' : c)}>
                    <Ico d={CATEGORY_MARKS[c] ?? BAG} size={16}/>{c}<small>{catCounts[c]}</small>
                  </button>
                ))}
              </div>}
            </div>
          </aside>
          <div className="bp-inventory" key={tab}>
            {isVault && <p className="bp-seal">{locked ? '空间封锁中 · 返回乐园且脱离战斗后可存取' : '封存物品不进入 AI 库存，进入任务世界后封锁。'}</p>}
            {tab==='tactical' && <p className="bp-seal">战斗中优先展示这些物品。可在背包中点开物品或批量整理。</p>}
            {isVault ? (sorted.length ? sorted.map(it=><article className="bp-sealed" key={it.id}>
              <div><strong>{it.name} × {it.quantity}</strong><p>{it.gradeDesc} · {it.category}　{it.effect}</p></div>
              {!locked && (selectMode ? <button className="bp-control" aria-pressed={selectedIds.has(it.id)} onClick={()=>toggleSelect(it.id)}>{selectedIds.has(it.id)?'已选':'选择'}</button> :
              <><button className="bp-control" onClick={()=>transfer('carry',[it])}>取回</button>
              <button className="bp-control" onClick={()=>transfer('tactical',[it])}>转战术</button></>)}
            </article>) : <p className="bp-seal">{vault.length ? '没有匹配物品' : '暂无封存物品。在随身背包中选择「存入专属箱」。'}</p>) :
            filtered.length === 0 ? <EmptyBag archived={showArchived} clear={searchQ || filterCat !== 'all' ? resetFilters : undefined} /> : (
              <>
                {equipped.length > 0 && (
                  <section>
                    <GroupHeader title="已装备" count={equipped.length} />
                    <div className="bp-grid">
                      {equipped.map((it) => <ItemCard key={it.id} item={it} onOpen={() => setDetailItemId(it.id)} />)}
                    </div>
                  </section>
                )}
                {inBag.length > 0 && (
                  <section>
                    <GroupHeader title={showArchived ? '不常用空间' : '背包'} count={inBag.length} />
                    <div className="bp-grid">
                      {inBag.map((it) => {
                        const refs = !selectMode && !showArchived && materials.get(it.name)?.filter(m => !m.category ||
                          m.category === it.category && (m.subType || '') === (it.subType || '') && (m.gradeDesc || '') === (it.gradeDesc || ''));
                        const tile = <ItemCard key={it.id} item={it} onOpen={() => setDetailItemId(it.id)}
                          selectable={selectMode && !isLoanItem(it) && !isBoundScythe(it)} selected={selectedIds.has(it.id)} onToggleSelect={() => toggleSelect(it.id)} />;
                        if (!refs || !refs.length) return tile;
                        return <div key={it.id} className="min-w-0">
                          {tile}
                          <details className="text-xs px-2 text-dim">
                            <summary className="cursor-pointer py-2 text-god">用于 {refs.length} 项配方 · {refs[0].label}</summary>
                            {refs.map(m => <button type="button" key={m.profession + '/' + m.recipeId}
                              className="text-left block w-full py-2" onClick={() => {
                                onClose(); openGrowthPanel('subProf', { profession: m.profession, recipeId: m.recipeId });
                              }}>{m.profession} · {m.label} · 每炉需 {m.qty} 件 ›</button>)}
                          </details>
                        </div>;
                      })}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        </div>

        {itemPhaseLog && !itemPhaseRunning && (
          <p className={`bp-phase truncate ${itemPhaseLog.startsWith('⚠') ? 'text-blood' : 'text-god'}`} role="status" title={itemPhaseLog}>
            {itemPhaseLog}
          </p>
        )}
        {selectMode ? (
          <footer className="bp-foot bp-batch">
            <div className="bp-line">
              <span className="text-god">已选 {selectedCount} 件</span>
              <button onClick={selectAllEligible}>全选（{eligibleInBag.length}）</button>
              <button onClick={() => { setSelectedIds(new Set()); setConfirmBatchDel(false); }}>清空所选</button>
            </div>
            <span className="bp-hint">已装备的物品需先卸下，锁定物不会被删除{inBag.some(isBoundScythe) && '。'+SCYTHE_LOCK}</span>
            <div className="bp-line">
              {tab !== 'carry' && <button className="bp-control" disabled={!selectedCount || (isVault && locked)} onClick={()=>transfer('carry')}>转随身</button>}
              {tab !== 'tactical' && <button className="bp-control" disabled={!selectedCount || (isVault && locked)} onClick={()=>transfer('tactical')}>转战术</button>}
              {!isVault && <button className="bp-control" disabled={!selectedCount || locked} onClick={()=>transfer('vault')}>{locked?'专属箱封锁':'存入专属箱'}</button>}
              {!isVault && !showArchived && <><button className="bp-control bp-danger" data-confirm={confirmBatchDel}
                onClick={() => { if (!confirmBatchDel) { setConfirmBatchDel(true); return; } batchDelete(); }}
                onBlur={() => setConfirmBatchDel(false)} disabled={!deletableSelected.length}
                title="移入最近删除，3 回合内可恢复">
                {confirmBatchDel ? `确认删除 ${deletableSelected.length} 件？` : `删除选中 (${deletableSelected.length})`}
              </button>
              {territoryUnlocked && (
                <button className="bp-control" onClick={batchDeposit} disabled={!selectedCount}
                  title="把勾选的物品一次性存入领地仓库（从背包移出）">
                  存入领地 ({selectedCount})
                </button>
              )}
              </>}<button onClick={exitSelect}>取消</button>
            </div>
          </footer>
        ) : (
          <footer className="bp-foot">
            <span className="bp-total">
              {searchQ || filterCat !== 'all' ? '匹配' : '合计'} {filtered.length} 种 · {filtered.reduce((s, it) => s + it.quantity, 0)} 件
            </span>
            {tab === 'carry' && clearableCount > 0 && (
              <button className="bp-control bp-danger" data-confirm={confirmClear}
                onClick={() => { if (!confirmClear) { setConfirmClear(true); return; } clearBag(); setConfirmClear(false); }}
                onBlur={() => setConfirmClear(false)} title="清空背包内未装备、未锁定的物品（已装备与已锁定的会保留）">
                <Ico d={ICO_TRASH} />{confirmClear ? `确认清空 ${clearableCount} 件？` : '清空背包'}
              </button>
            )}
            {onManualUpdate && (
              <button className="bp-control bp-refresh" onClick={onManualUpdate} disabled={itemPhaseRunning || manualBlocked}
                title={manualBlocked ? '请先完成当前回合或处理未完成的回合' : '调用物品管理 API，根据最近一次正文更新背包'}>
                <Ico d="M4 10A8 8 0 0118 6l2 3m0-6v6h-6m6 5A8 8 0 016 18l-2-3m0 6v-6h6" />
                {itemPhaseRunning ? '更新中…' : '手动更新'}
              </button>
            )}
          </footer>
        )}
      </div>

      {/* ── 物品详情浮窗 ── */}
      {detailItem && (
        <ItemDetailModal
          item={detailItem}
          onClose={() => setDetailItemId(null)}
        />
      )}

      {/* ── 最近删除（回收站）面板 ── */}
      {showDeleted && (
        <div className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setShowDeleted(false); }}>
          <div data-sheet="Backpack" className="w-full max-w-2xl max-h-[82dvh] flex flex-col rounded-2xl border border-edge bg-void shadow-[0_0_60px_rgba(0,0,0,0.8)] overflow-hidden">
            <header data-sheet-head="" className="shrink-0 flex items-center gap-2 px-3 py-3 border-b border-edge bg-panel">
              <Ico d={HISTORY} size={20}/>
              <div className="flex-1 min-w-0">
                <div data-sheet-title="" className="text-sm font-bold text-slate-100">最近删除</div>
                <div className="text-[12px] font-mono text-dim">共 {recentlyDeleted.length} 件 · 3 回合后彻底清除</div>
              </div>
              {recentlyDeleted.length > 0 && (
                <button
                  onClick={() => { if (!confirmClearDel) { setConfirmClearDel(true); return; } clearRecentlyDeleted(); setConfirmClearDel(false); }}
                  onBlur={() => setConfirmClearDel(false)}
                  className={`px-3 py-1.5 border rounded-lg text-sm font-mono transition-colors ${confirmClearDel ? 'border-blood/60 text-blood bg-blood/10' : 'border-edge text-dim hover:border-blood/40 hover:text-blood'}`}>
                  {confirmClearDel ? '确认清空？' : '清空'}
                </button>
              )}
              <button data-sheet-close="" title="关闭" onClick={() => setShowDeleted(false)} className="text-dim hover:text-blood text-lg">✕</button>
            </header>
            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {recentlyDeleted.length === 0 ? (
                <div className="text-center text-dim text-sm font-mono py-16">暂无最近删除的物品
                  <div className="text-[12px] mt-1 text-dim">被 AI 误删 / 消耗的物品会暂存在这里，可点「恢复」找回</div>
                </div>
              ) : recentlyDeleted.map((it) => {
                const remain = 3 - (itemTurn - it.deletedTurn);
                return (
                  <div key={it.id} className="flex items-center gap-3 rounded-lg border border-edge bg-panel/50 px-3 py-2">
                    <Ico d={CATEGORY_MARKS[it.category] ?? BAG} size={20}/>
                    <div className="min-w-0 flex-1">
                      <div className={`text-sm font-semibold truncate ${gradeNameClass(it.gradeDesc)}`}>{it.name}{it.quantity > 1 ? <span className="text-dim font-mono"> ×{it.quantity}</span> : null}</div>
                      <div className="text-[11px] font-mono text-dim truncate">{[it.category, it.gradeDesc].filter(Boolean).join(' · ')} · {remain > 0 ? `${remain} 回合后清除` : '即将清除'}</div>
                      {(it.deleteKind || it.deleteReason) && (
                        <div className="text-[11px] font-mono mt-0.5 flex items-center gap-1.5 min-w-0">
                          <span className={`shrink-0 px-1 rounded border ${it.deleteKind === 'used'
                            ? 'text-sky-300/90 border-sky-500/40 bg-sky-900/20'
                            : 'text-amber-300/90 border-amber-500/40 bg-amber-900/20'}`}>
                            {it.deleteKind === 'used' ? '已使用' : '损坏丢弃'}
                          </span>
                          {it.deleteReason && <span className="text-dim truncate min-w-0" title={it.deleteReason}>{it.deleteReason}</span>}
                        </div>
                      )}
                    </div>
                    <button onClick={() => restoreDeleted(it.id)} title="恢复回背包"
                      className="shrink-0 px-2.5 py-1 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 rounded-lg text-[12px] font-mono transition-colors">↺ 恢复</button>
                  </div>
                );
              })}

              {/* 物品离场流水：转出/合并/守护捞回 等不进回收站的离场也可查（回答「东西去哪了」） */}
              {getItemLog().length > 0 && (
                <div className="mt-3 pt-3 border-t border-edge/50">
                  <div className="text-[12px] font-mono text-dim mb-1.5 px-0.5">物品离场流水 · 末 {Math.min(getItemLog().length, 40)} 条（含转出 / 合并 / 守护捞回，未必可恢复，仅供查证去向）</div>
                  <div className="space-y-1">
                    {getItemLog().slice(-40).reverse().map((e, i) => (
                      <div key={i} className="flex items-center gap-2 text-[11px] font-mono px-2 py-1 rounded bg-panel/30 border border-edge/40">
                        <span className="shrink-0 text-dim">回合{e.turn}</span>
                        <span className="shrink-0 px-1 rounded border border-edge text-dim/75">{e.op}</span>
                        <span className="text-slate-300/90 truncate">{e.name}</span>
                        {e.detail && <span className="text-dim/45 truncate min-w-0" title={e.detail}>· {e.detail}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
