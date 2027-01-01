import { VenueHeader } from './VenueHeader';
import GameGlyph from './GameGlyph';
import { ForgeEmpty, ForgeIcon, ForgeSearch } from './ForgeKit';
import { useState, useEffect, useRef } from 'react';
import { useItems, gradeNameClass, splitAffixEntries, ITEM_GRADES, type InventoryItem } from '../store/itemStore';
import { useEnhance, hydrateEnhancePortraits, type EnhanceSession } from '../store/enhanceStore';
import { useLocks } from '../store/lockStore';
import { useSettings } from '../store/settingsStore';
import { ItemIcon } from './itemEffects/ItemIcon';
import { AtlasButton } from './resonance/AtlasButton';
import { ForgeMark } from './resonance/ForgeMark';
import { Resonance } from './resonance/Resonance';
import {
  MAX_ENHANCE, PITY_THRESHOLD,
  enhancedCombat, parseScore, SCORE_PER_LEVEL,
  type EnhanceOutcome,
} from '../systems/enhanceEngine';
import { loadBossManifest, pickStagePortrait, type BossManifest } from '../systems/enhanceBosses';
import { nextGradeOf, ascendCost, isAscendable, planAscendPayment, type AscendPreview, type NameChoice } from '../systems/equipAscend';
import { bindsTrueName, chosenName } from '../systems/forgeRules';
import { formatPark, SOUL_TO_PARK } from '../systems/itemPricing';
import { useEquipCraft } from '../store/equipCraftStore';
import {
  potentialLeft, potentialMax, craftStateOf, canCraft, craftCost, planCraftPayment, isPreviewMode,
  canInfuse, expectedValue, ESSENCE_GRADE_GAP, OUTCOME_LABEL,
  type CraftPreview, type CraftProcessDef,
} from '../systems/equipCraft';
import { uploadLocal } from '../systems/workshop';
import GemPanel from './GemPanel';
import { OUTCOME_TEXT, performEnhancement, quoteEnhancement, canSelectEquipment, enhancementBaseScore } from '../systems/enhanceAttempt';
import { manufacturingError } from '../systems/manufacturingCommon';
import './EnhancePanel.css';

export interface EnhanceFinalizeArgs { itemId: string; target?: InventoryItem; startLevel: number; newLevel: number; tendency?: string; }
export interface FinalizeStatus { ok: boolean; changed: boolean; error?: string; }
export type AscendResult = { ok: true; preview: AscendPreview } | { ok: false; error: string };
export type CraftResult = { ok: true; preview: CraftPreview } | { ok: false; error: string };
export type ProcessGenResult = { ok: true; def: CraftProcessDef } | { ok: false; error: string };

/* 词缀/效果拆条复用 itemStore 的 splitAffixEntries（吃字符串/数组/对象/JSON 串，绝不吐 [object Object]），
   不再本地弱实现——旧本地版对对象只 String() → 频道交易物品在强化所也会显示 [object Object]。 */

type WorkMode = 'enhance' | 'ascend' | 'craft';

const rateText = (rate: number) => rate > 0.9999 && rate < 1 ? '>99.99%' : rate > 0 && rate < 0.0001 ? '<0.01%' : `${Number((rate * 100).toFixed(2))}%`;
const singleEquipment = (it: InventoryItem) => it.quantity === 1 && canSelectEquipment(it);

function EquipmentRack({ mode, items, selected, onSelect, busy }: {
  mode: WorkMode;
  items: InventoryItem[];
  selected?: string;
  onSelect: (id: string) => void;
  busy?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const term = query.trim().toLowerCase();
  const current = items.find(it => it.id === selected);
  const matches = term ? items.filter(it => [it.id, it.name, it.gradeDesc, it.category].join(' ').toLowerCase().includes(term)) : items;
  const open = !current || expanded;

  return (
    <section className="temper-rack" aria-label="选择装备">
      <div className="temper-label">
        <ForgeIcon id="equip" size={18} />
        <h3>选择装备</h3><small>{items.length} 件</small>
        {current && <button type="button" className="temper-toggle" aria-expanded={open}
          onClick={() => setExpanded(v => !v)}>{open ? '收起' : '更换'} <GameGlyph name="down" size={15} /></button>}
      </div>
      {current && !open && <button className="temper-current" onClick={() => setExpanded(true)} aria-label={`更换装备，当前为${current.name} ${current.id}`}>
        <ItemIcon item={current} size={32} />
        <span className={gradeNameClass(current.gradeDesc)}>{current.id} · {current.name}</span>
        {mode === 'enhance' ? <ForgeMark item={current} compact/> : <small>{current.gradeDesc}</small>}
      </button>}
      <div className="temper-rack-body" data-open={open}>
        {(items.length > 5 || query) && <ForgeSearch value={query} onChange={setQuery} label="搜索装备、编号、品级或类别" />}
        <div className="temper-list">
          {!items.length ? <ForgeEmpty id="equip" compact heading="暂无可用装备" />
            : matches.length === 0 ? <p>没有符合条件的装备</p>
            : matches.map(it => (
              <button key={it.id} disabled={busy} aria-pressed={it.id === selected}
                onClick={() => { onSelect(it.id); setExpanded(false); }} title={it.name + ' · ' + it.id}>
                <ItemIcon item={it} size={36}/>
                <span className="temper-item">
                  <strong className={gradeNameClass(it.gradeDesc)}>{it.name}</strong>
                  <small>{it.id} · {it.gradeDesc || it.category}
                    {it.equipped && <em>装备中</em>}
                    {mode === 'ascend' && !!it.ascendLv && <em>进阶 ×{it.ascendLv}</em>}
                  </small>
                </span>
                {mode === 'enhance' && <ForgeMark item={it} compact/>}
                {mode === 'ascend' && !isAscendable(it) && <small>已顶格</small>}
                {mode === 'craft' && <span className="temper-potential">
                  {craftStateOf(it).corrupted && <b>{craftStateOf(it).bricked ? '残骸' : '已腐蚀'}</b>}
                  <span>潜力 {potentialLeft(it)}/{potentialMax(it)}</span>
                  <progress aria-label="剩余锻造潜力" value={potentialLeft(it)} max={potentialMax(it)}/>
                </span>}
              </button>
            ))}
        </div>
      </div>
    </section>
  );
}

// 锻台上的刻度始终在装备画布外，不改动装备本身的品级着色与动画。
function ForgeDial() {
  return <svg className="temper-dial" viewBox="-130 -130 260 260" fill="none" stroke="currentColor" aria-hidden="true">
    <circle r="114" strokeOpacity=".33"/>
    <circle r="108" strokeWidth="5" strokeDasharray="1 6.069" strokeOpacity=".5" />
    <circle r="100" strokeOpacity=".6" />
    <circle r="91" strokeDasharray="22 3 43 3.47" strokeOpacity=".28"/>
    {Array.from({ length: 8 }, (_, i) => <g key={i} transform={`rotate(${45 * i})`}>
      <path d="M-24 -111 -10 -114 0 -125 10 -114 24 -111" strokeOpacity=".75"/>
      <path d="M0 -120 5 -113 0 -98 -5 -113Z" fill="currentColor" fillOpacity=".6" strokeWidth=".6"/>
      <path d="M-14 -99 -5 -94 0 -86 5 -94 14 -99" strokeOpacity=".7"/>
    </g>)}
  </svg>;
}

function ForgeSlot({ item, outcome, animate }: { item?: InventoryItem | null; outcome?: EnhanceOutcome | null; animate?: boolean }) {
  return (
    <div className="temper-stage">
      <ForgeDial />
      {outcome && <div className={`absolute w-40 h-40 rounded-full enh-flash ${outcome === 'destroy' ? 'bg-red-500/40' : outcome === 'reset' ? 'bg-rose-500/30' : outcome === 'crit' ? 'bg-fuchsia-400/40' : outcome === 'success' || outcome === 'guaranteed' ? 'bg-amber-300/40' : 'bg-slate-500/15'}`} />}
      <div className={`temper-relic ${outcome ? 'enh-' + outcome : ''}`}>
        {item ? animate ? <Resonance kind="gear" item={item}/> : <ItemIcon item={item} size="var(--temper-icon)" />
          : <ForgeIcon slot="weapon" size={70} />}
      </div>
    </div>
  );
}

export default function EnhancePanel({
  onClose, onBanter, onFinalize, onAscend, onAscendConfirm,
  onCraft, onCraftConfirm, onExtractEssence, onGenProcess,
}: {
  onClose: () => void;
  onBanter: () => Promise<string>;
  onFinalize: (args: EnhanceFinalizeArgs) => Promise<FinalizeStatus>;
  onAscend: (args: { itemId: string; tendency?: string }) => Promise<AscendResult>;
  onAscendConfirm: (preview: AscendPreview, choice?: NameChoice, lockName?: boolean) => { ok: boolean; error?: string };
  onCraft: (args: { itemId: string; processId: string; essenceId?: string; tendency?: string }) => Promise<CraftResult>;
  onCraftConfirm: (preview: CraftPreview) => { ok: boolean; error?: string };
  onExtractEssence: (itemId: string, affixIndex: number, expected?: InventoryItem) => { ok: boolean; error?: string; name?: string };
  onGenProcess: (prompt: string) => Promise<ProcessGenResult>;
}) {
  const items          = useItems((s) => s.items);
  const currency       = useItems((s) => s.currency);
  useLocks(s => s.locks);

  const settings   = useEnhance((s) => s.settings);
  const pity       = useEnhance((s) => s.pity);
  const session    = useEnhance((s) => s.session);
  const selectBoss = useEnhance((s) => s.selectBoss);
  const startSession = useEnhance((s) => s.startSession);
  const endSession   = useEnhance((s) => s.endSession);

  const tables = settings.tables;
  const bosses = settings.bosses;
  const boss   = bosses.find((b) => b.id === settings.selectedBossId) ?? bosses[0];

  const [useProtect, setUseProtect] = useState(false);
  const [useAmulet, setUseAmulet]   = useState(false);
  const [fx, setFx]         = useState<EnhanceOutcome | null>(null);
  const [dying, setDying]   = useState<InventoryItem | null>(null);  // 损毁动画用的快照（物品已从 store 移除）
  const [rolling, setRolling] = useState(false);
  const [warn, setWarn]     = useState('');
  const [banter, setBanter] = useState('');
  const [banterLoading, setBanterLoading] = useState(false);
  const [manifest, setManifest] = useState<BossManifest | null>(null);
  const [portraitUrl, setPortraitUrl] = useState<string | null>(null);
  const [gemsOpen, setGemsOpen] = useState(false);
  const [tab, setTab] = useState<'enhance' | 'ascend' | 'craft'>('enhance');   // ⚒ 强化 / 🔼 品级进阶 / 🔨 工艺 页签
  const [finalizing, setFinalizing] = useState(false);   // 结束强化的收尾 AI 调用中（显示"正在为您强化装备"）
  const [tendency, setTendency] = useState('');   // 玩家指定的词缀/效果生成方向（攻击类/辅助类/挖矿类…），收尾时传给 AI 按此方向生成
  const [finalizeResult, setFinalizeResult] = useState<{ status: 'ok' | 'fail'; name: string; level: number; affix: string; effect: string; error?: string; args: EnhanceFinalizeArgs } | null>(null);  // 收尾结果（成功展示词缀/效果，失败显示原因+重试）
  const fxTimer = useRef<ReturnType<typeof setTimeout>>();

  const candidates = items.filter(canSelectEquipment)
    .sort((a, b) => (Number(b.equipped) - Number(a.equipped)) || ((b.enhanceLevel ?? 0) - (a.enhanceLevel ?? 0)));

  const selItem = session ? candidates.find((x) => x === session.target) ?? null : null;
  const displayItem = dying ?? selItem;
  const level = displayItem?.enhanceLevel ?? 0;
  const effects = useSettings(s => s.holoCardFx);
  const showForge = effects && level > 0;

  // 挂载：回填上传立绘 + 加载分阶段立绘清单 + 自动选中第一件可强化装备
  useEffect(() => {
    hydrateEnhancePortraits();
    loadBossManifest().then(setManifest).catch(() => {});
    if (!useEnhance.getState().session) {
      const c = useItems.getState().items.filter(canSelectEquipment)
        .sort((a, b) => (Number(b.equipped) - Number(a.equipped)) || ((b.enhanceLevel ?? 0) - (a.enhanceLevel ?? 0)));
      if (c[0]) startSession(c[0].id, c[0].name, c[0].enhanceLevel ?? 0, Math.max(c[0].enhanceLevel ?? 0, c[0].maxEnhanceLevel ?? 0));
    }
    return () => clearTimeout(fxTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 立绘：有文件夹则按当前强化等级取对应阶段的随机一张（每次等级变化/换老板都重新随机），否则回退上传立绘
  useEffect(() => {
    if (!boss) { setPortraitUrl(null); return; }
    const fromFolder = pickStagePortrait(manifest, boss.portraitFolder, level);
    setPortraitUrl(fromFolder ?? boss.portrait ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest, boss?.id, level]);

  /* 词缀按「历史最高强化等级」生成。基线 base = 持久化的 affixLevel（已 AI 结算到的等级），所以**退出重开待结算依然在**；
     待结算 = floor(峰值/3) > floor(base/3)，跨几档就该生成/升级几次。降级/归零不掉词缀（只降攻防/评分），爬回旧峰不重复生成。 */
  const peakGain = (sess: EnhanceSession) => {
    const it = useItems.getState().items.find((x) => x === sess.target);
    const base = it?.affixLevel ?? sess.startMax;                          // 已结算到的等级（持久化）；缺省回退本轮起始峰值
    const newMax = Math.max(base, it?.maxEnhanceLevel ?? sess.curLevel);   // 历史最高峰值
    const gained = !!it && canSelectEquipment(it) && !sess.destroyed && Math.floor(newMax / 3) > Math.floor(base / 3);
    return { base, newMax, gained };
  };
  const finalizeIfGained = () => {
    const sess = useEnhance.getState().session;
    if (!sess) return;
    const { base, newMax, gained } = peakGain(sess);
    if (gained) onFinalize({ itemId: sess.itemId, target: sess.target, startLevel: base, newLevel: newMax, tendency: tendency.trim() || undefined });
  };

  const pickItem = (id: string) => {
    if (selItem && session?.itemId === id && session.curLevel === level) return;
    finalizeIfGained();
    endSession();
    const it = candidates.find((x) => x.id === id);
    if (it) startSession(it.id, it.name, it.enhanceLevel ?? 0, Math.max(it.enhanceLevel ?? 0, it.maxEnhanceLevel ?? 0));
    setBanter(''); setWarn(''); setUseProtect(false); setUseAmulet(false); setTendency('');
  };

  const handleClose = () => { if (finalizing) return; finalizeIfGained(); endSession(); onClose(); };

  // 调一次收尾 AI，把结果（成功/失败/无改动）整理成结果面板数据（加载遮罩由 finalizing 控制）
  const runFinalize = async (args: EnhanceFinalizeArgs) => {
    setFinalizing(true);
    const st = await onFinalize(args).catch((error: unknown) => ({ ok: false, changed: false, error: manufacturingError(error) }));
    setFinalizing(false);
    const upd = useItems.getState().items.find((x) => x.id === args.itemId);
    const okChanged = st.ok && st.changed;
    setFinalizeResult({
      status: okChanged ? 'ok' : 'fail',
      name: upd?.name ?? '', level: args.newLevel,
      affix: upd?.affix ?? '', effect: upd?.effect ?? '',
      error: okChanged ? undefined : (st.error ?? '收尾未生效'),
      args,
    });
  };
  // 结束强化：本轮峰值跨入新档 → 调收尾 AI（加载遮罩→结果面板），否则直接结束本轮
  const endEnhance = async () => {
    const sess = useEnhance.getState().session;
    if (!sess || finalizing) return;
    const { base, newMax, gained } = peakGain(sess);
    if (gained) { await runFinalize({ itemId: sess.itemId, target: sess.target, startLevel: base, newLevel: newMax, tendency: tendency.trim() || undefined }); return; }
    endSession();
    setBanter(''); setWarn(''); setUseProtect(false); setUseAmulet(false); setTendency('');
  };
  // 失败后「仅重试词缀」：用同样的参数再调一次收尾 AI
  const retryFinalize = () => { if (finalizeResult && !finalizing) runFinalize({ ...finalizeResult.args, tendency: tendency.trim() || finalizeResult.args.tendency }); };
  // 关闭强化结果面板 → 真正结束本轮
  const closeResult = () => {
    setFinalizeResult(null);
    endSession();
    setBanter(''); setWarn(''); setUseProtect(false); setUseAmulet(false); setTendency('');
  };

  const cycleBoss = (dir: 1 | -1) => {
    if (bosses.length < 2) return;
    const i = Math.max(0, bosses.findIndex((b) => b.id === boss?.id));
    selectBoss(bosses[(i + dir + bosses.length) % bosses.length].id);
    setBanter('');
  };

  const askBanter = async () => {
    if (banterLoading || !boss) return;
    setBanterLoading(true);
    try { const t = await onBanter(); if (t) setBanter(t.trim()); }
    catch { /* ignore */ }
    finally { setBanterLoading(false); }
  };

  // 费用（含勾选的保护石/强化符）
  const quote = selItem && quoteEnhancement(selItem, settings, pity, useProtect, useAmulet);
  const totalCost = quote?.cost ?? 0;
  const shownScore = displayItem ? parseScore(enhancementBaseScore(displayItem)) : 0;
  const pityReady   = pity >= PITY_THRESHOLD;
  const atMax       = level >= MAX_ENHANCE;
  const blocked = !settings.enabled ? '强化已停用' : !boss ? '未设置强化师'
    : session?.curLevel !== level ? '请重新选择装备' : atMax ? `已满级 +${MAX_ENHANCE}`
    : !quote ? '请检查强化设置' : currency.乐园币 < totalCost ? '乐园币不足' : '';
  const canEnhance = !!selItem && !rolling && !blocked;
  const currentCombat = enhancedCombat(displayItem?.combatStat, level)?.enhanced ?? displayItem?.combatStat;
  const nextCombat = !atMax && enhancedCombat(displayItem?.combatStat, level + 1)?.enhanced;
  const settlement = session && peakGain(session);
  const risk = pityReady ? '本次消耗保底，必升 1 级' : quote?.rate === 1 ? '本次必成'
    : quote?.useProtect ? '保护石生效，失败保留原级'
    : quote?.failure === 'destroy' ? (selItem?.gems?.length ? `失败分解装备，返还 ${selItem.gems.length} 颗宝石` : '失败将分解装备，无法找回')
    : quote?.failure === 'reset' ? '失败将归零至 +0'
    : quote?.failure === 'downgrade' ? `失败降至 +${level - 1}` : '失败不降级';

  const doEnhance = () => {
    if (!canEnhance || !selItem || !boss) return;
    let result;
    try { result = performEnhancement(selItem, useProtect, useAmulet, { settings, session, pity }); }
    catch (error) { setWarn(manufacturingError(error)); return; }
    const affected = useEnhance.getState().session;
    setWarn('');
    setRolling(true);
    if (result.outcome === 'destroy') setDying(selItem);

    setFx(result.outcome);
    clearTimeout(fxTimer.current);
    fxTimer.current = setTimeout(() => {
      setFx(null);
      setRolling(false);
      if (result.outcome === 'destroy') {
        setDying(null);
        if (useEnhance.getState().session === affected) endSession();
      }
    }, result.outcome === 'destroy' ? 900 : 760);
  };

  const OUTCOME_CLS: Record<EnhanceOutcome, string> = {
    success: 'text-emerald-300', crit: 'text-fuchsia-300', guaranteed: 'text-cyan-300', fail: 'text-dim/55', downgrade: 'text-orange-300', reset: 'text-rose-400', destroy: 'text-blood',
  };

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[65] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3"
         onClick={(e) => { if (e.target === e.currentTarget) handleClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="装备强化所" data-sheet="Enhance" className="venue venue-enhance forge-desk forge-enhance relative w-full h-[92dvh] overflow-hidden flex flex-col">
        <VenueHeader id="enhance" title="装备强化所" subtitle={settings.enabled ? '乐园 · 营业中' : '装备强化已停用'} onClose={handleClose}>
          <button className="temper-gems" onClick={() => setGemsOpen(true)} title="宝石商店 / 镶嵌">
            <ForgeIcon slot="treasure" size={18}/>宝石
          </button>
        </VenueHeader>
        <div className="temper-nav">
          <div role="group" aria-label="锻造方式">
            <button aria-pressed={tab === 'enhance'} onClick={() => setTab('enhance')}><ForgeIcon id="equip" size={18}/>强化</button>
            <button aria-pressed={tab === 'ascend'} onClick={() => setTab('ascend')}><ForgeIcon id="loadout" size={18}/>品级进阶</button>
            <button aria-pressed={tab === 'craft'} onClick={() => setTab('craft')}><ForgeIcon id="craft" size={18}/>工艺</button>
          </div>
          {tab === 'enhance' ?
            <div className="temper-pity" title={`装备分解时累计 1 次，满 ${PITY_THRESHOLD} 次后下次强化必成`}>
              <span>爆装保底</span>
              <progress aria-label="保底进度" max={PITY_THRESHOLD} value={Math.min(pity, PITY_THRESHOLD)} />
              <strong>{Math.min(pity, PITY_THRESHOLD)} / {PITY_THRESHOLD}{pityReady ? ' · 必成' : ''}</strong>
            </div>
          : <div className="temper-wallet">乐园币 <strong>{currency.乐园币.toLocaleString()}</strong> 灵魂钱币 <strong>{currency.灵魂钱币.toLocaleString()}</strong></div>}
        </div>
        {gemsOpen && <GemPanel onClose={() => setGemsOpen(false)} />}

        {/* 收尾 AI 调用中：正在为您强化装备 */}
        {finalizing && (
          <div className="absolute inset-0 z-[60] bg-void/85 backdrop-blur-sm flex flex-col items-center justify-center gap-3">
            <div className="w-12 h-12 rounded-full border-2 border-god/30 border-t-god animate-spin" />
            <div className="text-base font-bold text-god god-glow">✨ 正在为您强化装备…</div>
            <div className="text-[12px] font-mono text-dim/50">AI 正在刷新装备词缀与效果，请稍候</div>
          </div>
        )}

        {/* 收尾结果：成功→展示词缀/效果（分条）；失败/无改动→显示原因 + 仅重试词缀 */}
        {finalizeResult && (() => {
          const fr = finalizeResult;
          const resultItem = items.find(it => it.id === fr.args.itemId);
          const ok = fr.status === 'ok';
          const affixList = splitAffixEntries(fr.affix);
          const effectList = splitAffixEntries(fr.effect);
          return (
            <div className="temper-result absolute inset-0 z-[61] bg-void/90 backdrop-blur-sm flex items-center justify-center p-5"
                 onClick={(e) => { if (e.target === e.currentTarget) closeResult(); }}>
              <div className={`w-full max-w-md rounded-2xl border bg-panel overflow-hidden ${ok ? 'border-amber-400/40 shadow-[0_0_50px_rgba(251,191,36,0.18)]' : 'border-blood/50 shadow-[0_0_50px_rgba(239,68,68,0.18)]'}`}>
                <div className={`px-4 py-3 border-b border-edge text-center ${ok ? 'bg-amber-400/10' : 'bg-blood/10'}`}>
                  <div className={`text-base font-bold god-glow ${ok ? 'text-amber-200' : 'text-blood'}`}>{ok ? '✨ 强化完成' : '⚠ 强化收尾失败'}</div>
                  <div className="flex items-center justify-center gap-2 text-[13px] font-bold text-slate-100 mt-0.5">
                    <span className="truncate">{fr.name}</span>
                    {resultItem && <ForgeMark item={resultItem}/>}
                  </div>
                  {resultItem && fr.level !== (resultItem.enhanceLevel ?? 0) &&
                    <div className="mt-1 text-xs text-dim">当前 +{resultItem.enhanceLevel ?? 0} · 词缀结算峰值 +{fr.level}</div>}
                </div>
                <div className="p-4 space-y-3 max-h-[52dvh] overflow-y-auto onscene-scroll">
                  {!ok && (
                    <div className="rounded-lg border border-blood/40 bg-blood/5 px-3 py-2 text-[12.5px] text-blood/90 leading-snug">
                      收尾未生效：{fr.error}
                      <div className="text-dim/50 text-[11.5px] mt-1">强化等级与进度已保留。重试只请求词缀，不再掷骰或扣除游戏币。模型接口仍可能计费。</div>
                    </div>
                  )}
                  <div>
                    <div className="text-[11px] font-mono text-dim/40 mb-1">⚔ 词缀 affix</div>
                    {affixList.length
                      ? <div className="space-y-1.5">{affixList.map((a, i) => <div key={i} className="text-[13px] leading-relaxed text-amber-200/90 border-l-2 border-amber-400/30 pl-2">{a}</div>)}</div>
                      : <span className="text-[13px] text-dim/40">（无）</span>}
                  </div>
                  <div>
                    <div className="text-[11px] font-mono text-dim/40 mb-1">✦ 效果 effect</div>
                    {effectList.length
                      ? <div className="space-y-1.5">{effectList.map((a, i) => <div key={i} className="text-[13px] leading-relaxed text-slate-200/90 border-l-2 border-god/30 pl-2">{a}</div>)}</div>
                      : <span className="text-[13px] text-dim/40">（无）</span>}
                  </div>
                </div>
                <div className="p-3 border-t border-edge flex gap-2">
                  {!ok && (
                    <button onClick={retryFinalize} disabled={finalizing}
                      className="flex-1 py-2 rounded-xl text-sm font-bold border border-amber-400/50 text-amber-200 bg-amber-400/10 hover:bg-amber-400/20 disabled:opacity-40">
                      {finalizing ? '重试中…' : '🔄 仅重试词缀'}
                    </button>
                  )}
                  <button onClick={closeResult} className={`${ok ? 'w-full' : 'flex-1'} py-2 rounded-xl text-sm font-bold border border-god/50 text-god bg-god/10 hover:bg-god/20`}>确定</button>
                </div>
              </div>
            </div>
          );
        })()}

        {tab === 'ascend' && <AscendView onAscend={onAscend} onAscendConfirm={onAscendConfirm} />}
        {tab === 'craft' && <CraftView onCraft={onCraft} onCraftConfirm={onCraftConfirm} onExtractEssence={onExtractEssence} onGenProcess={onGenProcess} />}

        {tab === 'enhance' && (
          <div className="temper-work" data-active={!!selItem}>
            <div className="temper-content">
              <aside className="temper-stock">
                <EquipmentRack mode="enhance" items={candidates} selected={selItem?.id} onSelect={pickItem} busy={rolling}/>
                <div className="temper-smith">
                  <button className="temper-portrait" onClick={askBanter} disabled={!boss || banterLoading}
                    title="与强化师交谈" aria-label={`与${boss?.name ?? '强化师'}交谈`}>
                    {portraitUrl ? <img src={portraitUrl} alt={boss?.name} onError={() => setPortraitUrl(null)} />
                      : <i className="temper-smith-backdrop" aria-hidden="true"/>}
                    <span><GameGlyph name="chat" size={16} /> 交谈</span>
                  </button>
                  <div className="temper-master">
                    <button disabled={bosses.length < 2} aria-label="上一位强化师" onClick={() => cycleBoss(-1)}><GameGlyph name="down"/></button>
                    <div><small>强化师{boss?.gender && ` · ${boss.gender}`}</small><strong>{boss?.name ?? '未设置'}</strong></div>
                    <button disabled={bosses.length < 2} aria-label="下一位强化师" onClick={() => cycleBoss(1)}><GameGlyph name="down"/></button>
                  </div>
                  {(banterLoading || banter) && <p role="status">{banterLoading ? '正在回应…' : `「${banter}」`}</p>}
                </div>
              </aside>

              <section className="temper-anvil" aria-label="装备预览">
                <div className="temper-label">
                  <span>{displayItem ? [displayItem.gradeDesc,displayItem.category].filter(Boolean).join(' · ') : '强化台'}</span>
                  <AtlasButton item={displayItem ?? undefined}/>
                </div>
                <ForgeSlot item={displayItem} outcome={fx} animate={showForge}/>
                {displayItem ? <>
                  <div className="temper-name">
                    {showForge && displayItem.image && <ItemIcon item={displayItem} size={36}/>}
                    <strong className={gradeNameClass(displayItem.gradeDesc)}>{displayItem.name}</strong>
                    {!showForge && <ForgeMark item={displayItem}/>}
                  </div>
                  {fx && <div role="status" className={`text-center font-bold ${OUTCOME_CLS[fx]}`}>{OUTCOME_TEXT[fx]}</div>}
                  <dl className="temper-stats">
                    <div>
                      <dt>评分</dt>
                      <dd>{shownScore}
                        {!atMax && !dying && <><span>→</span><b>{shownScore + SCORE_PER_LEVEL}</b></>}
                      </dd>
                    </div>
                    {currentCombat && <div>
                      <dt>攻防</dt>
                      <dd>{currentCombat}
                        {!dying && nextCombat && nextCombat !== currentCombat && <><span>→</span><b>{nextCombat}</b></>}
                      </dd>
                    </div>}
                  </dl>
                  {(displayItem.affix || displayItem.effect) && (
                    <div className="temper-affixes">
                      {displayItem.affix && <div><h3>词缀</h3>
                        {splitAffixEntries(displayItem.affix).map((a, i) => <p key={i}>{a}</p>)}</div>}
                      {displayItem.effect && <div><h3>效果</h3>
                        {splitAffixEntries(displayItem.effect).map((a, i) => <p key={i}>{a}</p>)}</div>}
                    </div>
                  )}
                  {session && session.log.length > 0 && (
                    <details className="temper-history">
                      <summary>本轮记录 · 已花费 {session.spent.toLocaleString()} 乐园币</summary>
                      <p>成功 {session.success} · 失败 {session.fail} · 降级 {session.downgrade} · 归零 {session.reset} · 分解 {session.destroy}</p>
                      {session.log.map((l, i) => <div key={i} className={OUTCOME_CLS[l.outcome]}>
                        {OUTCOME_TEXT[l.outcome]}{l.level >= 0 ? ` → +${l.level}` : ''} · {rateText(l.rate)} · {l.cost.toLocaleString()} 乐园币
                      </div>)}
                    </details>
                  )}
                </> : <div className="temper-empty">
                  <strong>{candidates.length ? '选择一件装备开始强化' : '暂无可强化装备'}</strong>
                  <p>武器、防具、饰品、特殊物品和法宝均可强化。</p>
                </div>}
              </section>

              <section className="temper-config" aria-label="强化选项">
                {selItem ? <>
                  <div className="temper-chance">
                    <div>
                      <small>强化等级</small>
                      <div>{level ? <ForgeMark item={selItem}/> : <b>+0</b>}
                        {!atMax && <><span>→</span><ForgeMark item={{ ...selItem, enhanceLevel: level + 1 }}/></>}
                      </div>
                    </div>
                    <div>
                      <small>实际成功率</small>
                      <b>{quote ? rateText(quote.rate) : '—'}</b>
                      {quote && quote.quotedRate !== quote.rate && <small>师傅报称 {rateText(quote.quotedRate)}</small>}
                    </div>
                  </div>
                  {quote && <>
                    {selItem.quantity > 1 && <p className="temper-pending">共 {selItem.quantity} 件，本次仅强化其中 1 件。</p>}
                    {quote.critChance > 0 && <p className="temper-pending">成功后有 {rateText(quote.critChance)} 概率跳至 +{level + 2}。</p>}
                    <div className="temper-cost">
                      <div><span>基础费用</span><b>{quote.baseCost.toLocaleString()}</b></div>
                      <label>
                        <input type="checkbox" checked={quote.useProtect} disabled={!quote.canProtect} onChange={e => setUseProtect(e.target.checked)} />
                        <span>强化保护石<small>{quote.canProtect ? '防止归零或分解' : quote.rate === 1 ? '必成，无需保护' : `+${Math.min(tables.resetFloor, tables.destroyFloor)} 起可用`}</small></span>
                        <b>{quote.canProtect ? '+' + quote.protect.toLocaleString() : '—'}</b>
                      </label>
                      <label>
                        <input type="checkbox" checked={quote.useAmulet} disabled={!quote.amuletGain} onChange={e => setUseAmulet(e.target.checked)} />
                        <span>强化符<small>{quote.amuletGain ? '成功率 +' + rateText(quote.amuletGain) : '无需使用'}</small></span>
                        <b>{quote.amuletGain ? '+' + quote.amulet.toLocaleString() : '—'}</b>
                      </label>
                    </div>
                    <div className="temper-bill">
                      <div>本次花费 <strong>{totalCost.toLocaleString()} 乐园币</strong></div>
                      <div>乐园币余额 <b data-low={currency.乐园币 < totalCost}>{currency.乐园币.toLocaleString()}</b></div>
                    </div>
                  </>}
                  <label className="temper-input">
                    词缀与效果方向 <small>选填</small>
                    <input type="text" value={tendency} onChange={e => setTendency(e.target.value)} disabled={finalizing}
                      placeholder="如攻击、辅助、挖矿或隐匿"
                      title="结束强化时 AI 会按这个方向生成词缀与效果，留空则根据装备自动判定" />
                  </label>
                  {settlement?.gained && <p className="temper-pending">结束强化时，AI 将按峰值 +{settlement.newMax} 刷新「{selItem.name}」的词缀。</p>}
                </> : <div className="temper-rules">
                  <h3>强化规则</h3>
                  <p>最高强化至 +{MAX_ENHANCE}。历史峰值每跨过 3 级，结束强化时刷新词缀与效果。</p>
                  <h3>失败风险</h3>
                  <dl>
                    <div><dt>+{tables.downgradeFloor} 起</dt><dd>降低 1 级</dd></div>
                    <div><dt>+{tables.resetFloor} 起</dt><dd>强化归零</dd></div>
                    <div><dt>+{tables.destroyFloor} 起</dt><dd>装备分解</dd></div>
                  </dl>
                  <p>保护石可防止归零和分解。累计分解 {PITY_THRESHOLD} 件装备后，下次强化必成。</p>
                </div>}
              </section>
            </div>
            {selItem && (
              <footer className="temper-actions">
                {quote && <div className="temper-risk" role="status" data-alert={quote.canProtect && !quote.useProtect}>
                  <strong className="temper-mobile-rate">成功率 {rateText(quote.rate)}</strong>
                  <GameGlyph name="shield" size={16}/>{risk}
                </div>}
                {warn && <p role="alert">{warn}</p>}
                <div>
                  <button onClick={endEnhance} disabled={rolling || finalizing} title={settlement?.gained ? '结束强化并刷新词缀' : '退出本轮'}>
                    {settlement?.gained ? '结束并结算' : '结束强化'}
                  </button>
                  <button className="temper-primary" onClick={doEnhance} disabled={!canEnhance || finalizing}>
                    {rolling ? '强化中…' : blocked || (pityReady ? '保底强化' : `强化至 +${level + 1}`)}
                    {!atMax && !rolling && <span>{totalCost.toLocaleString()} 乐园币</span>}
                  </button>
                </div>
              </footer>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── 品级进阶页签（模块级组件：内含受控输入，遵守"受控输入面板别内联子组件"铁则防拼音断字）──
   选装备 → 前端锁定 当前品级→下一档（nextGradeOf）+ 费用（ascendCost）→ 玩家输提示词 →
   AI 生成进阶形态预览（onAscend＝App.runEquipAscendPhase）→ 确认才扣费落库（onAscendConfirm）。 */
function AscendView({ onAscend, onAscendConfirm }: {
  onAscend: (args: { itemId: string; tendency?: string }) => Promise<AscendResult>;
  onAscendConfirm: (preview: AscendPreview, choice?: NameChoice, lockName?: boolean) => { ok: boolean; error?: string };
}) {
  const items = useItems((s) => s.items);
  const currency = useItems((s) => s.currency);
  const [selId, setSelId] = useState('');
  const [tendency, setTendency] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<AscendPreview | null>(null);
  const [choice, setChoice] = useState<NameChoice>('current');
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');

  const candidates = items.filter(singleEquipment)
    .sort((a, b) => (Number(b.equipped) - Number(a.equipped)) || ((b.ascendLv ?? 0) - (a.ascendLv ?? 0)));
  const sel = candidates.find((x) => x.id === selId) ?? null;
  const step = sel ? nextGradeOf(sel.gradeDesc) : null;
  const cost = step ? ascendCost(step.toNum, sel?.category) : 0;
  const wallet = { park: currency.乐园币, soul: currency.灵魂钱币 };
  const pay = step ? planAscendPayment(cost, wallet) : null;   // 乐园币不足时按 1:150000 用魂币补
  const affordable = !!pay;
  const canGo = !!sel && !!step && !busy && affordable;

  async function doAscend() {
    if (!sel || !step || busy) return;
    setBusy(true); setErr(''); setDone('');
    setPreview(null);
    try {
      const r = await onAscend({ itemId: sel.id, tendency: tendency.trim() || undefined });
      if (r.ok) { setChoice(r.preview.renamed ? 'candidate' : 'current'); setPreview(r.preview); }
      else setErr(r.error);
    } finally { setBusy(false); }
  }
  function doConfirm() {
    if (!preview || busy) return;
    if (!sel || sel.id !== preview.itemId) return setErr('装备已变化，请重新选择。');
    const r = onAscendConfirm(preview, choice, preview.canLock);
    if (r.ok) { setDone(`✓ 「${chosenName(preview, choice)}」已进阶至 ${preview.to}`); setPreview(null); setErr(''); setTendency(''); }
    else setErr(r.error ?? '确认失败');
  }

  return (
    <div className="temper-extra">
      <EquipmentRack mode="ascend" items={candidates} selected={selId} busy={busy}
        onSelect={id => { setSelId(id); setPreview(null); setErr(''); setDone(''); }}/>
      <section className="temper-orders">
        <ForgeSlot item={sel}/>
        <div className="temper-name">
          {sel ? <strong className={gradeNameClass(sel.gradeDesc)}>{sel.name}{sel.forgeName?.locked && ' · 真名已锁定'}</strong> : '选择要进阶的装备'}
        </div>
        {/* 费用卡：当前品级 → 下一品级 */}
        {sel && step && (
          <div className="rounded-xl border border-edge bg-void p-3 space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-mono text-dim/60">品级</span>
              <span className="font-mono">
                <span className={gradeNameClass(step.from)}>{step.from}</span>
                <span className="text-dim/40"> → </span>
                <span className={gradeNameClass(step.to)}>{step.to}</span>
              </span>
            </div>
            <div className="flex items-start justify-between text-sm gap-2">
              <span className="font-mono text-dim/60 shrink-0">进阶费用</span>
              <span className="font-mono text-amber-300 font-bold text-right">{formatPark(cost)}</span>
            </div>
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-mono text-dim/40">余额</span>
              <span className={`font-mono ${affordable ? 'text-dim/55' : 'text-blood/80'}`}>
                {currency.乐园币.toLocaleString()} 🪙{currency.灵魂钱币 > 0 ? ` · ${currency.灵魂钱币.toLocaleString()} 魂币` : ''}
              </span>
            </div>
            {pay && pay.soulDelta < 0 && (
              <div className="text-[11px] font-mono text-amber-300/60">乐园币不足，将自动动用 {(-pay.soulDelta).toLocaleString()} 魂币（1 魂币 = {SOUL_TO_PARK.toLocaleString()} 乐园币，找零退回乐园币）</div>
            )}
            <div className="text-[10.5px] text-dim/40 leading-snug">进阶费用按品级价差计算。进阶必成，没有爆装风险。</div>
          </div>
        )}
        {sel && !step && (
          <div className="rounded-xl border border-amber-400/40 bg-amber-400/5 px-3 py-2 text-[12px] text-amber-200/80">「{sel.name}」已是最高品级（创世），无法再进阶。</div>
        )}

        {/* 提示词 + 开始进阶 */}
        <input type="text" aria-label="进阶方向" value={tendency} onChange={(e) => setTendency(e.target.value)} disabled={busy}
          placeholder="进阶方向（选填），如火焰淬炼、强化吸血或更名"
          title="确认进阶前可以选择沿用当前名、候选名或初名。真名锁定后无法再改。"
          className="w-full px-2.5 py-1.5 rounded-lg bg-void border border-edge/50 text-[12px] text-slate-200 placeholder:text-dim/35 focus:outline-none focus:border-purple-400/50" />
        <button onClick={() => doAscend()} disabled={!canGo} className="temper-primary">
          {busy ? '进阶炉炼化中…' : !step ? (sel ? '已达最高品级' : '请先选择装备') : !affordable ? `资金不足 · 需 ${formatPark(cost)}` : `预览进阶 · ${step.from} → ${step.to}`}
        </button>
        <div className="text-xs text-dim text-center">确认预览后扣费。品级与评分提升一档，AI 生成进阶形态。</div>
        {err && <div className="text-[12px] font-mono text-blood/80 text-center">{err}</div>}
        {done && <div className="text-[12px] font-mono text-emerald-300/90 text-center">{done}</div>}

        {/* 进阶预览：确认 / 重新生成 / 取消 */}
        {preview && (
          <div className="rounded-xl border border-purple-400/40 bg-purple-500/5 p-3 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-[15px] font-bold ${gradeNameClass(preview.to)}`}>{chosenName(preview, choice)}</span>
              <span className="font-mono text-xs text-dim">{preview.itemId}</span>
              <span className="text-[11px] px-1.5 py-0.5 rounded border border-purple-400/40 text-purple-300/90">{preview.from} → {preview.to}</span>
              {preview.locked && <span className="text-xs text-gold">真名已锁定</span>}
            </div>
            {!preview.locked && <fieldset className="forge-names">
              <legend>进阶后器名</legend>
              {(['current','candidate','original'] as const).map(key => {
                const value = chosenName(preview, key);
                if (key !== 'current' && value === preview.currentName) return null;
                return <label key={key}><input type="radio" name="forgeName" value={key}
                  checked={choice === key} onChange={() => setChoice(key)}/>
                  <span>{{ current:'保留现名', candidate:'候选器名', original:'恢复初名' }[key]}</span><strong>{value}</strong></label>;
              })}
              {!preview.candidate && <small>未取得合适的新名字，可保留现名或重新生成。</small>}
              {preview.canLock && <p role="status" className="forge-lock text-xs px-2 py-1">
                确认进阶后，「{chosenName(preview, choice)}」将自动锁为真名，之后无法更名。
              </p>}
            </fieldset>}
            <p className="text-xs text-dim">保留编号、强化记录、锻造潜力消耗、镶嵌与套装归属。</p>
            {preview.combatStat && <div className="text-[12px] text-orange-300/90">⚔ {preview.combatStat}</div>}
            {preview.attrBonus && <div className="text-[12px] text-emerald-300/90">✦ {preview.attrBonus}</div>}
            {preview.affix && <div className="text-[12px] text-purple-300/90 space-y-0.5">{splitAffixEntries(preview.affix).map((a, j) => <div key={j} className="border-l-2 border-purple-400/30 pl-1.5">{a}</div>)}</div>}
            {preview.effect && <div className="text-[12px] text-sky-300/80 space-y-0.5">{splitAffixEntries(preview.effect).map((a, j) => <div key={j} className="border-l-2 border-sky-400/30 pl-1.5">{a}</div>)}</div>}
            {preview.intro && <div className="text-[12px] text-dim/70 italic">{preview.intro}</div>}
            {preview.appearance && <div className="text-[11px] text-dim/50">外观：{preview.appearance}</div>}
            {preview.notice && <div className="text-[11px] text-dim/55 border-t border-edge/40 pt-1.5">📜 {preview.notice}</div>}
            <div className="flex gap-2 pt-1">
              <button onClick={doConfirm} disabled={busy || sel?.id !== preview.itemId || !planAscendPayment(preview.cost, wallet)}
                className="flex-1 py-2 rounded-lg border border-emerald-500/50 bg-emerald-500/10 text-emerald-300 font-semibold text-[13px] hover:bg-emerald-500/20 disabled:opacity-40 transition-colors">✅ 确认进阶 · {formatPark(preview.cost)}</button>
              <button onClick={() => doAscend()} disabled={busy}
                className="flex-1 py-2 rounded-lg border border-god/40 text-god/90 text-[13px] hover:bg-god/10 disabled:opacity-40 transition-colors">🔄 重新生成</button>
              <button onClick={() => { setPreview(null); setErr(''); }} disabled={busy}
                className="flex-1 py-2 rounded-lg border border-edge text-dim hover:text-slate-200 text-[13px] disabled:opacity-40 transition-colors">↩ 取消</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

/* ── 🔨 工艺页签（模块级组件·同 AscendView 的防拼音断字铁则）─────────────────────
   与「⚒ 强化」正交：强化赌等级、工艺改词条。三条内置工艺线 + 玩家 AI 自创。
   前端摇定结果与全部数值（systems/equipCraft.ts），AI 只补写那一条词缀文本。
   · 确定性工艺（结果唯一）→ 预览 → 确认才扣费
   · 赌博工艺（多结果）→ 一次摇定即时落库，无反悔窗口 */
function CraftView({ onCraft, onCraftConfirm, onExtractEssence, onGenProcess }: {
  onCraft: (args: { itemId: string; processId: string; essenceId?: string; tendency?: string }) => Promise<CraftResult>;
  onCraftConfirm: (preview: CraftPreview) => { ok: boolean; error?: string };
  onExtractEssence: (itemId: string, affixIndex: number, expected?: InventoryItem) => { ok: boolean; error?: string; name?: string };
  onGenProcess: (prompt: string) => Promise<ProcessGenResult>;
}) {
  const items     = useItems((s) => s.items);
  const currency  = useItems((s) => s.currency);
  const processes = useEquipCraft((s) => s.settings.processes);
  const essences  = useEquipCraft((s) => s.essences);
  const removeProcess = useEquipCraft((s) => s.removeProcess);

  const [procId, setProcId]   = useState('forge');
  const [selId, setSelId]     = useState('');
  const [essId, setEssId]     = useState('');
  const [tendency, setTendency] = useState('');
  const [busy, setBusy]       = useState(false);
  const [preview, setPreview] = useState<CraftPreview | null>(null);
  const [err, setErr]         = useState('');
  const [done, setDone]       = useState('');
  const [genOpen, setGenOpen] = useState(false);
  const [genText, setGenText] = useState('');
  const [genBusy, setGenBusy] = useState(false);
  const [upBusy, setUpBusy]   = useState('');
  const [extractOpen, setExtractOpen] = useState(false);

  const proc = processes.find((p) => p.id === procId) ?? processes[0] ?? null;
  const candidates = items.filter(singleEquipment)
    .sort((a, b) => (Number(b.equipped) - Number(a.equipped)) || (potentialLeft(b) - potentialLeft(a)));
  const sel = candidates.find((x) => x.id === selId) ?? null;

  const feas = sel && proc ? canCraft(sel, proc) : { ok: false, reason: '' };
  const cost = sel && proc ? craftCost(proc, sel) : 0;
  const wallet = { park: currency.乐园币, soul: currency.灵魂钱币 };
  const pay = planCraftPayment(cost, wallet);
  const needEssence = proc?.base === 'essence';
  const essence = essences.find((e) => e.id === essId) ?? null;
  const essenceOk = !needEssence || (!!essence && !!sel && canInfuse(essence, sel));
  const gamble = proc ? !isPreviewMode(proc) : false;
  const canGo = !!sel && !!proc && feas.ok && !!pay && essenceOk && !busy && !genBusy;

  const totalWeight = proc ? proc.outcomes.reduce((s, o) => s + o.weight, 0) : 0;
  const ev = proc ? expectedValue(proc.outcomes) : 0;

  async function doCraft() {
    if (!sel || !proc || busy) return;
    setBusy(true); setErr(''); setDone(''); setPreview(null);
    try {
      const r = await onCraft({ itemId: sel.id, processId: proc.id, essenceId: needEssence ? essId : undefined, tendency: tendency.trim() || undefined });
      if (r.ok) {
        setPreview(r.preview);
        if (r.preview.instant) setDone(`${r.preview.processEmoji} ${OUTCOME_LABEL[r.preview.res.outcome]} —— 已落定`);
      } else setErr(r.error);
    } finally { setBusy(false); }
  }
  function doConfirm() {
    if (!preview || busy) return;
    if (!sel || sel.id !== preview.itemId || proc?.id !== preview.processId) return setErr('装备或工艺已变化，请重新选择。');
    const r = onCraftConfirm(preview);
    if (r.ok) { setDone(`✓ 「${preview.itemName}」${OUTCOME_LABEL[preview.res.outcome]}`); setPreview(null); setErr(''); setTendency(''); }
    else setErr(r.error ?? '确认失败');
  }
  async function doGen() {
    if (!genText.trim() || genBusy) return;
    setGenBusy(true); setErr('');
    try {
      const r = await onGenProcess(genText.trim());
      if (r.ok) { setPreview(null); setProcId(r.def.id); setGenOpen(false); setGenText(''); setDone(`✨ 已创制工艺「${r.def.emoji}${r.def.name}」`); }
      else setErr(r.error);
    } finally { setGenBusy(false); }
  }
  async function doUpload(p: CraftProcessDef) {
    if (upBusy) return;
    setUpBusy(p.id); setErr(''); setDone('');
    try {
      await uploadLocal('craftProcess', p.id, { name: p.name, summary: p.desc });
      setDone(`📤 「${p.name}」已上传创意工坊`);
    } catch (error) {
      setErr(manufacturingError(error));
    } finally { setUpBusy(''); }
  }

  return (
    <div className="temper-extra">
      <EquipmentRack mode="craft" items={candidates} selected={selId} busy={busy}
        onSelect={id => { setSelId(id); setPreview(null); setErr(''); setDone(''); }}/>
      <section className="temper-orders">
        {sel && <div className="temper-subject">
          <ItemIcon item={sel} size={42}/>
          <strong className={gradeNameClass(sel.gradeDesc)}>{sel.name}</strong>
          <span>锻造潜力 {potentialLeft(sel)} / {potentialMax(sel)}</span>
        </div>}
        {sel && craftStateOf(sel).history?.length ? (
          <p className="text-xs text-dim">履历：{craftStateOf(sel).history!.slice(0, 4).join(' ／ ')}</p>
        ) : null}

        {/* ── 工艺库：内置 + 自创 ── */}
        <div className="rounded-xl border border-edge bg-void p-2">
          <div className="flex items-center justify-between mb-1.5 px-1">
            <span>工艺 <small>· {processes.length} 种</small></span>
            <button onClick={() => { setGenOpen((v) => !v); setErr(''); }}
              className="px-2 py-0.5 rounded-lg border border-sky-400/45 text-sky-200 text-[11px] font-bold hover:bg-sky-500/10">
              {genOpen ? '收起' : '自创工艺'}
            </button>
          </div>

          {/* 自创工艺：写构想 → AI 填受限参数 → 入库即出现在上面的列表 */}
          {genOpen && (
            <div className="mb-2 rounded-lg border border-sky-400/30 bg-sky-500/5 p-2 space-y-1.5">
              <textarea value={genText} onChange={(e) => setGenText(e.target.value)} disabled={genBusy} rows={3}
                placeholder="✎ 描述你想要的工艺：如「用位面裂隙的碎片打磨，能稳定加一条防御词缀，但很费潜力」／「赌命重铸：小概率跃升品级，大概率崩毁」"
                className="w-full px-2 py-1.5 rounded-lg bg-void border border-edge/50 text-[12px] text-slate-200 placeholder:text-dim/35 focus:outline-none focus:border-sky-400/50 resize-none" />
              <div className="flex items-center gap-2">
                <button onClick={doGen} disabled={busy || genBusy || !genText.trim()}
                  className="flex-1 py-1.5 rounded-lg border border-sky-400/50 bg-sky-500/10 text-sky-200 text-[12px] font-bold hover:bg-sky-500/20 disabled:opacity-40">
                  {genBusy ? '🔥 设计中…' : '✨ 生成工艺'}
                </button>
              </div>
              <div className="text-[10px] text-dim/40 leading-snug">
                AI 根据构想设计潜力消耗、费用与结果概率。收益越高，费用越高。生成后可以上传创意工坊。
              </div>
            </div>
          )}

          <div className="temper-processes">
            {processes.map((p) => {
              const on = p.id === proc?.id;
              return (
                <button key={p.id} aria-pressed={on} disabled={busy} onClick={() => { setProcId(p.id); setPreview(null); setErr(''); setDone(''); }}
                  className={`flex items-start gap-2 px-2 py-1.5 rounded-lg border text-left transition-colors ${on ? 'border-sky-400/50 bg-sky-500/10' : 'border-edge/50 hover:bg-panel2'}`}>
                  <span className="text-base shrink-0 leading-tight">{p.emoji}</span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className={`text-[13px] font-bold truncate ${on ? 'text-sky-200' : 'text-slate-200'}`}>{p.name}</span>
                      {!p.builtin && <span className="text-[9.5px] font-mono text-amber-300/60 shrink-0">自创</span>}
                      {!isPreviewMode(p) && <span className="text-[9.5px] font-mono text-blood/70 shrink-0">赌</span>}
                    </span>
                    <span className="temper-process-note text-dim/50" title={p.desc}>{p.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ── 选中工艺详情：风味 + 消耗 + 赔率表 ── */}
        {proc && (
          <div className="rounded-xl border border-edge bg-void p-3 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[15px] font-bold text-sky-200">{proc.emoji} {proc.name}</span>
              <span className={`text-[10.5px] px-1.5 py-0.5 rounded border ${gamble ? 'border-blood/45 text-blood/85' : 'border-emerald-500/45 text-emerald-300/85'}`}>
                {gamble ? '赌博工艺 · 一次摇定不可撤销' : '确定性工艺 · 先预览后确认'}
              </span>
              {!proc.builtin && (
                <span className="ml-auto flex items-center gap-1">
                  <button onClick={() => doUpload(proc)} disabled={!!upBusy}
                    className="px-1.5 py-0.5 rounded border border-god/40 text-god/85 text-[10.5px] hover:bg-god/10 disabled:opacity-40">
                    {upBusy === proc.id ? '上传中…' : '📤 上传工坊'}
                  </button>
                  <button onClick={() => { if (confirm(`删除自创工艺「${proc.name}」？`)) { removeProcess(proc.id); setPreview(null); setProcId('forge'); } }}
                    className="px-1.5 py-0.5 rounded border border-edge text-dim/60 text-[10.5px] hover:text-blood hover:border-blood/40">🗑</button>
                </span>
              )}
            </div>
            {proc.flavor && <div className="text-[11.5px] text-dim/60 leading-relaxed italic border-l-2 border-sky-400/25 pl-2">{proc.flavor}</div>}

            <div className="flex items-center gap-3 flex-wrap text-[12px] font-mono">
              <span className="text-dim/55">潜力消耗 <span className="text-sky-300 font-bold">{proc.potCost}</span></span>
              <span className="text-dim/55">费用 <span className="text-amber-300 font-bold">{sel ? formatPark(cost) : `该档公允价 ×${proc.costRatio}`}</span></span>
              {proc.gradeMin && <span className="text-dim/55">门槛 <span className="text-purple-300">{ITEM_GRADES[proc.gradeMin - 1]}+</span></span>}
              {!proc.builtin && <span className={`${ev > 0.5 ? 'text-amber-300/70' : 'text-dim/40'}`}>期望 {ev > 0 ? '+' : ''}{ev.toFixed(1)}{ev > 0.5 ? '（已按净得利加价）' : ''}</span>}
            </div>

            {sel && !sel.forgeName?.locked && proc.outcomes.some(o => o.kind === 'gradeUp' && o.weight > 0)
              && bindsTrueName(nextGradeOf(sel.gradeDesc)?.toNum ?? 0) &&
              <div className="text-xs text-gold">若本次工艺升档，将自动锁定现名「{sel.name}」，之后无法更名。</div>}
            {/* 赔率表：多结果才显示（确定性工艺只有一种结果，没什么可看的）*/}
            {gamble && (
              <div className="space-y-1 pt-0.5">
                {[...proc.outcomes].sort((a, b) => b.weight - a.weight).map((o) => {
                  const pct = totalWeight > 0 ? (o.weight / totalWeight) * 100 : 0;
                  const good = ['gradeUp', 'addAffix', 'upgradeAffix', 'combatUp'].includes(o.kind);
                  const bad = ['brick', 'gradeDown', 'removeAffix', 'combatDown'].includes(o.kind);
                  return (
                    <div key={o.kind} className="flex items-center gap-2">
                      <span className={`text-[11px] w-24 shrink-0 ${good ? 'text-emerald-300/85' : bad ? 'text-blood/80' : 'text-dim/50'}`}>{OUTCOME_LABEL[o.kind]}</span>
                      <span className="flex-1 h-1.5 rounded-full bg-panel2 overflow-hidden">
                        <span className={`block h-full rounded-full ${good ? 'bg-emerald-400/60' : bad ? 'bg-blood/60' : 'bg-dim/30'}`} style={{ width: `${pct}%` }} />
                      </span>
                      <span className="text-[10.5px] font-mono text-dim/45 w-10 text-right shrink-0">{pct.toFixed(1)}%</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── 精髓图鉴：提取（拆解装备）+ 灌注选择 ── */}
        <div className="rounded-xl border border-edge bg-void p-2">
          <div className="flex items-center justify-between mb-1.5 px-1">
            <span>精髓图鉴 <small>· {essences.length} 条，可反复灌注</small></span>
            <button onClick={() => { setExtractOpen((v) => !v); setErr(''); }}
              className="px-2 py-0.5 rounded-lg border border-purple-400/45 text-purple-200 text-[11px] font-bold hover:bg-purple-500/10">
              {extractOpen ? '收起' : '提取精髓'}
            </button>
          </div>

          {/* 提取：选中装备的每条词缀一个按钮，点了就拆解装备并录入图鉴 */}
          {extractOpen && (
            <div className="mb-2 rounded-lg border border-purple-400/30 bg-purple-500/5 p-2 space-y-1.5">
              {!sel ? (
                <div className="text-[12px] text-dim/45">先选择装备，再选择要抽取的词缀。</div>
              ) : splitAffixEntries(sel.affix).length === 0 ? (
                <div className="text-[12px] text-dim/45">「{sel.name}」没有词缀可提取。</div>
              ) : (
                <>
                  <div className="text-[11px] text-amber-300/70 leading-snug">提取会<strong>消耗「{sel.name}」〔{sel.id}〕</strong>，只有选中的词缀会永久录入图鉴。{sel.gems?.length ? `返还已镶嵌的 ${sel.gems.length} 颗宝石。` : ''}</div>
                  {splitAffixEntries(sel.affix).map((a, i) => (
                    <button key={i} disabled={busy} onClick={() => {
                      const refund = sel.gems?.length ? `返还已镶嵌的 ${sel.gems.length} 颗宝石。` : '';
                      if (!confirm(`拆解「${sel.name}」〔${sel.id} · ${sel.gradeDesc}〕，把这条词缀录入精髓图鉴？\n\n${a}\n\n${refund}装备本体将被消耗，此操作不可撤销。`)) return;
                      const r = onExtractEssence(sel.id, i, sel);
                      if (r.ok) { setDone(`⚗ 已录入精髓【${r.name}】。${refund}`); setSelId(''); setPreview(null); setErr(''); }
                      else setErr(r.error ?? '提取失败');
                    }}
                      className="w-full text-left px-2 py-1.5 rounded-lg border border-edge/50 hover:border-purple-400/50 hover:bg-purple-500/10 text-[12px] text-amber-200/85 leading-snug transition-colors">
                      ⚗ {a}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}

          {essences.length === 0 ? (
            <div className="text-[12px] text-dim/30 px-1 py-1">拆解一件带词缀的装备，即可录入第一条精髓。</div>
          ) : (
            <div className="max-h-32 overflow-y-auto space-y-1">
              {essences.map((e) => {
                const on = e.id === essId;
                const blocked = !!sel && !canInfuse(e, sel);
                return (
                  <button key={e.id} disabled={busy} onClick={() => { setPreview(null); setEssId(on ? '' : e.id); setErr(''); }}
                    className={`w-full flex items-start gap-2 px-2 py-1.5 rounded-lg border text-left transition-colors ${on ? 'border-purple-400/50 bg-purple-500/10' : 'border-edge/50 hover:bg-panel2'} ${blocked ? 'opacity-45' : ''}`}>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[12px] text-amber-200/85 leading-snug line-clamp-2">{e.text}</span>
                      <span className="block text-[10px] font-mono text-dim/40 mt-0.5">
                        出自「{e.fromItem}」· <span className={gradeNameClass(e.fromGrade)}>{e.fromGrade}</span>
                        {blocked && <span className="text-blood/70"> · 目标品级低太多（最多差 {ESSENCE_GRADE_GAP} 档）</span>}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {needEssence && !essence && <div className="mt-1.5 text-[11px] font-mono text-amber-300/70 px-1">↑「{proc?.name}」需要先选一条要灌注的精髓</div>}
        </div>

        {/* ── 倾向 + 执行 ── */}
        <input type="text" value={tendency} onChange={(e) => setTendency(e.target.value)} disabled={busy}
          aria-label="词缀方向" placeholder="词缀方向（选填），如防御、火焰或采集"
          className="w-full px-2.5 py-1.5 rounded-lg bg-void border border-edge/50 text-[12px] text-slate-200 placeholder:text-dim/35 focus:outline-none focus:border-sky-400/50" />
        <button onClick={doCraft} disabled={!canGo} className="temper-primary" data-gamble={gamble}>
          {busy ? '施加工艺中…'
            : !sel ? '请先选择装备'
            : !feas.ok ? (feas.reason ?? '无法施加')
            : !pay ? `资金不足 · 需 ${formatPark(cost)}`
            : !essenceOk ? '请先选一条可灌注的精髓'
            : `${proc?.emoji} ${proc?.name} · 潜力-${proc?.potCost} · ${formatPark(cost)}`}
        </button>
        <div className="text-[10px] text-dim/40 text-center leading-snug">
          {gamble
            ? '赌博工艺立即扣费，结果不可撤销'
            : '确定性工艺确认预览后扣费'}
          {' · '}潜力耗尽后这件装备再不能施艺（品级进阶会抬高潜力上限）
        </div>
        {err && <div className="text-[12px] font-mono text-blood/80 text-center">{err}</div>}
        {done && <div className="text-[12px] font-mono text-emerald-300/90 text-center">{done}</div>}

        {/* ── 结果卡：确定性工艺=待确认预览；赌博工艺=已落定的战报 ── */}
        {preview && (
          <div className={`rounded-xl border p-3 space-y-2 ${preview.res.outcome === 'brick' ? 'border-blood/50 bg-blood/5' : 'border-sky-400/40 bg-sky-500/5'}`}>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[15px] font-bold text-slate-100">{preview.processEmoji} {preview.itemName}</span>
              <span className="font-mono text-xs text-dim">{preview.itemId}</span>
              <span className={`text-[11px] px-1.5 py-0.5 rounded border ${
                ['gradeUp', 'addAffix', 'upgradeAffix', 'combatUp'].includes(preview.res.outcome) ? 'border-emerald-500/45 text-emerald-300/90'
                : ['brick', 'gradeDown', 'removeAffix', 'combatDown'].includes(preview.res.outcome) ? 'border-blood/45 text-blood/90'
                : 'border-edge text-dim/60'}`}>
                {OUTCOME_LABEL[preview.res.outcome]}
              </span>
              {preview.instant && <span className="text-[10px] font-mono text-dim/45">已落定</span>}
            </div>

            {preview.res.gradeFrom && preview.res.gradeTo && (
              <div className="text-[12.5px] font-mono">
                <span className={gradeNameClass(preview.res.gradeFrom)}>{preview.res.gradeFrom}</span>
                <span className="text-dim/40"> → </span>
                <span className={gradeNameClass(preview.res.gradeTo)}>{preview.res.gradeTo}</span>
              </div>
            )}
            {preview.res.combatPct != null && (
              <div className={`text-[12.5px] font-mono ${preview.res.combatPct > 0 ? 'text-orange-300/90' : 'text-blood/80'}`}>
                ⚔ 攻防基础值 {preview.res.combatPct > 0 ? '+' : ''}{preview.res.combatPct}%
              </div>
            )}
            {preview.res.affixTarget && preview.res.outcome === 'removeAffix' && (
              <div className="text-[12px] text-blood/70 line-through leading-snug border-l-2 border-blood/30 pl-2">{preview.res.affixTarget}</div>
            )}
            {preview.res.affixTarget && preview.res.outcome !== 'removeAffix' && (
              <div className="text-[11px] text-dim/40 leading-snug border-l-2 border-edge pl-2">原：{preview.res.affixTarget}</div>
            )}
            {preview.aiAffix && (
              <div className="text-[13px] text-amber-200/90 leading-relaxed border-l-2 border-amber-400/35 pl-2">{preview.aiAffix}</div>
            )}
            {preview.res.outcome === 'brick' && (
              <div className="text-[12px] text-blood/85 leading-snug">☠ 这件装备已崩毁成残骸：此后无法再施加任何工艺（强化仍可进行）。</div>
            )}
            {preview.res.outcome === 'nothing' && <div className="text-[12px] text-dim/50">工台空转，什么也没有发生 —— 费用与潜力照收。</div>}
            {preview.notice && <div className="text-[11px] text-dim/55 border-t border-edge/40 pt-1.5">📜 {preview.notice}</div>}

            <div className="flex gap-2 pt-1">
              {preview.instant ? (
                <button onClick={() => { setPreview(null); setErr(''); }}
                  className="w-full py-2 rounded-lg border border-god/50 text-god bg-god/10 text-[13px] font-semibold hover:bg-god/20 transition-colors">确定</button>
              ) : (
                <>
                  <button onClick={doConfirm} disabled={busy || sel?.id !== preview.itemId || proc?.id !== preview.processId || !planCraftPayment(preview.res.cost, wallet)}
                    className="flex-1 py-2 rounded-lg border border-emerald-500/50 bg-emerald-500/10 text-emerald-300 font-semibold text-[13px] hover:bg-emerald-500/20 disabled:opacity-40 transition-colors">✅ 落定 · {formatPark(preview.res.cost)}</button>
                  <button onClick={doCraft} disabled={busy}
                    className="flex-1 py-2 rounded-lg border border-god/40 text-god/90 text-[13px] hover:bg-god/10 disabled:opacity-40 transition-colors">🔄 重写词缀</button>
                  <button onClick={() => { setPreview(null); setErr(''); }} disabled={busy}
                    className="flex-1 py-2 rounded-lg border border-edge text-dim hover:text-slate-200 text-[13px] disabled:opacity-40 transition-colors">↩ 取消</button>
                </>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
