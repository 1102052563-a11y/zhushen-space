import { canonProfName, sameProf, useCharacters, type Recipe } from '../store/characterStore';
import type { CraftSession, CraftSessionInput } from '../store/craftStore';
import { isStackableCat, type InventoryItem } from '../store/itemStore';
import { availableForCraft, craftInputOf, matchCraftRecipe } from './craftRecipes';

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
    if (!name || parts.some(p => p.name === name)) return [];
    parts.push({ name, qty: Number(match[2]) });
  }
  return parts;
}

export function recipeParts(recipe: Recipe): Part[] {
  const saved = recipe.alchemyId ? undefined : recipe.craftSpec?.inputs;
  const parts = Array.isArray(saved) && saved.length && saved.every(p =>
    p && typeof p.name === 'string' && p.name.trim() && Number.isSafeInteger(p.qty) && p.qty > 0)
    ? saved : parseMaterials(String(recipe.materials || ''));
  const cut = recipe.specialty === 'economy' ? parts.findIndex(p => p.qty >= 2) : -1;
  return parts.map((p, i) => i === cut ? { ...p, qty: p.qty - 1 } : p);
}

function accepts(p: Part, it: Omit<Part, 'qty'>) {
  return p.name === it.name && (!p.category || (p.category === it.category &&
    (p.gradeDesc || '') === (it.gradeDesc || '') && (p.subType || '') === (it.subType || '')));
}

/** 只计算一次能投出的配比。不同品级/装备重名不代选，背包锁与单堆限制沿用工坊。 */
export function inspectLearnedRecipe(profession: string, recipe: Recipe, inventory: InventoryItem[],
  enabledModes: Record<string, boolean> = {}): LearnedInspection {
  const modeId = learnedMode(profession);
  const parts = recipeParts(recipe);
  const errors: string[] = [];
  const inputs: CraftSessionInput[] = [];
  let batches = Infinity;
  const materials = parts.map(p => {
    const matches = inventory.filter(it => availableForCraft(it) && accepts(p, it));
    const available = matches.reduce((sum, it) => sum + it.quantity, 0);
    const stacks = matches.filter(it => it.quantity >= p.qty).sort((a, b) => a.quantity - b.quantity);
    const first = stacks[0];
    if (!first) errors.push(available < p.qty ? p.name + ' 还缺 ' + (p.qty - available) + ' 件' : p.name + ' 需单堆 ' + p.qty + ' 件，请先整理背包');
    else if (stacks.length > 1 && (!isStackableCat(first.category) || stacks.some(it =>
      it.category !== first.category || it.gradeDesc !== first.gradeDesc || it.subType !== first.subType)))
      errors.push(p.name + ' 有多件同名物品，请手动选取');
    else inputs.push(craftInputOf(first, p.qty));
    batches = Math.min(batches, stacks.reduce((n, it) => n + Math.floor(it.quantity / p.qty), 0));
    return { ...p, available };
  });
  const invalid = (reason: string): LearnedInspection => ({ ok: false, reason, modeId, materials, batches: 0, inputs: [] });
  if (!modeId) return invalid('此技法可用于剧情行动');
  if (enabledModes[modeId] === false) return invalid('此门类未开启');
  if (!parts.length) return invalid('请按配方选料并核对用量');
  if (errors.length) return invalid(errors.join('，'));
  const match = matchCraftRecipe({ modeId, tendency: '', inputs }, inventory, enabledModes);
  if (!match.ok) return invalid(match.reason);
  return { ok: true, reason: '', batches, modeId, materials, inputs: match.inputs };
}

export function learnedIssue(session: CraftSession, inventory: InventoryItem[]) {
  if (!session.learned) return '';
  const { profession, recipe } = session.learned;
  if (ownedRecipe(profession, recipe.id) !== recipe || session.modeId !== learnedMode(profession))
    return '已学配方已变化，请重新从配方簿备料';
  const parts = recipeParts(recipe);
  if (!parts.length) return '请核对并保存原配方用量';
  const inputs = [...session.inputs];
  if (new Set(inputs.map(i => i.itemId)).size !== inputs.length) return '材料编号重复，请重新备料';
  for (const p of parts) {
    const index = inputs.findIndex(it => accepts(p, it) && it.qty === p.qty);
    if (index < 0) return '按图制作需要 ' + p.name + ' ×' + p.qty;
    const [input] = inputs.splice(index, 1);
    const current = inventory.find(it => it.id === input.itemId);
    if (!current || !availableForCraft(current) || current.quantity < input.qty ||
      !accepts(input, current)) return p.name + ' 已变化，请重新备料';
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
