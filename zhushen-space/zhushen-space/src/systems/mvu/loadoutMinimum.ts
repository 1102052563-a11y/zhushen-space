import { keyOf } from './castFields';

export const MINIMUM = { gear: 3, skills: 3, traits: 2 } as const;
export const NEW_NPC_GEAR_MIN = 2;
export const isGear = (category: unknown) =>
  category === '武器' || category === '防具' || category === '饰品' || category === '法宝';

type Named = { name: string };
type Piece = Named & { category: string; quantity?: number };
export const isGearPiece = (it: Piece) => isGear(it.category) && (it.quantity ?? 1) > 0 && !!it.name.trim();
const count = (rows: readonly Named[] = []) => new Set(rows.map(it => keyOf(it.name)).filter(Boolean)).size;

/** 按装备实例计件，堆叠数不算第二件。技能、天赋按不同名称计数。 */
export function loadoutCounts(items: readonly Piece[] = [], skills?: readonly Named[], traits?: readonly Named[]) {
  return {
    gear: items.filter(isGearPiece).length,
    skills: count(skills),
    traits: count(traits),
  };
}

export const targets = { 新增物品: 'gear', 新增技能: 'skills', 新增天赋: 'traits' } as const;
// 补录清单与可写路径同名，装备也是本人“物品”表里的条目。
export const loadoutKey = (group: string) => group.replace(/^新增/, '');
export const labels = { gear: '装备', skills: '技能', traits: '天赋' } as const;
export const minimumGroups = Object.keys(targets) as (keyof typeof targets)[];
export const loadoutTarget = '至少' + MINIMUM.gear + '件装备、' + MINIMUM.skills + '个技能、' + MINIMUM.traits + '个天赋';

// 初始组一旦就绪，后来卖出、遗忘或手动删除都不构成补录缺口。
export function deficits(counts: ReturnType<typeof loadoutCounts>, ready?: Partial<Record<keyof typeof MINIMUM, boolean>>) {
  return {
    新增物品: ready?.gear ? 0 : Math.max(0, MINIMUM.gear - counts.gear),
    新增技能: ready?.skills ? 0 : Math.max(0, MINIMUM.skills - counts.skills),
    新增天赋: ready?.traits ? 0 : Math.max(0, MINIMUM.traits - counts.traits),
  };
}
