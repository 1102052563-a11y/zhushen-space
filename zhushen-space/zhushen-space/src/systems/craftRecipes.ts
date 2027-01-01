import { isStackableCat, type InventoryItem } from '../store/itemStore';
import { isLoanItem } from './mpExchangeGuard';
import type { CraftSession, CraftSessionInput } from '../store/craftStore';
import { CRAFT_MODES, validateInputs, type CraftInput } from './craftEngine';

export interface CraftRecipe {
  modeId: string;
  inputs: Omit<CraftInput, 'itemId'>[];
  tendency: string;
  suitPieces?: number;
}

export interface CraftDiscovery {
  original?: { profession: string; recipeId: string };
  learned?: { signature: string; effect: string };
  name: string;
  at: number;
  recipe?: CraftRecipe; // 旧档只记录产物名与时间，不能从带加号的物品名反推数量。
}

export function craftRecipeOf({ modeId, inputs, tendency, suitPieces }: CraftSession): CraftRecipe {
  return {
    modeId, tendency,
    suitPieces: modeId === 'suit' ? suitPieces : undefined,
    inputs: inputs.map(({ name, category, subType, gradeDesc, qty }) => ({ name, category, subType, gradeDesc, qty })),
  };
}

export function availableForCraft(it: InventoryItem) {
  return !isLoanItem(it) && !it.locked && !it.archived && !it.equipped && Number.isSafeInteger(it.quantity) && it.quantity > 0;
}

export function craftInputOf(it: InventoryItem, qty = 1): CraftSessionInput {
  return { itemId: it.id, name: it.name, category: it.category, subType: it.subType,
    gradeDesc: it.gradeDesc, maxQty: it.quantity, qty };
}

type RecipeMatch = { ok: true; inputs: CraftSessionInput[] } | { ok: false; reason: string };

/** 一格对应一堆，拆并格子会改变参与品质判定的种类数。始终使用当前背包的 ID 和数量。 */
export function matchCraftRecipe(
  recipe: CraftRecipe, inventory: InventoryItem[], enabledModes: Record<string, boolean>,
): RecipeMatch {
  const mode = CRAFT_MODES.find(m => m.id === recipe.modeId);
  if (!mode || enabledModes[mode.id] === false) return { ok: false, reason: '此门类未开启' };
  if (!Array.isArray(recipe.inputs) || !recipe.inputs.length || recipe.inputs.some(x => !x?.name || !Number.isSafeInteger(x.qty) || x.qty < 1)) {
    return { ok: false, reason: '配方用量无效' };
  }
  const used = new Set<string>();
  const inputs: CraftSessionInput[] = [];
  const issues: string[] = [];
  for (const part of recipe.inputs) {
    const matches = inventory.filter(it => availableForCraft(it) && !used.has(it.id) &&
      it.name === part.name && it.category === part.category &&
      (it.gradeDesc || '') === (part.gradeDesc || '') && (it.subType || '') === (part.subType || ''))
      .sort((a, b) => a.quantity - b.quantity);
    const stack = matches.find(it => it.quantity >= part.qty);
    if (!stack) {
      const total = matches.reduce((sum, it) => sum + it.quantity, 0);
      issues.push(total >= part.qty ? `${part.name} 需单堆 ${part.qty} 件，请先整理背包` : `${part.name} 还缺 ${part.qty - total} 件`);
    } else if (!isStackableCat(part.category) && matches.length > 1) {
      issues.push(`${part.name} 有多件同名物品，请手动选取`);
    } else {
      used.add(stack.id);
      inputs.push(craftInputOf(stack, part.qty));
    }
  }
  if (issues.length) return { ok: false, reason: issues.join('，') };
  const valid = validateInputs(mode, inputs, recipe.suitPieces);
  return valid.ok ? { ok: true, inputs } : { ok: false, reason: valid.why || '配方材料不足' };
}
