import { equipmentGradeNumber } from '../store/itemStore';
import { tierReference } from './combatTactics';
import { lvFromRealm } from './derivedStats';

// 顺序与 ITEM_GRADES 一致。前两列是同品级低分与高分时占同阶基准的百分比。
// 永恒、创世无固定上限，超过参考区间时停止增长，不按极端评分无限放大。
const ranges = [
  [5, 10, 1, 10], [10, 15, 11, 30], [15, 22, 31, 70], [22, 30, 71, 150],
  [25, 33, 151, 260], [28, 36, 261, 310], [30, 40, 311, 400], [35, 45, 401, 530],
  [40, 50, 531, 700], [50, 60, 701, 1000], [60, 70, 1001, 1500], [70, 80, 1501, 3000],
  [80, 90, 3001, 8000], [90, 100, 8001, 12000], [100, 110, 10000, 14000],
] as const;

export function gradeGrowth(target: number) {
  const to = ranges[target - 1], from = ranges[target - 2];
  return to && from ? (to[0] + to[1]) / (from[0] + from[1]) : 1;
}

function fraction(grade: string, score?: number) {
  const rank = equipmentGradeNumber({ gradeDesc: grade, score }) || 1;
  const [min, max, lo, hi] = ranges[rank - 1];
  const ratio = score && Number.isFinite(score) && score > 0
    ? Math.min(1, Math.max(0, (score - lo) / (hi - lo))) : 0.5;
  return (min + (max - min) * ratio) / 100;
}

export function weaponBudget(tier: string, grade: string, score?: number): number {
  const ref = tierReference({ tier, level: lvFromRealm(tier) });
  return Math.max(1, Math.round(ref.atk * fraction(grade, score)));
}

// 多件防具可同时穿戴，单件取同品武器比例的四成。
export function armorBudget(tier: string, grade: string, score?: number): number {
  const ref = tierReference({ tier, level: lvFromRealm(tier) });
  return Math.max(1, Math.round(ref.defense * fraction(grade, score) * 0.4));
}

// 仅供建档时落盘。读取、换装、升阶和强化都不再调用。
export function generatedCombatStat(tier: string, category: string, grade: string, description: string, score?: number | string) {
  if (category !== '武器' && category !== '防具') return undefined;
  const value = Number(String(score ?? '').match(/-?\d+(?:\.\d+)?/)?.[0]);
  const magic = /法杖|魔杖|法器|魔导书|法术|法袍|法衣|法攻|魔攻|魔法|法防|魔防|魔抗|法抗/.test(description);
  const base = category === '武器' ? '攻击力 +' + weaponBudget(tier, grade, value) : '防御力 +' + armorBudget(tier, grade, value);
  return (magic ? '法术' : '') + base;
}
