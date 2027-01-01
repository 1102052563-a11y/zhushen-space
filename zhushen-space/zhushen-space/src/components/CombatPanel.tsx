import { PanelMark } from './PanelChrome';
import { MiefaCombatPanel } from './MiefaCombatPanel';
import { DaomoDebrief } from './DaomoCombatPanel';
import { MolianCombatPanel } from './MolianCombatPanel';
import { blockedMolianSkill, molianReports } from '../systems/molianCombat';
import { blockedSkill, miefaReports, upkeep, maxStage } from '../systems/miefaCombat';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useArena } from '../store/arenaStore';
import { useCombat, type CombatActionKind, type Combatant, type CombatStatBlock, type BattleState } from '../store/combatStore';
import { useCharacters, type Skill } from '../store/characterStore';
import { usePlayer } from '../store/playerStore';
import { useNpc } from '../store/npcStore';
import { useItems } from '../store/itemStore';
import { alchemyCommands, alchemyPlan, alchemyWarning } from '../systems/alchemyCombat';
import { MechanicCombat } from './MechanicCombat';
import { SealCombat } from './SealCombat';
import { RoamCombatPanel } from './RoamCombatPanel';
import { isRoamSkill } from '../systems/roamTree';
import { chooseSmith, smithActions, smithPrompt } from '../systems/smithCombat';
import { ENCHANT_FEED, ENCHANT_HIT, canFeed, enchantOffer, enchantImmune } from '../systems/enchantCombat';
import { newLogId } from '../store/combatStore';
import { useResource } from '../store/resourceStore';
import { useMp } from '../store/multiplayerStore';
import { telegraphIntent } from '../systems/enemyAI';
import { enchantFeedSkill, actionTarget, aliveIds, combatPower, combatVitals, hasCombatAction, hitRecipient, effectiveSkillCost, inferItemEffect, isChargeSkill, isDomainSkill, previewTargets, statusForecast, type ActionPreview } from '../systems/combatEngine';
import { preparedCombatHand, switchCombatForm } from '../systems/combatPower';
import { parseCombatSpec, TAG_REGISTRY } from '../systems/combatTags';
import { isPassiveAbility, specialAction, specialBadges, type SpecialEvent } from '../systems/combatSpecial';
import { tacticHint } from '../systems/combatTactics';
import { CombatJournal } from './CombatJournal';
import './panelSurfaces.css';
import './combatPanel.css';
import { pushSceneNotice } from '../systems/allocNotice';
import { combatIconFor } from './combatIcons';

/* 模态战斗面板（仿 fanren-remake）。结算由引擎/编排器在 App 里完成；本组件只负责展示
   战况 + 收集玩家（B1）这一回合的动作，确认后回调 onPlayerAction。 */

const ACTION_LABELS: Record<CombatActionKind, string> = {
  attack: '普攻', skill: '技能', item: '道具', defend: '防御', protect: '保护', flee: '撤退', charge: '蓄力', cancel: '撤销',
  parry: '招架', dodge: '闪避', counter: '反击',
};

function hpPct(c: Combatant, b: CombatStatBlock) { return b.maxHp > 0 ? Math.max(0, Math.min(100, (c.curHp / b.maxHp) * 100)) : 0; }
function epPct(c: Combatant, b: CombatStatBlock) { return b.maxEp > 0 ? Math.max(0, Math.min(100, (c.curEp / b.maxEp) * 100)) : 0; }

function Bar({ pct, color, track }: { pct: number; color: string; track: string }) {
  return (
    <div className={`h-2 rounded-full overflow-hidden ${track}`}>
      <div className={`h-full ${color} transition-all duration-300`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/* 技能归类（P4·选择器分组）：按标签规格分 攻击/控制减益/增益治疗 三类（parseCombatSpec 同引擎口径）。 */
function skillClass(s: any): 'atk' | 'ctrl' | 'sup' {
  try {
    const sp = parseCombatSpec(s);
    if (sp.effects.some((e: any) => ['deal', 'execute', 'pierce', 'lifesteal', 'detonate'].includes(e.tag))) return 'atk';
    if (sp.effects.some((e: any) => ['stun', 'silence', 'vulnerable', 'weak', 'sunder', 'taunt', 'poison', 'burn', 'dispel'].includes(e.tag))) return 'ctrl';
  } catch { /* 解析失败归支援组 */ }
  return 'sup';
}

/* 战斗结束统计卡（P4）：输出/承伤/治疗对比 + 最痛一击（数据由引擎 addStat/noteMaxHit 累计）。 */
function EndStats({ battle }: { battle: BattleState }) {
  const rows = battle.order
    .map((id) => ({ id, b: battle.initialState[id], s: battle.participants[id]?.stats }))
    .filter((x) => x.b && x.s && (x.s.dealt > 0 || x.s.taken > 0 || (x.s.healed ?? 0) > 0));
  if (rows.length === 0) return null;
  const max = Math.max(1, ...rows.map((x) => Math.max(x.s!.dealt, x.s!.taken)));
  const mh = battle.maxHit;
  return (
    <div className="rounded-md border border-slate-700/60 bg-slate-900/40 px-2.5 py-2 space-y-1">
      <div className="text-[11px] font-medium text-slate-400">📊 战斗统计</div>
      {rows.map((x) => (
        <div key={x.id} className="flex items-center gap-1.5 text-[11px] text-slate-300">
          <span className={`w-14 truncate shrink-0 ${x.b!.side === 'player' ? 'text-cyan-300' : 'text-rose-300'}`}>{x.b!.name}</span>
          <div className="h-1.5 rounded bg-rose-500/70 shrink-0" style={{ width: `${Math.max(2, Math.round((x.s!.dealt / max) * 56))}px` }} />
          <span className="text-rose-300/90">⚔{x.s!.dealt}</span>
          <span className="text-sky-300/90">🛡{x.s!.taken}</span>
          {(x.s!.healed ?? 0) > 0 && <span className="text-emerald-300/90">💚{x.s!.healed}</span>}
        </div>
      ))}
      {miefaReports(battle,battle.victor).map(r=><div key={r.charId} className="text-xs text-cyan-200">
        {[battle.initialState[r.charId].name+' · 灭法', '燃能 '+r.burned, '真伤 '+r.damage, '斩杀 '+r.executions,
          r.soul && r.soul+'核',r.spirit!=='无' && '魔灵'+r.spirit,r.sleepDays && '休眠 '+r.sleepDays+' 日',
          r.digestDays && '消化 '+r.digestDays+' 日',r.corruption && '刀魔化 '+r.corruption+'%'].filter(Boolean).join(' · ')}
        {r.daomo && <DaomoDebrief battle={battle} report={r.daomo}/>}
      </div>)}
      {molianReports(battle,battle.victor).map(r=><div key={'molian-'+r.charId} className="text-xs text-amber-200">
        {battle.initialState[r.charId]?.name} · 魔镰　斩杀 {r.executions} · 回补 {r.healed}
        {r.events.length > 0 && <details><summary>查看魔镰战报</summary>
          {r.events.map((line,i) => <div key={i}>{line}</div>)}</details>}
      </div>)}
      {mh && (
        <div className="text-[11px] text-amber-300/90">
          💥 最痛一击：{battle.initialState[mh.actorId]?.name ?? mh.actorId} {mh.label} → {battle.initialState[mh.targetId]?.name ?? mh.targetId}<b className="ml-1">{mh.dmg}</b>
        </div>
      )}
    </div>
  );
}

/* 战后处置（P4）：胜利后对被击倒的建档 NPC 敌人选择 处决/俘虏/放走。
   处决=isDead:true（⚠NPC 不删除铁律：只标记，名册☠开关+↩可复活）；三种选择都推场外通报（pushSceneNotice）让下回合正文接住。
   不回写已生成的战斗总结——总结在 ended 时已后台生成，处置是其后的补充事实（时序上零冲突）。 */
function Disposal({ battle }: { battle: BattleState }) {
  const npcsMap = useNpc((s) => s.npcs);
  const upsertNpc = useNpc((s) => s.upsertNpc);
  const [done, setDone] = useState<Record<string, string>>({});
  const downed = battle.order.filter((id) => {
    const b = battle.initialState[id]; const c = battle.participants[id];
    return b?.side === 'enemy' && !!c && c.curHp <= 0 && !b.isTransient && !!npcsMap[id];
  });
  if (battle.victor !== 'player' || downed.length === 0) return null;
  const act = (id: string, kind: 'execute' | 'capture' | 'release') => {
    if (done[id]) return;
    const name = battle.initialState[id]?.name ?? id;
    if (kind === 'execute') { upsertNpc(id, { isDead: true } as any, { manual: true }); pushSceneNotice(`战后处置：主角处决了被击倒的 ${name}（已确认死亡）。`); }
    else if (kind === 'capture') pushSceneNotice(`战后处置：主角将被击倒的 ${name} 制服并俘虏（伤重被缚，后续去向由剧情决定）。`);
    else pushSceneNotice(`战后处置：主角放走了被击倒的 ${name}（留其一命）。`);
    setDone((d) => ({ ...d, [id]: kind }));
  };
  const DONE_LBL: Record<string, string> = { execute: '☠ 已处决', capture: '⛓ 已俘虏', release: '🕊 已放走' };
  return (
    <div className="rounded-md border border-slate-700/60 bg-slate-900/40 px-2.5 py-2 space-y-1">
      <div className="text-[11px] font-medium text-slate-400">⚖️ 战后处置 <span className="text-slate-500">（选择会通报进下回合正文）</span></div>
      {downed.map((id) => (
        <div key={id} className="flex items-center justify-between gap-2 text-[12px]">
          <span className="text-slate-200 truncate">{battle.initialState[id]?.name ?? id}</span>
          {done[id] ? (
            <span className="text-[11px] text-amber-300/90 shrink-0">{DONE_LBL[done[id]] ?? done[id]}</span>
          ) : (
            <span className="flex gap-1.5 shrink-0">
              <button onClick={() => act(id, 'execute')} className="px-2 py-0.5 rounded text-[11px] border border-rose-700/60 text-rose-300 hover:bg-rose-950/40">☠ 处决</button>
              <button onClick={() => act(id, 'capture')} className="px-2 py-0.5 rounded text-[11px] border border-amber-700/60 text-amber-300 hover:bg-amber-950/40">⛓ 俘虏</button>
              <button onClick={() => act(id, 'release')} className="px-2 py-0.5 rounded text-[11px] border border-slate-600 text-slate-300 hover:bg-slate-800">🕊 放走</button>
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

type Offer = NonNullable<ReturnType<typeof specialAction>>;

function specialCost(spec: Offer) {
  return [
    spec.hpCost > 0 && '−' + spec.hpCost + ' HP',
    spec.epCost > 0 && '−' + spec.epCost + ' EP',
    spec.epGain > 0 && '+' + spec.epGain + ' EP',
  ].filter(Boolean).join(' · ') || '无消耗';
}

function eventPreview(e: SpecialEvent) {
  switch (e.kind) {
    case 'deathWard': return e.name + ' · 免死';
    case 'revive': return e.name + ' · 复活 +' + e.hp + ' HP';
    case 'locked': return '锁血抵挡';
    case 'survived': return '不死 · 保留 1 HP';
    case 'manaShield': return '法力盾 −' + e.ep + ' EP';
    case 'convert': return '受伤转化 +' + e.ep + ' EP';
    case 'healBlocked': return '治疗被阻止';
    case 'bypassWard': return '免死被突破';
    case 'suppressRevive': return '复活被阻止';
    default: return '';
  }
}

function Preview({ pv, c }: { pv: ActionPreview; c: Combatant }) {
  if (pv.kind === 'heal') return <span className="cb-impact">预计回复 {pv.total} HP</span>;
  if (pv.kind === 'block') return <span className="cb-impact">预计护盾 +{pv.total}</span>;
  if (pv.hpLoss == null) return <span className="cb-impact" data-damage="">预计伤害 {pv.total}（吸收前）</span>;
  const loss = pv.hpLoss;
  const triggered = pv.specialEvents?.map(eventPreview).filter(Boolean) ?? [];
  const revived = pv.specialEvents?.some(e => e.kind === 'revive');
  return (
    <span className="cb-impact" data-damage="">
      {pv.chargeRounds ? '蓄力后' : '预计'} {revived && !loss ? '触发复活' : 'HP −' + loss}
      {!!pv.shieldLoss && ' · 盾 −' + pv.shieldLoss}
      {!!pv.poiseLoss && ' · 韧性 −' + pv.poiseLoss}
      {loss >= c.curHp ? <b>可击倒</b> : c.poise && (pv.poiseLoss ?? 0) >= c.poise ? <b>可破势</b> : pv.executeReady ? <b>斩杀线</b> : null}
      {!!triggered.length && <span className="cb-proc">{triggered.join(' · ')}</span>}
    </span>
  );
}

type Forecast = ReturnType<typeof statusForecast>[number];

const percent = (n: number) => Math.round(n * 1000) / 10 + '%';
function ForecastLine({ prediction: p }: { prediction: Forecast }) {
  const periodic = ['poison', 'burn', 'bleed', 'regen'].includes(p.tag);
  const stacks = p.stacks > 0 || p.nextStacks > 1 || p.tag === 'corrosion';
  const detail = [
    p.turns && p.turns < 90 && p.turns + (periodic ? ' 轮' : ' 次行动'),
    stacks && p.stacks + ' → ' + p.nextStacks + ' 层',
  ].filter(Boolean).join(' · ');
  return (
    <span className="cb-forecast" title={p.description}>
      <b>预计{p.name} {percent(p.chance)}</b>{detail && ' · ' + detail}
      <small>基础 {percent(p.baseChance)} · {p.school === '无抗性判定' ? p.school : p.school + '抗性判定'}</small>
      {p.description && <span>{p.description}</span>}
    </span>
  );
}

function markForecast(offer: Offer) {
  const rule = offer.rule;
  if (!rule || !('turns' in rule)) return '预计施加「' + offer.name + '」';
  const label = rule.kind === 'healBlock' ? '禁疗' : rule.kind === 'antiRevive' ? '禁复活' : rule.kind === 'ignoreWard' ? '破免死' : '';
  return label ? '预计' + label + ' · ' + rule.turns + ' 次行动' : '预计施加「' + offer.name + '」';
}

function Card({ id, isCurrent, isTarget, onPick, preview, offer, predictions }: {
  id: string; isCurrent: boolean; isTarget: boolean; onPick?: () => void; preview?: ActionPreview; offer?: Offer; predictions: Forecast[];
}) {
  const battle = useCombat((s) => s.battle);
  // 肖像实时按 id 取（图片存 store/IndexedDB，不进战斗存档）：主角 B1 取 profile.avatar，NPC 取 npc.avatar
  const playerAvatar = usePlayer((s) => s.profile.avatar);
  const npcAvatar = useNpc((s) => s.npcs[id]?.avatar);
  const c = battle.participants[id];
  const b = battle.initialState[id];
  const curHp = c?.curHp ?? 0;
  // 受击/治疗动效：HP 变化 → 浮动伤害数字 + 红闪（hooks 必须先于任何 return）
  const prevHp = useRef(curHp);
  const [pop, setPop] = useState<{ amt: number; key: number } | null>(null);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    const d = prevHp.current - curHp; prevHp.current = curHp;   // >0 掉血 / <0 回血
    if (d === 0) return;
    const key = Date.now() + Math.random();
    setPop({ amt: d, key });
    const timers = [setTimeout(() => setPop((p) => (p && p.key === key ? null : p)), 950)];
    if (d > 0) { setFlash(true); timers.push(setTimeout(() => setFlash(false), 400)); }
    return () => timers.forEach(clearTimeout);
  }, [curHp]);
  if (!c || !b) return null;
  const avatar = id === 'B1' ? playerAvatar : npcAvatar;
  const dead = c.curHp <= 0 || c.left;
  const enemy = b.side === 'enemy';
  const acted = battle.active && battle.order.indexOf(id) < battle.turn;
  const intent = enemy && !dead && battle.active && !acted ? telegraphIntent(battle, id) : null;
  const badges = battle.rules === 'duel-v2' ? specialBadges(battle, id) : [];
  const realTop = Math.max(0, ...[b.attrs.str, b.attrs.agi, b.attrs.con, b.attrs.int, b.attrs.cha, b.attrs.luck].map(v => Math.floor((v || 0) / 80)));
  const status = dead ? c.left ? '已离场' : '倒下' : c.status.some(s => s.combat?.cannotAct) ? '受控'
    : c.exposed ? '破绽' : c.stance ? ACTION_LABELS[c.stance] : c.defending ? '防御中' : acted ? '已行动' : isCurrent ? '行动中' : '';
  return (
    <button
      type="button"
      disabled={!onPick || dead}
      onClick={onPick}
      aria-pressed={onPick ? isTarget : undefined}
      data-side={b.side}
      data-acting={isCurrent || undefined}
      data-marked={isTarget || undefined}
      className={`cb-card ${dead ? 'opacity-50 grayscale' : ''} ${flash ? 'hit-flash' : ''}`}
    >
      {pop && <span className={`dmg-pop text-sm ${pop.amt > 0 ? 'dmg-hurt' : 'dmg-heal'}`}>{pop.amt > 0 ? `-${pop.amt}` : `+${-pop.amt}`}</span>}
      <div className="flex items-center gap-2 mb-1">
        {avatar && <img src={avatar} alt="" className="w-9 h-9 rounded object-cover flex-none" />}
        <div className="min-w-0 flex-1">
          <div className="cb-name">{b.name}</div>
          <div className="cb-tier">{[b.tier, b.bioStrength, realTop > 0 && '真' + realTop].filter(Boolean).join(' · ')}</div>
        </div>
        {status && <span className="cb-condition" data-exposed={!!c.exposed || undefined}>{status}</span>}
      </div>
      <div className="space-y-1">
        <div className="flex items-center gap-1">
          <span className="text-[9px] text-emerald-300 w-5">HP</span>
          <div className="flex-1"><Bar pct={hpPct(c, b)} color="bg-emerald-500" track="bg-slate-800" /></div>
          <span className="text-[9px] text-slate-300 tabular-nums w-14 text-right">{Math.max(0, c.curHp)}/{b.maxHp}</span>
        </div>
        <div className="flex items-center gap-1">
          <span className="text-[9px] text-sky-300 w-5">EP</span>
          <div className="flex-1"><Bar pct={epPct(c, b)} color="bg-sky-500" track="bg-slate-800" /></div>
          <span className="text-[9px] text-slate-300 tabular-nums w-14 text-right">{Math.max(0, c.curEp)}/{b.maxEp}</span>
        </div>
        {(c.maxPoise ?? 0) > 0 && <div className="flex items-center gap-1">
          <span className="text-[9px] text-amber-300 w-5">韧性</span>
          <div className="flex-1"><Bar pct={Math.max(0, Math.min(100, 100 * (c.poise ?? 0) / (c.maxPoise || 1)))} color="bg-amber-500" track="bg-slate-800" /></div>
          <span className="text-[9px] text-slate-300 tabular-nums w-14 text-right">{c.poise ?? 0}/{c.maxPoise}</span>
        </div>}
        {c.curShield > 0 && <div className="cb-shield">护盾 {c.curShield}</div>}
        {!!c.miefa?.barrier && <div className="cb-shield">晶盾 {c.miefa.barrier}</div>}
        {c.miefa?.channel && <div className="cb-shield">震爆蓄力</div>}
        {c.guardedBy && battle.participants[c.guardedBy]?.curHp > 0 && <div className="cb-shield">{battle.initialState[c.guardedBy]?.name} 正在保护</div>}
        {(c as any).coreArmorMax > 0 && ((c as any).breaking
          ? <div className="text-[9px] text-rose-300 font-medium">💥 破防中——全力输出！</div>
          : <div className="flex items-center gap-1">
              <span className="text-[9px] text-violet-300 w-5">护甲</span>
              <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden"><div className="h-full bg-violet-500 transition-all" style={{ width: `${Math.min(100, ((c as any).coreArmor / ((c as any).coreArmorMax || 1)) * 100)}%` }} /></div>
              <span className="text-[9px] text-slate-300 tabular-nums w-12 text-right">{(c as any).coreArmor}/{(c as any).coreArmorMax}</span>
            </div>
        )}
      </div>
      {preview && !dead && <Preview pv={preview} c={c} />}
      {!dead && predictions.map((p, i) => <ForecastLine key={p.tag + i} prediction={p} />)}
      {offer && isCurrent && <span className="cb-impact">发动后 {offer.hpCost > 0 && 'HP ' + (c.curHp - offer.hpCost) + ' · '}
        EP {c.curEp - offer.epCost + offer.epGain}</span>}
      {offer && !isCurrent && isTarget && !predictions.length && <span className="cb-impact" data-damage="">{markForecast(offer)}</span>}
      {c.status.length > 0 && (
        <div className="cb-effects">
          {[...c.status].reverse().map((s, i) => {
            const tone = s.tone === 'buff' ? 'bg-emerald-800/50 text-emerald-200 border-emerald-600/30'
              : s.tone === 'debuff' ? 'bg-rose-900/50 text-rose-200 border-rose-600/30'
              : 'bg-slate-700/60 text-slate-200 border-slate-600/30';
            const m = s.combat ?? {};
            const stacks = m.poisonStacks ?? m.stacks ?? m.strengthStacks ?? m.dexterityStacks;
            const byAction = battle.rules && (m.actionTimed || m.cannotAct || m.silenced || m.taunt);
            const turns = byAction ? s.durationTurns : s.durationTurns != null
              ? Math.max(0, s.durationTurns - (battle.round - (s.startTurn ?? battle.round))) : undefined;
            const from = s.source ? battle.initialState[s.source]?.name ?? s.source : '';
            const detail = [
              turns != null && turns < 90 && '剩 ' + turns + (byAction ? ' 次行动' : ' 回合'),
              m.removable === false && (s.tone === 'debuff' ? '不可净化' : '不可驱散'),
              m.tag === 'corrosion' && m.removable !== false && '持续至净化或引爆',
              from && (s.source === id ? '来自自身' : '来自' + from),
              m.sourceName && m.sourceName !== s.name && m.sourceName !== from && m.sourceName,
            ].filter(Boolean).join(' · ');
            const Ic = combatIconFor(s.name);
            return (
              <span key={s.id || i} title={s.effect || s.name} data-detail={!!m.tag || undefined} className={`cb-effect rounded border ${tone}`}>
                <b>{Ic ? <Ic className="shrink-0" /> : (s.emoji ?? '')}{s.name}{stacks != null ? ' ' + stacks + ' 层' : m.thorns ? ' ' + m.thorns : ''}</b>
                {detail && <span>{detail}</span>}
                {!!battle.rules && s.effect && <small>{s.effect}</small>}
              </span>
            );
          })}
        </div>
      )}
      {!!badges.length && <span className="cb-badges">{badges.map((label, i) =>
        <span key={i} data-pending={label.includes('待适配') || undefined}>{label}</span>)}</span>}
      {acted && enemy && !dead && status !== '已行动' && <span className="cb-acted">本轮已行动</span>}
      {intent?.label && <span className="cb-threat" title={intent.detail}>意图 · {intent.label}</span>}
    </button>
  );
}

function BattleForms({ battle, power, onChanged }: {
  battle: BattleState;
  power: NonNullable<ReturnType<typeof combatPower>>;
  onChanged(): void;
}) {
  const data = useResource(s => s.power);
  const resources = useResource(s => s.resources);
  const [choice, choose] = useState('');
  const [error, setError] = useState('');
  const current = power.forms.find(f => f.id === (power.activeId || choice))
    ?? power.forms.find(f => !f.reason) ?? power.forms[0];
  const f = data?.forms.find(form => form.id === current?.id);
  if (!current || !f || !data) return null;
  const {hpLabel,epLabel} = usePlayer.getState().profile;
  const v = combatVitals(battle);
  const bar = f.fuel==='@hp' ? {name:hpLabel||'生命 HP',cur:v.hp}
    : f.fuel==='@ep' ? {name:epLabel||'蓝量 EP',cur:v.mp} : resources.find(r => r.id === f.fuel);
  const active = !!power.activeId;
  const sign = f.mode === 'heat' ? '+' : '−';
  const details = [
    bar && bar.name + ' ' + bar.cur,
    !active && f.cost && '开启' + sign + f.cost,
    f.upkeep && (f.clock === 'story' ? '剧情' : '维持') + sign + f.upkeep,
    f.duration && '剩余 ' + (f.duration - (active ? data.elapsed : 0)) + (f.clock === 'story' ? ' 剧情回合' : ' 次'),
    f.attackPct && '攻击 +' + f.attackPct + '%', f.defensePct && '防御 +' + f.defensePct + '%',
  ].filter(Boolean);
  return (
    <div className="rounded-lg border border-cyan-400/25 bg-cyan-950/30 px-2.5 py-2">
      <div className="flex items-center gap-2 text-xs">
        <span className="shrink-0 text-cyan-300">{active ? '已开启' : '形态'}</span>
        {active ? <strong className="min-w-0 flex-1 break-words text-slate-100">{current.name}</strong> :
          <select aria-label="选择战斗形态" value={current.id}
            className="min-w-0 flex-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-slate-100"
            onChange={e => { choose(e.target.value); setError(''); }}>
            {power.forms.map(form => <option key={form.id} value={form.id}>
              {form.name}{form.reason && ' · ' + form.reason}
            </option>)}
          </select>}
        <button type="button" disabled={!active && !!current.reason}
          className="shrink-0 rounded border border-cyan-500/50 bg-cyan-900/50 px-3 py-1.5 text-cyan-100 disabled:opacity-40"
          onClick={() => {
            const reason = switchCombatForm(battle, active ? '' : current.id);
            setError(reason);
            if (!reason) { choose(current.id); onChanged(); }
          }}>{active ? '解除' : '开启'}</button>
      </div>
      {!!details.length && <div className="mt-1 text-[11px] text-slate-300">{details.join(' · ')}</div>}
      {(error || (!active && current.reason)) &&
        <div role="status" className="mt-1 text-[11px] text-amber-300">{error || current.reason}</div>}
    </div>
  );
}

export default function CombatPanel({ onPlayerAction, onUndo, canUndo, mpMode, mySeatId, takeover, failure }: {
  failure?: { message: string; retry(): void };
  onPlayerAction: (kind: CombatActionKind, targetIds: string[], skillId?: string, itemId?: string) => void;
  onUndo?: () => void;
  canUndo?: boolean;
  mpMode?: 'host' | 'guest' | null;   // 联机角色；null/缺省=单机
  mySeatId?: string | null;           // 来宾自己的座位（决定能控哪个 MP_ 战斗角色）
  takeover?: string[];                 // 房主因来宾 AFK 而可接手的 MP_ 战斗角色 id
}) {
  const battle = useCombat((s) => s.battle);
  const arenaOpponent = useArena(s => s.pendingChallenge?.opponentCid);
  const apiBusy = useCombat((s) => s.apiBusy);
  const apiStatus = useCombat((s) => s.apiStatus);
  const exitCombat = useCombat((s) => s.exitCombat);
  const characters = useCharacters((s) => s.characters);
  const playerItems = useItems((s) => s.items);
  const npcsMap = useNpc((s) => s.npcs);
  const raidDungeon = useMp((s) => s.raidDungeon);   // 副本：恐惧值团灭计时条（房主权威·relay 同步给来宾）
  const roomWaiting = useMp(s => s.status === 'connecting' ? '正在重新连接房间，战斗操作已暂停。'
    : s.room?.hostOfflineUntil ? '房主正在重新连接，战斗操作已暂停。' : '');
  const playerAvatar = usePlayer((s) => s.profile.avatar);   // 行动顺序条头像（B1）
  const config = useCombat((s) => s.config);
  const setConfig = useCombat((s) => s.setConfig);
  const speed = config.combatSpeed || 1;          // 1/2/4 倍速
  const autoOn = !!config.autoBattle;             // 自动战斗
  const sfxOn = config.sfxOn !== false;           // 音效开关
  const actLabel = (a: CombatActionKind) => a === 'skill' ? (config.skillLabel || '技能') : a === 'item' ? (config.itemLabel || '道具') : ACTION_LABELS[a];   // 武功/物品 可配置命名

  const curId = battle.order[battle.turn];
  const curActor = curId ? battle.participants[curId] : undefined;
  // 当前角色由玩家操控时才轮到玩家出手（含「手动控制队友」时的队友）
  // 谁能本地出手：单机=stage 已保证；房主=非 MP_ 角色；来宾=自己的 MP_<座位> 角色
  const curIsGuestOwned = !!curId && curId.startsWith('MP_');
  const canTakeOver = mpMode === 'host' && !!curId && (takeover ?? []).includes(curId);   // 来宾 AFK → 房主已解锁接手该角色
  const mineToControl = mpMode === 'guest' ? curId === `MP_${mySeatId}` : mpMode === 'host' ? (!curIsGuestOwned || canTakeOver) : true;
  const myTurn = !roomWaiting && battle.stage === 'awaiting_player' && battle.active && !!curActor && mineToControl;
  const stunned = !!curActor?.status?.some((s) => s.combat?.cannotAct);
  const charging = curActor?.charging;
  const actorSkills = useMemo(() => (curId ? characters[curId]?.skills : undefined) ?? [], [characters, curId]);   // 稳定身份：?? [] 每渲染新数组会让下游 activeSkills memo 失效
  const duel = battle.rules === 'duel-v2';
  const silenced = !!curActor?.status.some(s => s.combat?.silenced);
  const availableActions: CombatActionKind[] = duel
    ? ['attack', 'skill', 'item', 'parry', 'dodge', 'counter', 'defend', 'protect', 'flee']
    : ['attack', 'skill', 'item', 'defend', 'protect', 'flee'];

  const [action, setAction] = useState<CombatActionKind>('attack');
  const [skillId, setSkillId] = useState<string>('');
  const [itemId, setItemId] = useState<string>('');
  const [safeTarget,setSafeTarget]=useState('');
  const [armed,setArmed]=useState(false);
  const [targets, setTargets] = useState<string[]>([]);

  // 轮到（玩家操控的）当前角色时重置选择
  useEffect(() => {
    if (myTurn) { setAction('attack'); setSkillId(''); setItemId(''); setTargets([]);setSafeTarget('');setArmed(false); }
  }, [myTurn, curId, battle.round, battle.turn]);

  // 当前出手角色可用的战斗道具（B1 取背包，队友取 NPC 物品；排除装备/已装备/空数量；要有效果或属消耗类）
  const actorItems = useMemo(() => (curId === 'B1' || (mpMode === 'guest' && curId === `MP_${mySeatId}`)) ? playerItems : (npcsMap[curId ?? '']?.items ?? []), [curId, mpMode, mySeatId, playerItems, npcsMap]);
  const usableItems = useMemo(() => actorItems.filter((i: any) =>
    !i.seal && !i.sealHold && !i.mechanic && !i.mechPart && !i.jewel && !i.enchant && (!i.alchemy || (curId==='B1' && !!battle.alchemy)) &&
    !i.equipped && (i.quantity ?? 0) > 0 && !/武器|防具|饰品|宝石/.test(i.category ?? '')
    && (!!i.effect || /消耗品|丹药|灵药|符箓/.test(i.category ?? '')) && inferItemEffect(i).kind !== 'none'
  ), [actorItems,curId,battle.alchemy]);
  const instructions=alchemyCommands(battle,curId);
  const command=instructions.find(i=>i.id===itemId);
  const hasItems=usableItems.length>0||instructions.length>0;
  const selItem = usableItems.find(i => i.id === itemId);
  const itemEffect = command?{aoe:command.id==='@alchemy/abort',toEnemy:command.toEnemy}:selItem && inferItemEffect(selItem);
  const hazard=alchemyWarning(battle);

  const activeSkills = useMemo(() => actorSkills.filter(s =>
    !blockedSkill(curActor?.miefa,s) && !blockedMolianSkill(curActor?.molian,s) && (curId!=='B1' || !isRoamSkill(s)) &&
    (duel ? !isPassiveAbility(s) : !/被动/.test(s.skillType ?? '')) && hasCombatAction(s,duel)
  ), [actorSkills,curId, duel,curActor?.miefa, curActor?.molian]);
  const selSkill = activeSkills.find((s) => s.id === skillId);
  const skillCd = (id: string) => curActor?.cooldowns?.[id] ?? 0;
  // EP 消耗单一来源（与引擎/敌AI同一函数：authored 与品级×maxEp 百分比取大）；蓄力技当回合只需一半
  const curBlock = curId ? battle.initialState[curId] : undefined;
  const offers = useMemo(() => {
    const out = new Map<string, Offer>();
    if (duel && curId && myTurn) for (const s of activeSkills) {
      const spec = specialAction(battle, curId, s);
      if (spec) out.set(s.id, spec);
    }
    return out;
  }, [activeSkills, battle, curId, duel, myTurn]);
  const epCostOf = (s: Skill) => effectiveSkillCost(s, curBlock?.maxEp ?? 0, curBlock);
  const epNeedNow = (s: Skill) => offers.get(s.id)?.epCost ??
    (isChargeSkill(s) ? Math.max(1, Math.round(epCostOf(s) * 0.5)) : epCostOf(s));
  const costLabel = (s: Skill) => {
    const spec = offers.get(s.id);
    return spec ? specialCost(spec) : epNeedNow(s) + (isChargeSkill(s) ? ' EP/回' : ' EP');
  };
  const reserved = curActor?.miefa && !maxStage(curActor.miefa) && curActor.curEp >= curActor.miefa.maxEp*.01 &&
    curActor.curEp >= upkeep(curActor.miefa) ? upkeep(curActor.miefa) : 0;
  const epShort = (s: Skill) => (curActor?.curEp ?? 0) - reserved < epNeedNow(s);
  // 技能自定义能量条消耗（仅 B1·能量条存在才生效；引用已删能量条→视为无消耗，不拦不扣）
  const resources = useResource((s) => s.resources);
  const powerEnabled = useResource(s => s.power?.enabled);
  const power = powerEnabled && !mpMode && curId === 'B1' ? combatPower(battle) : undefined;
  const skillLocked = (s: { id: string }) => !!power?.locked(s.id);
  const rcOf = (s: Skill) => {
    const rc = s?.numeric?.resCost;
    if (!rc || curId !== 'B1' || !rc.id || !(rc.amount > 0)) return null;
    const def = resources.find((r) => r.id === rc.id);
    return def ? { id: rc.id as string, amount: rc.amount as number, name: def.name, avail: Math.max(0, def.cur ?? 0) } : null;
  };
  const gateOf = (s: Skill) => {   // 门槛：需该能量条 ≥ amount 才能放（不消耗）
    const g = s?.numeric?.resGate;
    if (!g || curId !== 'B1' || !g.id || !(g.amount > 0)) return null;
    const def = resources.find((r) => r.id === g.id);
    return def ? { id: g.id as string, amount: g.amount as number, name: def.name, avail: Math.max(0, def.cur ?? 0) } : null;
  };
  function skillLock(s: Skill, spec = offers.get(s.id)) {
    if (skillLocked(s)) return '需开启专属形态';
    if (spec?.pending) return '待适配';
    if (silenced) return '沉默中';
    if (skillCd(s.id)) return '冷却 ' + skillCd(s.id) + ' 回合';
    if (spec?.blocked) return spec.blocked;
    if (epShort(s)) return (reserved?'维持后':'')+'缺 ' + (epNeedNow(s) + reserved - (curActor?.curEp || 0)) + ' EP';
    const rc = rcOf(s);
    if (rc && rc.avail < rc.amount) return rc.name + '缺 ' + (rc.amount - rc.avail);
    const gate = gateOf(s);
    if (gate && gate.avail < gate.amount) return gate.name + '未达门槛';
    return '';
  }
  const quickSkills = Array.from(new Set([
    ...activeSkills.filter(s => offers.has(s.id)).slice(0, 4),
    ...(curActor?.lastSkillIds ?? []).map(id => activeSkills.find(s => s.id === id)).filter((s): s is Skill => !!s),
    ...activeSkills.filter(s => !skillLock(s)), ...activeSkills,
  ])).slice(0, 4);
  const selectedSkill = action === 'skill' ? selSkill : undefined;
  const isDomain = !!selectedSkill && !offers.has(selectedSkill.id) && isDomainSkill(selectedSkill);
  const mode = selectedSkill && !isDomain ? actionTarget(selectedSkill, duel) : undefined;
  const isProtect = action === 'protect';
  const isAllyTarget = isProtect || mode === 'ally' || (action === 'item' && !itemEffect?.toEnemy);
  const needsTarget = action === 'attack' || isProtect || mode === 'ally' || mode === 'enemy'
    || (action === 'item' && !!itemEffect && !itemEffect.aoe);
  const friends = aliveIds(battle, 'player');
  const foes = aliveIds(battle, 'enemy');
  const teammates = friends.filter(id => id !== curId);
  const eligible = !needsTarget ? [] : isProtect ? teammates : isAllyTarget ? friends : foes;
  const target = eligible.includes(targets[0]) ? targets[0] : eligible.length === 1 ? eligible[0] : undefined;
  const ended = battle.stage === 'ended' || (!battle.active && battle.victor !== null);
  const playerTeam = battle.order.filter(id => battle.participants[id]?.side === 'player');
  const enemyTeam = battle.order.filter(id => battle.participants[id]?.side === 'enemy');
  const selectedOffer = selectedSkill && !skillLocked(selectedSkill) && offers.has(selectedSkill.id)
    ? specialAction(battle, curId, selectedSkill, target) : undefined;
  const formula=action==='item'&&curId==='B1'&&battle.alchemy&&itemId
    ?alchemyPlan(battle,curId,itemId,target??'',playerItems.find(i=>i.id===itemId),safeTarget):undefined;
  const selectedLock = selectedSkill ? skillLock(selectedSkill, selectedOffer) : formula?.blocked||'';
  const et=curActor?.enchant;
  const actual=action==='attack'&&target?battle.participants[hitRecipient(battle,target,curId)]:undefined;
  const offer=curActor&&et?.foil?enchantOffer(battle,curActor,actual,reserved):undefined;
  const infuse=!!offer&&armed&&action==='attack';
  const feeding=curActor && canFeed(battle,curActor);
  const blocked = (infuse&&!!offer?.reason) || !myTurn || stunned || !!charging || apiBusy || !!failure ||
    (action === 'skill' && (!selSkill || !!selectedLock)) ||
    (action === 'item' && ((!selItem && !command) || !!selectedLock)) || (needsTarget && !target);
  const previewing = !blocked && (action === 'attack' || selectedSkill && !isDomain);
  const forecasts = duel && previewing ? statusForecast(battle, curId, target, selectedSkill) : [];
  const previews = previewing && !selectedOffer
    ? previewTargets(battle, curId, target, selectedSkill,infuse)
    : [];
  const pv = previews[0];
  const nextFoe = foes.find(id => battle.order.indexOf(id) >= battle.turn) ?? foes[0];
  const nameOf = (id: string) => battle.initialState[id]?.name ?? id;
  const mark = battle.raid?.progress.marked;
  const markedId = mark?.round === battle.round && friends.includes(mark.id) ? mark.id : undefined;
  const recipient = markedId && hitRecipient(battle, markedId, 'BOSS');
  const groupOdds = forecasts.length > 1 && forecasts.length <= 4 && forecasts.every(p => p.tag === forecasts[0].tag)
    ? forecasts.map(p => nameOf(p.targetId) + ' ' + percent(p.chance)).join(' / ') : '';
  const targetHint = needsTarget ? target ? (isProtect ? '保护 ' : '目标 ') + nameOf(target)
    : '点击' + (isAllyTarget ? '我方' : '敌方') + '角色选择目标'
    : isDomain ? '展开领域' : mode === 'self' ? '自身' : mode === 'allAlly' || action === 'item' && itemEffect?.aoe && !itemEffect.toEnemy ? '我方全体'
    : mode === 'all' || mode === 'allEnemy' || action === 'item' && itemEffect?.aoe ? '敌方全体'
    : action === 'item' ? '请选择道具' : action === 'skill' ? '请选择技能' : '';
  function hint() {
    if (selectedLock) return selectedLock;
    if(formula?.hint)return formula.hint;
    if (selectedOffer) {
      const cd = selectedOffer.cooldown;
      const cooldown = cd && !selectedOffer.hint.includes('冷却') ? '冷却 ' + cd + ' 回合' : '';
      return [targetHint, specialCost(selectedOffer), groupOdds || selectedOffer.hint, cooldown].filter(Boolean).join(' · ');
    }
    if (action === 'flee') return curId === 'B1' && duel ? '出手后全队撤离战场' : '当前角色离开战场';
    if (isProtect) return targetHint + ' · ' + (target && target === markedId ? '代挡重击，伤害减半，使用自己的护盾'
      : duel && curBlock ? tacticHint(action, curBlock) : '替队友抵挡来袭');
    if (action === 'defend') return curId === markedId && recipient === curId ? '点名重击减半，回复 EP'
      : duel && curBlock ? tacticHint(action, curBlock) : '本回合承伤减半，回复 EP';
    if (curBlock && (action === 'parry' || action === 'dodge' || action === 'counter')) {
      const reference = action !== 'counter' && nextFoe && foes.length > 1 ? '对 ' + nameOf(nextFoe) + ' · ' : '';
      return reference + tacticHint(action, curBlock, nextFoe ? battle.initialState[nextFoe] : undefined);
    }
    return [
      targetHint,
      target && pv?.kind === 'damage' && pv.targetId !== target && '由 ' + nameOf(pv.targetId) + ' 承伤',
      selectedSkill && !isDomain && parseCombatSpec(selectedSkill).effects.map(e => TAG_REGISTRY[e.tag].label +
        (e.chance != null && e.chance < 1 ? Math.round(e.chance * 100) + '%' : '')).join(' / '),
      groupOdds,
      pv?.chargeRounds && '蓄力 ' + pv.chargeRounds + ' 回合',
      pv && pv.hits > 1 && pv.hits + ' 段',
      pv && pv.critChance > 0 && '暴击 ' + Math.round(pv.critChance * 100) + '%',
      previews.length === 1 && pv?.critTotal && '全暴击约 ' + pv.critTotal,
    ].filter(Boolean).join(' · ');
  }
  function pick(id: string) {
    return myTurn && !stunned && !charging && eligible.includes(id) ? () => setTargets([id]) : undefined;
  }
  function chooseSkill(id: string) {
    setAction('skill');
    setSkillId(id);
  }
  function confirm() {
    if (blocked) return;
    const ids=target?[target]:[];
    if(safeTarget && formula?.omit.includes(safeTarget))ids.push(safeTarget);
    onPlayerAction(action, ids, selectedSkill?.id, action === 'item' ? itemId : infuse ? ENCHANT_HIT : undefined);
  }
  function skip() { if (myTurn) onPlayerAction('defend', []); }
  function allowAuto(yes:boolean) {
    const c=useCombat.getState();
    if(c.battle!==battle||!et?.foil||!myTurn||autoOn||apiBusy||failure||mpMode||!curId)return;
    const next=structuredClone(battle);
    next.participants[curId].enchant!.auto=yes;
    c.setBattle(next);
  }
  const forgeChoice=smithPrompt(battle);
  const forgeMoves=curActor?smithActions(battle,curActor):[];
  function replyForge(accept:boolean) {
    const c=useCombat.getState();
    if(mpMode==='guest'||roomWaiting||c.apiBusy||c.battle!==battle||!forgeChoice)return;
    const next=structuredClone(battle);
    const lines:string[]=[];
    chooseSmith(next,accept,lines);
    next.log.push({id:newLogId(),timestamp:Date.now(),round:battle.round,actorId:'B1',type:'system',text:lines.join(' ')});
    c.setBattle(next);
  }

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div data-sheet="Combat" className="cb-sheet flex flex-col" role="dialog" aria-modal="true" aria-label="战斗">
        {/* 头部 */}
        <div data-sheet-head="" className="flex items-center justify-between px-4 py-2 border-b border-slate-700/60 bg-slate-950/60">
          <div className="flex items-center gap-2">
            <PanelMark id="combatSetup" />
            <span data-sheet-title="">{battle.training ? '演练' : '战斗'} · 第 {battle.round} 回合</span>
            {battle.context.location && <span className="text-xs text-slate-400">· {battle.context.location}</span>}
            {battle.battlefieldAffixes?.map((a) => (
              <span key={a.id} title={a.desc} className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-900/50 text-indigo-100 border border-indigo-500/30 cursor-help">{a.emoji}{a.name}</span>
            ))}
          </div>
          {apiBusy && <span className="text-xs text-amber-300 animate-pulse">{apiStatus || 'AI 思考中…'}</span>}
        </div>

        {/* 行动顺序条（先攻时间轴·连线 + 高亮当前出手者） */}
        {battle.active && battle.order.length > 0 && (
          <div className="cb-order flex items-center gap-2 overflow-x-auto">
            <span className="cb-caption shrink-0">行动顺序</span>
            <div className="relative flex items-center gap-3 min-w-max">
              <div className="absolute left-2 right-2 top-[18px] h-px bg-gradient-to-r from-amber-500/25 via-slate-600/40 to-transparent pointer-events-none" />
              {battle.order.map((id, i) => {
                const c = battle.participants[id]; const b = battle.initialState[id];
                if (!c || !b) return null;
                const dead = c.curHp <= 0 || c.left;
                const isCur = i === battle.turn;
                const av = id === 'B1' ? playerAvatar : npcsMap[id]?.avatar;
                const ring = isCur ? 'border-amber-400' : b.side === 'enemy' ? 'border-rose-500/50' : 'border-cyan-500/50';
                return (
                  <div key={id} title={b.name + (isCur ? '（当前出手）' : i < battle.turn ? '（已行动）' : '')} className={`relative shrink-0 flex items-center gap-1.5 ${dead ? 'opacity-30 grayscale' : i < battle.turn ? 'opacity-50' : ''}`}>
                    <div className={`rounded-full ${isCur ? 'turn-glow' : ''}`}>
                      {av
                        ? <img src={av} alt="" className={`w-9 h-9 rounded-full object-cover border-2 ${ring}`} />
                        : <div className={`w-9 h-9 rounded-full flex items-center justify-center text-[10px] whitespace-nowrap font-bold border-2 ${ring} ${isCur ? 'text-amber-200 bg-amber-950/50' : b.side === 'enemy' ? 'text-rose-200/80 bg-rose-950/40' : 'text-cyan-200/80 bg-cyan-950/40'}`}>{(b.name || id).slice(0, 2)}</div>}
                    </div>
                    <span className={`max-w-[6rem] truncate ${isCur ? 'text-amber-300 font-semibold' : 'text-slate-400'}`}>{i < battle.turn && !dead && '✓ '}{b.name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 组队副本：恐惧之龙王槽（团灭计时） */}
        {raidDungeon && (
          <div className="px-4 py-1.5 border-b border-slate-800 bg-slate-950/40">
            <div className="flex items-center justify-between text-[11px] mb-0.5">
              <span className="text-rose-300/90">🔥 {raidDungeon.dreadLabel || '恐惧之龙王槽'} · {(raidDungeon as any).dreadMode === 'dot' ? '越满越痛' : '满则团灭'}</span>
              <span className="font-mono text-rose-300/70">{Math.round(raidDungeon.dread || 0)}/{raidDungeon.dreadMax || 100}</span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div className="h-full bg-gradient-to-r from-amber-500 to-rose-600 transition-all duration-300" style={{ width: `${Math.min(100, ((raidDungeon.dread || 0) / (raidDungeon.dreadMax || 100)) * 100)}%` }} />
            </div>
          </div>
        )}

        {/* 双方阵容 */}
        <div className="cb-field">
          {([playerTeam, enemyTeam]).map((team, i) => (
            <section key={i} className="cb-team" data-side={i ? 'enemy' : 'player'} aria-label={i ? '敌方' : '我方'}>
              <div className="cb-caption">{i ? '敌方' : '我方'} <small>{(i ? foes : friends).length} / {team.length}</small></div>
              {team.map(id => (
                <Card key={id} id={id} isCurrent={battle.active && curId === id}
                  isTarget={!blocked && (target === id || selectedOffer?.targetId === id || previews.some(p => p.targetId === id)
                    || forecasts.some(p => p.targetId === id) || (!!selectedOffer && mode === 'allEnemy' && foes.includes(id)))}
                  predictions={forecasts.filter(p => p.targetId === id)}
                  offer={blocked ? undefined : selectedOffer}
                  preview={previews.find(p => p.targetId === id)} onPick={pick(id)} />
              ))}
            </section>
          ))}
        </div>

        {/* 已展开的领域/阵法 */}
        {battle.activeArrays.length > 0 && (
          <div className="px-3 py-1.5 border-b border-slate-800 flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] text-indigo-300">领域</span>
            {battle.activeArrays.map((d) => (
              <span key={d.id} className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-900/50 text-indigo-100 border border-indigo-500/30">
                {d.emoji}{d.name}（{d.effectDesc}·剩{d.roundsLeft}）
              </span>
            ))}
          </div>
        )}

        <CombatJournal key={battle.battleId} battle={battle} />
        <div className="cb-console" data-ended={ended || undefined}>
          {battle.active && (
            <div className="cb-tools flex items-center gap-1.5 mb-2 flex-wrap">
              {myTurn && <strong className="cb-actor">{nameOf(curId)} · 行动</strong>}
              <button onClick={() => setConfig({ autoBattle: !autoOn })} title="自动战斗：你的回合也交给本地 AI 代打（再点关闭）"
                className={`px-2.5 py-1 rounded text-xs border ${autoOn ? 'bg-emerald-600 border-emerald-400 text-white' : 'border-slate-600 text-slate-300 hover:bg-slate-800'}`}>{autoOn ? '⏸ 自动中' : '▶ 自动'}</button>
              {[2, 4].map((sp) => (
                <button key={sp} onClick={() => setConfig({ combatSpeed: speed === sp ? 1 : sp })} title="加快回合节奏（再点回 1x）"
                  className={`px-2.5 py-1 rounded text-xs border ${speed === sp ? 'bg-cyan-600 border-cyan-400 text-white' : 'border-slate-600 text-slate-300 hover:bg-slate-800'}`}>{sp}x</button>
              ))}
              {!battle.training && <button onClick={() => setConfig({ sfxOn: !sfxOn })} title="战斗音效开关"
                className={`px-2.5 py-1 rounded text-xs border ${sfxOn ? 'bg-slate-700 border-slate-500 text-slate-200' : 'border-slate-600 text-dim/60 hover:bg-slate-800'}`}>{sfxOn ? '🔊 音效开' : '🔇 音效关'}</button>}
            </div>
          )}
          {!ended && markedId && recipient && <div className="cb-raid-warning" role="status">
            <span>下轮重击 <b>{nameOf(markedId)}</b>
              {recipient !== markedId ? ' · ' + nameOf(recipient) + ' 代挡' : battle.participants[markedId].defending ? ' · 已防御' : ''}
              {battle.raid?.encounter?.encId === 'stun' && ' · 受伤会麻痹'}</span>
            {myTurn && !stunned && !charging && !failure && recipient === markedId &&
              <button type="button" disabled={apiBusy} onClick={() => {
                setAction(markedId === curId ? 'defend' : 'protect');
                setTargets(markedId === curId ? [] : [markedId]);
              }}>{markedId === curId ? '选择防御' : '选择代挡'}</button>}
          </div>}
          {roomWaiting && !ended ? <div role="status" className="text-center text-sm py-1">{roomWaiting}</div> : failure ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-amber-200">
              <span>{failure.message}</span>
              <button onClick={failure.retry} className="rounded-md bg-cyan-700 px-3 py-2 text-white hover:bg-cyan-600">重试战斗结算</button>
            </div>
          ) : ended ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <div className={`text-sm font-semibold ${battle.victor === 'player' ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {battle.retreat ? '已撤离' : battle.victor === 'player' ? '战斗胜利' : battle.victor === 'enemy' ? '战斗失败' : '战斗结束'}
                  {battle.endReason && !['战斗胜利','战斗失败','战斗结束','已撤离','成功撤离'].includes(battle.endReason) ? ` · ${battle.endReason}` : ''}
                </div>
                <button onClick={exitCombat} className="px-4 py-1.5 rounded-md bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-medium">关闭</button>
              </div>
              {battle.training ? <div className="text-xs">演练已结束，关闭后可查看战报或更换对手。</div> : apiBusy
                ? <div className="text-[11px] text-amber-300/90 animate-pulse">📝 {apiStatus || '战斗总结生成中…'}——生成后会写入输入框，可直接关闭、稍后再发。</div>
                : <div className="text-[11px] text-slate-400">战斗结果已写入输入框，可编辑后发送。开始编辑后，后续战报不会替换草稿。</div>}
              {arenaOpponent && battle.initialState[arenaOpponent] && battle.victor === 'player' && (
                <div className="text-xs text-amber-200">正在生成竞技场奖励。现在关闭将直接领取保底奖励。</div>
              )}
              <EndStats battle={battle} />
              {!!battle.seal?.facts.length&&<div className="rounded bg-emerald-950/30 p-2 text-xs text-emerald-100">
                <b>封印实录 · {battle.seal.name} · 印材余 {battle.seal.charges}</b>
                {battle.seal.facts.slice(-6).map((line,i)=><div key={i}>{line}</div>)}
              </div>}
              {battle.mechanic?.used&&<div className="rounded bg-sky-950/30 p-2 text-xs text-sky-100">
                <b>机械实录 · {battle.mechanic.name} · 余电 {battle.mechanic.power} · 机况 {battle.mechanic.condition}/3</b>
                {battle.mechanic.facts.slice(-6).map((line,i)=><div key={i}>{line}</div>)}
              </div>}
              {!!battle.participants.B1?.jewel?.facts.length && <div className="rounded bg-cyan-950/30 p-2 text-xs text-cyan-100">
                <b>宝石实录</b>{battle.participants.B1.jewel.facts.map((f,i)=><div key={i}>{f.detail}</div>)}
              </div>}
              {battle.participants.B1?.enchant && (
                <details className="text-xs text-teal-200">
                  <summary className="cursor-pointer">附魔实录 · {battle.training?'演练不扣格':'本场已结'}</summary>
                  {battle.participants.B1.enchant.facts.map((f,i)=><div key={i}>{battle.participants.B1.enchant?.[f.kind]?.name} · {f.detail}</div>)}
                  {!battle.participants.B1.enchant.facts.length&&<div>本场没有触发附魔。</div>}
                  {!battle.training&&battle.participants.B1.enchant.foil&&<div>临时战斗格离场清空，委托封格保留。</div>}
                </details>
              )}
              {!!battle.participants.B1?.smith?.facts.length && (
                <details className="text-xs text-amber-200">
                  <summary className="cursor-pointer">工艺实录 · {battle.participants.B1.smith.facts.length} 条{battle.training?'（演练不记入履历）':''}</summary>
                  {battle.participants.B1.smith.facts.map((f,i)=><div key={i}>{f.effect} · {f.detail}</div>)}
                </details>
              )}
              {battle.context.arena && <div className="text-xs text-amber-200">
                {battle.context.location} · {battle.participants.B1?.curHp <= 0 ? '已救护离场，保留 1 点生命。' : '按赛末状态离场。'}
                生命、能量和道具消耗已结算。需要治疗时可在战报后说明恢复目标和费用上限。
              </div>}
              {!battle.training && !battle.context.arena && <Disposal battle={battle} />}
            </div>
          ) : forgeChoice && mpMode!=='guest' ? (
            <div className="space-y-2 text-xs text-amber-100">
              <p>{forgeChoice==='分片胸甲'?'分片胸甲 · 本场首次遭受所选类型直击时减伤 12%。':
                '守夜活铠 · 生命低于 25%，切换后获得 8% 最大生命的短盾，下次行动放弃进攻。拒绝后本战不再切换。'}</p>
              <div className="flex flex-wrap gap-2">
                <button disabled={apiBusy||!!roomWaiting} className="rounded bg-amber-800 px-3 py-2" onClick={()=>replyForge(true)}>
                  {forgeChoice==='分片胸甲'?'近防':'切换掩护'}
                </button>
                <button disabled={apiBusy||!!roomWaiting} className="rounded bg-slate-700 px-3 py-2" onClick={()=>replyForge(false)}>
                  {forgeChoice==='分片胸甲'?'远防':'保持进攻'}
                </button>
              </div>
            </div>
          ) : myTurn && curActor?.smith?.yieldAttack ? (
            <button className="rounded bg-amber-800 px-3 py-2 text-xs" disabled={apiBusy} onClick={skip}>守夜活铠 · 履行掩护，结束本手</button>
          ) : myTurn && stunned ? (
            <div className="flex items-center justify-between">
              <div className="text-sm text-amber-300">💫 {battle.initialState[curId]?.name ?? '当前角色'} 被控制，本回合无法行动。</div>
              <button onClick={skip} className="px-5 py-1.5 rounded-md bg-slate-600 hover:bg-slate-500 text-white text-sm">跳过</button>
            </div>
          ) : myTurn && charging ? (
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm text-amber-300">蓄力「{charging.name}」· 还需 {charging.turnsLeft} 回合，每回合 {charging.epPerTurn} EP
                {curActor.curEp < charging.epPerTurn && ' · EP 不足，请中断蓄力'}
              </div>
              <div className="flex gap-2 shrink-0">
                <button onClick={() => onPlayerAction('cancel', [])} className="px-3 py-1.5 rounded-md bg-slate-600 hover:bg-slate-500 text-white text-sm">中断</button>
                <button disabled={curActor.curEp < charging.epPerTurn} onClick={() => onPlayerAction('charge', charging.targetIds)}
                  className="px-5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium disabled:opacity-40">
                  {charging.turnsLeft <= 1 ? '🔥 释放大招' : '继续蓄力'}
                </button>
              </div>
            </div>
          ) : myTurn ? (
            <div className="cb-commands">
              {canTakeOver && (
                <div className="text-[11px] text-amber-300 bg-amber-950/40 border border-amber-600/30 rounded px-2 py-1">🎮 来宾挂机，你已接手「{battle.initialState[curId]?.name ?? curId}」——可替其出手（其回归后自动收回控制权）</div>
              )}
              {!!power?.forms.length && !apiBusy && !autoOn &&
                <BattleForms battle={battle} power={power} onChanged={() => { setSkillId(''); setTargets([]); }} />}
              {curActor?.miefa && !apiBusy && !autoOn && !failure && <MiefaCombatPanel
                key={battle.battleId+curActor.id} actor={curActor} battle={battle} target={target}
                cast={(ids,skill,authorization)=>onPlayerAction('skill',ids,skill,authorization)} />}
              {curActor?.molian && !apiBusy && !autoOn && !failure && <MolianCombatPanel
                key={battle.battleId+curActor.id} actor={curActor} battle={battle} target={target}
                silenced={silenced} cast={(ids,skill)=>onPlayerAction('skill',ids,skill)} />}
              {battle.roam&&curId==='B1'&&!mpMode&&!apiBusy&&!failure&&!autoOn&&
                <RoamCombatPanel key={battle.battleId} battle={battle}
                  send={(id,cmd)=>onPlayerAction('skill',[id],cmd)} />}
              {battle.seal&&curId==='B1'&&!mpMode&&!apiBusy&&!failure&&!autoOn&&
                <SealCombat battle={battle} send={(id,cmd)=>onPlayerAction('item',[id],undefined,cmd)} />}
              {battle.mechanic&&curId==='B1'&&!mpMode&&!apiBusy&&!failure&&!autoOn&&
                <MechanicCombat battle={battle} send={(id,cmd)=>onPlayerAction('item',[id],undefined,cmd)} />}
              {curActor?.jewel && !battle.raid && !mpMode && !apiBusy && !failure &&
                <div className="space-y-1 rounded border border-cyan-800/60 bg-cyan-950/20 px-2 py-1 text-xs text-cyan-100">
                {curActor.jewel.guard&&<div>{curActor.jewel.guard.name} · {curActor.jewel.guard.ally?'挡潮 · '+(battle.initialState[curActor.jewel.guard.ally]?.name||'同伴未出战'):'护身'} · {curActor.jewel.guarded?'本场已触发':'余伤达两成时抵去至多 '+curActor.jewel.guard.delta}</div>}
                {curActor.jewel.pierce&&<button type="button" aria-pressed={curActor.jewel.waiting} disabled={!myTurn||autoOn||curActor.jewel.opened}
                  className="rounded bg-cyan-950 px-2 py-1 disabled:opacity-60" onClick={()=>{
                    const c=useCombat.getState(); if(c.battle!==battle||!myTurn||curId!=='B1')return;
                    const next=structuredClone(battle),j=next.participants.B1.jewel!;
                    j.waiting=!j.waiting; c.setBattle(next);
                  }}>{curActor.jewel.pierce.name} · {curActor.jewel.opened?'开缝已用':curActor.jewel.waiting?'等盾中 · 普攻追加削盾，点此暂停':'启用等盾'}</button>}
                {curActor.jewel.echoes?.length&&<div>回声母晶 · {battle.training?'演练不记成长':'战后核验回声'}</div>}
              </div>}
              {et && !apiBusy && !autoOn && !failure && (
                <div className="space-y-1 rounded border border-teal-800/60 bg-teal-950/20 px-2 py-1 text-xs text-teal-100">
                  {et.rune && <div>{et.rune.name} · {et.spent?'本场已触发':et.guard?'守势就绪':'器纹待命'}</div>}
                  {et.foil&&offer&&<>
                    <div>{et.foil.name} · {offer.element} · 战斗 {et.remaining} 格 · 封存 {et.foil.held} 格
                    {' '}{et.window?'余导还可接雷 '+et.window+' 回合，手动队友可供雷':''}</div>
                    {action==='attack'?<div className="flex flex-wrap items-center gap-2">
                      <button aria-pressed={infuse} disabled={!infuse&&!!offer.reason}
                        className={'rounded px-2 py-1.5 disabled:opacity-50 '+(infuse?'bg-teal-200 text-teal-950':'bg-teal-800')}
                        onClick={()=>setArmed(!infuse)}>{infuse?'取消附能':'本次附能'} · {offer.ep} EP</button>
                      <span>{offer.reason || (actual&&enchantImmune(actual,offer.element)?'承伤者免疫，命中仍扣格！':
                        infuse?'已计入普攻预览，命中扣一格':'仅随本次普攻，未命中只耗 EP')}</span>
                    </div>:<div>仅单目标普通攻击可附能。</div>}
                    <details>
                      <summary className="cursor-pointer text-teal-300">战斗格{battle.training?'演练不消耗':'离场清空'} · 自动使用{et.auto?'已开启':'关闭'}</summary>
                      <label className="inline-flex items-center gap-2 py-1">
                        <input type="checkbox" checked={!!et.auto} onChange={ev=>allowAuto(ev.target.checked)}/>
                        仅本场自动普攻允许消耗战斗格，不用封存格
                      </label>
                    </details>
                  </>}
                </div>
              )}
              {feeding && !apiBusy && !autoOn && !failure && (
                <div className="rounded border border-teal-700 px-2 py-1 text-xs text-teal-100">
                  可牺牲本手雷技供雷，照常扣 EP、进入冷却，不造成伤害。
                  {activeSkills.filter(s=>enchantFeedSkill(battle,curActor,s)).map(s=><button key={s.id}
                    disabled={epShort(s)} className="m-1 rounded bg-teal-800 px-2 py-1.5 disabled:opacity-40"
                    onClick={()=>onPlayerAction('skill',['B1'],s.id,ENCHANT_FEED)}>供雷 · {s.name} · {epNeedNow(s)} EP</button>)}
                  {!activeSkills.some(s=>enchantFeedSkill(battle,curActor,s))&&'暂无可用的付费雷技。'}
                </div>
              )}
              {curActor?.smith && !apiBusy && !autoOn && !failure && (
                <details className="rounded border border-amber-800/50 bg-amber-950/20 px-2 py-1 text-xs text-amber-100">
                  <summary className="cursor-pointer">锻造工艺 · {curActor.smith.pieces.map(p=>p.effect).join('、')}
                    {forgeMoves.length>0 && ' · 可用 '+forgeMoves.length+' 招'}
                  </summary>
                  {!forgeMoves.length && <div className="py-1 text-slate-300">当前无主动工艺可用，满足条件的被动工艺自动结算。</div>}
                  {forgeMoves.map(m=><button key={m.id+m.target} type="button"
                    className="my-1 block w-full rounded bg-slate-800 p-2 text-left hover:bg-amber-950"
                    onClick={()=>onPlayerAction('skill',[m.target],m.id)}>
                    <b>{m.move} · {battle.initialState[m.target].name}</b>
                    <div className="text-slate-300">{m.desc}。点击立即出手。</div>
                  </button>)}
                </details>
              )}
              {hazard && <div className="text-xs text-amber-200 py-1" role="status">{hazard}</div>}
              <div className="cb-actions" data-duel={duel}>
                {availableActions.map(a => {
                  const Ic = combatIconFor(a);
                  const reason = a === 'protect' && !teammates.length ? '没有可保护的队友'
                    : a === 'skill' && silenced ? '沉默中，暂时无法施放技能'
                    : a === 'skill' && !activeSkills.length ? '没有主动技能'
                    : a === 'item' && !hasItems ? '没有可用的战斗道具' : undefined;
                  return (
                    <button key={a} type="button" onClick={() => setAction(a)} aria-pressed={action === a}
                      disabled={!!reason} title={reason} data-kind={a}>
                      {Ic && <Ic />}{actLabel(a)}
                    </button>
                  );
                })}
              </div>
              {silenced && <div className="cb-warning">沉默中，暂时无法施放技能</div>}
              {!!quickSkills.length && !silenced && action !== 'item' && (
                <div className="cb-quick" aria-label="快捷技能" data-full={quickSkills.length === 4 && quickSkills.every(s => offers.has(s.id)) || undefined}>
                  {quickSkills.map(s => {
                    const lock = skillLock(s);
                    const spec = offers.get(s.id);
                    return (
                      <button type="button" key={s.id} aria-pressed={selectedSkill?.id === s.id} disabled={!!lock}
                        data-special={!!spec || undefined} title={[s.name, lock, spec?.hint || s.effect].filter(Boolean).join(' · ')} onClick={() => chooseSkill(s.id)}>
                        <b>{s.name}</b><span>{lock || costLabel(s)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {action === 'skill' && (() => {
                // 单个技能 <option>（keyPrefix 防「最近使用」与分类组重 key；value 相同时 select 选中首个匹配，无碍）
                const skillOpt = (s: Skill, kp = '') => { const lock = skillLock(s); const rc = rcOf(s); const g = gateOf(s); const spec = offers.get(s.id); return (
                  <option key={kp + s.id} value={s.id} disabled={!!lock}>
                    {[s.name, s.level, !spec?.pending && costLabel(s), rc && rc.name + ' ' + rc.avail + '/' + rc.amount,
                      g && g.name + ' ≥ ' + g.amount, !spec && isChargeSkill(s) && '蓄力', !spec && isDomainSkill(s) && '领域', lock].filter(Boolean).join(' · ')}
                  </option>
                ); };
                // 技能多（≥8）才分组：⏱最近使用（lastSkillIds）+ 攻/辅/控 optgroup；少时平铺不打扰
                const grouped = activeSkills.length >= 8;
                const recent = grouped ? quickSkills.filter(s => curActor?.lastSkillIds?.includes(s.id)) : [];
                const groups = grouped ? activeSkills.reduce((acc: Record<'atk' | 'ctrl' | 'sup' | 'special', Skill[]>, s) => {
                  acc[offers.has(s.id) ? 'special' : skillClass(s)].push(s);
                  return acc;
                }, { atk: [], ctrl: [], sup: [], special: [] }) : null;
                return (
                  <select aria-label="全部技能" value={skillId} onChange={e => chooseSkill(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-600 rounded px-2 py-1 text-sm text-slate-200">
                    <option value="">— 选择技能 —</option>
                    {groups ? (<>
                      {recent.length > 0 && <optgroup label="⏱ 最近使用">{recent.map((s) => skillOpt(s, 'r_'))}</optgroup>}
                      {groups.special.length > 0 && <optgroup label="特殊能力">{groups.special.map(s => skillOpt(s))}</optgroup>}
                      {groups.atk.length > 0 && <optgroup label="⚔ 攻击">{groups.atk.map((s) => skillOpt(s))}</optgroup>}
                      {groups.sup.length > 0 && <optgroup label="✨ 增益/治疗">{groups.sup.map((s) => skillOpt(s))}</optgroup>}
                      {groups.ctrl.length > 0 && <optgroup label="🕸 控制/减益">{groups.ctrl.map((s) => skillOpt(s))}</optgroup>}
                    </>) : activeSkills.map((s) => skillOpt(s))}
                  </select>
                );
              })()}
              {action === 'item' && (
                hasItems ? (
                  <select aria-label="战斗道具" value={itemId} onChange={e => {setItemId(e.target.value);setSafeTarget('')}}
                    className="w-full bg-slate-800 border border-slate-600 rounded px-2 py-1 text-sm text-slate-200">
                    <option value="">— 选择道具 —</option>
                    {instructions.map(c=><option key={c.id} value={c.id}>{c.name} · {c.effect}</option>)}
                    {usableItems.map((i: any) => (
                      <option key={i.id} value={i.id}>{i.name}{i.gradeDesc ? ` · ${i.gradeDesc}` : ''} ×{i.quantity}{i.effect ? ` — ${String(i.effect).slice(0, 16)}` : ''}</option>
                    ))}
                  </select>
                ) : (
                  <div className="text-xs text-slate-500">没有可用于战斗的道具（炸弹/药剂/丹药等）。</div>
                )
              )}
              {!!formula?.omit.length && <label className="text-xs text-amber-200">
                精密操控 · 本场一次
                <select aria-label="排除目标" className="bg-slate-800 rounded px-2 py-1 ml-2"
                  value={formula.omit.includes(safeTarget)?safeTarget:''} onChange={e=>setSafeTarget(e.target.value)}>
                  <option value="">不排除</option>
                  {formula.omit.map(id=><option key={id} value={id}>排除 {nameOf(id)}</option>)}
                </select>
              </label>}
              {action === 'skill' && offers.size > 0 && <details className="cb-rules">
                <summary>特殊能力说明{[...offers.values()].some(s => s.pending) ? ' · 含待适配能力' : ''}</summary>
                {activeSkills.filter(s => offers.has(s.id)).map(s => {
                  const offer = offers.get(s.id)!;
                  const lock = skillLock(s);
                  return <p key={s.id}><b>{s.name}</b>　{!offer.pending && costLabel(s) + '　'}{offer.hint}
                    {lock && !offer.pending && <span className="cb-warning">　{lock}</span>}</p>;
                })}
              </details>}
              <div className="cb-confirm">
                <div aria-live="polite">{hint()}</div>
                {canUndo && onUndo && !autoOn && mpMode !== 'guest' &&
                  <button type="button" className="cb-undo" onClick={onUndo}>
                    {preparedCombatHand(battle) ? '撤销形态切换' : '撤销上一手'}
                  </button>}
                <button type="button" className="cb-go" onClick={confirm} disabled={blocked} data-flee={action === 'flee'}>出手</button>
              </div>
            </div>
          ) : (
            <div className="text-center text-sm text-slate-400 py-1">
              {mpMode === 'guest' ? '👀 观战中…（轮到你的角色时可出手）' : battle.active ? `${battle.initialState[curId]?.name ?? '对手'} 行动中…` : '战斗进行中…'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
