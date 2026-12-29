import { playerTeamAttrBonus, playerTeamPerkAbilities } from '../store/adventureTeamStore';
import { playerTreeAttrBonus } from '../store/skillTreeStore';
import { gradeToNum, type InventoryItem } from '../store/itemStore';
import type { NpcRecord, NpcOwnedItem } from '../store/npcStore';
import type { PlayerAttrs, PlayerProfile } from '../store/playerStore';
import { computeAttrBreakdown, withAttrDelta } from './attrBonus';
import { attrCapForTier, computeDerived, computeVitalBreakdown, lvFromRealm, ratioOf, realAttrMult, resolvedVitalLimits } from './derivedStats';
import { effectiveCombatStat } from './enhanceEngine';
import { setAttrEntries } from './setBonus';
import { sumStatusAttrs } from './statusAttrs';

type Gear = InventoryItem | NpcOwnedItem;
type Ability = { name?: string; effect?: string; desc?: string; attrBonus?: string };

// 面板、正文和入场共享一次计算。虚拟套装条目只参加六维计算，不能再当一件装备获得品级攻防。
function resolveStats(
  ordinary: PlayerAttrs, allocation: Partial<PlayerAttrs> | undefined, tier: string | undefined, level: number, ratio: ReturnType<typeof ratioOf>,
  equipped: Gear[], skills: Ability[], traits: Ability[], vitalTraits = traits, enemy?: NpcRecord['enemyStats'],
) {
  const base = withAttrDelta(ordinary, allocation);
  const cap = attrCapForTier(tier, level);
  const realMult = realAttrMult(tier, level);
  const sources = [...equipped, ...setAttrEntries(equipped)];
  const breakdown = computeAttrBreakdown(base, skills, traits, sources, cap);
  const attrs: PlayerAttrs = {
    str: breakdown.str.total, agi: breakdown.agi.total, con: breakdown.con.total,
    int: breakdown.int.total, cha: breakdown.cha.total, luck: breakdown.luck.total,
  };
  const combatAttrs = {
    str: attrs.str * realMult, agi: attrs.agi * realMult, con: attrs.con * realMult,
    int: attrs.int * realMult, cha: attrs.cha * realMult, luck: attrs.luck,
  };
  const limits = resolvedVitalLimits(attrs, equipped, skills, vitalTraits, realMult, ratio);
  return {
    attrs, combatAttrs, breakdown, realMult, ...limits,
    // 切回普通加点视图时，单独展示未叠加真实属性点的数值，避免把已分配的点数再次写入基础值。
    get ordinaryBreakdown() {
      return allocation ? computeAttrBreakdown(ordinary, skills, traits, sources, cap) : breakdown;
    },
    get derived() {
      const values = computeDerived(combatAttrs, level, equipped.map(it => ({
        category: it.category, grade: (it.numeric?.grade as number) ?? gradeToNum(it.gradeDesc),
        combatStat: effectiveCombatStat(it),
      })));
      if (enemy?.patk != null) values.patk = enemy.patk;
      if (enemy?.pdef != null) values.pdef = enemy.pdef;
      return values;
    },
    get derivedNoEq() { return computeDerived(combatAttrs, level, []); },
    vitalBreakdown(kind: 'hp' | 'ep') {
      return computeVitalBreakdown(kind, base, equipped, skills, vitalTraits, realMult, ratio, attrs);
    },
  };
}

export function playerCombatStats(profile: PlayerProfile, equipped: InventoryItem[], skills: Ability[] = [], traits: Ability[] = [],
  bars?: Parameters<typeof ratioOf>[0]) {
  const tree = withAttrDelta(profile.attrs, playerTreeAttrBonus());
  const team = withAttrDelta(tree, playerTeamAttrBonus());
  const base = withAttrDelta(team, sumStatusAttrs(profile.statusEffects));
  // 团队六维已加入基础值。团队的上限词条仅参与 HP/EP，不再重复解析属性。
  return resolveStats(base, profile.realAttrs, profile.tier, profile.level, ratioOf(bars ?? profile), equipped, skills, traits, [...traits, ...playerTeamPerkAbilities()]);
}

export function npcCombatStats(npc: NpcRecord | undefined, skills: Ability[] = [], traits: Ability[] = []) {
  const base = withAttrDelta(npc?.attrs, sumStatusAttrs(npc?.statusEffects));
  const equipped = (npc?.items ?? []).filter(it => it.equipped);
  const enemy = npc?.enemyStats;
  const stats = resolveStats(base, npc?.realAttrs, npc?.realm, lvFromRealm(npc?.realm), ratioOf(npc), equipped, skills, traits, traits, enemy);
  if (!npc?.attrs) {
    stats.maxHp = npc?.maxHp ?? stats.maxHp;
    stats.maxEp = npc?.maxMp ?? stats.maxEp;
  }
  if (enemy?.maxHp != null && !Object.keys(npc?.hpRatio ?? {}).length) stats.maxHp = enemy.maxHp;
  if (enemy?.maxEp != null && !Object.keys(npc?.epRatio ?? {}).length) stats.maxEp = enemy.maxEp;
  return stats;
}
