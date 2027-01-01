import { PanelMark } from './PanelChrome';
import { ForgeEmpty, ForgeIcon, ForgeSearch } from './ForgeKit';
import type { Receipt } from '../systems/manufacturingCommon';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useCraft, type CraftSession, type CraftSessionInput } from '../store/craftStore';
import { useItems, splitAffixEntries } from '../store/itemStore';
import { CRAFT_MODES, craftMode, craftCost, craftOdds, gradeName, inputTotalQty, validateInputs } from '../systems/craftEngine';
import { useTerritory } from '../store/territoryStore';
import { territoryCraftDiscount } from '../systems/territoryStaff';
import { bindsTrueName } from '../systems/forgeRules';
import { craftGroups, craftInputOf, craftMaterials, materialLabel } from '../systems/craftRecipes';
import { useLocks } from '../store/lockStore';
import { inspectLearnedRecipe, learnedIssue, productOf } from '../systems/craftLearned';
import { learnedPractice } from '../systems/craftSession';
import { alchemyEnergy, quoteAlchemy } from '../systems/alchemyCraft';
import { alchemyFormula } from '../systems/alchemyCatalog';
import { useCombat } from '../store/combatStore';
import { useGame } from '../store/gameStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useCharacters } from '../store/characterStore';
import { tiersForPieces } from '../systems/equipSets';
import { SealDesk } from './SealDesk';
import { sealActive } from '../systems/seal';
import { MechanicDesk } from './MechanicDesk';
import { mechActive } from '../systems/mechanic';
import { JewelDesk } from './JewelDesk';
import { jewelActive } from '../systems/jewel';
import { EnchantDesk } from './EnchantDesk';
import { enchantActive } from '../systems/enchant';
import { SmithDesk } from './SmithDesk';
import { smithActive } from '../systems/smith';
import { smithPlanFor } from '../systems/smithCraft';
import CraftRecipeBook from './CraftRecipeBook';
import './CraftPanel.css';

/* 合成工坊面板：门类 tab → 选料(数量步进) + 倾向 → 合成 → 产物预览(确认/重新生成/撤销)。
   前端只掷品质档并锁品级；AI 产物由 onGenerate 生成到 session.pending（未入库）；
   确认时 onConfirm 才 consumeItem 投料 + addItem 产物 → 天然支持撤销/重新生成。 */
interface Props {
  onClose: () => void;
  onGenerate: (regen?: boolean) => Promise<Receipt>;   // App.runCraftPhase：读 session → 调 AI → setPending/setError
  onConfirm: () => Receipt;   // App.confirmCraft：投料入账 + 产物入库 + 记配方 + endSession
}

const TIER_COLOR: Record<string, string> = {
  perfect: 'text-amber-300 border-amber-400/50',
  success: 'text-emerald-300 border-emerald-400/50',
  flawed: 'text-sky-300 border-sky-400/40',
  fail: 'text-rose-300 border-rose-400/50',
};

// 一键投料单次上限：把当前筛选出的材料一次投进料台。超出的先投这么多，投过的会移出左侧列表 → 再点一次即可续投，
// 既省"一个个点"、又不至于把整个背包糊进一次合成（AI 提示词过大 / 合成语义荒谬）。
const BULK_CAP = 30;

const outcomes = [
  ['perfect', '完美'], ['success', '成功'], ['flawed', '瑕疵'], ['fail', '失败'],
] as const;

function CraftQuantity({ input }: { input: CraftSessionInput }) {
  const [empty, setEmpty] = useState(false);
  return (
    <input className="craft-qty" aria-label={input.name + ' 投入数量'} type="number" min={1} max={input.maxQty}
      inputMode="numeric" value={empty ? '' : input.qty} onFocus={e => e.target.select()}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onBlur={() => setEmpty(false)}
      onChange={e => {
        const qty = e.currentTarget.valueAsNumber;
        setEmpty(!Number.isFinite(qty));
        if (Number.isFinite(qty)) useCraft.getState().setInputQty(input.itemId, qty);
      }} />
  );
}

function CraftForecast({ session }: { session: CraftSession }) {
  const odds = craftOdds(session.inputs, craftMode(session.modeId), session.suitPieces);
  const salvage = session.modeId === 'salvage';
  const ceiling = gradeName(odds.baseGrade + (odds.perfect && !salvage ? 1 : 0));
  return (
    <section className="craft-forecast" aria-label="品质概率">
      <div className="flex flex-wrap justify-between gap-x-2">
        <span>产出上限 <strong>{ceiling}</strong></span>
        <span>{salvage ? (odds.perfect ? '完美多回收一份' : '回收不升档') : odds.perfect ? '完美升一档' : '本炉无法升档'}</span>
      </div>
      <div>
        投料估值 {odds.value.toLocaleString()} 乐园币 · 常规产出 {gradeName(odds.baseGrade)} ×{odds.count}。
        {salvage ? '失败仅回收白色材料一份。' : '低档辅料的成功率加成按相对价值折算。'}
      </div>
      <div className="craft-bar" aria-hidden="true">
        {outcomes.map(([key]) => <i key={key} className={TIER_COLOR[key]} style={{ width: odds[key] * 100 + '%' }} />)}
      </div>
      <div className="craft-chances">
        {outcomes.map(([key, label]) => <span key={key}>
          {label} <b className={TIER_COLOR[key]}>{Number((odds[key] * 100).toFixed(3))}%</b>
        </span>)}
      </div>
    </section>
  );
}

function CraftBill({ session }: { session: CraftSession }) {
  const inscribe = session.modeId === 'inscribe' && session.quality?.tier !== 'fail';
  const practice = learnedPractice(session);
  return (
    <div className="craft-bill">
      <strong>{session.cost > 0 ? `已付手工费 ${session.cost.toLocaleString()} 乐园币` : '本炉免手工费'}</strong>
      {session.alchemyQuote ? <span>
        {session.alchemyQuote.variant === '改良' && '改良版法力已减 10%（向上取整）。'}
        {session.alchemyQuote.quick && '快速制造已按八折计费。'}确认扣 {alchemyEnergy(session)} EP。
        {alchemyEnergy(session) < session.alchemyQuote.ep && '同版同档复现，法力已减免。'}
        {session.cost > 0 && '撤销不退费。'}{practice?.success ? '成品单独编号入库。' : '本炉仅得废料，不能使用或交付。'}
      </span> : <span>重新生成沿用本炉品质，免手工费。{session.cost > 0 && '撤销不退费。'}</span>}
      {session.learned && practice && <p>按图制作 · {session.learned.recipe.name}　
        {practice.success ? '确认入库后熟练度 ' + practice.from + ' → ' + practice.to : '本炉不增加配方熟练度'}</p>}
      {session.learned?.recipe.specialty && session.quality?.tier !== 'fail' && (!session.alchemyQuote || practice?.success) && <p>专精 ·
        {({ potency: '增效，成品效果已在下方标明', economy: '节材，实际消耗以本炉用量为准',
          stability: '稳定复现，已有同档同品级记录时沿用其效果' })[session.learned.recipe.specialty]}</p>}
      <details open={session.inputs.length <= 4}>
        <summary>材料尚未扣除 · 确认后{inscribe ? '保留本体，消耗辅料' : '消耗材料'} {inputTotalQty(session.inputs) - Number(inscribe)} 件</summary>
        {session.inputs.map(i => <p key={i.itemId}>
          {materialLabel(i)} ×{i.qty}
          {(i.sources?.length ?? 0) > 1 && <small className="block text-dim">
            {craftMaterials([i]).map(p => p.itemId + ' ×' + p.qty).join('、')}
          </small>}
        </p>)}
      </details>
    </div>
  );
}

export default function CraftPanel({ onClose, onGenerate, onConfirm }: Props) {
  const config = useCraft((s) => s.config);
  const session = useCraft((s) => s.session);
  const items = useItems((s) => s.items);
  const coin = useItems((s) => s.currency.乐园币);
  const locks = useLocks(s => s.locks);
  const stock = useMemo(() => ({ items, locks }), [items, locks]);
  // 配方校验读取角色当前的熟练度与改良方向，变化时同步刷新。
  useCharacters(s => s.characters.B1?.subProfessions);
  const target = session.learned;
  const original = !!target?.recipe.alchemyId;
  useGame(s => original && s.player);
  useCombat(s => original && s.battle.active);
  useSubProfTree(s => original && s.progress.B1?.alchemy);
  const quote = session.alchemyQuote ?? quoteAlchemy(target);
  const formula = quote && alchemyFormula(quote.id);
  const view = useMemo(() => target && inspectLearnedRecipe(target.profession, target.recipe, stock.items,
    config.enabledModes), [target, stock, config.enabledModes]);
  const issue = learnedIssue(session, items);

  const [showAll, setShowAll] = useState(false);
  const [se,setSe] = useState(false);
  useSubProfTree(s=>s.progress.B1?.seal);
  const [mc,setMc] = useState(false);
  useSubProfTree(s=>s.progress.B1?.mechanic);
  const hasMech=mechActive()||items.some(i=>!!i.mechanic);
  const [jw,setJw] = useState(false);
  useSubProfTree(s=>s.progress.B1?.jewel);
  const [ench, setEnch] = useState(false);
  useSubProfTree(s=>s.progress.B1?.enchant);
  const [smith, setSmith] = useState(false);
  useSubProfTree(s => s.progress.B1?.smith);
  const smithPlan = smithPlanFor(session);
  const [showBook, setShowBook] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');

  const modes = CRAFT_MODES.filter((m) => config.enabledModes[m.id] !== false);
  const mode = craftMode(session.modeId);
  const landDiscount = useTerritory(territoryCraftDiscount);
  const costPreview = session.inputs.length ? craftCost(session.inputs, config.costMul * (1 - landDiscount / 100), quote?.quick) : 0;
  const validation = validateInputs(mode, session.inputs, session.suitPieces);
  const disabledMode = !modes.some(m => m.id === session.modeId);
  const fallbackMode = disabledMode && session.phase === 'idle' ? modes[0]?.id : undefined;
  useEffect(() => {
    if (fallbackMode) useCraft.getState().setMode(fallbackMode);
  }, [fallbackMode]);
  useEffect(() => {
    strip.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [session.modeId, showBook]);

  const pickable = useMemo(() => {
    const stagedIds = new Set(session.inputs.flatMap(i => i.sources?.map(s => s.itemId) ?? [i.itemId]));
    const term = q.trim().toLowerCase();
    return craftGroups(stock.items.filter(it =>
      !stagedIds.has(it.id) &&
      (showAll || mode.prefCats.length === 0 || mode.prefCats.includes(it.category)) &&
      (!term || [it.name, it.subType, it.category, it.gradeDesc, it.effect].some(v => v?.toLowerCase().includes(term)))
    ));
  }, [stock, showAll, q, mode, session.inputs]);

  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(''), 2600); };

  // 一键投料：把当前筛选出的每种材料各取一件放进料台（超过 BULK_CAP 的先投这么多，投过的移出列表→再点续投）
  function addAllPickable() {
    if (busy || pickable.length === 0) return;
    const batch = pickable.slice(0, BULK_CAP);
    useCraft.getState().addInputs(batch.map(rows => craftInputOf(rows[0], 1, rows)));
    flash(pickable.length > BULK_CAP
      ? `已投入 ${batch.length} 种材料，各 1 件。可再点一次续投。`
      : `已投入 ${batch.length} 种材料，各 1 件。可在投料台调整数量。`);
  }

  function stageRecipe(key: string) {
    const error = useCraft.getState().stageRecipe(key);
    if (error) return flash(error);
    setQ('');
    setShowBook(false);
    flash('已填入配方，可调整后再开炉');
  }

  function stageLearned(profession: string, id: string) {
    const error = useCraft.getState().prepareLearned(profession, id);
    if (error) return flash(error);
    setQ('');
    setShowBook(false);
    setShowAll(true);
  }

  async function doGenerate(regen = false) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await onGenerate(regen);
      if (!result.ok) flash(result.error);
    } finally { setBusy(false); }
  }
  async function doConfirm() {
    if (busy) return;
    setBusy(true);
    try {
      const result = onConfirm();
      flash(result.ok ? (mode.id === 'tame' ? '已收服宠物' : '已放入储存空间') : result.error);
    }
    finally { setBusy(false); }
  }

  const generating = busy || session.phase === 'generating';
  const preview = session.phase === 'preview' && !!session.pending;
  if (se) return <SealDesk fromWorkshop back={()=>setSe(false)} close={onClose}/>;
  if (mc && hasMech) return <MechanicDesk fromWorkshop back={()=>setMc(false)} close={onClose}/>;
  if (jw && jewelActive()) return <JewelDesk fromWorkshop back={()=>setJw(false)} close={onClose}/>;
  if (ench && enchantActive()) return <EnchantDesk fromWorkshop back={()=>setEnch(false)} close={onClose}/>;
  if (smith && smithActive()) return <SmithDesk fromWorkshop back={() => setSmith(false)} close={onClose} />;
  const errored = session.phase === 'error';
  const blocked = quote?.issue || issue || (!validation.ok ? validation.why : coin < costPreview
    ? `还缺 ${(costPreview - coin).toLocaleString()} 乐园币` : '');

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3" onClick={onClose}>
      <div data-sheet="Craft" role="dialog" aria-modal="true" aria-label="合成工坊" className="forge-desk forge-craft relative w-full max-w-4xl h-[90dvh] rounded-2xl border border-edge bg-void shadow-[0_0_50px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div data-sheet-head="" className="px-4 py-3 border-b border-edge bg-panel flex flex-wrap gap-2 items-center justify-between">
          <h2 className="text-base font-bold text-slate-100 flex items-center gap-2"><PanelMark id="craft" /> 合成工坊</h2>
          <div className="flex flex-wrap items-center gap-2 min-w-0 ml-auto text-[12px]">
            {session.phase==='idle' && <button className="craft-book-button" onClick={()=>setSe(true)}>{sealActive()?'封印工坊':'封印工坊 · 预览'}</button>}
            {hasMech && session.phase==='idle' && <button className="craft-book-button" onClick={()=>setMc(true)}>{mechActive()?'机械工坊':'机械整备'}</button>}
            {jewelActive() && session.phase==='idle' && <button className="craft-book-button" onClick={()=>setJw(true)}>宝石工坊</button>}
            {enchantActive() && session.phase==='idle' && <button className="craft-book-button" onClick={()=>setEnch(true)}>附魔工坊</button>}
            {smithActive() && session.phase === 'idle' && <button className="craft-book-button" onClick={() => setSmith(true)}>锻造师工坊</button>}
            <span className="text-amber-300/80">乐园币 {coin.toLocaleString()}</span>
            {session.phase === 'idle' && <button className="craft-book-button" aria-pressed={showBook}
              onClick={() => setShowBook(v => !v)}>{showBook ? '返回投料' : '配方簿'}</button>}
            <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/60 hover:text-blood text-lg font-mono">✕</button>
          </div>
        </div>

        {/* 门类 tab */}
        {smithPlan && !showBook && <p className="text-xs px-4 py-2 text-amber-200">本地标准件 · {smithPlan.plan.category} · {smithPlan.tech.description}　仅合格品落印。</p>}
        {!showBook && modes.length > 0 && <div ref={strip} className="forge-strip border-b border-edge bg-panel/50 shrink-0">
          {modes.map((m) => (
            <button key={m.id} aria-pressed={m.id === session.modeId} disabled={generating || preview || errored || m.id === session.modeId}
              onClick={() => { useCraft.getState().setMode(m.id); setQ(''); }}
              className={`px-3 py-1.5 rounded-lg text-[13px] whitespace-nowrap border transition-colors ${m.id === session.modeId ? 'border-god/60 bg-god/10 text-god' : 'border-edge text-dim hover:text-slate-200 hover:border-god/30'}`}>
              <span className="mr-1">{m.icon}</span>{m.name}
            </button>
          ))}
        </div>}

        {/* 主体 */}
        <div className="flex-1 overflow-hidden relative">
          {/* 预览态：产物结果 */}
          {showBook ? <CraftRecipeBook onStage={stageRecipe} onLearned={stageLearned} /> : preview ? (
            <div className="h-full overflow-y-auto p-4 space-y-3">
              <CraftBill session={session} />
              {session.modeId === 'inscribe' && session.quality?.tier === 'perfect' && bindsTrueName(session.quality.ceilingGrade) &&
                <p className="text-xs text-gold">本次铭刻升至{session.quality.ceilingName}，确认入库后将自动锁定现名，之后无法更名。</p>}
              {session.quality && (
                <div className={`rounded-xl border px-3 py-2 text-[13px] ${TIER_COLOR[session.quality.tier]}`}>
                  <div className="font-bold">{session.quality.label}</div>
                  <div className="text-dim/80 text-[12px] mt-0.5">{session.quality.note}　产出品级上限：{session.quality.ceilingName}</div>
                  {session.pendingSet && <div className="text-[12px]">整套词缀 {session.pending!.flatMap(p => splitAffixEntries(p.affix)).length} / {session.quality.affixBudget} 条</div>}
                </div>
              )}
              {/* 套装锻造：套装头卡（名/主题/递进效果档位）*/}
              {session.pendingSet && (
                <div className="rounded-xl border border-purple-400/40 bg-purple-500/5 px-3 py-2.5 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px]">{session.pendingSet.emoji}</span>
                    <span className="text-[15px] font-bold text-purple-200">{session.pendingSet.name}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded border border-purple-400/40 text-purple-300/90">{session.pendingSet.pieces} 件套 · {session.pendingSet.gradeDesc}</span>
                    <span className="text-[11px] text-dim/60">{session.pendingSet.theme}</span>
                  </div>
                  {session.pendingSet.desc && <div className="text-[12px] text-dim/70 italic">{session.pendingSet.desc}</div>}
                  <div className="space-y-0.5">
                    {session.pendingSet.tiers.map((t) => (
                      <div key={t.need} className="text-[12px] text-purple-300/85 border-l-2 border-purple-400/30 pl-1.5">
                        <span className="font-mono text-amber-300/80">{t.need}件</span>：{t.bonus}
                      </div>
                    ))}
                  </div>
                  <div className="text-[10px] text-dim/45">套装效果按【已装备】的同套件数递进激活；单件强度按整套摊薄</div>
                </div>
              )}
              {session.pending!.map((p, i) => (
                <div key={i} className="rounded-xl border border-edge bg-panel p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-bold text-slate-100">{p.name}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded border border-god/40 text-god/90">{p.gradeDesc}</span>
                    <span className="text-[11px] text-dim/70">{p.category}{p.subType ? ' / ' + p.subType : ''}</span>
                    {p.score && <span className="text-[11px] text-dim/60 ml-auto">评分 {p.score}</span>}
                  </div>
                  {p.combatStat && <div className="text-[12px] text-orange-300/90">⚔ {p.combatStat}</div>}
                  {p.attrBonus && <div className="text-[12px] text-emerald-300/90">✦ {p.attrBonus}</div>}
                  {p.affix && <div className="text-[12px] text-purple-300/90 space-y-0.5">{splitAffixEntries(p.affix).map((a, j) => <div key={j} className="border-l-2 border-purple-400/30 pl-1.5">{a}</div>)}</div>}
                  {p.effect && <div className="text-[12px] text-sky-300/80 space-y-0.5">{splitAffixEntries(p.effect).map((a, j) => <div key={j} className="border-l-2 border-sky-400/30 pl-1.5">{a}</div>)}</div>}
                  {p.gemSlot && <div className="text-[12px] text-god">镶嵌部位 · {p.gemSlot}{p.gemAttr && '　属性 · ' + p.gemAttr}</div>}
                  {p.skills?.map((s, j) => <p key={j} className="text-[12px]">
                    <b className="text-sky-300">技能 · {s.name}</b>　{[s.rarity, s.level, s.skillType, s.effect || s.desc, s.attrBonus, s.cost].filter(Boolean).join(' · ')}
                  </p>)}
                  {p.talents?.map((t, j) => <p key={j} className="text-[12px]">
                    <b className="text-purple-300">天赋 · {t.name}</b>　{[t.rarity, t.effect || t.desc, t.attrBonus].filter(Boolean).join(' · ')}
                  </p>)}
                  {p.intro && <div className="text-[12px] text-dim/70 italic">{p.intro}</div>}
                  {p.appearance && <div className="text-[11px] text-dim/50">外观：{p.appearance}</div>}
                </div>
              ))}
            </div>
          ) : errored ? (
            <div className="h-full overflow-y-auto p-4 space-y-3">
              <CraftBill session={session} />
              <div className="text-rose-300 text-[14px] font-semibold">未能生成预览</div>
              <div className="forge-note" role="alert">{session.error}</div>
            </div>
          ) : !modes.length ? (
            <ForgeEmpty id="craft" heading="所有合成门类都已关闭">在「设置 → 变量管理 → 合成工坊」中开启需要的门类。</ForgeEmpty>
          ) : (
            /* 选料台 */
            <fieldset aria-label="投料与合成" disabled={generating} data-learned={!!target} className="forge-workspace min-w-0 h-full flex flex-col md:flex-row overflow-hidden">
              {/* 左：背包选料 */}
              {session.modeId==='artifice' && hasMech && session.phase==='idle' && <button type="button" className="craft-book-button" onClick={()=>setMc(true)}>按工号整备</button>}
              {session.modeId==='inscribe' && <p className="text-xs p-2 text-amber-200 md:max-w-28">自由铭刻 · 瑕疵可能降档，确认失败将损失本体。{enchantActive()?'确定图纸请用附魔工坊。':''}</p>}
              <div className="forge-materials md:w-1/2 flex flex-col border-b md:border-b-0 md:border-r border-edge overflow-hidden">
                <div className="forge-caption"><h3>材料库</h3><span>{pickable.length} 种</span></div>
                <div className="forge-tools">
                  <ForgeSearch label="搜索材料、类别或品级" value={q} onChange={setQ} />
                  <label className="flex items-center gap-1 text-[11px] text-dim/70 whitespace-nowrap cursor-pointer">
                    <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />显示全部
                  </label>
                </div>
                <div className="forge-guidance">
                  <span>建议投入 {mode.inputHint}</span>
                  {mode.id !== 'salvage' && pickable.length > 0 && (
                    <button onClick={addAllPickable} disabled={busy}
                      title={`当前列出的每种材料各取一件${pickable.length > BULK_CAP ? `（材料较多，本次先投 ${BULK_CAP} 种，可再点续投）` : ''}`}
                      className="shrink-0 text-[11px] px-2 py-0.5 rounded border border-god/40 text-god/85 hover:bg-god/10 whitespace-nowrap disabled:opacity-40 transition-colors">
                      ＋ 一键投料 · {Math.min(pickable.length, BULK_CAP)} 种各 1 件
                    </button>
                  )}
                </div>
                <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-1">
                  <p className="text-[12px] text-dim px-1 pb-1">已装备、锁定、收纳或借入的物品不参与合成。</p>
                  {pickable.length === 0 && <ForgeEmpty compact id="backpack" heading={q ? '没有匹配的材料' : '没有可投入的材料'}>
                    {!showAll && <button className="text-god" onClick={() => setShowAll(true)}>显示全部物品</button>}
                  </ForgeEmpty>}
                  {pickable.map(rows => {
                    const it = rows[0];
                    return <button key={it.id} title={materialLabel(it)} disabled={mode.id === 'salvage' && session.inputs.length > 0}
                      onClick={() => useCraft.getState().addInput(craftInputOf(it, 1, rows))}
                      className="forge-part">
                      <span className="text-[13px] text-slate-200 truncate flex-1">{it.name}
                        {it.effect && <small className="block truncate text-dim">{it.effect}</small>}
                      </span>
                      {it.gradeDesc && <span className="text-xs text-god truncate">{it.gradeDesc}</span>}
                      <span className="text-[11px] text-dim/70 shrink-0">
                        {rows.length > 1 && rows.length + ' 组 · '}×{rows.reduce((n, row) => n + row.quantity, 0)}
                      </span>
                    </button>;
                  })}
                </div>
              </div>

              {/* 右：料格 + 倾向 + 合成 */}
              <div className="forge-staging md:w-1/2 flex flex-col overflow-hidden">
                <div className="forge-caption">
                  <h3>{mode.name} · 投料台</h3>
                  <span>{session.inputs.length} 种 · {inputTotalQty(session.inputs)} 件</span>
                  {session.inputs.length > 0 && <button onClick={() => useCraft.getState().clearInputs()} className="text-[11px] text-dim/50 hover:text-blood">清空</button>}
                </div>
                <div className="flex-1 overflow-y-auto px-2 space-y-1 min-h-[80px]">
                  {target && view && <section className="craft-bill" aria-label="按图制作">
                    <strong>{target.profession} · {productOf(target.recipe)}</strong>
                    <span>熟练度 {target.recipe.progress ?? 0}/100</span>
                    {formula && quote && <>
                      <p className="text-emerald-300">原典 · {formula.branch} / {formula.use}　
                        {quote.variant && quote.variant + '版 · '}预留 {quote.ep} EP{quote.variant === '改良' && ' · 法力九折'}{quote.quick && ' · 快速制造八折'}</p>
                      <p>按图核定，无需 AI。确认入库时扣除法力和投料，瑕疵及失败仅产生废料。</p>
                    </>}
                    <p>{view.materials.length ? view.materials.map(m => materialLabel(m) + ' ' + m.available + '/' + m.qty).join('　') :
                      '原用料 · ' + (target.recipe.materials || '无明确数量，请手动选料')}</p>
                    {target.recipe.specialty && <p>专精 · {({ economy: '节材，首项原用量达到两件的材料少用一件', potency: '增效', stability: '稳定复现，沿用同档同品级成功品效果' })[target.recipe.specialty]}</p>}
                    {issue && !!view.reason && <p className="text-amber-300">{view.reason}</p>}
                    <div className="flex flex-wrap gap-2 mt-2">
                      {view.materials.length ? <button className="craft-book-button" onClick={() => stageLearned(target.profession, target.recipe.id)}>重新备料</button> :
                        <button className="craft-book-button" disabled={!session.inputs.length} onClick={() => {
                          const error = useCraft.getState().confirmLearnedInputs();
                          flash(error || '已将核对后的投料保存到当前配方');
                        }}>确认并保存当前配比</button>}
                      <button className="craft-book-button" onClick={() => useCraft.getState().detachLearned()}>改为自由合成</button>
                    </div>
                  </section>}
                  {!target && session.inputs.length === 0 && <ForgeEmpty compact id="craft" heading="从材料库选择材料">{mode.blurb}</ForgeEmpty>}
                  {session.inputs.map((inp) => (
                    <div key={inp.itemId} className="forge-staged">
                      <span className="text-[13px] text-slate-200" title={materialLabel(inp)}>{inp.name} <small className="text-god">{inp.gradeDesc}</small>
                        {inp.effect && <small className="block truncate text-dim">{inp.effect}</small>}
                        {(inp.sources?.length ?? 0) > 1 && <small className="block text-god">本次取用 {craftMaterials([inp]).length} 组</small>}
                      </span>
                      <div className="forge-stepper">
                        {mode.id === 'salvage' ? <span>×1</span> : <>
                          <button title="减少投入数量" disabled={inp.qty <= 1} onClick={() => useCraft.getState().setInputQty(inp.itemId, inp.qty - 1)} className="bg-panel2 text-dim disabled:opacity-40">−</button>
                          <CraftQuantity input={inp} />
                          <button title="增加投入数量" disabled={inp.qty >= inp.maxQty} onClick={() => useCraft.getState().setInputQty(inp.itemId, inp.qty + 1)} className="bg-panel2 text-dim disabled:opacity-40">＋</button>
                          <button onClick={() => useCraft.getState().setInputQty(inp.itemId, inp.maxQty)} disabled={inp.qty >= inp.maxQty}
                            title="梭哈：一键拉满到背包现有数量"
                            className="px-1 h-5 rounded bg-panel2 text-[10px] text-god/75 hover:text-god disabled:opacity-30 transition-colors">满</button>
                          <span className="text-[10px] text-dim/40">/{inp.maxQty}</span>
                        </>}
                        <button aria-label={'移除' + inp.name} onClick={() => useCraft.getState().removeInput(inp.itemId)} className="ml-auto text-dim hover:text-blood">✕</button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="forge-confirm">
                  {mode.id === 'inscribe' && <div>附魔会保留本体、强化和镶嵌。失败时若确认入库，原装备和材料一并消耗。</div>}
                  {mode.id === 'crystal' && <div>炼晶无需 AI，可在倾向中填写属性或部位，如「武器、力量」。</div>}
                  {mode.id === 'suit' && (
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-dim/70 mr-1">套装件数</span>
                        {[2, 3, 4, 5, 6].map((n) => (
                          <button key={n} onClick={() => useCraft.getState().setSuitPieces(n)}
                            className={`w-7 h-7 rounded border text-[12px] font-mono transition-colors ${session.suitPieces === n ? 'border-god/60 bg-god/15 text-god' : 'border-edge text-dim hover:text-slate-200 hover:border-god/30'}`}>
                            {n}
                          </button>
                        ))}
                        <span className="text-[10px] text-dim/45 ml-1">解锁档位：{tiersForPieces(session.suitPieces).map((x) => `${x}件`).join(' / ')}</span>
                      </div>
                      <div>材料价值按套装件数平分，决定每件的基础品级。整套最多 4 条词缀，每件最多 2 条。</div>
                    </div>
                  )}
                  {!target && <textarea value={session.tendency} onChange={(e) => useCraft.getState().setTendency(e.target.value)}
                    aria-label="合成倾向" placeholder="合成倾向（可选），如冰属性、隐匿或采集"
                    rows={2} className="w-full bg-panel2 border border-edge rounded px-2 py-1.5 text-[12px] text-slate-200 outline-none focus:border-god/40 resize-none" />}
                  {validation.ok && !issue && <CraftForecast session={session} />}
                  {blocked && <div role="status">{blocked}</div>}
                  <button onClick={() => doGenerate(false)} disabled={!!blocked || disabledMode || generating}
                    title={blocked || undefined}
                    className="w-full py-2 rounded-lg border border-god/50 bg-god/10 text-god font-semibold text-[14px] hover:bg-god/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                    {target ? '按图制作' : '合成'}{costPreview > 0 ? `（手工费 ${costPreview.toLocaleString()} 乐园币）` : ''}
                  </button>
                  <div>{landDiscount > 0 && costPreview > 0 && `已享领地训练减免 ${landDiscount}%。`}{config.costMul > 0 ? '开炉即收费，撤销不退。' : '免手工费。'}确认预览后才消耗材料，失败也会消耗。耗尽装备会返还镶嵌宝石。</div>
                </div>
              </div>
            </fieldset>
          )}

          {/* 生成中遮罩 */}
          {generating && (
            <div role="status" className="absolute inset-0 bg-void/80 backdrop-blur-sm flex flex-col items-center justify-center gap-3 z-10">
              <ForgeIcon id="craft" size={34} />
              <div className="text-god/90 text-[14px]">{config.craftsmanName?.trim() || '工坊'}正在合成，已锁定投料…</div>
            </div>
          )}
        </div>

        {/* 底部操作条（预览/失败态）*/}
        {(preview || errored) && (
          <div className="px-4 py-3 border-t border-edge bg-panel flex items-center gap-2 shrink-0">
            {preview && (
              <button onClick={doConfirm} disabled={busy}
                className="flex-1 py-2 rounded-lg border border-emerald-500/50 bg-emerald-500/10 text-emerald-300 font-semibold text-[13px] hover:bg-emerald-500/20 disabled:opacity-40 transition-colors">{mode.id === 'tame' ? '✅ 收服宠物' : mode.id === 'suit' ? '✅ 确认铸成套装' : '✅ 确认入库'}</button>
            )}
            {((!session.alchemyQuote && !smithPlan) || errored) && <button onClick={() => doGenerate(true)} disabled={busy}
              className="flex-1 py-2 rounded-lg border border-god/40 text-god/90 text-[13px] hover:bg-god/10 disabled:opacity-40 transition-colors">🔄 重新生成</button>}
            <button onClick={() => useCraft.getState().backToStaging()} disabled={busy}
              className="flex-1 py-2 rounded-lg border border-edge text-dim hover:text-slate-200 text-[13px] disabled:opacity-40 transition-colors">↩ 撤销</button>
          </div>
        )}

        {toast && <div role="status" className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 w-max max-w-[92%] px-4 py-2 rounded-lg bg-black/95 border border-edge text-slate-100 text-[13px] z-20">{toast}</div>}
      </div>
    </div>
  );
}
