import { PanelMark } from './PanelChrome';
import { ForgeEmpty } from './ForgeKit';
import { useState, useMemo } from 'react';
import { useItems } from '../store/itemStore';
import { useEnhance } from '../store/enhanceStore';
import { useCharacters, type Skill, type Trait, type SubProfession } from '../store/characterStore';
import {
  useSubProfTree, subProfMastery, SUBPROF_MASTERY_LADDER, SUBPROF_MASTERY_PER_SKILLPOINT,
} from '../store/subProfTreeStore';
import {
  generateSkillUpgrade, parseLevelNum, crossesWatershed, rarityIndex, bumpRarity,
  SKILL_RARITIES, TALENT_RARITIES,
  levelUpCoinCost, rarityUpCoinCost, masteryCoinCost,
} from '../systems/skillUpgrade';
import { maxAffordable, skillMilestones } from '../systems/skillMilestones';
import { settleSkillUpgrade, settleSubProfTraining } from '../systems/skillTraining';
import { useGrowthFocus } from '../systems/growthLinks';
import { normalizeSkillLevel } from '../systems/skillLevelNorm';
import { usePlayer } from '../store/playerStore';
import { useNpc } from '../store/npcStore';
import SkillFusionBox from './SkillFusionBox';   // 技能熔炉 UI（主角 / NPC / 宠物 共用单一实现）

/* 乐园设施·技能升级面板：
   - 技能/天赋：技能点升等级 / 黄金技能点升品级质变（调 AI 生成升级效果）。
   - 副职业/技艺：技能点提熟练度档位至宗师（纯机械·升档后配方由正文演化质变）。
   - 三类都可改用【乐园币】支付（见 skillUpgrade.ts 消耗表）。扣费、写回和面板收据同一次结算。 */

type Mode = 'normal' | 'golden';
type Pay = 'points' | 'coin';
type Sel = { kind: 'skill' | 'talent' | 'subprof'; key: string } | null;

const fmt = (n: number) => n.toLocaleString('en-US');

function tierForSpent(spent: number): string {
  let idx = 0;
  for (let i = SUBPROF_MASTERY_LADDER.length - 1; i >= 0; i--) { if (spent >= SUBPROF_MASTERY_LADDER[i].min) { idx = i; break; } }
  return SUBPROF_MASTERY_LADDER[idx].tier;
}

export default function SkillUpgradePanel({ onClose }: { onClose: () => void }) {
  const currency = useItems((s) => s.currency);
  const chars = useCharacters((s) => s.characters);
  const prof: any = usePlayer((s) => s.profile) ?? {};   // 主角身份 → 传给 SkillFusionBox 当熔铸对象
  const subProgress = useSubProfTree((s) => s.progress);

  const b1 = chars['B1'];
  // ── 升级对象（P3 经济缝合）：随从/宠物的 skillPoints（随从结算×0.5 折算发放）此前有源无汇——
  //    这里让 NPC 也能升级技能，付费锚到**其自身**技能点（或乐园币），黄金质变/副职业仍仅主角。
  const npcs = useNpc((s) => s.npcs);
  const [ownerId, setOwnerId] = useState('B1');
  const npcCandidates = useMemo(() => Object.values(npcs)
    .filter((r) => !r.isDead && (((chars[r.id]?.skills?.length ?? 0) + (chars[r.id]?.traits?.length ?? 0)) > 0))
    .sort((a, b) => (b.skillPoints ?? 0) - (a.skillPoints ?? 0))
    .slice(0, 30), [npcs, chars]);
  const isNpcTarget = ownerId !== 'B1';
  const npcRec = isNpcTarget ? npcs[ownerId] : null;
  const npcSp = npcRec?.skillPoints ?? 0;
  const target = chars[ownerId];
  const skills: Skill[] = useMemo(() => target?.skills ?? [], [target]);   // 稳定身份：?? [] 每渲染新数组会让下游 memo 失效
  const traits: Trait[] = useMemo(() => target?.traits ?? [], [target]);
  const subprofs: SubProfession[] = isNpcTarget ? [] : (b1?.subProfessions ?? []);   // 副职业体系仅主角

  const focus = useGrowthFocus('skillUpgrade');
  const defaultPayment = useEnhance(s => s.settings.skillPayment === 'coin' ? 'coin' : 'points');
  const openFusion = useEnhance(s => s.settings.skillStartTab === 'fuse');
  const confirmCost = useEnhance(s => s.settings.skillConfirm === true);
  const [sel, setSel] = useState<Sel>(() => {
    if (focus?.skillId && skills.some(x => x.id === focus.skillId)) return { kind: 'skill', key: focus.skillId };
    if (focus?.traitName && traits.some(x => x.name === focus.traitName)) return { kind: 'talent', key: focus.traitName };
    if (focus?.profession && subprofs.some(x => x.name === focus.profession)) return { kind: 'subprof', key: focus.profession };
    return null;
  });
  const [mode, setMode] = useState<Mode>('normal');
  const [pay, setPay] = useState<Pay>(defaultPayment);
  const [points, setPoints] = useState(1);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [fusing, setFusing] = useState(false);
  const workPending = busy || fusing;
  const [err, setErr] = useState('');
  const [done, setDone] = useState<null | { name: string; level?: string; rarity?: string; effect?: string }>(null);

  // ── 技能/天赋融合（技能熔炉）：UI 与逻辑全在 SkillFusionBox（NPC 详情共用），本页只切页签 ──
  // 从技能树或副职业跳转时优先定位到待强化的条目。
  const [tab, setTab] = useState<'upgrade' | 'fuse'>(!focus && openFusion ? 'fuse' : 'upgrade');

  // 老存档里 level 可能混着品级（"传说·Lv.1"，AI 写的）→ 直接渲染 `{rarity}·{level}` 会出现两次品级。
  // 写入边界已经在剥了（skillLevelNorm），这里再兜一层，让**已经存进去的**旧条目也显示正常。
  const skillTag = (s: Skill): string => {
    const n = normalizeSkillLevel(s.level, s.rarity);
    return [n.rarity, n.level].filter(Boolean).join('·');
  };

  const sp = currency['技能点'] ?? 0;
  const gp = currency['黄金技能点'] ?? 0;
  const coin = currency['乐园币'] ?? 0;

  const isTalent = sel?.kind === 'talent';
  const isSubprof = sel?.kind === 'subprof';

  const entry: Skill | Trait | undefined = useMemo(() => {
    if (!sel || sel.kind === 'subprof') return undefined;
    return sel.kind === 'skill' ? skills.find((s) => s.id === sel.key) : traits.find((t) => t.name === sel.key);
  }, [sel, skills, traits]);

  // ── 技能/天赋升级预览 ──
  const oldLv = parseLevelNum((entry as any)?.level);
  const newLv = oldLv + points;
  const crossed = crossesWatershed(oldLv, newLv);
  const ladder = isTalent ? TALENT_RARITIES : SKILL_RARITIES;
  const curIdx = rarityIndex((entry as any)?.rarity, isTalent);
  const maxRaritySteps = ladder.length - 1 - curIdx;
  const newRarity = bumpRarity((entry as any)?.rarity, isTalent, points);
  const showCustom = (mode === 'normal' && crossed) || mode === 'golden';
  const goldenMaxed = mode === 'golden' && maxRaritySteps <= 0;
  // 价格 / 余额
  const coinCost = mode === 'normal' ? levelUpCoinCost((entry as any)?.rarity, oldLv, points) : rarityUpCoinCost(curIdx, points);
  const ptName = mode === 'normal' ? (isNpcTarget ? '其技能点' : '技能点') : '黄金技能点';
  const ptAvail = mode === 'normal' ? (isNpcTarget ? npcSp : sp) : gp;
  const maxLevelSteps = Math.max(0, Number.MAX_SAFE_INTEGER - oldLv);
  const affordable = pay === 'coin'
    ? maxAffordable(coin, mode === 'golden' ? Math.max(0, maxRaritySteps) : maxLevelSteps, n =>
      mode === 'golden' ? rarityUpCoinCost(curIdx, n) : levelUpCoinCost(entry?.rarity, oldLv, n))
    : Math.max(0, Math.min(ptAvail, mode === 'golden' ? maxRaritySteps : maxLevelSteps));
  const stMax = Math.max(1, affordable);
  const milestones = skillMilestones(oldLv, newLv);
  const nextNode = 10 - oldLv % 10;
  const quick = [
    { label: '+1级', value: 1 }, { label: '+5级', value: 5 }, { label: '+10级', value: 10 },
    { label: '至 Lv.' + (oldLv + nextNode), value: nextNode }, { label: 'MAX +' + affordable, value: affordable },
  ];
  const payOk = Number.isSafeInteger(points) && points > 0 && points <= affordable;
  const canSettle = !!entry && !busy && payOk;
  // ── 副职业熟练度预览 ──
  void subProgress;
  const subName = isSubprof ? sel!.key : null;
  const mastery = subName ? subProfMastery(subName) : null;
  const subGain = points * SUBPROF_MASTERY_PER_SKILLPOINT;
  const subNewSpent = (mastery?.spent ?? 0) + subGain;
  const subNewTier = tierForSpent(subNewSpent);
  const subMaxed = !!mastery && mastery.tier === '宗师';
  const coinCostSub = mastery ? masteryCoinCost(mastery.spent, points) : 0;
  const subMax = pay === 'coin' ? 30 : Math.max(1, sp);
  const payOkSub = pay === 'coin' ? coin >= coinCostSub : sp >= points;
  const canSettleSub = !!subName && points >= 1 && payOkSub && !subMaxed;

  function pick(s: Sel) { setSel(s); setDone(null); setErr(''); setPoints(1); setCustom(''); setMode('normal'); setPay(defaultPayment); }
  function switchMode(m: Mode) { setMode(m); setPoints(1); setDone(null); setErr(''); setPay(defaultPayment); }
  function switchTab(t: 'upgrade' | 'fuse') { setTab(t); setErr(''); setDone(null); }

  async function settle() {
    if (!entry || !canSettle) return;
    if (confirmCost) {
      const cost = pay === 'coin' ? fmt(coinCost) + ' 乐园币' : points + ' ' + ptName;
      const targetName = isNpcTarget ? npcRec?.name || ownerId : '主角';
      const result = mode === 'normal' ? 'Lv.' + newLv : newRarity;
      if (!window.confirm(`花费 ${cost}，将${targetName}的「${entry.name}」提升至 ${result}？`)) return;
    }
    setBusy(true); setErr(''); setDone(null);
    try {
      const owner = isNpcTarget && npcRec
        ? { id: ownerId, name: npcRec.name || ownerId, tier: (npcRec.realm || '').split('|')[0], identity: npcRec.profession, tag: npcRec.npcTag }
        : undefined;
      const res = await generateSkillUpgrade({ entry, isTalent, mode, points, newLevelNum: newLv, crossed, newRarity, customInput: custom, owner });
      const patch = settleSkillUpgrade({ entry, ownerId, isTalent, points, mode, pay }, res.apply);
      setDone({ name: entry.name, level: patch.level, rarity: patch.rarity, effect: patch.effect });
    } catch (e: any) {
      setErr(e?.message ?? '生成失败');
    } finally {
      setBusy(false);
    }
  }

  function settleSubprof() {
    if (!subName || !canSettleSub) return;
    if (confirmCost) {
      const cost = pay === 'coin' ? fmt(coinCostSub) + ' 乐园币' : points + ' 技能点';
      if (!window.confirm(`花费 ${cost}，为「${subName}」增加 ${subGain} 熟练度？`)) return;
    }
    try {
      const after = settleSubProfTraining(subName, points, pay);
      setErr('');
      setDone({ name: subName, rarity: after.tier, effect: '熟练度档位：' + after.tier + (after.tier === '宗师' ? '（已登顶）' : '') });
      setPoints(1);
    } catch (error) {
      setErr(error instanceof Error ? error.message : '副职业进修失败');
    }
  }

  const empty = skills.length === 0 && traits.length === 0 && subprofs.length === 0;
  const chipCls = (on: boolean) => `px-2.5 py-1 rounded-lg border text-[12px] transition-colors ${on ? 'border-god/70 bg-god/15 text-slate-100' : 'border-edge text-slate-300 hover:border-god/40'}`;
  const payCls = (on: boolean) => `flex-1 px-2 py-1 rounded-lg border text-[11px] transition-colors ${on ? 'border-yellow-500/70 bg-yellow-500/15 text-yellow-100' : 'border-edge text-slate-300 hover:border-yellow-500/40'}`;

  // 复用的「支付方式」切换（ptLabel=点数那侧的名字）
  const PayToggle = ({ ptLabel }: { ptLabel: string }) => (
    <div className="flex gap-2">
      <button onClick={() => { setPay('points'); setPoints(1); }} className={payCls(pay === 'points')}>用{ptLabel}</button>
      <button onClick={() => { setPay('coin'); setPoints(1); }} className={payCls(pay === 'coin')}>用乐园币</button>
    </div>
  );

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[72] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={workPending ? undefined : onClose}>
      <div data-sheet="SkillUpgrade" className="forge-desk forge-upgrade w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-2xl border border-edge bg-void shadow-[0_0_50px_rgba(0,0,0,0.85)] p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div data-sheet-head="" className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-100 flex items-center gap-2"><PanelMark id="skillUp" /> 技能升级</h2>
          <button data-sheet-close="" disabled={workPending} title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg font-mono">✕</button>
        </div>
        <div className="forge-balances">
          <span>技能点 <b>{sp}</b></span>
          <span>黄金技能点 <b>{gp}</b></span>
          <span>乐园币 <b>{fmt(coin)}</b></span>
          {isNpcTarget && <span className="px-2.5 py-1 rounded-lg border border-emerald-500/40 text-emerald-300 bg-emerald-500/10">{npcRec?.name || ownerId}·技能点 <b className="text-emerald-200">{npcSp}</b></span>}
        </div>
        {/* 顶部：升级 / 融合 切换 */}
        <div className="flex gap-2">
          <button disabled={workPending} onClick={() => switchTab('upgrade')} className={`flex-1 px-3 py-2 rounded-xl border text-[13px] font-semibold transition-colors ${tab === 'upgrade' ? 'border-god/70 bg-god/15 text-god' : 'border-edge text-slate-300 hover:border-god/40'}`}>升级</button>
          <button disabled={workPending} onClick={() => switchTab('fuse')} className={`flex-1 px-3 py-2 rounded-xl border text-[13px] font-semibold transition-colors ${tab === 'fuse' ? 'border-amber-500/70 bg-amber-500/15 text-amber-200' : 'border-edge text-slate-300 hover:border-amber-500/40'}`}>融合</button>
        </div>

        {tab === 'upgrade' && (
        <p className="forge-note">技能点用于升级或提升副职业熟练度，黄金技能点用于品级质变。也可用乐园币支付。升级与装备强化共用 AI 接口。</p>
        )}

        {/* 升级对象（P3）：随从/宠物用自身技能点升级（随从结算发的点此前无处可花）；黄金质变/副职业仅主角 */}
        {npcCandidates.length > 0 && (
          <div className="flex items-center gap-2 text-[12px]">
            <span className="text-dim/50 shrink-0">{tab === 'fuse' ? '融合对象' : '升级对象'}</span>
            <select aria-label="操作角色" disabled={workPending} value={ownerId}
              onChange={(e) => { setOwnerId(e.target.value); setSel(null); setDone(null); setErr(''); setMode('normal'); setPay(defaultPayment); setPoints(1); }}
              className="flex-1 min-w-0 rounded-lg border border-edge bg-panel2/40 px-2 py-1 text-slate-200 outline-none focus:border-god/50">
              <option value="B1">主角（本人）</option>
              {npcCandidates.map((r) => (
                <option key={r.id} value={r.id}>{r.name || r.id}{r.npcTag ? `（${r.npcTag}）` : ''} · 技能点 {r.skillPoints ?? 0}</option>
              ))}
            </select>
          </div>
        )}

        <fieldset disabled={busy} className={tab === 'upgrade' ? 'min-w-0 space-y-3' : 'hidden'}>
        {tab === 'upgrade' && (empty ? (
          <ForgeEmpty id="char" heading="暂无可升级的项目">获得技能、天赋或副职业后，可在这里升级。</ForgeEmpty>
        ) : (
          <>
            <div className="space-y-2">
              {skills.length > 0 && (
                <div>
                  <div className="forge-list-label">技能</div>
                  <div className="flex flex-wrap gap-1.5">
                    {skills.map((s) => (
                      <button key={s.id} onClick={() => pick({ kind: 'skill', key: s.id })} className={chipCls(sel?.kind === 'skill' && sel.key === s.id)}>
                        {s.name}<span className="text-dim/40 ml-1">{skillTag(s)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {traits.length > 0 && (
                <div>
                  <div className="forge-list-label">天赋</div>
                  <div className="flex flex-wrap gap-1.5">
                    {traits.map((t) => (
                      <button key={t.name} onClick={() => pick({ kind: 'talent', key: t.name })} className={chipCls(sel?.kind === 'talent' && sel.key === t.name)}>
                        {t.name}<span className="text-dim/40 ml-1">{t.rarity ?? ''}级</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {subprofs.length > 0 && (
                <div>
                  <div className="forge-list-label">副职业 / 技艺</div>
                  <div className="flex flex-wrap gap-1.5">
                    {subprofs.map((sp2) => {
                      const m = subProfMastery(sp2.name);
                      return (
                        <button key={sp2.name} onClick={() => pick({ kind: 'subprof', key: sp2.name })} className={chipCls(sel?.kind === 'subprof' && sel.key === sp2.name)}>
                          {sp2.name}<span className="text-dim/40 ml-1">{m.tier}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* ── 技能 / 天赋 升级 ── */}
            {entry && (
              <div className="space-y-3 border-t border-edge/60 pt-3">
                <div className="rounded-xl border border-edge bg-panel2/40 p-3">
                  <div className="text-sm font-semibold text-slate-100">{entry.name}
                    <span className="text-[11px] text-dim/50 ml-2">{isTalent
                      ? `${(entry as any).rarity ?? ''}级${(entry as any).level ? ' · ' + (entry as any).level : ''}`
                      : skillTag(entry as Skill)}</span>
                  </div>
                  {/* 只渲染**选中的**那一个（不是列表），所以不截断也不会撑爆 —— 要花点数升级它，先得能读全它现在是什么 */}
                  {(entry as any).effect && <div className="text-[11px] text-dim/70 mt-1 leading-relaxed whitespace-pre-wrap">{(entry as any).effect}</div>}
                </div>

                <div className="flex gap-2">
                  <button onClick={() => switchMode('normal')} className={`flex-1 px-3 py-2 rounded-xl border text-[12px] transition-colors ${mode === 'normal' ? 'border-sky-500/70 bg-sky-500/15 text-sky-100' : 'border-edge text-slate-300 hover:border-sky-500/40'}`}>
                    普通升级<span className="block text-[10px] text-dim/50">升等级</span>
                  </button>
                  <button onClick={() => !isNpcTarget && switchMode('golden')} disabled={isNpcTarget}
                    title={isNpcTarget ? '黄金质变仅限主角（随从没有黄金技能点体系）' : undefined}
                    className={`flex-1 px-3 py-2 rounded-xl border text-[12px] transition-colors ${mode === 'golden' ? 'border-amber-500/70 bg-amber-500/15 text-amber-100' : isNpcTarget ? 'border-edge text-dim/30 cursor-not-allowed' : 'border-edge text-slate-300 hover:border-amber-500/40'}`}>
                    黄金质变<span className="block text-[10px] text-dim/50">升品级</span>
                  </button>
                </div>

                {goldenMaxed ? (
                  <div className="text-[12px] text-amber-300/80 text-center py-2">已是最高品级（{(entry as any).rarity}），无法再质变。</div>
                ) : (
                  <>
                    <PayToggle ptLabel={ptName} />
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[12px] text-dim/70">{mode === 'normal' ? `升 ${points} 级` : `升 ${points} 档品级`}</span>
                      <div className="flex items-center gap-2">
                        <button onClick={() => setPoints((p) => Math.max(1, p - 1))} className="w-7 h-7 rounded-lg border border-edge text-slate-300 hover:border-god/50">−</button>
                        <input aria-label={mode === 'normal' ? '自定义连升级数' : '自定义品级档数'} type="number" inputMode="numeric" min={1} max={stMax}
                          value={points || ''} onChange={e => {
                            const n = Number(e.target.value);
                            setPoints(Number.isSafeInteger(n) && n > 0 ? Math.min(n, mode === 'normal' ? maxLevelSteps : maxRaritySteps) : 0);
                            setErr(''); setDone(null);
                          }}
                          className="w-20 rounded-lg border border-edge bg-void py-1 text-center text-slate-100 font-mono" />
                        <button disabled={points >= stMax} onClick={() => setPoints((p) => Math.min(stMax, p + 1))} className="w-7 h-7 rounded-lg border border-edge text-slate-300 hover:border-god/50">＋</button>
                      </div>
                    </div>
                    {mode === 'normal' && (
                      <div className="flex flex-wrap gap-1.5">
                        {quick.map(({ label, value }) => <button key={label} disabled={!value || value > affordable}
                          onClick={() => { setPoints(value); setErr(''); setDone(null); }}
                          className={chipCls(value === points && value > 0) + ' disabled:opacity-40 disabled:cursor-not-allowed'}>{label}</button>)}
                      </div>
                    )}
                    <div className="text-[12px] text-center text-slate-200 bg-panel2/40 rounded-lg py-1.5 border border-edge/60">
                      {mode === 'normal'
                        ? <>Lv.{oldLv} <span className="text-god">→</span> Lv.{newLv}{crossed && <span className="ml-2 text-amber-300">质变 ×{milestones.count}</span>}</>
                        : <>品级 {(entry as any).rarity ?? '—'} <span className="text-amber-400">→</span> {newRarity} <span className="ml-1 text-amber-300">·质变</span></>}
                    </div>
                    <div className="text-[12px] text-center">
                      {pay === 'coin'
                        ? <span className={coin >= coinCost ? 'text-yellow-300' : 'text-blood/80'}>花费 {fmt(coinCost)} 乐园币（余 {fmt(coin)}）</span>
                        : <span className={ptAvail >= points ? 'text-slate-300' : 'text-blood/80'}>需 {points} {ptName}（余 {ptAvail}）</span>}
                    </div>
                    {mode === 'normal' && crossed && (
                      <div className="rounded-lg border border-amber-500/30 px-3 py-2 text-[12px] leading-relaxed text-amber-200/90" aria-live="polite">
                        <strong>一次推演 · {milestones.label}</strong>
                        <div>普通等级 ×{points - milestones.count} · 整十节点 ×{milestones.count}。每个节点新增一项效果，核对后统一结算。</div>
                        {pay === 'coin' && <div>普通等级 {fmt((points - milestones.count) * levelUpCoinCost(entry.rarity, 1, 1))} 币 + 节点 {fmt(milestones.count * levelUpCoinCost(entry.rarity, 9, 1))} 币</div>}
                      </div>
                    )}
                    {showCustom && (
                      <textarea value={custom} onChange={(e) => setCustom(e.target.value)} rows={2}
                        placeholder="描述你想要的新效果（可留空，留空 AI 会按技能主题自动设计）"
                        className="w-full rounded-xl border border-edge bg-panel2/40 px-3 py-2 text-[12px] text-slate-200 placeholder:text-dim/40 focus:border-god/50 outline-none resize-none" />
                    )}
                    <button onClick={settle} disabled={!canSettle} className={`w-full py-2.5 rounded-xl font-semibold text-sm transition-colors ${canSettle ? 'bg-god/20 border border-god/60 text-god hover:bg-god/30' : 'bg-panel2/30 border border-edge text-dim/40 cursor-not-allowed'}`}>
                      {busy ? '⏳ 淬炼中…（调用 AI 生成升级效果）' : '⚡ 结算升级'}
                    </button>
                  </>
                )}
                {err && <div className="text-[11px] text-blood/90 bg-blood/10 border border-blood/30 rounded-lg p-2 leading-relaxed">{err}</div>}
                {done && done.name === entry.name && (
                  <div className="rounded-xl border border-god/50 bg-god/10 p-3 space-y-1">
                    <div className="text-[12px] text-god font-semibold">✓ 已升级「{done.name}」 {done.rarity ? `· ${done.rarity}` : ''} {done.level ?? ''}</div>
                    {done.effect && <div className="text-[11px] text-slate-300 leading-relaxed whitespace-pre-wrap">{done.effect}</div>}   {/* 同融合：升级产物也别截断 */}
                    <div className="text-[10px] text-dim/50">已结算并写入角色档案。下一轮正文会收到只读回执。</div>
                  </div>
                )}
              </div>
            )}

            {/* ── 副职业 / 技艺 提升熟练度 ── */}
            {subName && mastery && (
              <div className="space-y-3 border-t border-edge/60 pt-3">
                <div className="rounded-xl border border-edge bg-panel2/40 p-3 space-y-1.5">
                  <div className="text-sm font-semibold text-slate-100">{subName}<span className="text-[11px] text-dim/50 ml-2">熟练度档位：{mastery.tier}</span></div>
                  <div className="h-1.5 rounded-full bg-edge/60 overflow-hidden"><div className="h-full bg-emerald-400/70" style={{ width: `${mastery.pct}%` }} /></div>
                  <div className="text-[10px] text-dim/50">熟练度 {mastery.spent}{mastery.nextMin ? ` / 下一档「${tierForSpent(mastery.nextMin)}」需 ${mastery.nextMin}` : '（已登顶宗师）'}</div>
                </div>

                {subMaxed ? (
                  <div className="text-[12px] text-emerald-300/80 text-center py-2">已是宗师，熟练度已登顶。</div>
                ) : (
                  <>
                    <PayToggle ptLabel="技能点" />
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[12px] text-dim/70">+{subGain} 熟练度（{points}×{SUBPROF_MASTERY_PER_SKILLPOINT}）</span>
                      <div className="flex items-center gap-2">
                        <button onClick={() => setPoints((p) => Math.max(1, p - 1))} className="w-7 h-7 rounded-lg border border-edge text-slate-300 hover:border-god/50">−</button>
                        <span className="w-8 text-center text-slate-100 font-mono">{points}</span>
                        <button onClick={() => setPoints((p) => Math.min(subMax, p + 1))} className="w-7 h-7 rounded-lg border border-edge text-slate-300 hover:border-god/50">＋</button>
                      </div>
                    </div>
                    <div className="text-[12px] text-center text-slate-200 bg-panel2/40 rounded-lg py-1.5 border border-edge/60">
                      熟练度 {mastery.spent} <span className="text-emerald-400">→</span> {subNewSpent}　｜　{mastery.tier} <span className="text-emerald-400">→</span> {subNewTier}
                      {subNewTier !== mastery.tier && <span className="ml-2 text-emerald-300">⬆升档</span>}
                    </div>
                    <div className="text-[12px] text-center">
                      {pay === 'coin'
                        ? <span className={coin >= coinCostSub ? 'text-yellow-300' : 'text-blood/80'}>花费 {fmt(coinCostSub)} 乐园币（余 {fmt(coin)}）</span>
                        : <span className={sp >= points ? 'text-slate-300' : 'text-blood/80'}>需 {points} 技能点（余 {sp}）</span>}
                    </div>
                    <button onClick={settleSubprof} disabled={!canSettleSub} className={`w-full py-2.5 rounded-xl font-semibold text-sm transition-colors ${canSettleSub ? 'bg-emerald-500/20 border border-emerald-500/60 text-emerald-300 hover:bg-emerald-500/30' : 'bg-panel2/30 border border-edge text-dim/40 cursor-not-allowed'}`}>
                      ⚡ 结算·提升熟练度
                    </button>
                  </>
                )}
                {done && done.name === subName && (
                  <div className="rounded-xl border border-emerald-500/50 bg-emerald-500/10 p-3 space-y-1">
                    <div className="text-[12px] text-emerald-300 font-semibold">✓ 「{done.name}」{done.effect}</div>
                    <div className="text-[10px] text-dim/50">已扣除资源；升档后名下配方会在下一次正文演化时质变。正文将收到一条"已用掉"提示。</div>
                  </div>
                )}
              </div>
            )}
          </>
        ))}

        </fieldset>

        {/* 融合对象和来源始终来自同一个角色。变更角色时重置选择及撤回快照。 */}
        {tab === 'fuse' && (
          <SkillFusionBox key={ownerId} onBusyChange={setFusing}
            owner={isNpcTarget ? { id: ownerId, name: npcRec?.name || ownerId, tag: npcRec?.npcTag, tier: npcRec?.realm,
              identity: npcRec?.profession, ownerName: prof.name } : { id: 'B1', name: prof.name || '主角', tier: prof.tier, identity: prof.identity }}
            skills={skills} traits={traits}
          />
        )}
      </div>
    </div>
  );
}
