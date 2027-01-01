import { canonProfName, sameProf, useCharacters, type Recipe } from '../store/characterStore';
import type { CraftSession, CraftSessionInput } from '../store/craftStore';
import type { InventoryItem } from '../store/itemStore';
import { craftMode, validateInputs } from './craftEngine';
import { acceptsMaterial, consolidateParts, craftInputsCurrent, inspectCraftParts, materialLabel } from './craftRecipes';

export interface LearnedTarget { profession: string; recipe: Recipe }
type Part = NonNullable<Recipe['craftSpec']>['inputs'][number];
export interface LearnedInspection {
  ok: boolean; reason: string; batches: number; modeId?: string;
  materials: (Part & { available: number })[];
  inputs: CraftSessionInput[];
}

// 单产物门类可以锁定图纸。无固定产出的技法仍交由剧情或检定使用。
export function learnedMode(profession: string): string | undefined {
  const name = canonProfName(profession);
  if (/炼金|药剂|制药|炼药|炼丹|调香|酿酒/.test(name)) return 'alchemy';
  if (/锻造|铸造|炼器|裁缝|制甲|制革/.test(name)) return 'forge';
  if (/烹饪|厨艺|烹调|料理|厨师|烘焙/.test(name)) return 'cook';
  if (/制符|符箓|卷轴/.test(name)) return 'talisman';
  if (/机械|工程|工匠|制造|造物|工艺|发明/.test(name)) return 'artifice';
}

export function ownedRecipe(profession: string, id: string) {
  const profs = useCharacters.getState().characters.B1?.subProfessions?.filter(p => sameProf(p.name, profession));
  if (!id || profs?.length !== 1) return;
  const list = profs[0].recipes?.filter(r => r.id === id);
  if (list?.length === 1) return list[0];
}

export function productOf(recipe: Recipe) {
  // 原典产物名由校验过的图纸决定，不信任可编辑的效果前缀。
  if (recipe.alchemyId || recipe.smithId) return recipe.name;
  const output = String(recipe.output || '').trim();
  const prefix = output.match(/^([^，。；：:\n]{1,40})[：:]/)?.[1]?.trim();
  if (prefix && !/^(?:产出|效果|产物|成品|用途|品质|作用|获得|制成品)$/.test(prefix)) return prefix;
  return recipe.name.replace(/(?:配方|药方|图纸|锻造图|食谱|制作法|设计图)$/, '').trim() || recipe.name;
}

/** 材料必须逐项写明名称和整数数量。文字含任选、替代或模糊用量时，只接受玩家核对的配比。 */
function parseMaterials(raw: string): Part[] {
  if (!raw || /(?:或|任选|任意|若干|适量|替代|可选|至少|以上|[\/~～])/.test(raw)) return [];
  const parts: Part[] = [];
  for (const part of raw.split(/[、,，;；\n+＋]/)) {
    const match = part.trim().match(/^([^×*]+?)\s*[×*xX]\s*([1-9]\d*)$/);
    if (!match || !Number.isSafeInteger(Number(match[2]))) return [];
    const name = match[1].trim();
    if (!name) return [];
    parts.push({ name, qty: Number(match[2]) });
  }
  return parts;
}

export function recipeParts(recipe: Recipe): Part[] {
  const saved = recipe.alchemyId ? undefined : recipe.craftSpec?.inputs;
  if (saved != null && (!Array.isArray(saved) || !saved.length || !saved.every(p =>
    p && typeof p.name === 'string' && p.name.trim() && Number.isSafeInteger(p.qty) && p.qty > 0))) return [];
  const parts = consolidateParts(saved ?? parseMaterials(String(recipe.materials || '')));
  const cut = recipe.specialty === 'economy' ? parts.findIndex(p => p.qty >= 2) : -1;
  return parts.map((p, i) => i === cut ? { ...p, qty: p.qty - 1 } : p);
}

/** 每炉按同一规格的可用总量计算，分堆数不影响投料种类。 */
export function inspectLearnedRecipe(profession: string, recipe: Recipe, inventory: InventoryItem[],
  enabledModes: Record<string, boolean> = {}): LearnedInspection {
  const modeId = learnedMode(profession);
  const parts = recipeParts(recipe);
  const { errors, inputs, batches, materials } = inspectCraftParts(parts, inventory);
  const invalid = (reason: string): LearnedInspection => ({ ok: false, reason, modeId, materials, batches: 0, inputs: [] });
  if (recipe.jewelId) return invalid('请从宝石工坊按图实作');
  if (recipe.sealId) return invalid('请从封印工坊按图试印');
  if (recipe.mechanicId) return invalid('请从机械工坊按图试机');
  if (!modeId) return invalid('此技法可用于剧情行动');
  if (enabledModes[modeId] === false) return invalid('此门类未开启');
  if (!parts.length) return invalid('请按配方选料并核对用量');
  if (errors.length) return invalid(errors.join('，'));
  const match = validateInputs(craftMode(modeId), inputs);
  if (!match.ok) return invalid(match.why || '配方材料不足');
  return { ok: true, reason: '', batches, modeId, materials, inputs };
}

export function learnedIssue(session: CraftSession, inventory: InventoryItem[]) {
  if (!session.learned) return '';
  const { profession, recipe } = session.learned;
  if (recipe.jewelId) return '请从宝石工坊按图实作';
  if (recipe.sealId) return '请从封印工坊按图试印';
  if (recipe.mechanicId) return '请从机械工坊按图试机';
  if (ownedRecipe(profession, recipe.id) !== recipe || session.modeId !== learnedMode(profession))
    return '已学配方已变化，请重新从配方簿备料';
  const parts = recipeParts(recipe);
  if (!parts.length) return '请核对并保存原配方用量';
  const inputs = [...session.inputs];
  if (!craftInputsCurrent(inputs, inventory)) return '材料编号重复、数量不足或已变化，请重新备料';
  for (const p of parts) {
    const index = inputs.findIndex(it => acceptsMaterial(p, it) && it.qty === p.qty);
    if (index < 0) return '按图制作需要 ' + materialLabel(p) + ' ×' + p.qty;
    inputs.splice(index, 1);
  }
  return inputs.length ? '投料超出配方，请移除多余材料或切换自由合成' : '';
}

export function learnedEffectKey(session: CraftSession) {
  if (!session.learned || !session.quality || session.quality.tier === 'fail' ||
      (session.alchemyQuote && session.quality.tier === 'flawed')) return;
  const { profession, recipe: r } = session.learned;
  return JSON.stringify([profession, r.id, r.name, r.tier, r.materials, r.output, r.craftSpec,
    session.quality.tier, session.quality.ceilingGrade,
    ...(session.alchemyQuote ? [session.alchemyQuote.id, session.alchemyQuote.variant, r.specialty] : [])]);
}
