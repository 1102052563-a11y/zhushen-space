/* ════════════════════════════════════════════
   战斗结算引擎（纯逻辑，无 React）—— 标签 VM 版（战斗系统重置 Step 2）。
   每次出手 = 执行该技能的「标签效果列表」(systems/combatTags)，数值全部由代码确定性算定：
   · **必中**（无命中/闪避/暴击骰）；伤害 = mult×攻击力档 → 虚弱×0.75 → +力量 → 易伤×1.5 → −防御 → 扣盾 → 扣 HP。
   · 增益/减益走 StatusEffect+CombatStatusMod；护盾(格挡)每回合开始清零（STS 式）。
   · 蓄力大招 / 领域阵法 / 道具 保留原机制；技能本体走标签。
   敌人决策走 systems/enemyAI（本地启发式，0 API，Step 3）；AI 只在战斗结束据 BATTLE_RECORD 润色一次。
   阶位/强度走 T0-T9，技能品级走入门~极道。设计文档：指导/战斗系统-重置-设计.md
════════════════════════════════════════════ */
import {
  ATTR_KEYS, type AttrKey, type DiceAttrs, type EquipItemLite,
} from './diceEngine';
import {
  computeDerived, computeMaxHp, computeMaxEp, lvFromRealm, normalizeTier, realmFromLevel, effectiveResource, realAttrMult,
} from './derivedStats';
import { attackMechanics, intercepted } from './diceMechanics';
import { playerCombatStats, npcCombatStats } from './combatStats';
import { effectiveCombatStat } from './enhanceEngine';
import { playSfx } from './audio';
import { usePlayer, type StatusEffect, type CombatStatusMod } from '../store/playerStore';
import { useGame } from '../store/gameStore';
import { useNpc } from '../store/npcStore';
import { useCharacters } from '../store/characterStore';
import { useItems, gradeToNum } from '../store/itemStore';
import { alchemyState } from './alchemy';
import { alchemyFight, alchemyKind, alchemyCommand, applyAlchemyItem, afterAlchemyAction, tickAlchemy, potionRecovery } from './alchemyCombat';
import type { Skill } from '../store/characterStore';
import type { BattleState, CombatStatBlock, Combatant, Side, CombatActionKind, DomainState } from '../store/combatStore';
import { useCombat, newLogId } from '../store/combatStore';
import { prepareSeal, isSealOrder, sealOrderIssue, beforeSealHand, applySealOrder, sealRound } from './sealCombat';
import { ROAM_CMD, afterRoamAction, castRoam, roamContact, roamEscape, roamMitigate, roamMoveFor, roamPreventRegen, roamRound, type RoamMove } from './roamCombat';
import { prepareRoam, roamCurrent } from './roamCombatRuntime';
import { isRoamSkill } from './roamTree';
import { wardSealStatus } from './sealCombatWard';
import {
  parseCombatSpec, applyDamageModifiers, strengthBonus, dexterityBonus, TAG_REGISTRY, EXECUTE_THRESHOLD,
  aggregatePassives, aggregateTriggers, mergePassive, equipmentPassive, CRIT_BASE,
  type CombatEffect, type CombatSpec, type CombatTag, type TargetMode, type PassiveMod, type TriggerEvent, type TriggerCond, type SkillLike,
} from './combatTags';
import { bfElementMult, bfNum, skillElement, type BattlefieldAffix } from './battlefield';
import { effectMode, combatTargetMode } from './combatTags';
import { duelCost, duelCooldown, mitigation, STRIKE_TAGS, budgetScale, dodgeRate, parryReduction, poiseDamage, wearPoise, tierReference } from './combatTactics';
import { useResource } from '../store/resourceStore';
import { useMp } from '../store/multiplayerStore';
import { powerCombat } from './powerSystem';
import { setPassive } from './setBonus';
import {
  advanceMarks, finishDebuffs, clearMarks, executeSpecial, recoverLife, specialCosts, specialDamage, specialKit,
  specialLog, specialTarget, specialTickText, isPassiveAbility,
} from './combatSpecial';
import { applyDuelStatus, extraTemplate, isStatusTag, removeStatuses, statusTargetIds, type StatusPrediction } from './combatStatus';
import { getMiefaCombat } from './miefaRuntime';
import { decoy, immune } from './daomoCombat';
import { abandonDaomo, beforeDaomo, castDaomo, checkDaomo, connectDaomo, daomoCounter, daomoGuard,
  daomoPulse, delayFear, finishDaomoAction, passage, redirectDaomo, thunderFollowUp } from './daomoCombatEffects';
import {
  blockedSkill, endMiefa, form, has, makeMiefaFight, numb, remember, rooted,
  startMiefa, tell, type MiefaStrike,
} from './miefaCombat';
import { castMiefa, miefaMoves, MIEFA_PREFIX } from './miefaCombatActions';
import { failedStrike, interruptEnergy, miefaAttack, miefaCounter, miefaDefense, resolveMiefaHits } from './miefaCombatHits';
import { blockedMolianSkill, makeMolianFight, MOLIAN_PREFIX, molianMoves, molianTags, type MolianMove } from './molianCombat';
import { borrowMolianTrial, molianCombatSnapshot } from './molianRuntime';
import { castMolian, afterMolianAction, beginMolianAction, cleanseMolian, interceptMolian } from './molianCombatActions';
import { beforeMolianHit, afterMolianHit, defendMolian } from './molianCombatHits';
import {
  SMITH_SKILL, smithAction, smithKit, smithStart, smithTags, castSmith, smithAfterHit, smithAbsorb,
  smithStrike, smithPierce, smithPierced, smithMitigate, smithDefend, smithRiposte, smithCanWard, smithWard,
  smithReflect, smithBeginTurn, smithEndTurn, smithLayerTotal, smithStopPush,
} from './smithCombat';
import {
  ENCHANT_HIT, ENCHANT_FEED, enchantImmune, acceptSupply, canFeed, enchantDefend, enchantHit, enchantKit, enchantMitigate,
  enchantPierce, enchantStart, enchantTurnEnd, payEnchant,
} from './enchantCombat';
import { jewelKit, jewelStart, jewelMitigate, jewelPierce } from './jewelCombat';
import { prepareMechanic, isMechOrder, mechOrderIssue, mechNextAction, finishMechAction, applyMechOrder,
  mechAdjust, mechMitigate, mechPierce, mechEscape, mechContact, type MachineHit } from './mechanicCombat';
export type { StatusPrediction } from './combatStatus';

const DEFAULT_ATTRS: DiceAttrs = { str: 5, agi: 5, con: 5, int: 5, cha: 5, luck: 5 };

/* 调参常量（手感调节集中在此） */
const DMG_SCALE = 2;          // 全局伤害缩放（让一场仗约 4~6 回合）
const DEF_FACTOR = 0.6;       // 防御对伤害的削减系数（必中模型里防御=减伤，不再是命中对抗）
const DEFEND_MITIGATION = 0.5;// 防御姿态承伤倍率
const CHIP_DMG_FRAC = 0.08;   // 破防保底：防御减免后至少保留减防前伤害的 8%（磨盘局有终点；跨阶碾压方向不变）
const SKILL_EP_BY_TIER: Record<string, number> = {
  普通: 5, 精良: 8, 稀有: 10, 史诗: 14, 传说: 18, 奥义: 24, 极境: 30,   // 技能品级 7 档（本项目实际命名）
  入门: 5, 精通: 10, 大师: 15, 宗师: 20, 极道: 30,                       // 旧命名兼容（重置前预设）
};
const EP_REGEN_RATE = 0.06;  // 每回合自动回蓝比例（按上限），防长仗技能荒；防御额外回更多
/* 品级 → EP 消耗占 maxEp 百分比下限。EP 上限随六维/阶位膨胀（四阶起还×5），平数值消耗在高阶形同免费
   → 最优解退化成无脑循环最强技；按百分比锚定让任何阶位都要为高品级技能付出代价（防御=回蓝成为节奏动作）。 */
const SKILL_EP_PCT_BY_GRADE: [RegExp, number][] = [
  [/极境|极道/, 0.30], [/奥义|宗师/, 0.22], [/传说/, 0.16], [/史诗|大师/, 0.12], [/稀有|精通/, 0.08], [/精良/, 0.05], [/普通|入门/, 0.03],
];
function skillEpPct(skill?: Skill): number {
  const lv = `${skill?.level ?? ''}`;
  for (const [re, p] of SKILL_EP_PCT_BY_GRADE) if (re.test(lv)) return p;
  return 0.06;   // 识别不出品级 → 中间值
}

/* 默认朝向「敌方」的标签（其余标签默认作用于己方/友方） */
const ENEMY_TAGS = new Set<CombatTag>([
  'deal', 'vulnerable', 'weak', 'poison', 'stun', 'burn', 'sunder', 'silence', 'execute', 'pierce', 'lifesteal', 'dispel', 'taunt', 'detonate',
  'atkDown','defDown','wound','bleed','corrosion',
]);
export const RES_BOOST_MULT = 1.3;   // 资源强化档：主角耗自定义能量条点数的爆发倍率（P3）

/* 真实属性·直加分配总和（Σ realAttrs[k]）—— 计入参战者 trueBonus（展示/平衡用）。 */
function sumRealAttrs(ra?: Partial<Record<AttrKey, number>>): number {
  return ra ? ATTR_KEYS.reduce((s, k) => s + (ra[k] ?? 0), 0) : 0;
}

/* 战斗六维缩放（四阶起真实属性 ×5·5:1强制）：放大 str/agi/con/int/cha（→攻防/伤害/HP/EP 一并×5），
   luck 不缩放（特殊属性）。同阶 ×5 对 ×5 抵消=平衡；跨阶四阶打三阶 = 攻×5对防×1 碾压。 */
function scaleCombat(a: DiceAttrs, m: number): DiceAttrs {
  return m === 1 ? a : { str: a.str * m, agi: a.agi * m, con: a.con * m, int: a.int * m, cha: a.cha * m, luck: a.luck };
}

/* 幸运 → 暴击率（P2）：让第六维在战斗里有意义。luck 不随四阶×5 缩放 → 各阶位口径一致；
   每点 +0.2%、上限 +15%，叠加在装备/技能/套装被动暴击之上（previewAction 的 critChance 自动跟随）。 */
function withLuckCrit(p: PassiveMod | undefined, luck: number | undefined): PassiveMod {
  const lc = Math.min(0.15, Math.max(0, luck ?? 0) * 0.002);
  if (lc <= 0) return p ?? {};
  return { ...(p ?? {}), critChance: Math.min(1, (p?.critChance ?? 0) + lc) };
}

/* 确定性 PRNG（暴击/触发概率用·同一 battleId+round+turn+actor 可复现） */
function seeded(str: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  let s = h >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

const equippedOf = (arr: any[] | undefined): EquipItemLite[] =>
  (arr ?? []).filter((it) => it?.equipped).map((it) => ({ category: it?.category as string, grade: (it?.numeric?.grade as number) ?? gradeToNum(it?.gradeDesc), combatStat: effectiveCombatStat(it) }));   // 攻防取「按强化等级放大后」的值，+N 才真进战力

/* 取某角色的技能/天赋/已装备（live 读 store；临时敌无建档则空） */
/* ════════ 伤害修正管线（单一来源·三处收拢）════════
   dealDamage / previewAction / applyTriggerEffect 共用同一条链：
   base → 虚弱→+力量→易伤(applyDamageModifiers) → ×蓄力×DMG_SCALE×词缀×(1+攻方增伤)×(1+守方受伤)
   → 防御档削减(×(1-穿透))与破防保底(CHIP_DMG_FRAC) → 防御姿态减半 → 暴击。
   rng 缺省不掷暴击（预览/意图预告场景），critDmg 恒为「全暴击值」供单列显示；
   rng 仅在 critChance>0 时消耗一次——保持 settleAction 内 rng 调用序列与旧实现一致（触发器 chance 判定不漂移）。
   ⚠ 新数值机制（新乘区/新保底）只改这里，三个调用方自动同步。 */
export interface DamagePipelineIn {
  duelSource?: Pick<CombatStatBlock, 'tier' | 'level'>;
  base: number;               // (mult×攻击档+flat)，未经修正
  atkTier: number;            // 攻击档（力量层折算用）
  defTier: number;            // 目标防御档
  strengthStacks?: number;    // 攻方力量层数
  attackerWeak?: boolean;
  targetVulnerable?: boolean;
  chargeMult?: number;        // 蓄力倍率
  envMult?: number;           // 战场词缀元素倍率
  dmgDealtPct?: number;       // 攻方被动增伤
  dmgTakenPct?: number;       // 守方被动受伤（负=减伤）
  pierce?: number;            // 攻方穿透（削防御档 0~1）
  targetDefending?: boolean;
  critChance?: number;
  critMult?: number;
  resBoostMult?: number;      // 资源强化档（B1 自定义能量条耗点爆发 ×1.3；缺省 1）
  rng?: () => number;
}
export function damagePipeline(i: DamagePipelineIn): { dmg: number; crit: boolean; critDmg: number } {
  let dmg = applyDamageModifiers({ base: i.base, strengthBonus: strengthBonus(i.strengthStacks ?? 0, i.atkTier), attackerWeak: !!i.attackerWeak, targetVulnerable: !!i.targetVulnerable });
  const scale = i.duelSource ? mitigation(i.duelSource, i.defTier, i.pierce) : DMG_SCALE;
  dmg = Math.round(dmg * (i.chargeMult ?? 1) * scale * (i.envMult ?? 1) * (i.resBoostMult ?? 1) * (1 + (i.dmgDealtPct ?? 0)) * (1 + (i.dmgTakenPct ?? 0)));
  dmg = i.duelSource ? Math.max(1, dmg) : Math.max(Math.max(1, Math.ceil(dmg * CHIP_DMG_FRAC)), dmg - Math.round(i.defTier * DEF_FACTOR * (1 - (i.pierce ?? 0))));
  if (i.targetDefending) dmg = Math.max(1, Math.round(dmg * DEFEND_MITIGATION));
  const critDmg = Math.max(1, Math.round(dmg * (CRIT_BASE + (i.critMult ?? 0))));
  let crit = false;
  if ((i.critChance ?? 0) > 0 && i.rng && i.rng() < (i.critChance ?? 0)) { crit = true; dmg = critDmg; }
  return { dmg, crit, critDmg };
}

/* flat-only（未写 mult）的治疗/护盾/回能在高阶资源池前形同挠痒（与 P0 修燃烧/道具同病根）
   → 兜底锚定：heal 锚攻击档六成、block 锚防御档六成、restore 锚 EP 上限 8%（与旧 atkTier×0.3 取大）；
   写了 mult 即视为作者已按档位表达，完全尊重；authored 更大时取大（尊重原文）。 */
// 新 MVU 的治疗、再生与护盾已给出逐项数值，不再套用旧文本技能的兜底倍率。
function supportAmount(e: CombatEffect, stat: number, maxHp: number): number {
  return Math.max(1, Math.round((e.mult ?? 0) * stat + (e.flat ?? 0) + (e.rate ?? 0) * maxHp));
}

export function healAmount(e: CombatEffect, atkTier: number, mvuMaxHp?: number): number {
  if (mvuMaxHp !== undefined) return supportAmount(e, atkTier, mvuMaxHp);
  const authored = Math.round(((e.mult ?? 0) * atkTier + (e.flat ?? 0)) * DMG_SCALE);
  if ((e.mult ?? 0) > 0) return Math.max(1, authored);
  return Math.max(1, authored, Math.round(atkTier * 0.6 * DMG_SCALE));
}
export function blockRaw(e: CombatEffect, defTier: number, mvuMaxHp?: number): number {   // 裸护盾量：敏捷层加值与战场词缀倍率由调用方叠
  if (mvuMaxHp !== undefined) return supportAmount(e, defTier, mvuMaxHp);
  const authored = Math.round(((e.mult ?? 0) * defTier + (e.flat ?? 0)) * DMG_SCALE);
  if ((e.mult ?? 0) > 0) return Math.max(0, authored);
  return Math.max(authored, Math.round(defTier * 0.6 * DMG_SCALE));
}
function restoreAmount(flat: number | undefined, maxEp: number, atkTier: number, explicit = false): number {
  if (explicit && flat !== undefined) return flat;
  return Math.max(1, Math.round(Math.max(flat ?? 0, maxEp * 0.08, atkTier * 0.3)));
}

/* ── 战斗统计（P4）：per-参战者 输出/承伤/治疗累计 + 全场最痛一击。挂在各伤害/治疗落点，供 ended 统计卡与战报「数据=/最痛=」段。 */
function addStat(c: Combatant | undefined, key: 'dealt' | 'taken' | 'healed', n: number) {
  if (!c || !(n > 0)) return;
  if (!c.stats) c.stats = { dealt: 0, taken: 0, healed: 0 };
  c.stats[key] += n;
}
function noteMaxHit(state: BattleState, actorId: string, targetId: string, dmg: number, label: string) {
  if (dmg > (state.maxHit?.dmg ?? 0)) state.maxHit = { actorId, targetId, dmg, label };
}

/* ── 引爆量（detonate·P3）：目标身上全部持续伤害的「未来总量」——燃烧 dotPerRound×剩余tick数(≤10) + 毒 层×单位，
   各吃战场词缀 DoT 倍率（引爆=提前结算，应与将来逐回合 tick 的总和等值）。preview 与结算共用。 */
function detonatableAmount(tc: Combatant, round: number, bfBurn: number, bfPoison: number): number {
  let total = 0;
  for (const s of tc.status) {
    const m = s.combat; if (!m || s.tone !== 'debuff') continue;
    if (m.dotPerRound) {
      const left = s.durationTurns != null ? Math.min(10, Math.max(1, s.durationTurns - (round - (s.startTurn ?? round)))) : 1;
      total += Math.round(m.dotPerRound * left * bfBurn);
    }
    if (m.poisonStacks) total += Math.round(m.poisonStacks * Math.max(1, m.poisonUnit ?? 1) * bfPoison);
  }
  return total;
}

/* ── 轻量元素反应（P3）：攻击元素 × 目标当前状态 → 反应。
   蒸汽=水冰打燃烧中目标（伤害×1.25 并淬灭燃烧）；感电=雷打中毒目标（+眩晕1回合·每场每目标限一次防控制链）。
   倍率走 damagePipeline 的 envMult 通道相乘；副作用（清燃烧/施眩晕）只在真结算执行，preview 只吃倍率。 */
function elementReaction(elem: string | null, tc: Combatant): { mult: number; kind?: 'steam' | 'shock' } {
  if (!elem) return { mult: 1 };
  if (elem === '水冰' && tc.status.some((s) => s.tone === 'debuff' && !!s.combat?.dotPerRound && /燃烧|灼烧|点燃/.test(s.name || ''))) return { mult: 1.25, kind: 'steam' };
  if (elem === '雷' && !tc.shockedOnce && tc.status.some((s) => !!s.combat?.poisonStacks)) return { mult: 1, kind: 'shock' };
  return { mult: 1 };
}

/* 佩戴中的称号 → 伪技能条目并进被动/触发器聚合（effect/bonusEffect/desc 文本走 inferPassive/inferTriggers 推断）。
   只进 kit（aggregatePassives/aggregateTriggers），不进主动技能表——不会被当技能施放、不进敌 AI 选技池。
   六维类称号文本与面板口径一致仍不折算（两侧同为不生效，避免单侧口径漂移）。 */
function equippedTitleAbilities(ch?: { titles?: { name?: string; effect?: string; bonusEffect?: string; desc?: string; equipped?: boolean }[] }): SkillLike[] {
  return (ch?.titles ?? []).filter((t) => t?.equipped).map((t) => ({ name: t.name, skillType: '称号', effect: [t.effect, t.bonusEffect].filter(Boolean).join('；'), desc: t.desc }));
}

function fetchAbilities(id: string): { skills: any[]; talents: any[]; equipped: EquipItemLite[] } {
  const chars = useCharacters.getState().characters;
  const ch = chars[id];
  if (id === 'B1') {
    return { skills: ch?.skills ?? [], talents: ch?.traits ?? [], equipped: equippedOf(useItems.getState().items) };
  }
  const npc = useNpc.getState().npcs[id];
  return { skills: ch?.skills ?? [], talents: ch?.traits ?? [], equipped: equippedOf(npc?.items) };
}

/* 建参战者静态统计块（建战时算一次并锚定）。B1=主角，Cx=NPC，其余视为临时敌（用传入 override）。 */
export function buildCombatant(id: string, side: Side, override?: Partial<CombatStatBlock> & { attrs?: DiceAttrs }): CombatStatBlock {
  if (override?.isTransient) {
    const level = override.level ?? Math.max(1, lvFromRealm(override.tier));
    const tier = normalizeTier(override.tier) || realmFromLevel(level);
    const attrs = scaleCombat(override.attrs ?? DEFAULT_ATTRS, realAttrMult(tier, level));   // 四阶起六维×5（攻防+HP/EP一并放大）
    const equipped: EquipItemLite[] = [];
    const d = computeDerived(attrs, level, equipped as any);
    const chT = useCharacters.getState().characters[id];
    const kit = [...(chT?.skills ?? []), ...(chT?.traits ?? []), ...equippedTitleAbilities(chT)];   // 瞬时敌(竞技对手/联机来宾)若注入了技能/天赋/佩戴称号→聚合被动/触发器
    return {
      side, name: override.name ?? id, attrs, level, tier,
      bioStrength: override.bioStrength ?? '', favor: undefined,
      patk: d.patk, pdef: d.pdef, matk: d.matk, mdef: d.mdef,
      maxHp: override.maxHp ?? computeMaxHp(attrs), maxEp: override.maxEp ?? computeMaxEp(attrs),
      ...specialKit(kit),
      passive: withLuckCrit(aggregatePassives(kit), attrs.luck), triggers: aggregateTriggers(kit),
      bossPhases: override.bossPhases,   // 显式 BOSS 阶段可传入（raid调用方自配；自动判定只对非 transient）
      isTransient: true,
      ...(override.energyKind && { energyKind: override.energyKind }),
      ...(override.noExecution && { noExecution: override.noExecution }),
      ...(override.artificial && { artificial: true }),
      ...(override.lifeCores && { lifeCores: override.lifeCores }),
      ...(override.soulStrength != null && { soulStrength: override.soulStrength }),
      ...(override.molianTags && {molianTags:override.molianTags}),
      ...smithTags(kit),
      ...(override.smithTags && {smithTags:override.smithTags}),
    };
  }
  if (id === 'B1') {
    const input=getMiefaCombat(id);
    const scythe=!input && molianCombatSnapshot(id);
    const p = usePlayer.getState().profile;
    const equippedFull = useItems.getState().items.filter((it) => it.equipped);
    const b1c = useCharacters.getState().characters['B1'];
    const { combatAttrs: attrs, derived: d, maxHp, maxEp } = playerCombatStats(p, equippedFull, b1c?.skills?.filter(x=>!isRoamSkill(x)), b1c?.traits?.filter(x=>!isRoamSkill(x)));
    const g = useGame.getState().player;
    const b1kit = [...(b1c?.skills ?? []), ...(b1c?.traits ?? []), ...equippedTitleAbilities(b1c)].filter(v=>!isRoamSkill(v)).filter(v=>!('molianGrant' in v && v.molianGrant) && !(scythe && 'id' in v && scythe.skillIds?.includes(String(v.id)))).filter(v=>!input || !blockedSkill({skills:input.skills,sealed:input.sealed??[]},{id:'id' in v?String(v.id):'',name:v.name??''}));
    return {
      ...(input && {miefaInput:input}),
      ...(scythe && {molianInput:scythe}),
      ...((alchemyState()?.doses?.['灵魂秘药']??0)>0 && {soulStrength:attrs.int+130}),
      side, name: p.name || '主角', attrs, trueBonus: sumRealAttrs(p.realAttrs), level: p.level, tier: p.tier || realmFromLevel(p.level),
      bioStrength: p.bioStrength || '', favor: undefined,
      patk: d.patk, pdef: d.pdef, matk: d.matk, mdef: d.mdef,
      maxHp, maxEp, initHp: effectiveResource(g.hp, g.maxHp, maxHp), initEp: effectiveResource(g.mp, g.maxMp, maxEp),
      // 被动 = 技能/天赋 + 装备&镶嵌宝石的高阶战斗属性(暴击/暴伤/破甲/减伤) + 宝石套装被动（后二者此前从不生效，是"宝石效果不生效"根因）+ 装备套装被动 + 幸运暴击
      ...smithKit(equippedFull), ...smithTags(b1kit), ...enchantKit(equippedFull), ...jewelKit(equippedFull),
      passive: withLuckCrit(mergePassive(mergePassive(aggregatePassives(b1kit), equipmentPassive(equippedFull)), setPassive(equippedFull)), attrs.luck),
      triggers: aggregateTriggers([...b1kit, ...equippedFull.filter(it => it.numeric?.mvu)]), ...specialKit(b1kit,equippedFull),
    };
  }
  const npc = useNpc.getState().npcs[id];
  const equippedFull = (npc?.items ?? []).filter((it) => it.equipped);
  const npcC = useCharacters.getState().characters[id];
  const level = lvFromRealm(npc?.realm);
  const { combatAttrs: attrs, derived: d, maxHp, maxEp } = npcCombatStats(npc, npcC?.skills, npcC?.traits);
  const input=getMiefaCombat(id);
  const npcKit = [...(npcC?.skills ?? []), ...(npcC?.traits ?? []), ...equippedTitleAbilities(npcC)].filter(v=>!input || !blockedSkill({skills:input.skills,sealed:input.sealed??[]},{id:'id' in v?String(v.id):'',name:v.name??''}));
  return {
    ...(input && {miefaInput:input}),
    side, name: npc?.name || id, attrs, trueBonus: sumRealAttrs(npc?.realAttrs), level, tier: normalizeTier(npc?.realm) || realmFromLevel(level),
    bioStrength: npc?.bioStrength || '', favor: npc?.favor,
    patk: d.patk, pdef: d.pdef, matk: d.matk, mdef: d.mdef,
    maxHp, maxEp,
    initHp: effectiveResource(npc?.hp, npc?.maxHp, maxHp), initEp: effectiveResource(npc?.mp, npc?.maxMp, maxEp),
    ...smithKit(equippedFull), ...smithTags([...npcKit,{name:npc?.profession}]),
    passive: withLuckCrit(mergePassive(mergePassive(aggregatePassives(npcKit), equipmentPassive(equippedFull as any)), setPassive(equippedFull as any)), attrs.luck),
    triggers: aggregateTriggers([...npcKit, ...equippedFull.filter(it => it.numeric?.mvu)]), ...specialKit(npcKit,equippedFull),
  };
}

/* 是否由玩家手动操控：主角 B1 永远是；玩家方队友仅在开启「手动控制队友」时 */
export function playerControlled(id: string, side: Side, manualAlly: boolean): boolean {
  return id === 'B1' || id.startsWith('MP_') || (side === 'player' && manualAlly);   // MP_*=联机来宾的战斗角色，由对应来宾远程出手（房主等待）
}

/* 联机：来宾(MP_*)战斗角色的可用道具——房主据此结算其用道具（来宾真实背包扣减在来宾本地做）。 */
const mpCombatItems: Record<string, any[]> = {};
export function setMpCombatItems(id: string, items: any[]) { mpCombatItems[id] = Array.isArray(items) ? items : []; }
export function clearMpCombatItems() { for (const k of Object.keys(mpCombatItems)) delete mpCombatItems[k]; }

/* 先攻：敏捷×词缀倍率 + 智力×0.3 + 随机(0~3)，降序排（对应凡人 speed+0.3神识）。
   agiMult=战场词缀（瘴泽拖慢、狂风助势）对敏捷贡献的倍率；rand 可传种子随机（assembleBattle 按 battleId+id 播种 → 同局可复现），缺省 Math.random。 */
export function rollInitiative(b: CombatStatBlock, agiMult = 1, rand: () => number = Math.random): number {
  return b.attrs.agi * agiMult + b.attrs.int * 0.3 + rand() * 3;
}

/* 由统计块装配整场战斗运行态 */
export function assembleBattle(
  blocks: Record<string, CombatStatBlock>,
  ctx: { reason: string; location: string; endConditions: string[]; battlefieldAffixes?: BattlefieldAffix[]; rules?: 'duel-v2'; training?: boolean },
  manualAlly = false,
): BattleState {
  if (ctx.rules) blocks = Object.fromEntries(Object.entries(blocks).map(([id, block]) => [id, { ...block, duel: true }]));
  // 职业只带结算必需字段，来宾不接收角色课业、日志、试炼和背包。
  if (Object.values(blocks).some(b=>b.miefaInput||b.molianInput)) blocks={...blocks};
  const ids = Object.keys(blocks);
  const participants: Record<string, Combatant> = {};
  if((blocks.B1?.enchantKit||blocks.B1?.jewelKit) && (ids.some(id=>id.startsWith('MP_')) || ['connecting','connected'].includes(useMp.getState().status))){
    blocks={...blocks,B1:{...blocks.B1}};
    delete blocks.B1.enchantKit;
    delete blocks.B1.jewelKit;
  }
  const agiInitMult = bfNum(ctx.battlefieldAffixes, 'agiInitMult');   // 战场词缀：先攻敏捷贡献倍率
  const battleId = `battle_${Date.now()}`;
  const hasMiefa=ids.some(id=>!!blocks[id].miefaInput);
  const hasMolian=!!blocks.B1?.molianInput;
  const molianPursuit=blocks.B1?.molianInput?.pursuit;
  for (const id of ids) {
    const b = blocks[id];
    if (b.miefaInput||b.molianInput) {
      blocks[id]={...b};
      delete blocks[id].miefaInput;
      delete blocks[id].molianInput;
    }
    if(hasMolian && id!=='B1'){
      const ch=useCharacters.getState().characters[id];
      const tags=molianTags([...(ch?.skills??[]),...(ch?.traits??[])]);
      if(tags.length)blocks[id]={...blocks[id],molianTags:[...new Set([...(b.molianTags??[]),...tags])]};
    }
    participants[id] = {
      id, side: b.side, initiative: rollInitiative(b, agiInitMult, seeded(`${battleId}|init|${id}`)),   // 先攻种子化：同局同 id 可复现
      curHp: b.initHp ?? b.maxHp, curEp: b.initEp ?? b.maxEp, curShield: 0, maxShield: 0,
      ...(!b.isTransient && !id.startsWith('MP_') ? smithStart(b,id) : {}),
      ...(id==='B1'&&b.side==='player'&&!b.isTransient ? {...enchantStart(b),...jewelStart(b)} : {}),
      status: [], cooldowns: {},
      ...(ctx.rules ? {poise: 100, maxPoise: 100} : {}),
      ...(id==='B1' && !b.isTransient && !b.miefaInput && b.molianInput?.eligible && b.molianInput.nodes.includes('A0') &&
        {molian:makeMolianFight(ctx.training?borrowMolianTrial(b.molianInput):b.molianInput,battleId,id)}),
      ...(b.miefaInput && !id.startsWith('MP_') && !b.isTransient && b.miefaInput.charId===id &&
        {miefa:makeMiefaFight(b.miefaInput,battleId,b.maxEp)}),
    };
  }
  const pursuit=blocks.B1 && !ctx.training ? participants.B1?.molian : undefined;
  if(pursuit) {
    const trail=molianPursuit;
    if(trail && pursuit.s.route==='hunt' && pursuit.s.stage>=9 && blocks[trail.id]?.name===trail.name &&
      participants[trail.id]?.side==='enemy' && !blocks[trail.id].isTransient && !trail.id.startsWith('MP_') &&
      !blocks[trail.id].molianTags?.some(t=>t==='幻象'||t==='替身')) {
      pursuit.seen.push(trail.id);
      pursuit.report.usedPursuit=true;
      pursuit.report.marks.push('猎迹回溯·重逢');
    }
  }
  for (const id of ids) {
    if (hasMiefa && !participants[id].miefa) {
      const first=useCharacters.getState().characters[id]?.skills?.find(skill=>!skill.skillType?.includes('被动'));
      if(first)blocks[id]={...blocks[id], miefaLootSkill:first.name};
    }
    const b=blocks[id],m=participants[id].miefa;
    if(!m || !b)continue;
    const learned=new Map<string,number>();
    for(const skill of useCharacters.getState().characters[id]?.skills??[]){
      if(!/技法|[刀剑枪拳棍弓]术|宗师|专精/.test(skill.name+(skill.skillType||'')))continue;
      if(/刀术.*(大师|宗师|神级|极限)/.test(skill.name+skill.level))m.s.traits['高阶刀术']=1;
      const key=skill.name.split(/[·（(]/)[0];
      learned.set(key,Math.max(learned.get(key)??0,Number(skill.level?.match(/\d+/)?.[0])||0));
    }
    m.s.traits['共鸣']=Math.min(15,Math.floor([...learned.values()].reduce((a,n)=>a+n,0)/10));
    if(has(m,'技法共鸣·急速'))participants[id].initiative*=1+m.s.traits['共鸣']/100;
  }
  const order = [...ids].sort((a, c) => participants[c].initiative - participants[a].initiative);
  const playerTeam = ids.filter((id) => blocks[id].side === 'player');
  const enemyTeam = ids.filter((id) => blocks[id].side === 'enemy');
  // BOSS 多阶段·保守自动判定：敌方单体 && 非 transient（raid/联机各有自己的机制）&& 未显式配置
  // && 血池 ≥ 我方全队总和×1.5（这种局面本来就是"BOSS 战"体验）→ 默认两阶段（70% 气势暴涨 / 35% 狂暴）
  if (enemyTeam.length === 1 && playerTeam.length >= 1) {
    const eb = blocks[enemyTeam[0]];
    const teamHp = playerTeam.reduce((s, id) => s + Math.max(0, blocks[id].maxHp), 0);
    if (eb && !eb.isTransient && !eb.bossPhases && teamHp > 0 && eb.maxHp >= teamHp * 1.5) {
      eb.bossPhases = [
        { hpPct: 0.7, announce: `${eb.name} 眼神骤变，气势暴涨——战斗才刚刚开始！`, strength: 3 },
        { hpPct: 0.35, announce: `${eb.name} 彻底狂暴了！`, cleanse: true, strength: 5, shieldPct: 0.08 },
      ];
    }
  }
  if (ctx.rules) for (const id of ids) {
    if (blocks[id].bossPhases?.length) participants[id].maxPoise = participants[id].poise = 130;
  }
  const first = order[0];
  const firstSide = first ? participants[first].side : 'player';
  const alchemy=blocks.B1?.side==='player'&&!blocks.B1.isTransient&&!ids.some(id=>id.startsWith('MP_'))?alchemyFight():undefined;
  const mechanic=!ids.some(id=>id.startsWith('MP_'))&&!['connecting','connected'].includes(useMp.getState().status)
    ?prepareMechanic(blocks):undefined;
  const seal=prepareSeal(blocks);
  const roam=!participants.B1?.miefa&&!participants.B1?.molian?prepareRoam(blocks,ctx.training):undefined;
  return {
    ...(seal?{seal}:{}),
    ...(roam?{roam}:{}),
    ...(alchemy?{alchemy}:{}),
    ...(mechanic?{mechanic}:{}),
    active: true, battleId, ...(ctx.rules ? {rules: ctx.rules, training: ctx.training} : ctx.training ? {training:true}:{}),
    stage: playerControlled(first, firstSide, manualAlly) ? 'awaiting_player' : 'awaiting_npc',
    round: 1, turn: 0, order, participants, initialState: blocks,
    context: { reason: ctx.reason, location: ctx.location, playerTeam, enemyTeam, endConditions: ctx.endConditions },
    log: [], transientEntities: {}, activeArrays: [],
    battlefieldAffixes: ctx.battlefieldAffixes?.length ? ctx.battlefieldAffixes : undefined,
    endReason: null, victor: null,
  };
}

/* ── 出手攻击通道推断（决定用物攻档还是法攻档） ── */
export function isMagicSkill(skill?: Skill): boolean {
  if (!skill) return false;
  const spec = skill.numeric?.combat;
  if (skill.numeric?.mvu && spec && typeof spec === 'object' && 'channel' in spec && spec.channel) return spec.channel === 'magic';
  const t = `${skill.skillType ?? ''}${skill.damage ?? ''}${skill.effect ?? ''}${skill.name ?? ''}`;
  return /法术|术法|灵能|精神|意念|咒|魔|元素|能量|智力/.test(t);
}
function skillEpCost(skill?: Skill): number {
  if (!skill) return 0;
  const m = /(\d+)/.exec(String(skill.cost ?? ''));
  if (m) return Math.max(0, Number(m[1]));
  for (const tier of Object.keys(SKILL_EP_BY_TIER)) if ((skill.level ?? '').includes(tier)) return SKILL_EP_BY_TIER[tier];
  return 8;
}

/* 技能最终 EP 消耗——引擎结算/敌人AI/面板显示的**单一来源**：
   authored(标签规格 cost > cost 文本数字 > 品级平数值兜底) 与「品级×maxEp 百分比」取大。 */
export function effectiveSkillCost(skill: Skill | undefined, maxEp: number, block?: CombatStatBlock): number {
  if (!skill) return 0;
  if(block?.duel){
    const special=specialCosts(skill,block);
    if(special)return special.ep;
  }
  const sp = parseCombatSpec(skill as any);
  const authored = sp.cost && sp.cost > 0 ? sp.cost : skillEpCost(skill);
  if (block?.duel) return duelCost(skill, block, authored);
  return Math.max(authored, Math.round(Math.max(0, maxEp) * skillEpPct(skill)));
}

function parseCooldownRounds(skill?: Skill): number {
  const m = /(\d+)/.exec(skill?.cooldown ?? '');
  return m ? Math.max(0, Math.min(9, Number(m[1]))) : 0;
}

export function actionCooldown(s: Skill, b: CombatStatBlock) {
  if(b.duel){
    const special=specialCosts(s,b);
    if(special)return special.cd>0 ? special.cd+1 : 0;
  }
  const cd = parseCooldownRounds(s), reduce = b.passive?.cdr ?? 0;
  if (b.duel) return duelCooldown(s, cd, reduce);
  const rounds = Math.max(0, cd - reduce);
  // 设置当轮结束即减一，MVU 明确写出的冷却应当完整跳过 N 轮。
  return s.numeric?.mvu && rounds ? rounds + 1 : rounds;
}

/* 蓄力大招识别：技能文本含蓄力类关键词 → 需连续蓄力再释放 */
export function isChargeSkill(skill?: Skill): boolean {
  if (!skill) return false;
  const t = `${skill.name ?? ''}${skill.skillType ?? ''}${skill.effect ?? ''}${skill.desc ?? ''}${(skill.tags ?? []).join('')}`;
  // 聚能标签给下一次攻击加层，本身无需再等一轮。
  if (parseCombatSpec(skill).effects.some(e => e.tag === 'charge') && !/蓄力|蓄势|吟唱/.test(t)) return false;
  const own = t.replace(/(?:打断|中断|阻止|克制|停止|取消|免去|无需|不需|不必|免除|破坏|对抗)(?:敌方|对手|目标|敌人|对方|正在|的|自身|本次|技能|额外|进行|一次|当前){0,5}(?:蓄力|蓄势|充能|聚能|聚力|过载|引导|凝聚|积蓄|灌注|吟唱)/g, '');
  if (skill.numeric?.mvu) return /蓄力|蓄势|吟唱/.test(own);
  return /蓄力|蓄势|充能|聚能|聚力|过载|引导|凝聚|积蓄|灌注|吟唱/.test(own);
}
/* 蓄力回合数：奥义/极道级 2 回合，其余 1 回合 */
export function chargeTurns(skill?: Skill): number {
  const t = `${skill?.name ?? ''}${skill?.skillType ?? ''}${skill?.effect ?? ''}${skill?.level ?? ''}`;
  return /极道|奥义|大招|绝技|终极|毁灭|湮灭|本源|禁咒/.test(t) ? 2 : 1;
}

/* 领域/阵法识别：技能文本含领域类关键词（阵法归入领域，不单列） */
export function isDomainSkill(skill?: Skill): boolean {
  if (!skill) return false;
  if (skill.numeric?.mvu) return false;
  const t = `${skill.name ?? ''}${skill.skillType ?? ''}${skill.effect ?? ''}${skill.desc ?? ''}${(skill.tags ?? []).join('')}`;
  return /领域|结界|阵法|法阵|大阵|绝阵|场域|领地之|神域|封印之地|囚笼|阵图/.test(t);
}
/* 由技能推断领域档案（profile / 作用对象 / 每回合量 / 时限） */
function inferDomainSpec(skill: Skill, ownerMatk: number): Omit<DomainState, 'id' | 'ownerId' | 'ownerName' | 'side'> {
  const t = `${skill.name ?? ''}${skill.skillType ?? ''}${skill.effect ?? ''}${skill.desc ?? ''}${(skill.tags ?? []).join('')}`;
  const roundsLeft = /极道|奥义|无上|本源|大/.test(`${skill.name ?? ''}${skill.level ?? ''}`) ? 4 : 3;
  const name = skill.name || '领域';
  if (/治愈|生机|回春|治疗|疗愈|愈合|生命/.test(t)) return { name, emoji: '💚', profile: 'heal', affects: 'ally', amountPerRound: Math.max(1, Math.round(ownerMatk * 0.2)), roundsLeft, effectDesc: '我方每回合回血' };
  if (/守护|庇护|护持|护盾|金钟|铁壁|护罩/.test(t)) return { name, emoji: '🛡️', profile: 'shield', affects: 'ally', amountPerRound: Math.max(1, Math.round(ownerMatk * 0.5)), roundsLeft, effectDesc: '我方每回合获护盾' };
  if (/增幅|战意|狂暴|强化|加持|鼓舞|激励/.test(t)) return { name, emoji: '⚔️', profile: 'buff', affects: 'ally', amountPerRound: 0.25, roundsLeft, effectDesc: '我方攻击提升' };
  if (/禁锢|束缚|减速|凝滞|迟滞|囚|封印|镇压|压制|衰弱/.test(t)) return { name, emoji: '🕸️', profile: 'debuff', affects: 'enemy', amountPerRound: 0.25, roundsLeft, effectDesc: '敌方攻击下降' };
  return { name, emoji: '🌀', profile: 'damage', affects: 'enemy', amountPerRound: Math.max(1, Math.round(ownerMatk * 0.22)), roundsLeft, effectDesc: '敌方每回合受伤' };
}

// 联机战斗由房主结算，本机形态不参与房间、讨伐或断线后残留的联机战局。
export function localPowerBattle(state: BattleState): boolean {
  const { status } = useMp.getState();
  return status !== 'connecting' && status !== 'connected' && !state.raid && !state.training &&
    state.participants.B1?.side === 'player' && !!state.initialState.B1 && !Object.keys(state.participants).some(id => id.startsWith('MP_'));
}

// 战斗中的血蓝独立于故事面板。形态系统只读写这份临时值，结算成功后再同步到新战况。
export function combatVitals(state: BattleState) {
  const actor = state.participants.B1, block = state.initialState.B1;
  return { hp: actor.curHp, maxHp: block.maxHp, mp: actor.curEp, maxMp: block.maxEp };
}
export function syncCombatVitals(next: BattleState, vitals: ReturnType<typeof combatVitals>) {
  const actor = next.participants.B1;
  if (!Number.isFinite(vitals.hp) || !Number.isFinite(vitals.mp)) throw Error('形态血蓝消耗无效。');
  // 形态只能扣除血蓝。活着时至少留 1 点生命，已经阵亡不能因自动检测复活。
  const curHp = Math.min(actor.curHp, Math.max(1, vitals.hp));
  const curEp = Math.min(actor.curEp, Math.max(0, vitals.mp));
  if (curHp !== actor.curHp || curEp !== actor.curEp) {
    next.participants = { ...next.participants, B1: { ...actor, curHp, curEp } };
  }
}
export function combatPower(state: BattleState) {
  return localPowerBattle(state) ? powerCombat(combatVitals(state)) : undefined;
}
type BattlePower = ReturnType<typeof combatPower>;

/** 纯生活技能不进战斗菜单。独立模式的特殊技和待适配条目都有独立的目标及支付提示。 */
export function hasCombatAction(skill: Skill, duel = true): boolean {
  if (skill.numeric?.mvu && !skill.duelRules) {
    return skill.numeric.activeProfile !== 'passive' && (parseCombatSpec(skill).effects.length > 0 || (duel && !!specialTarget(skill)));
  }
  return !skill.numeric?.activeProfile || /领域|阵法/.test(skill.skillType ?? '') ||
    (duel && !!specialTarget(skill)) || parseCombatSpec(skill).effects.length > 0;
}

// 预估、实战和自动出招共用只读校验。所有门槛都通过后才允许扣任意一种资源。
export function combatSkillPayment(actor: Combatant, block: CombatStatBlock, skill: Skill, power: BattlePower) {
  const cost = effectiveSkillCost(skill, block.maxEp, block);
  const charge = !(block.duel && specialTarget(skill)) && isChargeSkill(skill);
  const ep = charge ? Math.max(1, Math.round(cost * 0.5)) : cost;
  const b1 = actor.id === 'B1';
  const gate = b1 && skill.numeric?.resGate;
  const costBar = b1 && skill.numeric?.resCost;
  const bars = useResource.getState().resources;
  const threshold = gate && gate.amount > 0 ? bars.find(r => r.id === gate.id) : undefined;
  const bar = costBar && costBar.amount > 0 ? bars.find(r => r.id === costBar.id) : undefined;
  const amount = (bar && costBar) ? costBar.amount : 0;
  let reason = '';
  const nonCombat = !hasCombatAction(skill, !!block.duel);
  if (nonCombat) reason = '没有可施展的战斗效果';
  else if (blockedSkill(actor.miefa,skill)) reason = '此技能已封存或由灭法战斗栏控制';
  else if (blockedMolianSkill(actor.molian,skill)) reason = '请使用魔镰战斗栏';
  else if (b1 && isRoamSkill(skill)) reason = '请使用漫游猎人战斗栏';
  else if (rooted(actor) && /位移|瞬移|闪现|突进/.test(skill.name+(skill.skillType??''))) reason = '定身中';
  else if (b1 && power?.locked(skill.id)) reason = '未开启专属形态';
  else if (isSilenced(actor)) reason = '被沉默';
  else if (actor.cooldowns[skill.id] > 0) reason = `尚在冷却（剩 ${actor.cooldowns[skill.id]} 回合）`;
  else if (actor.curEp < ep) reason = `法力不足（需 ${ep} EP）`;
  else if (gate && threshold && threshold.cur < gate.amount) reason = `${threshold.name}未达门槛（需 ≥${gate.amount}）`;
  else if (bar && bar.cur < amount) reason = `${bar.name}不足（需 ${amount}）`;
  return { reason, ep, bar, amount, nonCombat };
}

/* 把参战者身上的状态修正汇总成有效攻防 + 是否被控制。每次行动只读一次形态，避免扣费影响本次出招。 */
function combatStats(c: Combatant, b: CombatStatBlock, power: BattlePower): { patk: number; matk: number; pdef: number; mdef: number; cannotAct: boolean } {
  let atkMult = 1, defMult = 1, cannotAct = false;
  for (const s of c.status) {
    const m = s.combat; if (!m) continue;
    atkMult += m.atkMult ?? 0;
    defMult += m.defMult ?? 0;
    if (m.cannotAct) cannotAct = true;
  }
  atkMult = Math.max(0.1, atkMult); defMult = Math.max(0.1, defMult);
  if (power && c.id === 'B1' && c.side === 'player') {
    atkMult *= 1 + power.attackPct / 100;
    defMult *= 1 + power.defensePct / 100;
  }
  return {
    patk: Math.max(0, Math.round(b.patk * atkMult)), matk: Math.max(0, Math.round(b.matk * atkMult)),
    pdef: Math.max(0, Math.round(b.pdef * defMult)), mdef: Math.max(0, Math.round(b.mdef * defMult)),
    cannotAct,
  };
}

/* ── STS 原语读取（力量/敏捷/荆棘层数 + 易伤/虚弱/沉默标志） ── */
function effStr(c: Combatant): number { let n = 0; for (const s of c.status) { const v = s.combat?.strengthStacks; if (v) n += v; } return n; }
function effDex(c: Combatant): number { let n = 0; for (const s of c.status) { const v = s.combat?.dexterityStacks; if (v) n += v; } return n; }
function effThorns(c: Combatant): number { let n = 0; for (const s of c.status) { const v = s.combat?.thorns; if (v) n += v; } return n; }
function hasVuln(c: Combatant): boolean { return c.status.some((s) => !!s.combat?.vulnerable); }
function hasWeak(c: Combatant): boolean { return c.status.some((s) => !!s.combat?.weak); }
function isSilenced(c: Combatant): boolean { return c.status.some((s) => !!s.combat?.silenced); }

/* 不死/锁血保命标志（汇总当前生效的状态） */
function statusFlags(c: Combatant): { undying: boolean; hpLock: boolean } {
  let undying = false, hpLock = false;
  for (const s of c.status) { const m = s.combat; if (!m) continue; if (m.undying) undying = true; if (m.hpLock) hpLock = true; }
  return { undying, hpLock };
}
// 护盾结算后的临时减伤，另乘于常驻被动。斩杀与腐败引爆沿用原先的强制扣血。
function reducedDamage(c: Combatant, amount: number): number {
  const reduction = c.status.reduce((n, s) => n + (s.combat?.damageReduction ?? 0), 0);
  if (reduction <= 0 || amount <= 0) return amount;
  return Math.max(1, Math.round(amount * (1 - Math.min(.9, reduction))));
}

/* 对参战者扣 HP 或讨伐护甲，遵守锁血(完全不掉)/不死(保底1)。返回实扣值 + 说明文案 */
function damageHp(state:BattleState,c: Combatant, dmg: number, sourceId?:string, execution=false,direct=false,reduceHit?:(hp:number)=>number): { lost: number; note: string } {
  let division='';
  if (!execution) dmg = reducedDamage(c, dmg);
  if (!execution && dmg>0 && state.alchemy?.guard===c.id && !statusFlags(c).hpLock && !c.ruleMarks?.some(r=>r.kind==='lock')) {
    const share=Math.floor(dmg*.3);
    dmg-=share;delete state.alchemy.guard;
    division='（凛冬牛头人分担 '+share+' 点）';
    state.alchemy.notes.push('凛冬牛头人分担 '+share+' 点伤害');
  }
  if(state.rules && c.raidArmorDamage===undefined) {
    const hit=specialDamage(state,c,dmg,sourceId,execution,direct,reduceHit);
    return division?{...hit,note:division+hit.note}:hit;
  }
  if (dmg <= 0) return { lost: 0, note: '' };
  const f = statusFlags(c);
  if (f.hpLock) return { lost: 0, note: '（锁血·伤害被冻结）' };
  // 结算时就阻止扣血，避免先触发击杀/胜利、下轮才试图回填 HP。
  if (c.raidArmorDamage !== undefined) {
    c.raidArmorDamage += dmg;
    return { lost: dmg, note: '（护甲承受）' };
  }
  if(reduceHit)dmg=reduceHit(dmg);
  let newHp = c.curHp - dmg, note = '';
  if (f.undying && newHp < 1) { newHp = 1; note = '（不死·残血不灭）'; }
  else if(newHp<1 && direct && !execution && smithCanWard(c)){
    smithWard(c,1-newHp,state.initialState[c.id].maxHp);
    newHp=1;note='（余烬·免死）';
  }
  newHp = Math.max(0, newHp);
  const lost = c.curHp - newHp;
  c.curHp = newHp;
  return { lost, note:division+note };
}

// 保护只改道一次。命中时复核保护者，防止离场、倒下或相互保护时转错目标。
export function hitRecipient(state: BattleState, target: string, attacker: string, guard = state.participants[target]?.guardedBy) {
  if (!guard || guard === target || guard === attacker) return target;
  const p = state.participants[guard];
  const block = state.initialState[guard];
  return p && !p.left && p.curHp > 0 && block && block.side === state.initialState[target]?.side ? guard : target;
}

function shieldedHit(state: BattleState, target: Combatant, amount: number, source: string, pierce: boolean, priorShield = 0, direct = false,reduceHit?:(hp:number)=>number) {
  // 已过期的盾只参与点名，不与新一轮领域盾相加，也不会在点名后留给下一次攻击。
  const available = Math.max(target.curShield || 0, priorShield);
  const absorbed = pierce ? 0 : Math.min(available, amount);
  if (absorbed > 0) target.curShield = Math.min(target.curShield || 0, available - absorbed);
  return { absorbed, ...damageHp(state, target, amount - absorbed, source, false, direct,reduceHit) };
}

/** 仅在副本本轮快照内处理。保留点名固定基础伤害，不附加普攻的暴击或额外触发。 */
export function applyRaidStrike(state: BattleState, baseDamage: number) {
  const mark = state.raid?.progress.marked;
  if (!mark || state.round <= mark.round) return;
  const original = state.participants[mark.id];
  if (!original || original.left || original.curHp <= 0) return;
  const id = hitRecipient(state, mark.id, 'BOSS', mark.cover?.[mark.id]?.guardedBy);
  const recipient = state.participants[id];
  const prior = mark.cover?.[id];
  const defending = prior?.defending || recipient.defending;
  const multiplier = 1 + (state.initialState[id]?.passive?.dmgTakenPct ?? 0);
  const damage = Math.max(1, Math.round(baseDamage * multiplier * (defending ? DEFEND_MITIGATION : 1)));
  const hit = shieldedHit(state, recipient, damage, 'BOSS', false, prior?.curShield);
  const total = hit.absorbed + hit.lost;
  addStat(state.participants.BOSS, 'dealt', total);
  addStat(recipient, 'taken', total);
  noteMaxHit(state, 'BOSS', id, total, '点名重击');
  return { id, defending, ...hit };
}

interface SkillStatusTpl { name: string; emoji: string; tone: 'buff' | 'debuff'; effect: string; rounds?: number; mod: CombatStatusMod; toEnemy: boolean }

/* 施加一条战斗状态（同名刷新）。source 用于嘲讽等需要回溯施法者的标签。 */
function applyCombatStatus(target: Combatant, tpl: SkillStatusTpl, round: number, source?: string) {
  const eff: StatusEffect = {
    id: `cs_${tpl.name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: tpl.name, emoji: tpl.emoji, tone: tpl.tone, type: tpl.tone === 'buff' ? '增益' : '减益',
    effect: tpl.effect, startTurn: round, durationTurns: tpl.rounds, addedAt: Date.now(), combat: tpl.mod, source,
  };
  target.status = [...target.status.filter((s) => s.name !== tpl.name), eff];
}

/* 标签 → 状态模板（仅增益/减益/控制类标签；伤害/护盾/治疗等直接结算，不走这里） */
function buildStatusTpl(tag: CombatTag, e: CombatEffect, atkTier: number, duel=false, mvuMaxHp?: number): SkillStatusTpl | null {
  const reg = TAG_REGISTRY[tag];
  const stacks = Math.max(1, e.stacks ?? 1);
  const rounds = e.turns;   // 可为 undefined
  switch (tag) {
    case 'strength': return { name: '力量', emoji: reg.emoji, tone: 'buff', effect: `造成伤害 +${stacks * 10}%`, rounds: rounds ?? 99, mod: { strengthStacks: stacks }, toEnemy: false };
    case 'dexterity': return { name: '敏捷', emoji: reg.emoji, tone: 'buff', effect: `格挡 +${stacks * 10}%`, rounds: rounds ?? 99, mod: { dexterityStacks: stacks }, toEnemy: false };
    case 'thorns': { const th = stacks * Math.max(1, Math.round(atkTier * 0.04)); return { name: '荆棘', emoji: reg.emoji, tone: 'buff', effect: `反弹 ${th} 点伤害`, rounds: rounds ?? 99, mod: { thorns: th }, toEnemy: false }; }   // 层数×攻击力档4%折成定值（平数值在高阶 HP 池前形同装饰）
    case 'regen': {
      const amount = mvuMaxHp !== undefined && (e.rate || e.mult || e.flat)
        ? healAmount(e, atkTier, mvuMaxHp) * stacks : Math.max(1, Math.round(stacks * atkTier * .05));
      return { name: '再生', emoji: reg.emoji, tone: 'buff', effect: '每回合回复 ' + amount + ' 点生命', rounds: rounds ?? 3, mod: { hotPerRound: amount }, toEnemy: false };
    }
    case 'vulnerable': return { name: '易伤', emoji: reg.emoji, tone: 'debuff', effect: '受到伤害 ×1.5', rounds: rounds ?? stacks, mod: { vulnerable: true }, toEnemy: true };
    case 'weak': return { name: '虚弱', emoji: reg.emoji, tone: 'debuff', effect: '造成伤害 ×0.75', rounds: rounds ?? stacks, mod: { weak: true }, toEnemy: true };
    case 'sunder': return { name: '碎甲', emoji: reg.emoji, tone: 'debuff', effect: `防御 −${stacks * 10}%`, rounds: rounds ?? 2, mod: { defMult: -0.1 * stacks }, toEnemy: true };
    case 'poison': { const pu = Math.max(1, Math.round(atkTier * 0.03)); return { name: '中毒', emoji: reg.emoji, tone: 'debuff', effect: `每回合掉血=层数×${pu}（${stacks} 层·每回合层数−1）`, rounds: undefined, mod: { poisonStacks: stacks, poisonUnit: pu }, toEnemy: true }; }   // 毒性单位锚定施毒者攻击档
    case 'burn': {
      // 旧战斗保留按攻击档兜底。独立演练中的明确固定伤害按原数值执行。
      const baseline=Math.round(atkTier*.12);
      const bd=duel?Math.max(1,e.flat??baseline)*stacks:Math.max(1,e.flat??0,baseline);
      return { name: '燃烧', emoji: reg.emoji, tone: 'debuff', effect: `每回合损失 ${bd} 点生命`, rounds: rounds ?? 3, mod: { dotPerRound: bd }, toEnemy: true }; }   // flat 缺省/过小时按攻击档12%兜底
    case 'stun': return { name: '眩晕', emoji: reg.emoji, tone: 'debuff', effect: '无法行动', rounds: rounds ?? 1, mod: { cannotAct: true }, toEnemy: true };
    case 'silence': return { name: '沉默', emoji: reg.emoji, tone: 'debuff', effect: '无法使用技能', rounds: rounds ?? 1, mod: { silenced: true }, toEnemy: true };
    case 'taunt': return { name: '嘲讽', emoji: reg.emoji, tone: 'debuff', effect: '被迫优先攻击施法者', rounds: rounds ?? 2, mod: { taunt: true }, toEnemy: true };
    default: return extraTemplate(e,atkTier);
  }
}

/* ── BOSS 多阶段（通用·叙事强敌）：HP 首次跌破阈值 → 转阶段（文案+清减益/力量层/护盾/回血，全部复用现有机制）。
   调用点：dealDamage 命中后 + tickRoundStart DoT 后（触发追加压线的延迟到下次检查，phasesFired 保证不重不漏）。
   返回日志行（首行带【阶段】标记 → battleRecord KEY_RE 抓进战报「关键」段，润色 AI 据此写高潮）。 */
function fireBossPhases(state: BattleState, id: string): string[] {
  const c = state.participants[id]; const b = state.initialState[id];
  if (!c || !b?.bossPhases?.length || c.curHp <= 0 || c.left) return [];
  const lines: string[] = [];
  const fired = new Set(c.phasesFired ?? []);
  const ratio = c.curHp / Math.max(1, b.maxHp);
  for (const ph of b.bossPhases) {
    if (fired.has(ph.hpPct) || ratio > ph.hpPct) continue;
    fired.add(ph.hpPct);
    lines.push(`⚔️【阶段】${ph.announce}`);
    if (ph.cleanse) {
      const n = removeStatuses(state,c,id,true) + clearMarks(c,true);
      if (n > 0) lines.push(`${b.name} 挣脱了减益（${n} 个）。`);
    }
    if (ph.strength) applyCombatStatus(c, { name: '力量', emoji: '💪', tone: 'buff', effect: `造成伤害 +${ph.strength * 10}%`, rounds: 99, mod: { strengthStacks: ph.strength }, toEnemy: false }, state.round);
    if (ph.shieldPct) { if (state.rules) c.shieldThrough = state.round + 1; const amt = Math.max(1, Math.round(b.maxHp * ph.shieldPct)); c.curShield += amt; c.maxShield = Math.max(c.maxShield, c.curShield); lines.push(`${b.name} 凝起 ${amt} 点护体屏障。`); }
    if (ph.healPct) { const before = c.curHp; recoverLife(state,c,Math.max(1,Math.round(b.maxHp*ph.healPct)),b.maxHp); if (c.curHp > before) lines.push(`${b.name} 回复 ${c.curHp - before} 点生命。`); }
  }
  c.phasesFired = [...fired];
  return lines;
}

/* 回合开始结算：持续伤害(燃烧/中毒)/持续治疗 + 状态过期 + 小回蓝（advanceTurn 进入新一轮时调用） */
export function tickRoundStart(state: BattleState): void {
  if(state.rules){state.specialEvents=[];state.statusEvents=[];}
  // 战场词缀（P1）：燃烧/中毒 DoT 与回蓝倍率（灼日助燃/雨幕压火/瘴泽助毒/灵潮回蓝…）
  const burning = bfNum(state.battlefieldAffixes, 'burnDotMult');
  const bfPoison = bfNum(state.battlefieldAffixes, 'poisonDotMult');
  const bfEp = bfNum(state.battlefieldAffixes, 'epRegenMult');
  for (const id of state.order) {
    const c = state.participants[id]; const b = state.initialState[id];
    if (!c || !b || c.left) continue;
    const bfBurn=burning*alchemyFireFactor(state,id,'火');
    let dot = 0, hot = 0;
    for (const s of c.status) { const mm = s.combat; if (!mm) continue; if (mm.dotPerRound) dot += Math.max(1, Math.round(mm.dotPerRound * (/燃烧|灼烧|点燃/.test(s.name || '') ? bfBurn : 1))); if (mm.hotPerRound) hot += mm.hotPerRound; if (mm.poisonStacks) dot += Math.max(1, Math.round(mm.poisonStacks * Math.max(1, mm.poisonUnit ?? 1) * bfPoison)); }   // 毒伤=层数×毒性单位（旧档无 unit 视为 1）×词缀
    if (c.curHp > 0 && dot > 0) {
      const sources=new Set(c.status.filter(s=>s.combat?.dotPerRound || s.combat?.poisonStacks).map(s=>s.source));
      const dotSource=sources.size===1?[...sources][0]:undefined;
      const { lost, note } = damageHp(state,c,dot,dotSource);
      addStat(c,'taken',lost);
      if(state.rules && dotSource && state.participants[dotSource])addStat(state.participants[dotSource],'dealt',lost);
      const ticking=c.status.filter(s=>s.combat?.dotPerRound || s.combat?.poisonStacks);
      const caption=ticking.map(s=>s.name+(s.combat?.poisonStacks?' '+s.combat.poisonStacks+' 层':'')).join('、');
      const key=ticking.length===1?ticking[0].combat?.tag:undefined;
      const story=key==='poison'?['毒意顺着血脉又走了一程，','一阵麻意掠过指尖，','喉间泛起苦味，']:
        key==='bleed'?['伤口又沁出血来，','动作牵动了旧伤，','衣襟上的血痕又深了些，']:
        key==='burn'?['余烬复燃，','火星沿着衣角蔓延，','灼痛从伤处传来，']:undefined;
      const narration=state.rules && lost && story ? story[state.round%story.length]+b.name+'损失了 '+lost+' 点生命。':undefined;
      if (lost > 0 || note) state.log.push({ id: newLogId(), round: state.round, type: 'system', actorId: id,
        text: b.name+' 受到持续效果 '+lost+' 点伤害'+note+(state.rules?'（'+caption+'）':'')+'。',narration,timestamp:Date.now() });
      for (const ln of fireBossPhases(state, id)) state.log.push({ id: newLogId(), round: state.round, type: 'system', actorId: id, text: ln, timestamp: Date.now() });   // DoT 压过阶段线也转阶段
    }
    if (c.curHp > 0 && hot > 0 && !roamPreventRegen(state,c)) {
      const before = c.curHp; recoverLife(state,c,hot,b.maxHp);
      if (c.curHp > before) state.log.push({ id: newLogId(), round: state.round, type: 'system', actorId: id, text: `${b.name} 持续回复 ${c.curHp - before} 点生命。`, timestamp: Date.now() });
    }
    if (c.curHp > 0) c.curEp = Math.min(b.maxEp, c.curEp + Math.max(3, Math.round((b.duel ? Math.min(b.maxEp, tierReference(b).ep) : b.maxEp) * EP_REGEN_RATE * bfEp)));   // 每回合小回蓝 ×词缀（灵潮/荒芜）
    // 中毒层数每回合 −1
    for (const s of c.status) { if (s.combat?.poisonStacks) { s.combat.poisonStacks -= 1; if(s.combat.tag==='poison')s.combat.stacks=s.combat.poisonStacks; } }
    // 过期：毒层耗尽即移除；其余按 durationTurns
    c.status = c.status.filter((s) => {
      if (s.combat?.poisonStacks != null && s.combat.poisonStacks <= 0) return false;
      if (s.combat?.actionTimed || (state.rules && (s.combat?.cannotAct || s.combat?.silenced || s.combat?.taunt))) return true;
      return s.durationTurns == null || (state.round - (s.startTurn ?? state.round)) < s.durationTurns;
    });
  }

  if(state.alchemy) {
    const log:string[]=[];
    tickAlchemy(state,alchemyTools(state,log,[]),log);
    for(const text of log)state.log.push({id:newLogId(),round:state.round,type:'system',actorId:'B1',text,timestamp:Date.now()});
  }

  // 领域/阵法每回合结算（主人倒下则消散）
  const domains = state.activeArrays ?? [];
  if (domains.length > 0) {
    const surviving: DomainState[] = [];
    for (const d of domains) {
      const owner = state.participants[d.ownerId];
      if (!owner || owner.left || owner.curHp <= 0) {
        state.log.push({ id: newLogId(), round: state.round, type: 'system', text: `领域「${d.name}」随 ${d.ownerName} 倒下而消散。`, timestamp: Date.now() });
        continue;
      }
      const targetSide: Side = d.affects === 'enemy' ? (d.side === 'player' ? 'enemy' : 'player') : d.side;
      const ids = state.order.filter((tid) => state.participants[tid]?.side === targetSide && !state.participants[tid]?.left && state.participants[tid]?.curHp > 0);
      let suppressed=0;
      for (const tid of ids) {
        const c = state.participants[tid]; const bl = state.initialState[tid];
        if (!c || !bl) continue;
        if(state.participants.B1?.miefa?.daomo){
          const text=daomoPulse(state,c,d);
          if(text){
            state.log.push({id:newLogId(),round:state.round,type:'system',text,timestamp:Date.now()});
            suppressed++;continue;
          }
        }
        if (d.profile === 'damage') damageHp(state,c,d.amountPerRound,d.ownerId);
        else if (d.profile === 'heal') recoverLife(state,c,d.amountPerRound,bl.maxHp);
        else if (d.profile === 'shield') { if (state.rules) c.shieldThrough = Math.max(state.round, c.shieldThrough ?? 0); c.curShield = Math.max(c.curShield, d.amountPerRound); c.maxShield = Math.max(c.maxShield, d.amountPerRound); }
        else if (d.profile === 'buff') applyCombatStatus(c, { name: '领域加持', emoji: '⚔️', tone: 'buff', effect: '攻击提升', rounds: 1, mod: { atkMult: d.amountPerRound }, toEnemy: false }, state.round);
        else if (d.profile === 'debuff') applyCombatStatus(c, { name: '领域压制', emoji: '🕸️', tone: 'debuff', effect: '攻击下降', rounds: 1, mod: { atkMult: -d.amountPerRound }, toEnemy: true }, state.round);
      }
      const verb = d.profile === 'damage' ? '灼烧' : d.profile === 'heal' ? '滋养' : d.profile === 'shield' ? '护持' : d.profile === 'buff' ? '加持' : '压制';
      if (ids.length > suppressed) state.log.push({ id: newLogId(), round: state.round, type: 'system', text: `领域「${d.name}」${verb}${d.affects === 'enemy' ? '敌方' : '我方'} ${ids.length-suppressed} 人${(d.profile === 'damage' || d.profile === 'heal') ? `（${d.amountPerRound} 点）` : ''}。`, timestamp: Date.now() });
      d.roundsLeft -= 1;
      if (d.roundsLeft > 0) surviving.push(d);
      else state.log.push({ id: newLogId(), round: state.round, type: 'system', text: `领域「${d.name}」力竭消散。`, timestamp: Date.now() });
    }
    state.activeArrays = surviving;
  }
  for(const e of state.statusEvents??[]){
    if(e.kind!=='healReduced')continue;
    const who=state.initialState[e.targetId].name;
    state.log.push({id:newLogId(),round:state.round,type:'system',actorId:e.targetId,
      text:who+'受【'+e.name+'】影响，少回复 '+e.hp+' HP。',narration:state.round%2? '药力才走到伤处，便被【'+e.name+'】消磨掉一截。'+who+'的脸色只好转了些许。':who+'的伤口刚刚合拢，又被残存的【'+e.name+'】撕开了一线。',timestamp:Date.now()});
  }
  for(const e of state.specialEvents??[]){
    state.log.push({id:newLogId(),round:state.round,type:'system',actorId:e.targetId,
      text:specialLog(state,e),narration:specialTickText(state,e),timestamp:Date.now()});
  }
}

/* 道具战斗效果：关键词推断（炸弹→伤害、毒瓶→DoT、丹药→回血、药剂→回蓝/增益、护身符→护盾、解毒丹→解控） */
export interface ItemEffect { kind: 'damage' | 'dot' | 'heal' | 'restoreEp' | 'shield' | 'buff' | 'cleanse' | 'none'; amount: number; aoe: boolean; toEnemy: boolean; name: string; grade: number }
export function inferItemEffect(item: any): ItemEffect {   // 导出：敌人 AI「濒死吃药」复用同一判定（单一来源）
  if(item?.seal||item?.sealHold||item?.mechanic||item?.mechPart)return {kind:'none',amount:0,aoe:false,toEnemy:false,name:item.name,grade:0};
  if(item?.alchemy){
    const kind=alchemyKind(item);
    return {kind,amount:0,aoe:false,toEnemy:kind==='damage',name:item.alchemy.id,grade:gradeToNum(item.gradeDesc)};
  }
  const t = `${item?.name ?? ''}${item?.subType ?? ''}${item?.effect ?? ''}${(item?.tags ?? []).join('')}`;
  const grade = Math.max(1, (item?.numeric?.grade as number) ?? gradeToNum(item?.gradeDesc));
  const base = grade * 50;
  const m = /(\d{2,6})/.exec(`${item?.effect ?? ''}`);     // 取效果里第一个≥2位数字作威能
  const num = m ? Number(m[1]) : 0;
  const amount = num > 0 ? num : base;
  const name = item?.name ?? '道具';
  const aoe = /范围|全体|群|溅射|波及|周围|所有/.test(t);
  const R = (r: Omit<ItemEffect, 'grade'>): ItemEffect => ({ ...r, grade });
  if (/炸弹|手雷|爆|燃烧弹|火焰弹|雷弹|轰|霰弹|爆裂/.test(t) && !/护|防/.test(t)) return R({ kind: 'damage', amount: Math.max(1, num || base * 2), aoe, toEnemy: true, name });
  if (/毒瓶|毒弹|剧毒|腐蚀|酸液/.test(t)) return R({ kind: 'dot', amount: Math.max(1, Math.round((num || base) * 0.4)), aoe, toEnemy: true, name });
  if (/解控|解除|净化|驱散|解毒|清醒|镇定|醒神|脱困/.test(t)) return R({ kind: 'cleanse', amount: 0, aoe, toEnemy: false, name });
  if (/(法力|蓝|EP|精力|能量|内力|真元)/.test(t) && /回复|恢复|补充|回/.test(t)) return R({ kind: 'restoreEp', amount, aoe, toEnemy: false, name });
  if (/护盾|护身|护体|护罩|金钟/.test(t)) return R({ kind: 'shield', amount, aoe, toEnemy: false, name });
  if (/增益|强化|狂暴|战意|力量药|提升|爆发药|附魔/.test(t) && !/伤害|攻击/.test(t)) return R({ kind: 'buff', amount: 0, aoe, toEnemy: false, name });
  if (/生命|血|HP|气血|治疗|疗|愈|回血/.test(t)) return R({ kind: 'heal', amount, aoe, toEnemy: false, name });
  if (/丹|药|灵药|消耗品|针剂|喷雾|果/.test(`${item?.category ?? ''}${t}`)) return R({ kind: 'heal', amount: base, aoe: false, toEnemy: false, name });
  return R({ kind: 'none', amount: 0, aoe: false, toEnemy: false, name });
}

export interface SettleOutcome {
  skipped?: boolean;         // 控制、蓄力失败或无效道具等未实际出手，不消耗形态回合
  state: BattleState;
  logLines: string[];        // 结算明细（攒进战斗日志，结束时压成 BATTLE_RECORD）
  actorName: string;
  defeated: string[];        // 本次出手被打到 HP≤0 的参战者 id
  consumedItem?: { id: string; qty: number };   // 本次用掉的道具（由调用方从背包扣除）
}

/* 结算一次出手（玩家或 NPC）。kind: attack/skill/item/defend/flee/charge/cancel。全确定性、必中。 */
type ActionOptions = {
  automatic?: boolean;
  state: BattleState;
  actorId: string;
  kind: CombatActionKind;
  targetIds: string[];
  skillId?: string;
  itemId?: string;
  actionText?: string;
  // 试算复用结算，禁用音效、自定义资源写入，按非暴击/全暴击分别估算。
  probe?: { skill?: Skill; critical: boolean; statusOnly?: boolean };
};

export function settleAction(opts: ActionOptions): SettleOutcome {
  const who=opts.state.participants[opts.actorId];
  let roamMove:RoamMove|undefined;
  if(opts.skillId?.startsWith(ROAM_CMD)){
    if(!opts.itemId && roamCurrent(opts.state))roamMove=roamMoveFor(opts.state,opts.actorId,opts.kind,opts.targetIds,opts.skillId,opts.automatic);
    if(!roamMove)return {state:structuredClone(opts.state),actorName:opts.state.initialState[opts.actorId]?.name??opts.actorId,
      logLines:['当前无法执行这条漫游指令，请重新选择。'],defeated:[],skipped:true};
  }
  if(isSealOrder(opts.itemId)){
    const reason=sealOrderIssue(opts.state,opts.actorId,opts.kind,opts.targetIds,opts.itemId!,opts.automatic);
    if(reason)return {state:structuredClone(opts.state),actorName:opts.state.initialState[opts.actorId]?.name??opts.actorId,
      logLines:[reason],defeated:[],skipped:true};
  }
  if(isMechOrder(opts.itemId)){
    const reason=mechOrderIssue(opts.state,opts.actorId,opts.kind,opts.targetIds,opts.itemId!,opts.automatic);
    if(reason)return {state:structuredClone(opts.state),actorName:opts.state.initialState[opts.actorId]?.name??opts.actorId,
      logLines:[reason],defeated:[],skipped:true};
  }
  const intent=who?.miefa?.daomo && opts.kind==='skill' && opts.skillId?.startsWith(MIEFA_PREFIX)
    ?checkDaomo(opts.state,who,opts.skillId.slice(MIEFA_PREFIX.length),opts.targetIds,opts.itemId,opts.automatic):undefined;
  const stale=who?.miefa?.daomo && !intent && opts.kind==='skill' && opts.skillId?.startsWith(MIEFA_PREFIX)
    && !miefaMoves(opts.state,who,opts.state.participants[opts.targetIds[0]]).some(v=>MIEFA_PREFIX+v.name===opts.skillId);
  if(intent?.reason||stale||who?.miefa?.daomo?.trapped && opts.kind==='flee' && who.miefa.daomo.trapped>who.miefa.steps)
    return {state:structuredClone(opts.state),actorName:opts.state.initialState[who.id].name,
      logLines:[intent?.reason|| (stale?'该招式已过期。':'独守尚须面对一轮追兵。')],defeated:[],skipped:true};
  const result=resolveAction(opts,intent?.move,roamMove);
  const actor=result.state.participants[opts.actorId];
  if(actor&&result.state.mechanic)finishMechAction(result.state,opts.state,actor,opts.itemId,!!result.skipped,result.logLines);
  if(actor)smithEndTurn(actor);
  if(actor?.enchant)enchantTurnEnd(actor,who?.enchant,result.logLines);
  if(actor&&result.state.roam)afterRoamAction(result.state,opts.state,actor,opts.kind,!!result.skipped,result.logLines);
  if(actor&&result.state.alchemy)afterAlchemyAction(result.state,opts.actorId,opts.kind,!!result.skipped,
    alchemyTools(result.state,result.logLines,result.defeated),result.logLines);
  if(actor?.miefa)endMiefa(result.state,actor,result.defeated,result.logLines);
  if(actor && result.state.participants.B1?.miefa?.daomo)finishDaomoAction(result.state,actor,result.logLines);
  if(actor && result.state.participants.B1?.molian)
    afterMolianAction(result.state,actor,opts.kind,result.logLines,!!result.skipped,result.defeated,
      (source,target,n,name,execute)=>molianImpact(result.state,source,target,n,name,!!execute,result.logLines,result.defeated));
  for(const e of result.state.statusEvents??[]){
    if(e.kind==='healReduced')result.logLines.push(result.state.initialState[e.targetId].name+'受【'+e.name+'】影响，少回复 '+e.hp+' HP。');
  }
  for(const e of result.state.specialEvents??[]){
    const line=specialLog(result.state,e);
    if(line)result.logLines.push(line);
  }
  return result;
}

// 派生伤害不会再走命中触发器，但照常结算护盾、生命锁、首领阶段和战报。
function molianImpact(b:BattleState,source:Combatant,target:Combatant,n:number,name:string,execute:boolean,log:string[],defeated:string[]){
  if(!Number.isFinite(n)||n<=0||target.curHp<=0||target.left)return 0;
  const amount=Math.max(1,Math.round(n));
  const hit=execute?{...damageHp(b,target,amount,source.id,true),absorbed:0}:shieldedHit(b,target,amount,source.id,false);
  log.push(name+' 对 '+b.initialState[target.id].name+' 造成 '+hit.lost+' 点伤害'+hit.note+(hit.absorbed?'，护盾吸收 '+hit.absorbed:'')+'。');
  addStat(source,'dealt',hit.lost+hit.absorbed);addStat(target,'taken',hit.lost+hit.absorbed);
  noteMaxHit(b,source.id,target.id,hit.lost+hit.absorbed,name);
  if(target.curHp<=0){if(!defeated.includes(target.id))defeated.push(target.id);}
  else log.push(...fireBossPhases(b,target.id));
  return hit.lost;
}

// 供雷替换该手技能效果，仍由真正的付费雷技支付 EP、消耗行动并进入冷却。
export function enchantFeedSkill(b:BattleState,a:Combatant,s?:Skill){
  if(!s?.id || !canFeed(b,a) || a.id.startsWith('MP_') || s.id.startsWith('@') ||
     isPassiveAbility(s)||isChargeSkill(s)||isDomainSkill(s)||specialTarget(s)||
     skillElement([s.name,s.skillType,s.damage,s.effect].join(' '))!=='雷')return false;
  const fee=combatSkillPayment(a,b.initialState[a.id],s,combatPower(b));
  return !fee.reason && fee.ep>0;
}

function alchemyFireFactor(state:BattleState,id:string,element:string|null) {
  return id==='B1' && element==='火' && state.alchemy?.fireResist ? .92 : 1;
}

// 炼金投掷物以无暴击普攻为锚点，命中仍统一处理领域、护盾、锁血、复活和首领阶段。
function alchemyTools(state:BattleState,log:string[],defeated:string[]) {
  const actor=state.participants.B1;
  const block=state.initialState.B1;
  return {
    heal:(amount:number)=>addStat(actor,'healed',amount),
    hit:(id:string,power:number,name:string)=>{
      const target=state.participants[id], base=state.initialState[id];
      if(!target||!base||!actor||!block)return;
      const powerState=combatPower(state);
      const attack=combatStats(actor,block,powerState).patk;
      const defense=combatStats(target,base,powerState).pdef;
      const result=damagePipeline({base:attack,atkTier:attack,defTier:defense,
        duelSource:state.rules?block:undefined, strengthStacks:effStr(actor),
        attackerWeak:hasWeak(actor),targetVulnerable:hasVuln(target),
        dmgDealtPct:block.passive?.dmgDealtPct,dmgTakenPct:base.passive?.dmgTakenPct,
        pierce:block.passive?.pierce,targetDefending:target.defending});
      molianImpact(state,actor,target,result.dmg*power,name,false,log,defeated);
    }
  };
}

// 机械只借用普通物攻与防御通道。不会施加武器命中效果或触发第二次反击。
function machineHit(b:BattleState,log:string[],defeated:string[]):MachineHit{
  return (id,scale,label,shell)=>{
    const owner=b.participants.B1, target=b.participants[id], block=b.initialState.B1, other=b.initialState[id];
    const power=combatPower(b), atk=combatStats(owner,block,power).patk;
    const damage=damagePipeline({base:atk,atkTier:atk,defTier:combatStats(target,other,power).pdef,
      duelSource:b.rules?block:undefined,targetDefending:target.defending,dmgTakenPct:other.passive?.dmgTakenPct});
    const raw=Math.round(damage.dmg*scale);
    if(!shell){molianImpact(b,owner,target,raw,label,false,log,defeated);return;}
    const cut=Math.min(target.curShield,raw);
    target.curShield-=cut;
    addStat(owner,'dealt',cut);addStat(target,'taken',cut);noteMaxHit(b,owner.id,id,cut,label);
    log.push(label+'扣除 '+other.name+' 外壳 '+cut+'，未伤本体。');
  };
}

function resolveAction(opts: ActionOptions,daomoMove?:import('./miefaCombatActions').MiefaMove,roamMove?:RoamMove): SettleOutcome {
  const state: BattleState = structuredClone(opts.probe ? { ...opts.state, log: [] } : opts.state);
  const duel = state.rules === 'duel-v2';
  if (duel || state.statusEvents || opts.probe?.skill?.numeric?.mvu) {
    state.specialEvents=[]; state.statusEvents=[];
    if(opts.probe)state.statusOdds=[]; else delete state.statusOdds;
  }
  const groupProcs=new Set<string>();
  const actor = state.participants[opts.actorId];
  const actorBlock = state.initialState[opts.actorId];
  const actorName = actorBlock?.name ?? opts.actorId;
  const logLines: string[] = [];
  const defeated: string[] = [];
  if (!actor || !actorBlock) return { state, logLines, actorName, defeated, skipped: true };
  if(state.mechanic)mechNextAction(state,actor,logLines);
  if(state.seal&&opts.actorId==='B1')beforeSealHand(state,logLines);
  let mechContacted=false;
  const power = combatPower(state);
  const effCombatStats = (c: Combatant, b: CombatStatBlock) => combatStats(c, b, power);

  const rng = seeded(`${state.battleId}|${state.round}|${state.turn}|${opts.actorId}`);   // 暴击/触发判定（条件触发系统 C）
  const myPassive: PassiveMod = actorBlock.passive ?? {};                                   // 出手方常驻被动修正
  fireTriggers('turnStart', opts.actorId);                                                   // 回合开始触发（再生/聚气等，控制下也触发）

  const controlled = effCombatStats(actor, actorBlock).cannotAct;
  const riskBefore=actor.miefa?.report.corruption??0;
  if(actor.miefa?.daomo)beforeDaomo(actor,controlled?undefined:daomoMove,!!opts.automatic||controlled,logLines);
  if(actor.miefa)startMiefa(state,actor,logLines);
  const ml=actor.molian;
  const scytheBattle=!!state.participants.B1?.molian;
  if(scytheBattle)beginMolianAction(state,actor,controlled,logLines);
  if(actor.molianSkillLock && (opts.kind==='skill'||actor.charging)) {
    delete actor.molianSkillLock;delete actor.charging;logLines.push(actorName+' 的技能被魔镰中止。');
    return {state,logLines,actorName,defeated,skipped:true};
  }
  // 蓄力中被控制 → 大招溃散
  if (actor.charging && controlled) {
    logLines.push(`${actorName} 蓄力被打断（被控制），「${actor.charging.name}」溃散。`);
    delete actor.charging;
    return { state, logLines, actorName, defeated, skipped: true };
  }
  if (controlled) {
    logLines.push(`${actorName} 被控制，本回合无法行动。`);
    return { state, logLines, actorName, defeated, skipped: true };
  }

  if(actor.smith?.yieldAttack){
    delete actor.charging;
    logLines.push(actorName+'以守夜活铠掩护，履行切换代价，本手不进攻。');
    return {state,logLines,actorName,defeated,skipped:true};
  }
  const sfxOn = !opts.probe && useCombat.getState().config?.sfxOn !== false;   // 战斗音效开关（默认开）
  const abilities = fetchAbilities(opts.actorId);
  let skill: Skill | undefined;
  let targetIds = opts.targetIds;
  let chargeMult = 1;
  let resBoostMult = 1;   // 资源爆发档（B1 技能付出 numeric.resCost 绑定的能量条消耗 → ×1.3；见下方资源判定）

  const feed=opts.itemId===ENCHANT_FEED && opts.kind==='skill';
  if(feed && (opts.automatic||targetIds.length!==1||targetIds[0]!=='B1'||
      !enchantFeedSkill(state,actor,abilities.skills.find(s=>s.id===opts.skillId)))) {
    return {state,logLines:['本手无法给印箔供雷。'],actorName,defeated,skipped:true};
  }
  const mf=actor.miefa;
  const contact=new Map<string,MiefaStrike>();
  let movePower=0;
  let mlMove:MolianMove|undefined;
  if(roamMove){
    if(roamMove.cost&&interruptEnergy(actor,false,rng,logLines))return {state,logLines,actorName,defeated,skipped:true};
    castRoam(state,roamMove,logLines);
    if(!roamMove.power)return {state,logLines,actorName,defeated};
    movePower=roamMove.power;
    if(roamMove.other)targetIds=[...targetIds,roamMove.other];
  }
  const forging=opts.kind==='skill' && opts.skillId?.startsWith(SMITH_SKILL);
  const smithMove=forging?smithAction(state,actor,opts.skillId!,targetIds):undefined;
  let conversion:string|undefined;
  if(forging){
    if(!smithMove||opts.automatic)return {state,logLines:['此刻无法施展该工艺。'],actorName,defeated,skipped:true};
    conversion=castSmith(state,actor,smithMove,rng,logLines);
    if(!smithMove.attack){
      if(actor.defending){
        smithDefend(state,actor,logLines);fireTriggers('onDefend',actor.id);
      }
      return {state,logLines,actorName,defeated};
    }
    movePower=1;
  }
  if(!actor.charging && opts.kind==='skill' && opts.skillId?.startsWith(MOLIAN_PREFIX)){
    const target=state.participants[targetIds[0]];
    mlMove=ml && molianMoves(state,actor,target).find(v=>MOLIAN_PREFIX+v.name===opts.skillId);
    if(!target || !mlMove || mlMove.locked || targetIds.length!==1) {
      logLines.push(mlMove?.locked||'当前无法施展魔镰招式。');
      return {state,logLines,actorName,defeated,skipped:true};
    }
    if(mlMove.cost && interruptEnergy(actor,false,rng,logLines))return {state,logLines,actorName,defeated,skipped:true};
    const strike=castMolian(state,actor,target,mlMove,logLines);
    if(!strike)return {state,logLines,actorName,defeated};
    movePower=strike.power;targetIds=strike.targets;
  }
  if(mf?.darkAt) {
    actor.defending=true;
    return {state,logLines,actorName,defeated};
  }
  if(daomoMove && mf?.daomo){
    const t=state.participants[targetIds[0]];
    castDaomo(state,actor,t,daomoMove,riskBefore,logLines);
    if(!daomoMove.power)return {state,logLines,actorName,defeated};
    if(daomoMove.cost && interruptEnergy(actor,false,rng,logLines)){
      abandonDaomo(mf,logLines);
      return {state,logLines,actorName,defeated};
    }
    movePower=daomoMove.power*(1+(mf.bonus['刀魔']||0)/100);
  }else if(mf && !actor.charging && (mf.reseal || opts.kind==='skill' && opts.skillId?.startsWith(MIEFA_PREFIX))){
    const name=mf.reseal?'重封':opts.skillId!.slice(MIEFA_PREFIX.length);
    const t=state.participants[targetIds[0]];
    const move=miefaMoves(state,actor,t,true).find(option=>option.name===name);
    if(!move || move.locked){
      tell(mf,logLines,move?.locked||'该灭法招式当前不可用。');
      return {state,logLines,actorName,defeated,skipped:true};
    }
    if(move.cost && interruptEnergy(actor,false,rng,logLines))return {state,logLines,actorName,defeated,skipped:true};
    const strike=castMiefa(state,actor,t,move,logLines,miefaDamage);
    if(!strike)return {state,logLines,actorName,defeated};
    movePower=strike.power;targetIds=strike.targets;
  }

  if (movePower) {
    // 由专属战斗栏校验、扣费，复用下方伤害、防护、闪避与触发流程。
  } else if (actor.charging) {
    // ── 蓄力中：继续灌注 / 释放 / 中断 ──
    const ch = actor.charging;
    skill = abilities.skills.find((s: Skill) => ch.skillId ? s.id === ch.skillId : s.name === ch.name);
    if (skill && (!hasCombatAction(skill, duel)||actor.id==='B1'&&isRoamSkill(skill)||blockedSkill(mf,skill)||blockedMolianSkill(ml,skill))) skill = undefined;
    if (skill && ch.epPerTurn && interruptEnergy(actor,isMagicSkill(skill),rng,logLines)){
      delete actor.charging;
      return {state,logLines,actorName,defeated,skipped:true};
    }
    if (opts.kind === 'cancel' || !skill || (actor.id === 'B1' && power?.locked(skill.id))) {
      const reason = opts.kind === 'cancel' ? '' : !skill ? '技能已失效，' : '专属形态已解除，';
      logLines.push(`${reason}${actorName} 中断了「${ch.name}」的蓄力。`);
      delete actor.charging;
      return { state, logLines, actorName, defeated, skipped: true };
    }
    if (actor.curEp < ch.epPerTurn) {
      logLines.push(`${actorName} 法力不足，「${ch.name}」蓄力中断。`);
      delete actor.charging;
      return { state, logLines, actorName, defeated, skipped: true };
    }
    actor.curEp = Math.max(0, actor.curEp - ch.epPerTurn);
    ch.turnsLeft -= 1;
    if (ch.turnsLeft > 0) {
      logLines.push(`${actorName} 持续蓄力「${ch.name}」，威能积蓄中（还需 ${ch.turnsLeft} 回合）。`);
      return { state, logLines, actorName, defeated };
    }
    // 释放！
    // 主版旧存档以 resourcePaid 标识爆发，独立战斗记录实际倍率。两种标记都只在起手扣费。
    resBoostMult = ch.boost ?? ('resourcePaid' in ch && ch.resourcePaid === true ? RES_BOOST_MULT : 1);
    targetIds = ch.targetIds;
    chargeMult = 1 + 0.8 * ch.turnsTotal;
    const cd = actionCooldown(skill, actorBlock);
    if (cd > 0) actor.cooldowns[skill.id] = cd;
    delete actor.charging;
    logLines.push(`${actorName} 蓄力完成，「${ch.name}」轰然释放！`);
  } else {
    // ── 非蓄力分支 ──
    if (duel && (opts.kind === 'parry' || opts.kind === 'dodge' || opts.kind === 'counter')) {
      if(numb(actor) || (opts.kind==='dodge' && rooted(actor))) {
        logLines.push(actorName+' 被限制反应，无法进入架势。');
        return {state,logLines,actorName,defeated,skipped:true};
      }
      actor.stance = opts.kind;
      const act = { parry: '架起兵刃，准备招架', dodge: '收紧重心，准备闪避', counter: '留力等候反击' };
      logLines.push(actorName + act[opts.kind] + '。');
      fireTriggers('onDefend', opts.actorId);
      return { state, logLines, actorName, defeated };
    }
    if (opts.kind === 'defend') { actor.defending = true; const ep = Math.min(actorBlock.maxEp - actor.curEp, Math.max(5, Math.round(actorBlock.maxEp * EP_REGEN_RATE * 2 * bfNum(state.battlefieldAffixes, 'epRegenMult')))); actor.curEp = Math.min(actorBlock.maxEp, actor.curEp + ep); logLines.push(`${actorName} 摆出防御姿态，${duel ? '至下次行动前直击伤害' : '本回合承受伤害'}减半，回复 ${ep} 点 EP。`); enchantDefend(actor); smithDefend(state,actor,logLines); fireTriggers('onDefend', opts.actorId); return { state, logLines, actorName, defeated }; }
    if(scytheBattle && (opts.kind==='flee'||opts.kind==='protect') && interceptMolian(state,actor,opts.kind,logLines))
      return {state,logLines,actorName,defeated};
    if (opts.kind === 'protect') {
      const tgt = opts.targetIds.find((id) => state.participants[id] && !state.participants[id].left && state.participants[id].curHp > 0 && state.initialState[id]?.side === actorBlock.side && id !== opts.actorId);
      if (!tgt) { logLines.push(`${actorName} 没有可保护的队友。`); return { state, logLines, actorName, defeated, skipped: true }; }
      state.participants[tgt].guardedBy = opts.actorId;
      actor.defending = true;   // 保护者自身也进入防御姿态，替挡时少受伤
      smithDefend(state,actor,logLines);
      logLines.push(`${actorName} 挺身护住 ${state.initialState[tgt]?.name ?? tgt}，${duel ? '至下次行动前' : '本回合'}替其挡下来袭。`);
      return { state, logLines, actorName, defeated };
    }
    if(opts.kind==='flee'&&state.mechanic&&mechEscape(state,actor,logLines))return {state,logLines,actorName,defeated};
    if (opts.kind==='flee' && state.alchemy?.pursuit===actor.id) {
      delete state.alchemy.pursuit;
      if(!roamEscape(state,actor,logLines)){
        logLines.push('死亡爪截住 '+actorName+'，本次撤退失败。');
        return {state,logLines,actorName,defeated};
      }
    }
    if (duel && opts.kind === 'flee') {
      actor.left = true;
      if (opts.actorId === 'B1') {
        state.retreat = true;
        for (const ally of Object.values(state.participants)) if (ally.side === 'player' && ally.curHp > 0) ally.left = true;
      }
      logLines.push(actorName + (state.retreat ? '掩护我方撤离战场。' : '撤离了战场。'));
      return { state, logLines, actorName, defeated };
    }
    if (opts.kind === 'flee') { actor.left = true; state.order = state.order.filter((id) => id !== opts.actorId); logLines.push(`${actorName} 脱离了战斗。`); return { state, logLines, actorName, defeated }; }
    if (opts.kind === 'charge' || opts.kind === 'cancel') { logLines.push(`${actorName} 当前没有可蓄力的大招。`); return { state, logLines, actorName, defeated, skipped: true }; }

    // ── 用道具（炸弹/药剂/丹药/炼金等；威能为道具自身、不随六维）──
    if (opts.kind === 'item') {
      const inv = opts.actorId === 'B1' ? useItems.getState().items
        : opts.actorId.startsWith('MP_') ? (mpCombatItems[opts.actorId] ?? [])   // 联机来宾道具：房主从注册表读
        : (useNpc.getState().npcs[opts.actorId]?.items ?? []);
      const item = inv.find((i: any) => i.id === opts.itemId) ?? inv.find((i: any) => i.name === opts.itemId);
      if(isSealOrder(opts.itemId)){
        applySealOrder(state,opts.itemId!,opts.targetIds[0],logLines);
        return {state,logLines,actorName,defeated};
      }
      if(item?.seal||item?.sealHold)return {state,logLines:['封具须走专门施印指令，在押物不可作通用道具。'],actorName,defeated,skipped:true};
      if(isMechOrder(opts.itemId)){
        applyMechOrder(state,opts.itemId!,opts.targetIds[0],machineHit(state,logLines,defeated),logLines);
        return {state,logLines,actorName,defeated};
      }
      if(item?.jewel)return {state,logLines:['工艺宝石需要镶嵌后才能使用。'],actorName,defeated,skipped:true};
      if(item?.mechanic||item?.mechPart)return {state,logLines:['请通过出勤机专用指令操作机械。'],actorName,defeated,skipped:true};
      if(item?.enchant)return {state,logLines:['印箔与封签请在工坊装配，不能作为通用道具使用。'],actorName,defeated,skipped:true};
      if(item?.alchemy || alchemyCommand(opts.itemId)){
        if(opts.actorId!=='B1'||!opts.itemId||(!alchemyCommand(opts.itemId)&&opts.itemId!==item?.id)){
          logLines.push('本次无法动用该炼金作品。');
          return {state,logLines,actorName,defeated,skipped:true};
        }
        const result=applyAlchemyItem(state,opts.itemId,opts.targetIds,item,alchemyTools(state,logLines,defeated),logLines);
        return {state,logLines,actorName,defeated,...result};
      }
      if (!item || (item.quantity ?? 1) <= 0) { logLines.push(`${actorName} 没有可用的道具。`); return { state, logLines, actorName, defeated, skipped: true }; }
      const ie = inferItemEffect(item);
      // P0 锚定：道具平数值（品级×50/文本数字）在高阶 HP/EP 池前形同挠痒 → 伤害类以使用者攻击档、恢复类以目标上限设下限（与原文数值取大，尊重更大的 authored 值）
      const uEff = effCombatStats(actor, actorBlock);
      const atkAnchor = Math.max(uEff.patk, uEff.matk);
      const dmgFloor = Math.round(atkAnchor * (0.5 + ie.grade * 0.1) * (duel ? .65 : DMG_SCALE));
      const recovPct = Math.min(0.5, 0.06 + ie.grade * 0.02);
      const eSide: Side = actorBlock.side === 'player' ? 'enemy' : 'player';
      const pick = (ids: string[], side: Side) => ids.filter((id) => state.participants[id] && !state.participants[id].left && state.participants[id].curHp > 0 && state.initialState[id]?.side === side);
      if (ie.kind === 'damage' || ie.kind === 'dot') {
        let tg = ie.aoe ? aliveIds(state, eSide) : pick(opts.targetIds, eSide);
        if (tg.length === 0) tg = aliveIds(state, eSide).slice(0, 1);
        for (const tid of tg) {
          const tc = state.participants[tid]; const tb = state.initialState[tid]; if (!tc || !tb) continue;
          if (ie.kind === 'damage') { const { lost, note } = damageHp(state,tc,Math.max(ie.amount,dmgFloor),opts.actorId); logLines.push(`${actorName} 投出「${ie.name}」，${tb.name} 受到 ${lost} 点伤害${note}。`); addStat(actor, 'dealt', lost); addStat(tc, 'taken', lost); noteMaxHit(state, opts.actorId, tid, lost, `「${ie.name}」`); if (tc.curHp <= 0 && !defeated.includes(tid)) defeated.push(tid); }
          else {
            const pStacks = Math.min(15, Math.max(3, Math.round(ie.amount / 3)));
            if(duel){inflict(opts.actorId,tid,{tag:'poison',stacks:pStacks},ie.name,atkAnchor);continue;}
            if(wardSealStatus(state,opts.actorId,tid,{tag:'poison'},logLines))continue;
            const pUnit = Math.max(1, Math.round(atkAnchor * 0.03));
            applyCombatStatus(tc, { name: '中毒', emoji: '🧪', tone: 'debuff', effect: `中毒（${pStacks} 层×${pUnit}/回合）`, mod: { poisonStacks: pStacks, poisonUnit: pUnit }, toEnemy: true }, state.round);
            logLines.push(`${actorName} 用「${ie.name}」使 ${tb.name} 中毒。`);
          }
        }
      } else {
        let tg = ie.aoe ? aliveIds(state, actorBlock.side) : pick(opts.targetIds, actorBlock.side);
        if (tg.length === 0) tg = [opts.actorId];
        for (const tid of tg) {
          const tc = state.participants[tid]; const tb = state.initialState[tid]; if (!tc || !tb) continue;
          if (ie.kind === 'heal') {
            const raw=Math.max(ie.amount,Math.round(tb.maxHp*recovPct));
            const before=tc.curHp;
            const dose=state.alchemy && /药剂|秘药|药液|原液|药水/.test(ie.name) ? potionRecovery(state,tid,raw) : undefined;
            recoverLife(state,tc,dose?.amount??raw,tb.maxHp);
            if(dose?.tolerant)logLines.push('药剂耐受，恢复减半。');
            if(dose?.burnt)logLines.push('烈阳压制，药剂恢复减少 70%。');
            if(state.alchemy&&dose&&tc.curHp>before)state.alchemy.tolerance[tid]=state.round+1;
            logLines.push(`${actorName} 用「${ie.name}」为 ${tb.name} 回复 ${tc.curHp - before} 点生命。`);
            addStat(actor, 'healed',tc.curHp-before);
          }
          else if (ie.kind === 'restoreEp') { const amt = Math.max(ie.amount, Math.round(tb.maxEp * recovPct)); const before = tc.curEp; tc.curEp = Math.min(tb.maxEp, tc.curEp + amt); logLines.push(`${actorName} 用「${ie.name}」为 ${tb.name} 回复 ${tc.curEp - before} 点 EP。`); }
          else if (ie.kind === 'shield') { const amt = Math.max(ie.amount, Math.round(tb.maxHp * Math.min(0.4, 0.05 + ie.grade * 0.015))); if (duel) tc.shieldUntil = opts.actorId; tc.curShield = Math.max(tc.curShield, amt); tc.maxShield = Math.max(tc.maxShield, amt); logLines.push(`${actorName} 用「${ie.name}」为 ${tb.name} 罩上 ${amt} 点护盾。`); }
          else if (ie.kind === 'buff') { applyCombatStatus(tc, { name: '力量', emoji: '💪', tone: 'buff', effect: '攻击提升', rounds: 3, mod: { strengthStacks: 3 }, toEnemy: false }, state.round); logLines.push(`${actorName} 用「${ie.name}」强化了 ${tb.name} 的攻击。`); }
          else if (ie.kind === 'cleanse') { if(scytheBattle)cleanseMolian(state,tc,logLines);const n = removeStatuses(state,tc,opts.actorId,true) + clearMarks(tc,true); logLines.push(`${actorName} 用「${ie.name}」为 ${tb.name} 解除了 ${n} 个负面状态。`); }
          else logLines.push(`${actorName} 使用了「${ie.name}」。`);
        }
      }
      return { state, logLines, actorName, defeated, consumedItem: { id: item.id, qty: 1 } };
    }

    if (opts.kind === 'skill') {
      skill = opts.probe?.skill ?? (opts.skillId
        ? abilities.skills.find((s: Skill) => s.id === opts.skillId) ?? abilities.skills.find((s: Skill) => s.name === opts.skillId)
        : undefined);
    }
    if (skill) {
      const { reason, ep, bar, amount, nonCombat } = combatSkillPayment(actor, actorBlock, skill, power);
      if(opts.actorId==='B1'&&isRoamSkill(skill))return {state,logLines:['请从漫游猎人栏选择。'],actorName,defeated,skipped:true};
      if(blockedMolianSkill(ml,skill)){
        logLines.push('请从魔镰战斗栏选择招式。');
        return {state,logLines,actorName,defeated,skipped:true};
      }
      if(blockedSkill(mf,skill)) {
        logLines.push('「'+skill.name+'」已封存或由灭法战斗栏控制。');
        return {state,logLines,actorName,defeated,skipped:true};
      }
      if(!reason && ep>0 && interruptEnergy(actor,isMagicSkill(skill),rng,logLines))return {state,logLines,actorName,defeated,skipped:true};
      if (nonCombat) {
        logLines.push('「' + skill.name + '」' + reason + '。');
        return { state, logLines, actorName, defeated, skipped: true };
      }
      // 特殊技自行校验生命、法力和目标并一次支付。形态专属限制先于特殊效果。
      if (duel && specialTarget(skill)) {
        const name = skill.name;
        if (actor.id === 'B1' && power?.locked(skill.id)) {
          logLines.push(`${actorName} 未开启专属形态，「${name}」未能施展。`);
          state.specialEvents?.push({ kind: 'blocked', actorId: actor.id, targetId: actor.id, name });
          return { state, logLines, actorName, defeated, skipped: true };
        }
        if (executeSpecial(state, opts.actorId, skill, opts.targetIds[0], logLines,
          (effect, tid) => inflict(opts.actorId, tid, effect, name))) {
          const skipped = state.specialEvents?.some(e => e.kind === 'blocked');
          return { state, logLines, actorName, defeated, skipped };
        }
      }
      if (reason) {
        logLines.push(`${actorName} ${reason}，「${skill.name}」未能施展，改为普通攻击。`);
        skill = undefined;
      } else {
        actor.curEp -= ep;
        if(mf && mf.s.ultimate==='影燃' && mf.streak>3 && /自创|原创/.test([skill.name,skill.skillType,skill.note,...(skill.tags??[])].join(' '))) {
          mf.fullSpeed=true;mf.streak=0;remember(mf,'影燃');
          tell(mf,logLines,'影燃为自创技提速，冷却与消耗保留。');
        }
        if (bar) {
          // 预演只变更克隆的战斗状态，不扣除主角资料中的能量条。
          if (!opts.probe) useResource.getState().setCur(bar.id, bar.cur - amount);
          resBoostMult = RES_BOOST_MULT;
          logLines.push(`${actorName} 倾注 ${amount} 点${bar.name}，「${skill.name}」进入爆发态！`);
        }
        if(feed){
          const cd=actionCooldown(skill,actorBlock);
          if(cd>0)actor.cooldowns[skill.id]=cd;
          actor.lastSkillIds=[skill.id,...(actor.lastSkillIds??[])].slice(0,2);
          acceptSupply(state,actor,skill.name,ep,logLines);
          return {state,logLines,actorName,defeated};
        }
        if (isChargeSkill(skill)) {
          const tt = chargeTurns(skill);
          if (opts.probe) {
            chargeMult = 1 + .8 * tt;
          } else {
            const eside: Side = actorBlock.side === 'player' ? 'enemy' : 'player';
            const lock = opts.targetIds.length ? opts.targetIds : aliveIds(state, eside).slice(0, 1);
            actor.charging = {
              skillId: skill.id, name: skill.name, targetIds: lock, turnsTotal: tt, turnsLeft: tt, epPerTurn: ep,
              ...(bar ? { resourcePaid: true, boost: resBoostMult } : {}),
            };
            logLines.push(`${actorName} 开始蓄力「${skill.name}」，威能积蓄（共 ${tt} 回合）……`);
            return { state, logLines, actorName, defeated };
          }
        } else {
          const cd = actionCooldown(skill, actorBlock);
          if (cd > 0) actor.cooldowns[skill.id] = cd;
          if (isDomainSkill(skill)) {
            const dspec = inferDomainSpec(skill, effCombatStats(actor, actorBlock).matk);
            const dom: DomainState = { id: `dom_${opts.actorId}_${Date.now()}`, ownerId: opts.actorId, ownerName: actorName, side: actorBlock.side, ...dspec };
            state.activeArrays = [...(state.activeArrays ?? []).filter(d => d.ownerId !== opts.actorId), dom];
            logLines.push(`${actorName} 展开领域【${dom.emoji}${dom.name}】（${dom.effectDesc}，持续 ${dom.roundsLeft} 回合）。`);
            return { state, logLines, actorName, defeated };
          }
        }
      }
    }
  }

  // ===== 标签 VM 施放（普通技能 / 普攻 / 蓄力释放共用）=====
  const spec: CombatSpec = skill ? parseCombatSpec(skill as any) : { target: 'enemy', effects: [{ tag: mf?.issued==='高压晶枪'?'pierce':'deal', mult: movePower || 1.0, times: 1 }] };
  const mvu = !!skill?.numeric?.mvu;
  const magic = isMagicSkill(skill);
  // 战场词缀（P1 环境入数值）：元素通道倍率（雨压火/沼助毒…）+ 护盾获取倍率——previewAction 有同款镜像，改这里必须同步
  const skillText = skill ? `${skill.name ?? ''}${skill.skillType ?? ''}${skill.damage ?? ''}${skill.effect ?? ''}` : '';
  // 仅一次单目标普攻的原始段有资格。旧制额外段仍按普通伤害，不重复附能或刷格。
  const ordinary=opts.kind==='attack'&&!skill&&!movePower&&!conversion&&!mf?.issued&&!actor.charging&&targetIds.length===1;
  let firstStrike=ordinary;
  const useFoil=ordinary && actor.enchant?.foil && (opts.automatic ? actor.enchant.auto : opts.itemId===ENCHANT_HIT);
  const bfBlock = bfNum(state.battlefieldAffixes, 'blockMult');
  const label = (skill ? '「'+skill.name+'」' : roamMove?.name || smithMove?.move || mlMove?.name || mf?.issued || '普通攻击') + (chargeMult > 1 ? '·蓄力' : '');
  if (skill) actor.lastSkillIds = [skill.id, ...(actor.lastSkillIds ?? [])].slice(0, 2);   // 记最近两次施放（敌AI「不连放同技」读取）
  const myEff = effCombatStats(actor, actorBlock);
  const atkTier = magic ? myEff.matk : myEff.patk;
  const allySide: Side = actorBlock.side;
  const enemySide: Side = allySide === 'player' ? 'enemy' : 'player';
  const selected = targetIds.filter((id) => state.participants[id] && !state.participants[id].left);
  const mechanics = attackMechanics(skill, actor.status,
    state.activeArrays?.some(d=>d.ownerId===opts.actorId && d.roundsLeft>0 && d.name==='必中领域'));


  const cap = duel ? budgetScale(skill, spec.effects, atkTier) : 1;
  const parts = duel ? Math.max(1, spec.effects.filter(e => STRIKE_TAGS.has(e.tag)).length) : 1;
  const avoided = new Set<string>();
  const redirected = new Map<string,string>();
  const applied = new Set<string>();
  const groupTargets: Partial<Record<Side, string[]>> = {};
  const boost = actor.energyStacks ?? 0;
  if (duel && cap < .999) logLines.push('招式威力按品级与附加效果折算为 ' + Math.round(100 * cap) + '%。');
  for (const e of spec.effects) {
    if (duel && actor.curHp <= 0) break;
    runEffect(e, spec.target);
  }
  if(mf && contact.size) {
    resolveMiefaHits(state,actor,[...contact.values()],logLines,rng,miefaDamage);
  }
  if (duel && boost && spec.effects.some(e => STRIKE_TAGS.has(e.tag))) delete actor.energyStacks;
  return { state, logLines, actorName, defeated };

  // ───────── 标签执行闭包（捕获本场上下文） ─────────
  function pushDefeated(id: string) { if (!defeated.includes(id)) defeated.push(id); }
  // 全部附伤仍走同一条锁血、免死、复活及讨伐护甲通路，不再衍生燃能。
  function miefaDamage(source:Combatant,target:Combatant,amount:number,name:string) {
    if(amount<=0 || target.left || target.curHp<=0 || !Number.isFinite(amount))return 0;
    const {lost,note}=damageHp(state,target,amount,source.id,true);
    if(name!=='青钢影')logLines.push(name+' 对 '+state.initialState[target.id].name+' 造成 '+lost+' 点伤害'+note+'。');
    addStat(source,'dealt',lost);addStat(target,'taken',lost);
    noteMaxHit(state,source.id,target.id,lost,name);
    if(target.curHp<=0) {
      pushDefeated(target.id);
      fireTriggers('onKill',source.id,target.id);
    } else logLines.push(...fireBossPhases(state,target.id));
    return lost;
  }

  // 所有状态（技能、被动、道具）共用一次目标判定，阈值爆发仍经过锁血、免死和复活。
  function inflict(ownerId:string,tid:string,e:CombatEffect,name:string,power?:number,explicit=false){
    const owner=state.participants[ownerId],tc=state.participants[tid];
    if(!owner || !tc)return false;
    const atk=power??effCombatStats(owner,state.initialState[ownerId]).patk;
    const maxHp = explicit ? state.initialState[tid].maxHp : undefined;
    // 普通战斗采用明示概率；独立演练仍按两方属性修正抗性。
    const effect: CombatEffect = duel ? e : { ...e, resistType: 'none' };
    return applyDuelStatus(state,ownerId,tid,effect,name,adjusted=>buildStatusTpl(adjusted.tag,adjusted,atk,true,maxHp),
      rng,!!opts.probe,logLines,amount=>{
        const {lost}=damageHp(state,tc,amount,ownerId,true);
        addStat(owner,'dealt',lost); addStat(tc,'taken',lost);
        noteMaxHit(state,ownerId,tid,lost,'腐败引爆');
        if(tc.curHp<=0)pushDefeated(tid);
        logLines.push(...fireBossPhases(state,tid));
        return lost;
      });
  }

  function sideFor(tag: CombatTag, mode?: TargetMode): 'ally' | 'enemy' {
    if (mode === 'self' || mode === 'ally' || mode === 'allAlly') return 'ally';
    if (mode === 'enemy' || mode === 'allEnemy') return 'enemy';
    return ENEMY_TAGS.has(tag) ? 'enemy' : 'ally';
  }

  function targetsFor(e: CombatEffect, specTarget?: TargetMode): string[] {
    const mode = duel || mvu ? effectMode(e, specTarget) : e.target ?? specTarget;
    const side = sideFor(e.tag, mode);
    const wantSide = side === 'ally' ? allySide : enemySide;
    if (mode === 'self') return [opts.actorId];
    const all = mode === 'all' || mode === 'allAlly' || mode === 'allEnemy';
    if (all) {
      if (!mvu) return aliveIds(state, wantSide);
      // 后续附带状态不能越过目标上限，转移给第一段未命中的其他敌人。
      const ids = groupTargets[wantSide] ??= limitedTargets(aliveIds(state, wantSide), skill);
      return ids.filter(id => state.participants[id].curHp > 0 && !state.participants[id].left);
    }
    const picked = selected.filter((id) => state.initialState[id]?.side === wantSide && state.participants[id].curHp > 0);
    if (picked.length) return mvu ? picked.slice(0, 1) : picked;
    // 过期的定向攻击不能改打名单上的另一人，群体与未指定目标仍走各自的选取逻辑。
    if (side === 'enemy' && targetIds.length && targetIds.every(id =>
      !state.participants[id] || state.participants[id].left || state.participants[id].curHp <= 0)) return [];

    if((duel || mvu) && isStatusTag(e.tag) && selected.some(id=>state.initialState[id]?.side===wantSide))return [];
    return side === 'ally' ? [opts.actorId] : aliveIds(state, enemySide).slice(0, 1);
  }

  function runEffect(e: CombatEffect, specTarget?: TargetMode) {
    const ids = targetsFor(e, specTarget).filter(id => {
      if (avoided.has(id)) return false;
      if (state.initialState[id]?.side !== enemySide) return true;
      const recipient = STRIKE_TAGS.has(e.tag) ? hitRecipient(state,id,opts.actorId) : redirected.get(id) ?? id;
      const reason = intercepted(mechanics, state.participants[recipient].status);
      if (!reason) return true;
      logLines.push(state.initialState[recipient].name + '的' + reason + '。');
      avoided.add(id);
      return false;
    });
    if (!ids.length) return;
    if ((duel || mvu) && !isStatusTag(e.tag) && e.chance != null && e.chance < 1 &&
        (e.chance<=0 || (!opts.probe?.statusOnly && rng()>=e.chance)))return;
    if((duel || mvu) && isStatusTag(e.tag)){
      const actual=ids.map(id=>redirected.get(id)??id);
      for(const tid of new Set(actual)){
        const applied=inflict(opts.actorId,tid,e,skill?.name??'附加效果',atkTier,mvu);
        const victim=state.participants[tid];
        if(applied&&victim.miefa?.daomo&&specTarget==='enemy')delayFear(state,actor,victim,logLines,skillText);
      }
      return;
    }
    switch (e.tag) {
      case 'deal': case 'pierce': case 'lifesteal': case 'execute': {
        const times = roamMove || mlMove || daomoMove ? 1 : Math.max(1, (e.times ?? 1) + (e.tag === 'deal' ? (myPassive.extraHits ?? 0) : 0));
        if (duel) {
          // 同一招的连段共用防御、力量加成、暴击和触发判定。追加段折合为有限增幅。
          for (const tid of ids) {
            if (actor.curHp <= 0) break;
            dealDamage(tid, e, times);
          }
          break;
        }
        for (const tid of ids) for (let n = 0; n < times; n++) {
          const tc = state.participants[tid];
          if (!tc || tc.left || tc.curHp <= 0) break;
          dealDamage(tid, e);
        }
        break;
      }
      case 'detonate': {
        // 引爆（P3·DoT 收口）：把目标未来的持续伤害提前一次性结算 ×1.5 并清除——DoT 本身是真伤（不过防御链），提前结算亦然
        const bfBurn = bfNum(state.battlefieldAffixes, 'burnDotMult');
        const bfPoison = bfNum(state.battlefieldAffixes, 'poisonDotMult');
        for (const tid of ids) {
          const tc = state.participants[tid]; const tb = state.initialState[tid];
          if (!tc || !tb || tc.left || tc.curHp <= 0) continue;
          const total = detonatableAmount(tc, state.round, bfBurn, bfPoison);
          if (total <= 0) { logLines.push(`${actorName} 的${label}没有找到可引爆的持续伤害。`); continue; }
          tc.status = tc.status.filter((s) => !(s.tone === 'debuff' && (s.combat?.dotPerRound || s.combat?.poisonStacks)));
          const { lost, note } = damageHp(state,tc,Math.max(1, Math.round(total * 1.5)),opts.actorId);
          logLines.push(`${actorName} 以${label}引爆 ${tb.name} 身上的毒火沉疴，轰出 ${lost} 点真实伤害${note}！`);
          addStat(actor, 'dealt', lost); addStat(tc, 'taken', lost); noteMaxHit(state, opts.actorId, tid, lost, `${label}·引爆`);
          if (sfxOn) playSfx('crit');
          if (tc.curHp <= 0) pushDefeated(tid);
          logLines.push(...fireBossPhases(state, tid));
          fireTriggers('onHit', opts.actorId, tid);
          if(!duel || lost>0) fireTriggers('onHurt', tid, opts.actorId);
          if (tc.curHp <= 0) fireTriggers('onKill', opts.actorId, tid);
        }
        break;
      }
      case 'block': {
        for (const tid of ids) {
          const tc = state.participants[tid]; const tb = state.initialState[tid]; if (!tc || !tb) continue;
          const defTier = effCombatStats(tc, tb).pdef;
          const amt = Math.max(1, Math.round((blockRaw(e, defTier, mvu ? tb.maxHp : undefined) + dexterityBonus(effDex(tc), defTier)) * bfBlock * (duel && !mvu ? .5 : 1)));   // ×战场词缀护盾倍率（断壁/迷雾）
          if (duel) tc.shieldUntil = opts.actorId;
          tc.curShield += amt; tc.maxShield = Math.max(tc.maxShield, tc.curShield);
          logLines.push(`${actorName} 以${label}为 ${tb.name} 凝起 ${amt} 点护盾。`);
        }
        break;
      }
      case 'heal': {
        for (const tid of ids) {
          const tc = state.participants[tid]; const tb = state.initialState[tid]; if (!tc || !tb) continue;
          const heal = healAmount(e, atkTier, mvu ? tb.maxHp : undefined);
          const amt = duel ? Math.min(Math.round(tb.maxHp * .35), mvu ? heal : Math.round(heal * .45)) : heal;
          const before = tc.curHp; recoverLife(state,tc,amt,tb.maxHp);
          if(scytheBattle&&tc.curHp>before)state.participants.B1.molian!.response='治疗';
          logLines.push(`${actorName} 以${label}为 ${tb.name} 回复 ${tc.curHp - before} 点生命。`);
          addStat(actor, 'healed', tc.curHp - before);
        }
        break;
      }
      case 'restore': {
        for (const tid of ids) {
          const tc = state.participants[tid]; const tb = state.initialState[tid]; if (!tc || !tb) continue;
          const amt = restoreAmount(e.flat, tb.maxEp, atkTier, mvu);
          const before = tc.curEp; tc.curEp = Math.min(tb.maxEp, tc.curEp + amt);
          logLines.push(`${actorName} 以${label}为 ${tb.name} 回复 ${tc.curEp - before} 点 EP。`);
        }
        break;
      }
      case 'cleanse': {
        for (const tid of ids) {
          const tc = state.participants[tid]; const tb = state.initialState[tid]; if (!tc || !tb) continue;
          const n = removeStatuses(state,tc,opts.actorId,true) + clearMarks(tc,true);
          if(scytheBattle)cleanseMolian(state,tc,logLines);
          logLines.push(`${actorName} 以${label}为 ${tb.name} 净化了 ${n} 个减益。`);
        }
        break;
      }
      case 'dispel': {
        for (const tid of ids) {
          const tc = state.participants[tid]; const tb = state.initialState[tid]; if (!tc || !tb) continue;
          const n = removeStatuses(state,tc,opts.actorId,false) + clearMarks(tc,false);
          logLines.push(`${actorName} 以${label}驱散了 ${tb.name} 的 ${n} 个增益。`);
        }
        break;
      }
      default: {
        // 增益/减益/控制类标签 → 施加状态（含 taunt 记 source=施法者，供敌人 AI 读取）
        if (duel && e.tag === 'charge') {
          actor.energyStacks = Math.min(3, Math.max(1, e.stacks ?? 1));
          logLines.push(actorName + ' 聚能 ' + actor.energyStacks + ' 层，下一击强化。');
          break;
        }
        const tpl = buildStatusTpl(e.tag, e, atkTier);
        if (tpl) {
          for (const tid of ids) {
            const tc = state.participants[tid]; const tb = state.initialState[tid]; if (!tc || !tb || tc.left) continue;
            if (duel && tpl.mod.cannotAct && tc.controlWard) {
              logLines.push(tb.name + ' 刚恢复行动，抵抗了连续眩晕。'); continue;
            }
            if(wardSealStatus(state,opts.actorId,tid,e,logLines))continue;
            applyCombatStatus(tc, duel && tpl.mod.cannotAct ? { ...tpl, rounds: Math.min(2, tpl.rounds ?? 1) } : tpl, state.round, opts.actorId);
            if(tc.miefa?.daomo&&specTarget==='enemy')delayFear(state,actor,tc,logLines,skillText);
            logLines.push(`${actorName} 以${label}使 ${tb.name} ${tpl.tone === 'buff' ? '获得' : '陷入'}【${tpl.emoji}${tpl.name}】（${tpl.effect}）。`);
          }
        } else {
          logLines.push(`${actorName} 施放了${label}。`);
        }
        break;
      }
    }
  }

  function dealDamage(tidIn: string, e: CombatEffect, hits = 1) {
    const initial=firstStrike;
    firstStrike=false;
    const direct=spec.target==='enemy' && selected.length<=1 && e.tag==='deal' &&
      !/不可拦截|强制阶段|处决|必中剧情|环境伤害/.test(skillText);
    const dm=state.participants.B1?.miefa?.daomo;
    const recipient=hitRecipient(state,tidIn,opts.actorId);
    if(daomoMove && (recipient!==tidIn || decoy(state,state.participants[tidIn]))){
      abandonDaomo(mf!,logLines,true);avoided.add(tidIn);return;
    }
    if(dm && direct && passage(state,actor,state.participants[recipient],logLines)){avoided.add(tidIn);return;}
    const tid=dm && direct?redirectDaomo(state,actor,recipient,logLines):recipient;
    if (tid !== tidIn) {
      logLines.push(`${state.initialState[tid].name} 挺身替 ${state.initialState[tidIn]?.name ?? tidIn} 挡下攻击！`);
      if (duel) redirected.set(tidIn, tid);
    }
    const tc = state.participants[tid]; const tb = state.initialState[tid];
    if (!tc || !tb) return;
    const charged=initial&&useFoil&&tidIn===targetIds[0]?payEnchant(state,actor,tc,logLines):undefined;
    const immuneHit=charged && enchantImmune(tc,charged);
    const elem=charged || conversion || skillElement(skillText);
    const env=bfElementMult(state.battlefieldAffixes, charged || conversion || skillText);
    const envTag=env.mult!==1 ? '（'+env.by+(env.mult>1?'+':'')+Math.round((env.mult-1)*100)+'%）':'';
    if(scytheBattle && (tc.molian?.dodge||tc.molian?.clone) && spec.target==='enemy' && selected.length<=1 &&
       interceptMolian(state,tc,'hit',logLines,ml?.locked===tid)){avoided.add(tidIn);return;}
    const defTier = magic ? effCombatStats(tc, tb).mdef : effCombatStats(tc, tb).pdef;
    // 斩杀：目标 HP 占比 ≤ 阈值 → 直接打到 0（仍遵守锁血/不死）
    if (e.tag === 'execute' && !(mf && (mf.plan.blade || mf.issued)) && tc.curHp / Math.max(1, tb.maxHp) <= EXECUTE_THRESHOLD) {
      const { lost, note } = damageHp(state,tc,tc.curHp+1,opts.actorId,true);
      logLines.push(`${actorName} 以${label}对濒死的 ${tb.name} 发动斩杀，造成 ${lost} 点伤害${note}。`);
      addStat(actor, 'dealt', lost); addStat(tc, 'taken', lost); noteMaxHit(state, opts.actorId, tid, lost, label);
      if (sfxOn) playSfx('crit');
      if (tc.curHp <= 0) pushDefeated(tid);
      return;
    }
    const tPass: PassiveMod = tb.passive ?? {};   // 守方常驻被动（减伤等）
    const react = elementReaction(immuneHit?null:elem, tc);      // 元素反应（P3）：蒸汽×1.25 / 感电触发眩晕
    const segments = duel ? (e.times ?? 1) : 1;
    const extra = duel ? Math.min(.5, Math.max(0, hits - segments) * .15) : 0;
    const power = ((roamMove?.other===tidIn ? .85 : e.mult??0) * atkTier + (e.flat ?? 0)) * segments * cap * (1 + extra);
    const open = !!(duel && tc.exposed);
    const melee=!magic && !/投枪|远程|射击|实射|高压晶枪|弓影接力|回星穿阵|放逐/.test(label+(skill?.skillType||''));
    const art=mf && melee && !contact.has(tid)?miefaAttack(state,actor,tc,skill,logLines):undefined;
    const sharp=!!mf && melee && form(mf)==='绝影刃' && mf.lastPierce!==state.round;
    const basePierce=Math.max(myPassive.pierce??0,e.pierce??0,sharp?.15:mf?.issued==='龙影闪'?.5:mf?.issued==='双层切入·侧翼'?.75:0);
    const eligible = e.tag==='deal' && tc.side!==actor.side &&
      !mlMove?.execute && !/不可拦截|真实伤害|处决|强制阶段|环境伤害/.test(skillText);
    const heavy=melee && eligible && (smithMove?.move==='斩鳞'||chargeMult>1||/重击|重斩|重劈/.test(skillText));
    const pierce=smithPierce(state,actor,tc,heavy,basePierce);
    const input:DamagePipelineIn = {
      duelSource: duel ? actorBlock : undefined,
      base: power*(art?.ratio??1), atkTier, defTier,
      strengthStacks: effStr(actor) / parts, attackerWeak: hasWeak(actor), targetVulnerable: hasVuln(tc),
      chargeMult, envMult: env.mult * react.mult * alchemyFireFactor(state,tc.id,elem), resBoostMult: resBoostMult * (open ? 1.35 : 1) * (1 + boost * .5),
      dmgDealtPct: myPassive.dmgDealtPct, dmgTakenPct: tPass.dmgTakenPct, pierce,
      targetDefending: tc.defending,
      critChance: myPassive.critChance, critMult: myPassive.critMult, rng: opts.probe ? () => { rng(); return 1; } : rng,
    };
    const pipe=damagePipeline(input);
    let dmg = opts.probe?.critical ? pipe.critDmg : pipe.dmg;
    const stance = duel && !open && !numb(tc) && !(tc.stance==='dodge' && rooted(tc)) ? tc.stance : undefined;
    if (stance && (stance !== 'parry' || !magic)) {
      delete tc.stance;
      if (stance === 'dodge' && mechanics.sure) {
        logLines.push(label + '必中，绕过了' + tb.name + '的闪避。');
      } else if (stance === 'dodge') {
        const insight=mf && has(mf,'技法共鸣·灵感')?mf.s.traits['共鸣']||0:0;
        const chance = Math.max(0,dodgeRate(tb, actorBlock)-insight);
        if (!opts.probe?.statusOnly && rng() * 100 < chance) {
          logLines.push(tb.name + ' 闪避成功，避开了' + actorName + '的' + label + '。');
          avoided.add(tidIn);
          if(mf && art)failedStrike(mf,art.defense,art.focus);
          return;
        }
        logLines.push(tb.name + ' 闪避失败。');
      } else if (stance === 'parry') {
        const pct = parryReduction(tb, actorBlock);
        dmg = Math.round(dmg * (1 - pct / 100));
        logLines.push(tb.name + ' 招架成功，卸去 ' + pct + '% 的力道。');
      } else dmg = Math.round(dmg * .75);
    }
    if(immuneHit){
      enchantHit(actor,tc,0,0,logLines,true);
      return;
    }
    if(pierce>basePierce){
      const ordinary=damagePipeline({...input,pierce:basePierce,rng:undefined});
      const critical=opts.probe?.critical || pipe.crit;
      smithPierced(actor,(critical?pipe.critDmg:pipe.dmg)-(critical?ordinary.critDmg:ordinary.dmg),logLines);
    }
    if (open) {
      logLines.push(actorName + ' 抓住' + tb.name + '的破绽，直击伤害提高 35%。');
      tc.poise = tc.maxPoise;
      delete tc.exposed;
    }
    if(mf && !magic && (melee || !!movePower) && !contact.has(tid)) {
      if(sharp)mf.lastPierce=state.round;
      if(art && art.defense!=='被避开')failedStrike(mf,art.defense,art.focus);
      contact.set(tid,{target:tc,body:melee && dmg>tc.curShield,open,channeling:!!tc.charging,guarded:tid!==tidIn});
      if(mf.issued==='放逐')tc.status.push({id:'mf/放逐',name:'放逐·定身',source:actor.id,tone:'debuff',addedAt:state.round,
        startTurn:state.round,durationTurns:1,combat:{actionTimed:true}});
    }
    if(mf && melee && contact.has(tid) && dmg>tc.curShield)contact.get(tid)!.body=true;
    const guard=dm && dmg>0 ? daomoGuard(state,actor,tc,skillText,logLines):0;
    const oldBarrier=tc.miefa?.barrier??0;
    if(tc.miefa)dmg=miefaDefense(state,tc,magic,skillText,dmg,logLines,guard);
    else if(guard)dmg=Math.floor(dmg*(1-guard));
    const mlDirect=ml && (mlMove || opts.kind==='attack'&&!skill);
    if(mlDirect) dmg=beforeMolianHit(state,actor,tc,tidIn,mlMove,dmg,stance,logLines);
    if(scytheBattle)dmg=defendMolian(state,actor,tc,skill,dmg,melee,logLines,
      (source,target,n,name)=>molianImpact(state,source,target,n,name,false,logLines,defeated));
    if(eligible){
      dmg=smithRiposte(actor,dmg,logLines);
      dmg=smithMitigate(state,actor,tc,dmg,melee,tidIn,logLines);
      dmg=smithStrike(actor,tc,dmg,smithMove?.move==='破盾重击',logLines);
    }
    const shieldBefore=tc.curShield;
    if(eligible&&state.roam){
      if(state.roam.tether?.target===actor.id)dmg=Math.round(dmg*.75);
      if(direct)dmg=roamMitigate(state,actor,tc,dmg,logLines);
    }
    if(eligible&&state.mechanic)dmg=mechAdjust(state,actor,tc,dmg,!opts.automatic,logLines);
    const reduceHit=eligible && (tc.enchant?.rune||state.participants.B1?.jewel?.guard||state.mechanic)
      ? (hp:number)=>{
          const left=tc.enchant?.rune?enchantMitigate(state,tc,hp,shieldBefore,elem,logLines):hp;
          const rest=jewelMitigate(state,tc,left,targetIds.length===1,logLines);
          return state.mechanic?mechMitigate(state,tc,rest,melee&&direct&&!/背刺|背后/.test(skillText),logLines):rest;
        } : undefined;
    const crit = pipe.crit;   // 被动：暴击
    const { absorbed, lost, note } = mlMove?.execute&&dmg>0&&tc.curShield<=0
      ? {...damageHp(state,tc,dmg,opts.actorId,true),absorbed:0}
      : shieldedHit(state, tc, dmg, opts.actorId, e.tag === 'pierce',0,eligible,reduceHit);
    if(state.roam&&eligible&&(direct||roamMove)&&lost+absorbed>0)roamContact(state,actor,tc,roamMove,logLines);
    if(charged)enchantHit(actor,tc,lost,absorbed,logLines);
    let cut=initial&&eligible&&actor.enchant?.rune?enchantPierce(state,actor,tc,shieldBefore,logLines):0;
    if(initial&&eligible&&actor.jewel?.pierce)cut+=jewelPierce(state,actor,tc,absorbed,logLines);
    if(eligible&&state.mechanic){
      cut+=mechPierce(state,actor,tc,absorbed,logLines);
      if(actor.side==='enemy'&&(lost+absorbed>0||dmg>0&&shieldBefore<=0)){
        mechContact(state,actor,tc,label,machineHit(state,logLines,defeated),logLines,!mechContacted);
        mechContacted=true;
      }
    }
    if(cut>0){addStat(actor,'dealt',cut);addStat(tc,'taken',cut);}
    smithAbsorb(tc,absorbed+cut,logLines);
    if(eligible){
      smithAfterHit(state,actor,tc,lost,absorbed,elem,logLines);
      smithReflect(tc,amount=>{
        if(actor.curHp<=0||actor.left)return 0;
        const mirror=shieldedHit(state,actor,amount,tid,false);
        smithAbsorb(actor,mirror.absorbed,logLines);
        const n=mirror.absorbed+mirror.lost;
        addStat(actor,'taken',n);addStat(tc,'dealt',n);
        if(actor.curHp<=0)pushDefeated(actor.id);
        return n;
      },logLines);
    }
    const shieldTag = absorbed > 0 ? `（护盾抵消 ${absorbed}）` : '';
    const connected=absorbed>0 || lost>0 && tc.raidArmorDamage==null || oldBarrier>(tc.miefa?.barrier??0) || (stance==='parry' && pipe.dmg>0);
    if(daomoMove && !connected)contact.delete(tid);
    if(!daomoMove && mf?.daomo?.charged && melee && tid===tidIn && connected)thunderFollowUp(state,mf,tc,logLines);
    const pierceTag = e.tag === 'pierce' ? '（穿透）' : '';
    logLines.push(`${actorName} ${label}${crit ? '·暴击' : ''} 命中 ${tb.name}，造成 ${lost} 点伤害${note}${shieldTag}${pierceTag}${envTag}。`);
    addStat(actor, 'dealt', lost + absorbed); addStat(tc, 'taken', lost + absorbed); noteMaxHit(state, opts.actorId, tid, lost + absorbed, label + (crit ? '·暴击' : ''));   // 打掉的护盾也算输出
    if (duel && !opts.probe) {
      const reduction = (1 - mitigation(actorBlock, defTier, pierce)) * 100;
      const channel = magic ? '法攻' : '物攻';
      const powerPct = Math.round(power / Math.max(1, atkTier) * 1000) / 10;
      const piercePct = pierce ? ' · 穿甲 ' + Math.round(100 * pierce) + '%' : '';
      const modifiers = [chargeMult > 1 && '蓄力 ×' + chargeMult, open && '破绽 +35%', tc.defending && '防御减半', boost > 0 && '聚能 +' + boost * 50 + '%'].filter(Boolean);
      logLines.push('  ↳ ' + channel + ' ' + atkTier + ' × ' + powerPct + '% · ' + (magic ? '法防 ' : '物防 ') + defTier + piercePct
        + '（减伤 ' + Number(reduction.toFixed(1)) + '%）' + (modifiers.length ? ' · ' + modifiers.join(' · ') : '') + '。');
    }
    if (duel && hits > 1) logLines.push('  ↳ 连击 ' + hits + ' 段，合并结算。');
    if (duel && !open && !applied.has(tid) && tc.curHp > 0 && lost + absorbed > 0 && !(daomoMove&&immune(state,tc))) {
      const rawPoise = poiseDamage(actorBlock, tb, e, magic, power / Math.max(1, atkTier), skillText);
      let impact = Math.round(rawPoise * (tc.defending ? .5 : stance === 'parry' && !magic ? .25 : 1));
      if(smithStopPush(tc,impact,skillText,logLines))impact=0;
      const charging = tc.charging?.name;
      const broke = wearPoise(tc, impact);
      logLines.push(broke ? tb.name + ' 韧性崩溃，露出破绽！' + (charging ? '「' + charging + '」蓄力被打断。' : '') :
        '  ↳ 破韧 ' + impact + '，' + tb.name + ' 剩余韧性 ' + tc.poise + '。');
    }
    if(daomoMove)connectDaomo(state,actor,tc,connected,stance|| (tc.defending?'defend':''),!!contact.get(tid)?.channeling,logLines);
    if(tc.miefa && melee && lost>0)miefaCounter(state,tc,actor,logLines,miefaDamage);
    if (stance === 'counter' && tc.curHp > 0 && actor.curHp > 0 && !daomoCounter(state,tc,logLines)) {
      const riposte = smithRiposte(tc,damagePipeline({ base: effCombatStats(tc, tb).patk * .85, atkTier: tb.patk, defTier: effCombatStats(actor, actorBlock).pdef, duelSource: tb, targetDefending: actor.defending }).dmg,logLines);
      const blocked = Math.min(actor.curShield, riposte);
      actor.curShield -= blocked;
      smithAbsorb(actor,blocked,logLines);
      const answer = damageHp(state,actor,riposte-blocked,tid).lost;
      addStat(tc, 'dealt', answer + blocked); addStat(actor, 'taken', answer + blocked);
      noteMaxHit(state, tid, opts.actorId, answer + blocked, '反击');
      logLines.push(tb.name + ' 反击命中' + actorName + '，造成 ' + answer + ' 点伤害。');
      if (actor.curHp <= 0) pushDefeated(opts.actorId);
      logLines.push(...fireBossPhases(state, opts.actorId));
    }
    if (sfxOn) playSfx(crit ? 'crit' : 'hit');
    // 元素反应副作用（真结算才执行；preview 只吃倍率）
    if (react.kind === 'steam') {
      tc.status = tc.status.filter((s) => !(s.tone === 'debuff' && !!s.combat?.dotPerRound && /燃烧|灼烧|点燃/.test(s.name || '')));
      logLines.push(`  ↳ 蒸汽反应：水汽轰散烈焰，${tb.name} 的燃烧被淬灭（本击伤害 +25%）。`);
    } else if (react.kind === 'shock' && !tc.controlWard) {
      tc.shockedOnce = true;
      if(duel)inflict(opts.actorId,tid,{tag:'stun',turns:1,resistType:'none'},'感电反应');
      else applyCombatStatus(tc, { name: '眩晕', emoji: '💫', tone: 'debuff', effect: '无法行动', rounds: 1, mod: { cannotAct: true }, toEnemy: true }, state.round, opts.actorId);
      logLines.push(`  ↳ 感电反应：毒素导电，${tb.name} 陷入【💫眩晕】（每场一次）。`);
    }
    if (e.tag === 'lifesteal' && lost > 0) {
      const heal = Math.max(1, Math.round(lost * 0.5));
      const before = actor.curHp; recoverLife(state,actor,heal,actorBlock.maxHp);
      if (actor.curHp > before) { logLines.push(`${actorName} 汲取 ${actor.curHp - before} 点生命。`); addStat(actor, 'healed', actor.curHp - before); }
    }
    const th = effThorns(tc);
    if (th > 0 && e.tag !== 'pierce' && actor.curHp > 0) {
      const { lost: sl } = damageHp(state,actor,th,tid);
      if (sl > 0) { logLines.push(`${tb.name} 的荆棘反弹 ${sl} 点伤害给 ${actorName}。`); addStat(tc, 'dealt', sl); addStat(actor, 'taken', sl); if (actor.curHp <= 0) pushDefeated(opts.actorId); }
    }
    if(mlDirect)afterMolianHit(state,actor,tc,tidIn,mlMove,lost,absorbed,!!applied.size,atkTier,
      logLines,(source,target,n,name,execute)=>molianImpact(state,source,target,n,name,!!execute,logLines,defeated));
    if (tc.curHp <= 0) pushDefeated(tid);
    logLines.push(...fireBossPhases(state, tid));   // BOSS 压过阶段线 → 转阶段（文案进战报「关键」段）
    // 条件触发：攻方命中 / 守方受击 / 击杀（触发产出的效果不再嵌套触发，避免递归）
    if (!duel || !applied.has(tid)) {
      fireTriggers('onHit', opts.actorId, tid);
      if(!duel || lost>0) fireTriggers('onHurt', tid, opts.actorId);
      applied.add(tid);
    }
    if (tc.curHp <= 0) fireTriggers('onKill', opts.actorId, tid);
  }

  // ── 条件触发系统（C）：fireTriggers 找匹配触发器 → condMet 判条件 → applyTriggerEffect 落地效果 ──
  function condMet(cond: TriggerCond | undefined, ownerId: string, otherId?: string, threshold = .3): boolean {
    if (!cond || cond === 'always') return true;
    const o = state.participants[ownerId]; const ob = state.initialState[ownerId];
    const t = otherId ? state.participants[otherId] : undefined; const tbb = otherId ? state.initialState[otherId] : undefined;
    switch (cond) {
      case 'targetBurning': return !!t?.status?.some(s=>s.combat?.tag==='burn'||(!s.combat?.tag && !!s.combat?.dotPerRound));
      case 'targetPoisoned': return !!t?.status?.some((s) => !!s.combat?.poisonStacks);
      case 'targetStunned': return !!t?.status?.some((s) => !!s.combat?.cannotAct);
      case 'targetLowHp': return !!t && !!tbb && t.curHp / Math.max(1, tbb.maxHp) <= threshold;
      case 'selfLowHp': return !!o && !!ob && o.curHp / Math.max(1, ob.maxHp) <= threshold;
      case 'selfHasShield': return (o?.curShield ?? 0) > 0;
      default: return true;
    }
  }

  function fireTriggers(event: TriggerEvent, ownerId: string, otherId?: string) {
    const ob = state.initialState[ownerId]; const owner = state.participants[ownerId];
    if (!ob || !owner || owner.left || owner.curHp <= 0) return;
    function proc(e:CombatEffect,source:string,key:string,channel?:CombatSpec['channel']){
      const mode=effectMode(e);
      if(mode==='allEnemy'||mode==='allAlly'||mode==='all'){
        const token=[event,ownerId,key].join('/');
        if(groupProcs.has(token))return false;
        groupProcs.add(token);
      }
      // 击倒后不能把本次命中的单体附加效果转移到另一名敌人。
      if(mode==='enemy' && otherId && event!=='onKill' && (state.participants[otherId]?.curHp??0)<=0)return false;
      const ids=statusTargetIds(state,ownerId,e,mode,otherId);
      let result=false;
      const atk = channel === 'magic' ? effCombatStats(owner, ob).matk : undefined;
      for(const id of ids)if(inflict(ownerId,id,e,source,atk,!!channel))result=true;
      return result;
    }
    if(duel)for(const s of ob.specials??[]){
      if(s.rule.kind==='status' && s.rule.trigger===event)proc(s.rule.effect,s.name,s.key);
    }
    const triggers=ob.triggers??[];
    for (let ti = 0; ti < triggers.length; ti++) {
      const t = triggers[ti];
      if (t.on !== event || !condMet(t.cond, ownerId, otherId, t.threshold)) continue;
      if (t.once && owner.firedOnce?.includes(ti)) continue;
      if ((owner.triggerReadyRound?.[ti] ?? 0) > state.round) continue;
      const chance = (t.chance ?? 1) * (t.mvuChannel || (duel && isStatusTag(t.effect.tag)) ? t.effect.chance ?? 1 : 1);
      if ((duel || t.mvuChannel) && isStatusTag(t.effect.tag)) {
        if (!proc({ ...t.effect, chance }, t.note || '触发效果', 'trigger/' + ti, t.mvuChannel)) continue;
      } else {
        if (chance < 1 && (opts.probe || rng() >= chance)) continue;
        if (!applyTriggerEffect(t.effect, ownerId, otherId, t.mvuChannel, t.note)) continue;
      }
      // 只有实际触发后才消耗场次和间隔。失败判定、预览不会写回原战局。
      if (t.once) owner.firedOnce = [...(owner.firedOnce ?? []), ti];
      if (t.cooldown) (owner.triggerReadyRound ??= {})[ti] = state.round + t.cooldown;
    }
  }

  function applyTriggerEffect(e: CombatEffect, ownerId: string, otherId?: string, channel?: CombatSpec['channel'], name?: string): boolean {
    const ownerC = state.participants[ownerId]; const ownerB = state.initialState[ownerId];
    if (!ownerC || !ownerB) return false;
    const toEnemy = ENEMY_TAGS.has(e.tag);
    let tgtId = toEnemy ? otherId : ownerId;                 // 朝敌效果→事件另一方；其余→自身
    if (toEnemy && !tgtId) tgtId = aliveIds(state, ownerB.side === 'player' ? 'enemy' : 'player')[0];
    if (!tgtId) return false;
    const tc = state.participants[tgtId]; const tbb = state.initialState[tgtId];
    if (!tc || !tbb || tc.left || (toEnemy && tc.curHp <= 0)) return false;
    const oAtk = effCombatStats(ownerC, ownerB)[channel === 'magic' ? 'matk' : 'patk'];
    const source = ownerB.name + (name ? '「' + name + '」' : '');
    const maxHp = channel ? tbb.maxHp : undefined;
    if (e.tag === 'deal' || e.tag === 'pierce' || e.tag === 'lifesteal' || e.tag === 'execute') {
      const defT = effCombatStats(tc, tbb)[channel === 'magic' ? 'mdef' : 'pdef'];
      const base = ((e.mult ?? 0) * oAtk + (e.flat ?? 0)) * (channel ? e.times ?? 1 : 1);
      let dmg = damagePipeline({ duelSource: duel ? ownerB : undefined, base, atkTier: oAtk, defTier: defT, pierce: e.pierce, targetDefending: tc.defending }).dmg;   // 素链：触发追加不吃攻方 buff/词缀/暴击（防触发滚雪球），但同吃破防保底/防御减半
      if (e.tag !== 'pierce' && tc.curShield > 0) { const ab = Math.min(tc.curShield, dmg); tc.curShield -= ab; smithAbsorb(tc,ab,logLines); dmg -= ab; }
      const { lost } = damageHp(state,tc,dmg,ownerId);
      if (lost > 0) logLines.push(`  ↳ ${source} 触发·对 ${tbb.name} 追加 ${lost} 点伤害。`);
      addStat(ownerC, 'dealt', lost); addStat(tc, 'taken', lost);
      if (e.tag === 'lifesteal' && lost > 0) { const b0 = ownerC.curHp; recoverLife(state,ownerC,Math.round(lost*.5),ownerB.maxHp); addStat(ownerC, 'healed', ownerC.curHp - b0); }
      if (tc.curHp <= 0) pushDefeated(tgtId);
      return true;
    }
    if (e.tag === 'heal') { const amt = healAmount(e, oAtk, maxHp); const b0 = tc.curHp; recoverLife(state,tc,amt,tbb.maxHp); if (tc.curHp > b0) { logLines.push(`  ↳ ${source} 触发·回复 ${tc.curHp - b0} 点生命。`); addStat(ownerC, 'healed', tc.curHp - b0); } return !channel || tc.curHp > b0; }
    if (e.tag === 'restore') {
      const before = tc.curEp;
      tc.curEp = Math.min(tbb.maxEp, tc.curEp + restoreAmount(e.flat, tbb.maxEp, oAtk, !!channel));
      if (channel && tc.curEp > before) logLines.push(source + ' 触发·回复 ' + (tc.curEp - before) + ' EP。');
      return !channel || tc.curEp > before;
    }
    if (e.tag === 'block') {
      const amt = Math.max(1, blockRaw(e, effCombatStats(tc, tbb).pdef, maxHp));
      if (duel) tc.shieldUntil = ownerId;
      tc.curShield += amt;
      tc.maxShield = Math.max(tc.maxShield, tc.curShield);
      if (channel) logLines.push(source + ' 触发·获得 ' + amt + ' 点护盾。');
      return true;
    }
    const tpl = buildStatusTpl(e.tag, e, oAtk);
    if(tpl && wardSealStatus(state,ownerId,tgtId,e,logLines))return false;
    if (tpl && !(tc.controlWard && tpl.mod.cannotAct)) { applyCombatStatus(tc, tpl, state.round, ownerId); logLines.push(`  ↳ ${source} 触发·使 ${tbb.name} ${tpl.tone === 'buff' ? '获得' : '陷入'}【${tpl.emoji}${tpl.name}】。`); return true; }
    return false;
  }
}

/* ── 出手预览（P0·数字可见）：与 settleAction/dealDamage 共用 damagePipeline 的**无副作用镜像**。
   供面板出手按钮与敌方意图预告显示"预计伤害/回复/护盾"（STS 式：把算式亮给玩家）。
   不模拟：护盾吸收(面板已显示目标护盾)、保护改道、触发器追加；暴击不掷骰（不传 rng）、单列 critTotal。
   伤害/治疗/护盾公式已单一来源（damagePipeline/healAmount/blockRaw），改公式无需再手动同步此处；
   仅剩 env 的技能文本拼接与 targets 选取逻辑仍与 settleAction 平行，改那两处才需要对齐。 */
export function actionTarget(skill?: Skill,duel=false):TargetMode {
  return skill ? (duel && specialTarget(skill)) || combatTargetMode(skill) : 'enemy';
}

export interface ActionPreview {
  specialEvents?: BattleState['specialEvents'];
  kind: 'damage' | 'heal' | 'block';
  total: number;          // 主数值（damage=全部伤害效果合计；heal/block=对应效果量）
  hits: number;           // 总段数（damage 连击+被动多段）
  critChance: number;     // 出手方暴击率（0=无）
  critTotal?: number;     // 全暴击时的总伤（有暴击率才给）
  executeReady?: boolean; // 含斩杀效果且目标已入斩杀线（该效果按补足击杀量计）
  chargeRounds?: number;  // 蓄力技：需先蓄 N 回合（total 为释放时伤害）
  hpLoss?: number;
  shieldLoss?: number;
  poiseLoss?: number;
  targetId: string;       // 实际用于预估的目标
}
/** 在隔离快照上试算。只回传会落到卡面上的变化，护卫接刀时归到承伤者。 */
/** 与实战共用目标、抗性和叠层逻辑。直击的附带效果展示命中后的概率，不泄露本手随机结果。 */
export function statusForecast(state:BattleState,actorId:string,targetId?:string,skill?:Skill):StatusPrediction[]{
  const c=state.participants[actorId];
  if((!state.rules && !skill?.numeric?.mvu) || !c || c.curHp<=0 || c.left || c.status.some(s=>s.combat?.cannotAct))return [];
  if (skill && !c.charging) {
    const block = state.initialState[actorId];
    if (!block || (isDomainSkill(skill) && !specialTarget(skill)) ||
      combatSkillPayment(c, block, skill, actorId === 'B1' ? combatPower(state) : undefined).reason) return [];
  }
  const result=settleAction({state,actorId,kind:skill?'skill':'attack',skillId:skill?.id,
    targetIds:targetId?[targetId]:[],probe:{skill,critical:false,statusOnly:true}}).state;
  return result.statusOdds??[];
}

function limitedTargets(ids: string[], skill?: Skill): string[] {
  const n = skill?.numeric?.maxTargets;
  return skill?.numeric?.mvu && n && Number.isInteger(n) && n > 0 ? ids.slice(0, n) : ids;
}

export function previewTargets(state: BattleState, actorId: string, targetId?: string, skill?: Skill, enchant=false): ActionPreview[] {
  const actor = state.participants[actorId], b = state.initialState[actorId];
  if (!actor || !b || actor.left || actor.curHp <= 0 || isDomainSkill(skill)) return [];
  if (skill && (!hasCombatAction(skill, !!state.rules)||actorId==='B1'&&isRoamSkill(skill)||blockedMolianSkill(actor.molian,skill))) return [];
  if (state.rules && skill && specialTarget(skill)) return []; // 非攻击的特殊技由 specialAction 预览。
  const mode = actionTarget(skill,!!state.rules);
  const enemy = b.side === 'player' ? 'enemy' : 'player';
  const side = mode === 'ally' || mode === 'self' || mode === 'allAlly' ? b.side : enemy;
  const group = mode === 'allAlly' || mode === 'allEnemy' || mode === 'all';
  const ids = group ? limitedTargets(aliveIds(state, side), skill) : [mode === 'self' ? actorId : targetId || (side === b.side ? actorId : aliveIds(state, side)[0])].filter(Boolean);
  if (!state.roam && !state.rules && !state.mechanic && !Object.values(state.participants).some(p=>p.miefa||p.molian||p.smith||p.enchant||p.jewel)) return ids.flatMap(id => {
    const p = previewAction(state, actorId, id, skill);
    return p ? [p] : [];
  });
  if (actor.status.some(s => s.combat?.cannotAct) || !ids.length) return [];
  const charge = skill && isChargeSkill(skill) ? chargeTurns(skill) : 0;
  const chances = b.passive?.critChance ?? 0;
  const simulate = (critical: boolean) => settleAction({
    state, actorId, kind: skill ? 'skill' : 'attack', skillId: skill?.id, targetIds: group ? [] : ids,
    ...(enchant&&!skill&&{itemId:ENCHANT_HIT}),
    probe: { skill, critical },
  }).state;
  const result = simulate(false);
  const critical = chances > 0 ? simulate(true) : null;
  const effects: CombatEffect[] = skill ? parseCombatSpec(skill).effects : [{ tag: 'deal', mult: 1 }];
  const hits = effects.reduce((sum, e) => sum + (STRIKE_TAGS.has(e.tag) ? (e.times ?? 1) + (e.tag === 'deal' ? b.passive?.extraHits ?? 0 : 0) : 0), 0);
  const rows: ActionPreview[] = [];
  for (const id of state.order) {
    const c = state.participants[id], after = result.participants[id];
    if (!c || c.left || c.curHp <= 0 || !after) continue;
    const events=result.specialEvents?.filter(e=>e.targetId===id);
    const delta = c.curHp - after.curHp;
    const shield = c.curShield - after.curShield;
    if (c.side === enemy && (delta > 0 || shield > 0 || events?.length || (ids.includes(id) && hits && !c.guardedBy))) {
      const hpLoss = Math.max(0,delta), shieldLoss = Math.max(0,shield);
      const crit = critical?.participants[id];
      rows.push({ kind: 'damage', targetId: id, hpLoss, shieldLoss, hits: hits || 1, ...(events?.length?{specialEvents:events}:{}),
        poiseLoss: Math.max(0,(c.poise ?? 0)-(after.poise ?? 0)), total: hpLoss+shieldLoss,
        chargeRounds: charge || undefined, critChance: chances,
        critTotal: crit ? Math.max(0,c.curHp-crit.curHp)+Math.max(0,c.curShield-crit.curShield) : undefined,
        executeReady: effects.some(e => e.tag === 'execute') && c.curHp <= state.initialState[id].maxHp * EXECUTE_THRESHOLD });
    } else if (c.side === b.side && (delta < 0 || shield < 0)) {
      rows.push({kind: delta < 0 ? 'heal' : 'block', total: delta < 0 ? -delta : -shield, hits: 1, targetId: id, critChance: 0});
    }
  }
  return rows.sort((a,b) => Number(b.kind === 'damage') - Number(a.kind === 'damage'));
}

export function previewAction(state: BattleState, actorId: string, targetIdIn?: string, skillIn?: Skill): ActionPreview | null {
  if (state.roam || state.rules === 'duel-v2' || state.mechanic || Object.values(state.participants).some(p=>p.miefa||p.molian||p.smith||p.enchant||p.jewel)) return previewTargets(state, actorId, targetIdIn, skillIn)[0] ?? null;
  const actor = state.participants[actorId]; const actorBlock = state.initialState[actorId];
  if (!actor || !actorBlock || actor.left) return null;
  const power = combatPower(state);
  const effCombatStats = (c: Combatant, b: CombatStatBlock) => combatStats(c, b, power);
  const payment = skillIn && combatSkillPayment(actor, actorBlock, skillIn, power);
  if (payment?.nonCombat) return null;
  const skill = payment?.reason ? undefined : skillIn;
  const resBoostMult = skill && payment?.bar ? RES_BOOST_MULT : 1;
  if (skill && isDomainSkill(skill)) return null;   // 领域：持续场效果，不做单点数值预览
  const spec: CombatSpec = skill ? parseCombatSpec(skill as any) : { target: 'enemy', effects: [{ tag: 'deal', mult: 1.0, times: 1 }] };
  const mvu = !!skill?.numeric?.mvu;
  const magic = isMagicSkill(skill);
  const pvSkillText = skill ? `${skill.name ?? ''}${skill.skillType ?? ''}${skill.damage ?? ''}${skill.effect ?? ''}` : '';
  const env = bfElementMult(state.battlefieldAffixes, pvSkillText);   // 战场词缀元素倍率（镜像 settleAction）
  const elem = skillElement(pvSkillText);                              // 元素反应通道（镜像）
  const myEff = effCombatStats(actor, actorBlock);
  const atkTier = magic ? myEff.matk : myEff.patk;
  const myPassive: PassiveMod = actorBlock.passive ?? {};
  const chargeRounds = skill && isChargeSkill(skill) ? chargeTurns(skill) : 0;
  const chargeMult = chargeRounds > 0 ? 1 + 0.8 * chargeRounds : 1;   // 与 settleAction 蓄力释放倍率一致
  const enemySide: Side = actorBlock.side === 'player' ? 'enemy' : 'player';

  const dmgTags = new Set<CombatTag>(['deal', 'pierce', 'lifesteal', 'execute', 'detonate']);
  const dmgEffects = spec.effects.filter((e) => dmgTags.has(e.tag));
  if (dmgEffects.length > 0) {
    const targetId = (targetIdIn && state.participants[targetIdIn] && !state.participants[targetIdIn].left && state.initialState[targetIdIn]?.side === enemySide)
      ? targetIdIn : aliveIds(state, enemySide)[0];
    if (!targetId) return null;
    const tc = state.participants[targetId]; const tb = state.initialState[targetId];
    if (!tc || !tb) return null;
    if (intercepted(attackMechanics(skill,actor.status), tc.status)) return { kind:'damage', total:0, hits:0, critChance:0, targetId };
    const tEff = effCombatStats(tc, tb);
    const defTier = magic ? tEff.mdef : tEff.pdef;
    const tPass: PassiveMod = tb.passive ?? {};
    const react = elementReaction(elem, tc);   // 元素反应倍率镜像（副作用只在真结算）
    let total = 0, hits = 0, critTotal = 0, executeReady = false;
    for (const e of dmgEffects) {
      if (e.tag === 'execute' && tc.curHp / Math.max(1, tb.maxHp) <= EXECUTE_THRESHOLD) { executeReady = true; total += tc.curHp; critTotal += tc.curHp; hits += 1; continue; }
      if (e.tag === 'detonate') {   // 引爆预览：目标当前 DoT 未来总量 ×1.5（无 DoT=0，不占段数）
        const amt = reducedDamage(tc, Math.round(detonatableAmount(tc, state.round, bfNum(state.battlefieldAffixes, 'burnDotMult'), bfNum(state.battlefieldAffixes, 'poisonDotMult')) * 1.5));
        if (amt > 0) { total += amt; critTotal += amt; hits += 1; }
        continue;
      }
      const { dmg, critDmg } = damagePipeline({
        base: (e.mult ?? 0) * atkTier + (e.flat ?? 0), atkTier, defTier,
        strengthStacks: effStr(actor), attackerWeak: hasWeak(actor), targetVulnerable: hasVuln(tc),
        chargeMult, envMult: env.mult * react.mult * alchemyFireFactor(state,tc.id,elem), resBoostMult,
        dmgDealtPct: myPassive.dmgDealtPct, dmgTakenPct: tPass.dmgTakenPct, pierce: Math.max(myPassive.pierce ?? 0, e.pierce ?? 0),
        targetDefending: tc.defending,
        critMult: myPassive.critMult,   // 不传 rng：预览不掷暴击，critDmg 单列
      });
      const times = Math.max(1, (e.times ?? 1) + (e.tag === 'deal' ? (myPassive.extraHits ?? 0) : 0));
      total += reducedDamage(tc, dmg) * times; hits += times;
      critTotal += reducedDamage(tc, critDmg) * times;
    }
    const cc = myPassive.critChance ?? 0;
    return { kind: 'damage', total, hits, critChance: cc, critTotal: cc > 0 ? critTotal : undefined, executeReady: executeReady || undefined, chargeRounds: chargeRounds || undefined, targetId };
  }
  const healE = spec.effects.find((e) => e.tag === 'heal');
  if (healE) {
    const tid = (targetIdIn && state.participants[targetIdIn] && state.initialState[targetIdIn]?.side === actorBlock.side) ? targetIdIn : actorId;
    const amt = healAmount(healE, atkTier, mvu ? state.initialState[tid].maxHp : undefined);
    return { kind: 'heal', total: amt, hits: 1, critChance: 0, targetId: tid };
  }
  const blockE = spec.effects.find((e) => e.tag === 'block');
  if (blockE) {
    const tid = (targetIdIn && state.participants[targetIdIn] && state.initialState[targetIdIn]?.side === actorBlock.side) ? targetIdIn : actorId;
    const tc = state.participants[tid]; const tb = state.initialState[tid];
    if (!tc || !tb) return null;
    const defT = effCombatStats(tc, tb).pdef;
    const amt = Math.max(1, Math.round((blockRaw(blockE, defT, mvu ? tb.maxHp : undefined) + dexterityBonus(effDex(tc), defT)) * bfNum(state.battlefieldAffixes, 'blockMult')));
    return { kind: 'block', total: amt, hits: 1, critChance: 0, targetId: tid };
  }
  return null;
}

/* 推进回合：标记被击败者，跳过死亡/离场者，必要时进入下一轮（回合数+1、清防御姿态/护盾、冷却-1） */
export function advanceTurn(prev: BattleState, manualAlly = false): BattleState {
  const state: BattleState = structuredClone(prev);
  const isOut = (id: string) => {
    const p = state.participants[id];
    return !p || p.left || p.curHp <= 0;
  };
  // 行动次数与全场轮次分开。已行动目标吃到的眩晕，也必须真正跳过下一手。
  const acted = state.participants[state.order[state.turn]];
  if (acted && (state.rules || acted.controlWard || acted.status.some(s => s.combat?.actionTimed))) {
    if (state.rules) finishDebuffs(acted);
    acted.controlWard = acted.status.some(s => s.combat?.cannotAct && (state.rules || s.combat.actionTimed));
    acted.status = acted.status.filter(s => {
      if (!state.rules && !s.combat?.actionTimed) return true;
      if (s.combat?.actionTimed) {
        if (s.durationTurns == null || s.combat.grantedToSelf === state.round) return true;
      } else if (!s.combat?.cannotAct && !s.combat?.silenced && !s.combat?.taunt) return true;
      s.durationTurns = (s.durationTurns ?? 1) - 1;
      s.startTurn = state.round;
      return s.durationTurns > 0;
    });
  }
  let guard = 0;
  do {
    state.turn += 1;
    if (state.turn >= state.order.length) {
      state.turn = 0;
      // 点名在下一轮开始的持续效果、领域与燃域之后结算。先留存最后一手后的余额，
      // 届时若保护者已倒下，仍可按被点名者自己的防御和盾结算。
      const mark = state.raid?.progress.marked;
      if (mark && mark.round === state.round && !state.rules) {
        const guard = hitRecipient(state, mark.id, 'BOSS');
        mark.cover = {};
        for (const id of new Set([mark.id, guard])) {
          const p = state.participants[id];
          if (p) mark.cover[id] = { guardedBy: p.guardedBy, defending: p.defending, curShield: p.curShield };
        }
      }
      if(state.seal)sealRound(state);
      if(state.roam)roamRound(state);
      state.round += 1;
      // 新一轮：清防御姿态、清护盾（STS 式格挡每回合重置）、冷却递减
      for (const id of Object.keys(state.participants)) {
        const p = state.participants[id];
        if (!state.rules) {
          p.defending = false; p.guardedBy = undefined;
          p.curShield = p.maxShield = smithLayerTotal(p);
        }
        for (const k of Object.keys(p.cooldowns)) {
          p.cooldowns[k] = Math.max(0, p.cooldowns[k] - 1);
          if (p.cooldowns[k] === 0) delete p.cooldowns[k];
        }
      }
      tickRoundStart(state);
      if (state.rules && checkEnd(state)) break;   // 持续伤害/治疗 + 状态过期 + 小回蓝 + 领域结算
    }
    guard += 1;
  } while (isOut(state.order[state.turn]) && guard < state.order.length * 4 + 8);

  const cur = state.order[state.turn];
  if(state.participants[cur])smithBeginTurn(state.participants[cur]);
  if (state.rules && state.participants[cur]) {
    advanceMarks(state,cur);
    const next = state.participants[cur];
    next.defending = false;
    delete next.stance;
    for (const p of Object.values(state.participants)) {
      if (p.guardedBy === cur || (p.guardedBy && isOut(p.guardedBy))) delete p.guardedBy;
      if (p.shieldThrough && p.curShield === 0) delete p.shieldThrough;
      if (p.shieldThrough && p.shieldThrough >= state.round) continue;
      if ((p.shieldUntil ?? p.id) === cur || (p.shieldUntil && isOut(p.shieldUntil))) {
        delete p.shieldThrough;
        p.curShield = p.maxShield = smithLayerTotal(p);
        delete p.shieldUntil;
      }
    }
  }
  const curSide = cur ? (state.participants[cur]?.side ?? 'player') : 'player';
  state.stage = playerControlled(cur, curSide, manualAlly) ? 'awaiting_player' : 'awaiting_npc';
  return state;
}

/* 胜负判定：某一方全部 HP≤0 或离场 → 对方获胜 */
export function checkEnd(state: BattleState): Side | null {
  if (state.retreat) return null;
  const alive = (side: Side) => Object.values(state.participants)
    .some((p) => p.side === side && !p.left && p.curHp > 0);
  const playerAlive = alive('player');
  const enemyAlive = alive('enemy');
  if (!enemyAlive) return 'player';
  if (!playerAlive) return 'enemy';
  return null;
}

/* 当前行动者 id */
export function currentActorId(state: BattleState): string | undefined {
  return state.order[state.turn];
}

/* 存活参战者（某方），用于 AI 选目标/兜底 */
export function aliveIds(state: BattleState, side: Side): string[] {
  return state.order.filter((id) => state.participants[id]?.side === side && !state.participants[id]?.left && state.participants[id]?.curHp > 0);
}

/* 把一条结算明细写成 log entry payload */
export function makeActionLog(round: number, actorId: string, text: string, narration?: string, dialogue?: string) {
  return { id: newLogId(), round, type: 'action' as const, actorId, text, narration, dialogue, timestamp: Date.now() };
}
