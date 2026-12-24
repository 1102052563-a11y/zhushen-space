import { PanelMark } from './PanelChrome';
import { ForgeEmpty, ForgeIcon, ForgeSearch } from './ForgeKit';
import type { Receipt } from '../systems/manufacturingCommon';
import { useMemo, useState } from 'react';
import { useCraft } from '../store/craftStore';
import { useItems, splitAffixEntries } from '../store/itemStore';
import { CRAFT_MODES, craftMode, craftCost } from '../systems/craftEngine';
import { tiersForPieces } from '../systems/equipSets';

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

export default function CraftPanel({ onClose, onGenerate, onConfirm }: Props) {
  const config = useCraft((s) => s.config);
  const session = useCraft((s) => s.session);
  const items = useItems((s) => s.items);
  const coin = useItems((s) => s.currency.乐园币);

  const [showAll, setShowAll] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');

  const modes = CRAFT_MODES.filter((m) => config.enabledModes[m.id] !== false);
  const mode = craftMode(session.modeId);
  const stagedIds = new Set(session.inputs.map((i) => i.itemId));
  const costPreview = config.costMul > 0 ? craftCost(session.inputs, config.costMul) : 0;

  const pickable = useMemo(
    () => items.filter((it) =>
      !it.locked && !it.archived && it.quantity > 0 && !stagedIds.has(it.id) &&
      (showAll || mode.prefCats.length === 0 || mode.prefCats.includes(it.category)) &&
      (!q || it.name.includes(q) || (it.subType ?? '').includes(q))
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, showAll, q, session.modeId, session.inputs.length],
  );

  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(''), 2600); };

  // 一键投料：把当前筛选出的材料一次全放进料台（超过 BULK_CAP 的先投这么多，投过的移出列表→再点续投）
  function addAllPickable() {
    if (busy || pickable.length === 0) return;
    const batch = pickable.slice(0, BULK_CAP);
    useCraft.getState().addInputs(
      batch.map((it) => ({ itemId: it.id, name: it.name, maxQty: it.quantity, gradeDesc: it.gradeDesc, category: it.category, subType: it.subType })),
    );
    flash(pickable.length > BULK_CAP
      ? `已投入 ${batch.length} 件（材料较多，可再点一次续投，或先搜索/分类筛选）`
      : `已投入 ${batch.length} 件材料`);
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
    try { const result = onConfirm(); flash(result.ok ? '✓ 已放入储存空间' : result.error); }
    finally { setBusy(false); }
  }

  const generating = busy || session.phase === 'generating';
  const preview = session.phase === 'preview' && !!session.pending;
  const errored = session.phase === 'error';

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3" onClick={onClose}>
      <div data-sheet="Craft" className="forge-desk forge-craft relative w-full max-w-4xl h-[90dvh] rounded-2xl border border-edge bg-void shadow-[0_0_50px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div data-sheet-head="" className="px-4 py-3 border-b border-edge bg-panel flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-100 flex items-center gap-2"><PanelMark id="craft" /> 合成工坊</h2>
          <div className="flex items-center gap-3 text-[12px]">
            <span className="text-amber-300/80">乐园币 {coin.toLocaleString()}</span>
            <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/60 hover:text-blood text-lg font-mono">✕</button>
          </div>
        </div>

        {/* 门类 tab */}
        <div className="forge-strip border-b border-edge bg-panel/50 shrink-0">
          {modes.map((m) => (
            <button key={m.id} aria-pressed={m.id === session.modeId} disabled={generating || preview || errored || m.id === session.modeId}
              onClick={() => { useCraft.getState().setMode(m.id); setQ(''); }}
              className={`px-3 py-1.5 rounded-lg text-[13px] whitespace-nowrap border transition-colors ${m.id === session.modeId ? 'border-god/60 bg-god/10 text-god' : 'border-edge text-dim hover:text-slate-200 hover:border-god/30'}`}>
              <span className="mr-1">{m.icon}</span>{m.name}
            </button>
          ))}
        </div>

        {/* 主体 */}
        <div className="flex-1 overflow-hidden relative">
          {/* 预览态：产物结果 */}
          {preview ? (
            <div className="h-full overflow-y-auto p-4 space-y-3">
              {session.quality && (
                <div className={`rounded-xl border px-3 py-2 text-[13px] ${TIER_COLOR[session.quality.tier]}`}>
                  <div className="font-bold">{session.quality.label}</div>
                  <div className="text-dim/80 text-[12px] mt-0.5">{session.quality.note}　产出品级上限：{session.quality.ceilingName}</div>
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
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-bold text-slate-100">{p.name}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded border border-god/40 text-god/90">{p.gradeDesc}</span>
                    <span className="text-[11px] text-dim/70">{p.category}{p.subType ? ' / ' + p.subType : ''}</span>
                    {p.score && <span className="text-[11px] text-dim/60 ml-auto">评分 {p.score}</span>}
                  </div>
                  {p.combatStat && <div className="text-[12px] text-orange-300/90">⚔ {p.combatStat}</div>}
                  {p.attrBonus && <div className="text-[12px] text-emerald-300/90">✦ {p.attrBonus}</div>}
                  {p.affix && <div className="text-[12px] text-purple-300/90 space-y-0.5">{splitAffixEntries(p.affix).map((a, j) => <div key={j} className="border-l-2 border-purple-400/30 pl-1.5">{a}</div>)}</div>}
                  {p.effect && <div className="text-[12px] text-sky-300/80 space-y-0.5">{splitAffixEntries(p.effect).map((a, j) => <div key={j} className="border-l-2 border-sky-400/30 pl-1.5">{a}</div>)}</div>}
                  {p.intro && <div className="text-[12px] text-dim/70 italic">{p.intro}</div>}
                  {p.appearance && <div className="text-[11px] text-dim/50">外观：{p.appearance}</div>}
                </div>
              ))}
            </div>
          ) : errored ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center gap-3">
              <div className="text-4xl">⚠</div>
              <div className="text-rose-300 text-[14px] font-semibold">合成失败</div>
              <div className="text-dim/70 text-[12px] max-w-md leading-relaxed">{session.error}</div>
            </div>
          ) : (
            /* 选料台 */
            <div className="forge-workspace h-full flex flex-col md:flex-row overflow-hidden">
              {/* 左：背包选料 */}
              <div className="forge-materials md:w-1/2 flex flex-col border-b md:border-b-0 md:border-r border-edge overflow-hidden">
                <div className="forge-caption"><h3>材料库</h3><span>{pickable.length} 种</span></div>
                <div className="forge-tools">
                  <ForgeSearch label="搜索材料…" value={q} onChange={setQ} />
                  <label className="flex items-center gap-1 text-[11px] text-dim/70 whitespace-nowrap cursor-pointer">
                    <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />显示全部
                  </label>
                </div>
                <div className="forge-guidance">
                  <span>建议投入 {mode.inputHint}</span>
                  {pickable.length > 0 && (
                    <button onClick={addAllPickable} disabled={busy}
                      title={`把当前列出的材料一键全投进料台${pickable.length > BULK_CAP ? `（材料较多，本次先投 ${BULK_CAP} 件，可再点续投）` : ''}`}
                      className="shrink-0 text-[11px] px-2 py-0.5 rounded border border-god/40 text-god/85 hover:bg-god/10 whitespace-nowrap disabled:opacity-40 transition-colors">
                      ＋ 一键投料 ×{Math.min(pickable.length, BULK_CAP)}
                    </button>
                  )}
                </div>
                <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-1">
                  {pickable.length === 0 && <ForgeEmpty compact id="backpack" heading={q ? '没有匹配的材料' : '没有可投入的材料'}>
                    {!showAll && <button className="text-god" onClick={() => setShowAll(true)}>显示全部物品</button>}
                  </ForgeEmpty>}
                  {pickable.map((it) => (
                    <button key={it.id} onClick={() => useCraft.getState().addInput({ itemId: it.id, name: it.name, maxQty: it.quantity, gradeDesc: it.gradeDesc, category: it.category, subType: it.subType })}
                      className="forge-part">
                      <span className="text-[13px] text-slate-200 truncate flex-1">{it.name}</span>
                      {it.equipped && <span className="text-[10px] text-amber-400/70 shrink-0">已装备</span>}
                      {it.gradeDesc && <span className="text-xs text-god truncate">{it.gradeDesc}</span>}
                      <span className="text-[11px] text-dim/50 shrink-0">×{it.quantity}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 右：料格 + 倾向 + 合成 */}
              <div className="forge-staging md:w-1/2 flex flex-col overflow-hidden">
                <div className="forge-caption">
                  <h3>{mode.name} · 投料台</h3>
                  <span>{session.inputs.length} 种</span>
                  {session.inputs.length > 0 && <button onClick={() => useCraft.getState().clearInputs()} className="text-[11px] text-dim/50 hover:text-blood">清空</button>}
                </div>
                <div className="flex-1 overflow-y-auto px-2 space-y-1 min-h-[80px]">
                  {session.inputs.length === 0 && <ForgeEmpty compact id="craft" heading="从材料库选择材料" />}
                  {session.inputs.map((inp) => (
                    <div key={inp.itemId} className="forge-staged">
                      <span className="text-[13px] text-slate-200">{inp.name}</span>
                      <div className="forge-stepper">
                        <button title="减少投入数量" onClick={() => useCraft.getState().setInputQty(inp.itemId, inp.qty - 1)} className="bg-panel2 text-dim">−</button>
                        <span className="text-[12px] text-slate-200 w-6 text-center">{inp.qty}</span>
                        <button title="增加投入数量" onClick={() => useCraft.getState().setInputQty(inp.itemId, inp.qty + 1)} className="bg-panel2 text-dim">＋</button>
                        <button onClick={() => useCraft.getState().setInputQty(inp.itemId, inp.maxQty)} disabled={inp.qty >= inp.maxQty}
                          title="梭哈：一键拉满到背包现有数量"
                          className="px-1 h-5 rounded bg-panel2 text-[10px] text-god/75 hover:text-god disabled:opacity-30 transition-colors">满</button>
                        <span className="text-[10px] text-dim/40">/{inp.maxQty}</span>
                        <button aria-label={'移除' + inp.name} onClick={() => useCraft.getState().removeInput(inp.itemId)} className="ml-auto text-dim hover:text-blood">✕</button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="forge-confirm">
                  {mode.id === 'crystal' && <div>炼晶直接生成可镶嵌宝石，无需 AI，可指定属性或部位。</div>}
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
                      <div>整套同品级，件数越多单件越弱。套装效果随穿戴件数解锁。</div>
                    </div>
                  )}
                  <textarea value={session.tendency} onChange={(e) => useCraft.getState().setTendency(e.target.value)}
                    aria-label="合成倾向" placeholder="合成倾向（可选），如冰属性、隐匿或采集"
                    rows={2} className="w-full bg-panel2 border border-edge rounded px-2 py-1.5 text-[12px] text-slate-200 outline-none focus:border-god/40 resize-none" />
                  <button onClick={() => doGenerate(false)} disabled={session.inputs.length === 0 || (costPreview > 0 && coin < costPreview)}
                    title={costPreview > 0 && coin < costPreview ? `乐园币不足：开炉需 ${costPreview.toLocaleString()}` : undefined}
                    className="w-full py-2 rounded-lg border border-god/50 bg-god/10 text-god font-semibold text-[14px] hover:bg-god/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                    合成{costPreview > 0 ? `（手工费 ${costPreview.toLocaleString()} 乐园币）` : ''}
                  </button>
                  <div>开炉即收手工费，撤销不退。确认预览后才会消耗材料。</div>
                </div>
              </div>
            </div>
          )}

          {/* 生成中遮罩 */}
          {generating && (
            <div className="absolute inset-0 bg-void/80 backdrop-blur-sm flex flex-col items-center justify-center gap-3 z-10">
              <ForgeIcon id="craft" size={34} />
              <div className="text-god/90 text-[14px]">工坊正在合成…</div>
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
            <button onClick={() => doGenerate(true)} disabled={busy}
              className="flex-1 py-2 rounded-lg border border-god/40 text-god/90 text-[13px] hover:bg-god/10 disabled:opacity-40 transition-colors">🔄 重新生成</button>
            <button onClick={() => useCraft.getState().backToStaging()} disabled={busy}
              className="flex-1 py-2 rounded-lg border border-edge text-dim hover:text-slate-200 text-[13px] disabled:opacity-40 transition-colors">↩ 撤销</button>
          </div>
        )}

        {toast && <div className="absolute bottom-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded-lg bg-black/85 border border-edge text-slate-100 text-[13px] z-20">{toast}</div>}
      </div>
    </div>
  );
}
