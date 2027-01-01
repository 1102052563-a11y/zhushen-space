import { playerTeamPerkAbilities } from '../store/adventureTeamStore';
import { permanentCombatBonus } from '../store/gameStore';
import { useCharacters } from '../store/characterStore';
import { playerTreeAttrBonus } from '../store/skillTreeStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { equipmentGradeNumber, type InventoryItem } from '../store/itemStore';
import type { NpcRecord, NpcOwnedItem } from '../store/npcStore';
import type { PlayerAttrs, PlayerProfile, StatusEffect } from '../store/playerStore';
import { ATTR_KEYS, attributeBonus, resolveAttributes, withAttrDelta, type AttributePart, type StatDetail } from './attrBonus';
import { attrCapForTier, computeVitalBreakdown, derivedBase, lvFromRealm, ratioOf, realAttrMult,
  resolveDerived, resolvedVitalLimits, type DerivedStats } from './derivedStats';
import { activeSetBonuses } from './setBonus';
import { bonusTexts, type BonusSource } from './statSources';
import { statusBonus } from './statusAttrs';

type Gear = InventoryItem | NpcOwnedItem;
// 已服用的永久药只由副职回执派生，换装、重算、读档都不把上限再加一遍。
function alchemyVitals(): BonusSource[] {
  const s = useSubProfTree.getState().progress.B1?.alchemy;
  if (s?.version !== 1 || !(s.original || s.apprentice || s.pharmacy) || !s.doses) return [];
  const result: BonusSource[] = [];
  const add = (name: string, effect: string) => result.push({ name, effect, sourceLabel: '炼金药剂' });
  if (s.doses['圣痕药剂'] === 1) add('圣痕药剂', '生命上限+100');
  if (s.doses['生命特性·01号'] === 1) add('生命特性·01号', '生命上限+1000，法力上限+400');
  const count = s.doses['上古秘药'];
  if (count === 1 || count === 2) add('上古秘药', '生命上限+' + (count * 2500));
  if (s.doses['太阳秘药'] === 1) add('太阳秘药', s.flags?.includes('太阳秘药·巅峰') ? '生命上限+11%' : '生命上限+6%');
  return result;
}

const named = (item: BonusSource) => item.sourceLabel + (item.name ? ' · ' + item.name : '');
function titleBonuses(id: string) {
  const title = useCharacters.getState().characters[id]?.titles?.find(t => t.equipped);
  if (!title) return [];
  return [title.effect, title.bonusEffect].filter(Boolean).map(effect => ({
    sourceLabel: '称号', name: title.name, effect,
  }));
}

function gearAttributes(it: Gear): AttributePart[] {
  if (it.condBonus) return [];
  const { gems } = bonusTexts(it, true);
  const item = gems.length ? { ...it, gems: [] } : it;
  return [
    { name: '装备 · ' + it.name, kind: 'equip', ...attributeBonus(item, true) },
    ...gems.map((effect, i) => ({
      name: '宝石 · ' + (it.gems?.[i]?.name || it.name), kind: 'equip' as const, ...attributeBonus({ effect }),
    })),
  ];
}

function resolveStats(
  id: string, raw: PlayerAttrs | undefined, allocation: Partial<PlayerAttrs> | undefined,
  tier: string | undefined, level: number, ratio: ReturnType<typeof ratioOf>, effects: StatusEffect[] | undefined,
  equipped: Gear[], skills: BonusSource[], traits: BonusSource[], enemy?: NpcRecord['enemyStats'],
) {
  const base = withAttrDelta(raw);
  const cap = attrCapForTier(tier, level);
  const realMult = realAttrMult(tier, level);
  const permanent = id === 'B1' ? permanentCombatBonus() : undefined;
  const sets = activeSetBonuses(equipped);
  const titles = titleBonuses(id);
  const team = id === 'B1' ? playerTeamPerkAbilities().map(p => ({ ...p, name: p.desc, sourceLabel: '冒险团' })) : [];
  const statuses = (effects ?? []).map(statusBonus);
  const learned = skills.map(s => ({ ...s, sourceLabel: '技能' }));
  const talents = traits.map(t => ({ ...t, sourceLabel: '天赋' }));
  const bonus = (it: BonusSource, kind: AttributePart['kind']): AttributePart => ({
    name: named(it), kind, ...attributeBonus(it),
  });
  const nonGear: AttributePart[] = [
    { name: '技能树与星核', kind: 'base', flat: playerTreeAttrBonus(id), pct: {} },
    ...team.map(t => bonus(t, 'base')),
    ...learned.map(s => bonus(s, 'skill')),
    ...talents.map(t => bonus(t, 'talent')),
    ...titles.map(t => bonus(t, 'base')),
    ...statuses.map(({ source, flat, pct }) => ({ name: named(source), kind: 'base' as const, flat, pct })),
  ];
  const gear = [...equipped.flatMap(gearAttributes), ...sets.map(t => bonus(t, 'equip'))];
  const direct: AttributePart = { name: '真实属性直加', kind: 'base', flat: allocation ?? {}, pct: {} };
  const parts = [direct, ...nonGear, ...gear];
  const resolved = resolveAttributes(base, parts, cap);
  const { attrs, breakdown } = resolved;
  const scaled = (a: PlayerAttrs) => ({
    str: a.str * realMult, agi: a.agi * realMult, con: a.con * realMult,
    int: a.int * realMult, cha: a.cha * realMult, luck: a.luck,
  });
  const combatAttrs = scaled(attrs);
  const extras: BonusSource[] = [...talents, ...team, ...titles, ...statuses.map(s => s.source)];
  if (id === 'B1') extras.push(...alchemyVitals());
  const equipment = [...equipped, ...sets];
  const limits = resolvedVitalLimits(attrs, equipment, learned, extras, realMult, ratio);
  // 正文明确给出的单体数值已包含装备。只覆盖指定项，血蓝自定义公式优先。
  if (enemy?.maxHp != null) limits.maxHp = enemy.maxHp;
  if (enemy?.maxEp != null) limits.maxEp = enemy.maxEp;
  // 只读六维或上限时无需解析攻防，也无需构造不含真实点和空装两套对照。
  let ordinary: typeof resolved | undefined, combat: ReturnType<typeof resolveDerived> | undefined;
  function ordinaryView() {
    return ordinary ??= allocation ? resolveAttributes(base, [...nonGear, ...gear], cap) : resolved;
  }
  function attackAndDefense() {
    if (combat) return combat;
    combat = resolveDerived(combatAttrs, level, equipped.map(it => ({
      ...it, grade: equipmentGradeNumber(it),
    })), [...learned, ...extras, ...sets], permanent);
    if (enemy?.patk != null) combat.stats.patk = enemy.patk;
    if (enemy?.pdef != null) combat.stats.pdef = enemy.pdef;
    return combat;
  }
  return {
    attrs, combatAttrs, breakdown, realMult, ...limits,
    get ordinaryBreakdown() { return ordinaryView().breakdown; },
    get derived() { return attackAndDefense().stats; },
    get derivedNoEq() {
      const naked = resolveAttributes(base, [direct, ...nonGear], cap);
      return resolveDerived(scaled(naked.attrs), level, [], [...learned, ...extras], permanent).stats;
    },
    attrBreakdown(key: keyof PlayerAttrs, showOrdinary = false) {
      return (showOrdinary ? ordinaryView() : resolved).details[key];
    },
    derivedBreakdown(key: keyof DerivedStats): StatDetail {
      const { stats, changes } = attackAndDefense();
      if ((key === 'patk' || key === 'pdef') && enemy?.[key] != null) {
        return { base: stats[key], items: [], total: stats[key], enemyFinal: true };
      }
      const initial = derivedBase(scaled(base), level)[key];
      const items: StatDetail['items'] = [];
      // 力敏取大、阶位封顶、百分比、四舍五入均非线性。按来源逐步重算，差额就是实际贡献。
      let previous = derivedBase(scaled(resolveAttributes(base, [], cap).attrs), level)[key];
      if (previous !== initial) items.push({ name: '阶位上限', amount: previous - initial });
      const sum: AttributePart = { name: '', kind: 'base', flat: {}, pct: {} };
      for (const part of parts) {
        if (!Object.keys(part.flat).length && !Object.keys(part.pct).length) continue;
        for (const k of ATTR_KEYS) {
          if (part.flat[k]) sum.flat[k] = (sum.flat[k] ?? 0) + part.flat[k]!;
          if (part.pct[k]) sum.pct[k] = (sum.pct[k] ?? 0) + part.pct[k]!;
        }
        const current = resolveAttributes(base, [sum], cap).attrs;
        const next = derivedBase(scaled(current), level)[key];
        if (next !== previous) items.push({ name: part.name + '（六维换算）', amount: next - previous });
        previous = next;
      }
      for (const m of changes) if (m.key === key) items.push({ name: m.name, amount: m.value });
      return { base: initial, items, total: stats[key] };
    },
    vitalBreakdown(kind: 'hp' | 'ep') {
      const fixed = kind === 'hp' ? enemy?.maxHp : enemy?.maxEp;
      if (fixed != null) return {
        kind, attrBase: 0, realMult: 1, flatItems: [], flatTotal: 0, pctItems: [], pctTotal: 0, pctAdd: 0,
        crossItems: [], crossTotal: 0, total: fixed, enemyFinal: true,
      };
      return computeVitalBreakdown(kind, base, equipment, learned, extras, realMult, ratio, attrs);
    },
  };
}

export function playerCombatStats(profile: PlayerProfile, equipped: InventoryItem[], skills: BonusSource[] = [], traits: BonusSource[] = [],
  bars?: Parameters<typeof ratioOf>[0]) {
  return resolveStats('B1', profile.attrs, profile.realAttrs, profile.tier, profile.level, ratioOf(bars ?? profile),
    profile.statusEffects, equipped.filter(it => it.equipped), skills, traits);
}

export function npcCombatStats(npc: NpcRecord | undefined, skills: BonusSource[] = [], traits: BonusSource[] = []) {
  const enemy = npc?.enemyStats && {
    ...npc.enemyStats,
    maxHp: Object.keys(npc.hpRatio ?? {}).length ? undefined : npc.enemyStats.maxHp,
    maxEp: Object.keys(npc.epRatio ?? {}).length ? undefined : npc.enemyStats.maxEp,
  };
  const stats = resolveStats(npc?.id ?? '', npc?.attrs, npc?.realAttrs, npc?.realm, lvFromRealm(npc?.realm), ratioOf(npc),
    npc?.statusEffects, (npc?.items ?? []).filter(it => it.equipped), skills, traits, enemy);
  if (!npc?.attrs) {
    stats.maxHp = enemy?.maxHp ?? npc?.maxHp ?? stats.maxHp;
    stats.maxEp = enemy?.maxEp ?? npc?.maxMp ?? stats.maxEp;
  }
  return stats;
}
