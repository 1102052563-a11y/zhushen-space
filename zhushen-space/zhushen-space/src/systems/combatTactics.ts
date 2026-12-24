import type { CombatActionKind, CombatStatBlock, Combatant } from '../store/combatStore';
import type { Skill } from '../store/characterStore';
import { normalizeTier, realmFromLevel, TIERS } from './derivedStats';
import { parseCombatSpec, type CombatEffect } from './combatTags';

const clamp = (lo: number, n: number, hi: number) => Math.min(hi, Math.max(lo, n));

// 同阶标靶只用于确定护甲曲线、技能消耗和新装备预算，绝不反向按玩家当前战力缩放敌人。
const BASE = [30, 60, 90, 120, 160, 190, 225, 275, 400, 800, 1800, 3300, 6500, 10000];
export function tierReference(b: Pick<CombatStatBlock, 'tier'|'level'>) {
  const i = Math.max(0, TIERS.indexOf((normalizeTier(b.tier) || realmFromLevel(b.level)) as typeof TIERS[number]));
  const a = BASE[i] * (i >= 3 ? 5 : 1);
  const lv = [5,15,25,35,45,55,65,75,85,95,105,120,140,155][i];
  return { standard: BASE[i], atk: a*4 + lv*2, defense: a*3 + lv*2, ep: a*15, hp: a*20 };
}
export function mitigation(b: Pick<CombatStatBlock,'tier'|'level'>, def: number, pierce = 0) {
  const k = tierReference(b).defense * 2;
  return k / (k + Math.max(0, def) * (1 - clamp(0, pierce, 1)));
}

const grades = [
  [/普通|入门|人阶|黄阶|白色/,1.2,.04,0], [/精良|绿色/,1.45,.06,0],
  [/稀有|精通|玄阶|蓝色/,1.75,.09,1], [/史诗|大师|地阶|紫色/,2.15,.13,2],
  [/传说|金色/,2.6,.17,3], [/奥义|宗师|天阶/,3.2,.23,4], [/极境|极道/,4,.30,5],
] as const;
export function skillBudget(skill: Skill) {
  const hints = [skill.level, skill.rarity, skill.skillType].join(' ');
  const grade = grades.slice().reverse().find(g => g[0].test(hints));
  const spec = parseCombatSpec(skill);
  const aoe = [spec.target, ...spec.effects.map(e => e.target)].some(t => t === 'allEnemy' || t === 'all');
  const control = spec.effects.some(e => e.tag === 'stun');
  const utility = spec.effects.some(e => ['weak','vulnerable','heal','sunder','poison','burn','silence','lifesteal','block','atkDown','defDown','bleed','wound','corrosion'].includes(e.tag));
  const ceiling = (grade?.[1] ?? 1.75) * (aoe ? .65 : 1) * (control ? .7 : utility ? .85 : 1);
  return { ceiling, rate: grade?.[2] ?? .07, minCd: Math.max(grade?.[3] ?? 0, control ? 2 : 0) };
}
export function duelCost(skill: Skill, b: CombatStatBlock, authored: number) {
  return Math.max(authored, Math.round(tierReference(b).ep * skillBudget(skill).rate));
}
export function duelCooldown(skill: Skill, cd: number, reduction: number) {
  const n = Math.max(0, Math.max(cd, skillBudget(skill).minCd) - reduction);
  // 本轮结束会立刻减一，实际冷却 N 次自己的行动。
  return n > 0 ? n + 1 : 0;
}
export const STRIKE_TAGS = new Set(['deal','lifesteal','pierce','execute']);
export function budgetScale(skill: Skill | undefined, effects: CombatEffect[], atk: number) {
  if (!skill) return 1;
  const weight = effects.reduce((sum, e) => STRIKE_TAGS.has(e.tag)
    ? sum + ((e.mult ?? 0) + (e.flat ?? 0) / Math.max(1, atk)) * (e.times ?? 1) : sum, 0);
  return weight > 0 ? Math.min(1, skillBudget(skill).ceiling / weight) : 1;
}
export function contest(a: number, b: number) {
  return a + b <= 0 ? 1 : Math.max(0, 2 * a / (a + b));
}
export function dodgeRate(a: CombatStatBlock, b: CombatStatBlock) {
  return Math.round(clamp(15, 55 * contest(a.attrs.agi, b.attrs.agi), 85));
}
export function parryReduction(a: CombatStatBlock, b: CombatStatBlock) {
  return Math.round(clamp(25, 75 * contest(a.attrs.str, b.attrs.str), 95));
}
export function tacticHint(kind: CombatActionKind, actor: CombatStatBlock, enemy?: CombatStatBlock) {
  if (kind === 'parry') return '下次物理直击减伤' + (enemy ? '约 ' + parryReduction(actor, enemy) + '%' : ' 25%～95%') + '，按双方力量判定';
  if (kind === 'dodge') return '按敏捷避开下一次直击' + (enemy ? '，对该敌成功率 ' + dodgeRate(actor, enemy) + '%' : '，成功率 15%～85%');
  if (kind === 'counter') return '下次直击减伤 25%，存活时以 85% 物攻还击一次';
  if (kind === 'defend') return '至下次行动前直击减半，恢复 EP';
  if (kind === 'protect') return '至下次行动前代队友承受直击，伤害减半';
  return '';
}
export function poiseDamage(a: CombatStatBlock, b: CombatStatBlock, e: CombatEffect, magic: boolean, mult: number, text: string) {
  const pressure = magic ? contest(a.attrs.int, (b.attrs.int+b.attrs.cha)/2) : contest(a.attrs.str, b.attrs.con);
  const weight = /重击|重斩|盾击|碎甲|崩|重锤|破势|破阵/.test(text) ? 40 : e.tag === 'pierce' ? 20 : clamp(15, 19 * mult, 34);
  return Math.max(1, Math.round(weight * pressure));
}
export function wearPoise(c: Combatant, amount: number) {
  if (!c.maxPoise || c.exposed || c.curHp <= 0) return false;
  c.poise = Math.max(0, (c.poise ?? c.maxPoise) - amount);
  if (c.poise > 0) return false;
  c.exposed = true;
  delete c.charging;
  delete c.stance;
  c.defending = false;
  return true;
}

