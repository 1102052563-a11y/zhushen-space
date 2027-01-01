import { canStackItems, useItems, type InventoryItem } from '../store/itemStore';
import { isMaterialAvailable, materialFingerprint } from './materialStock';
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
    inputs: inputs.map(({ name, category, subType, gradeDesc, effect, qty }) => ({
      name, category, subType: subType ?? '', gradeDesc: gradeDesc ?? '', effect, qty,
    })),
  };
}

export function availableForCraft(it: InventoryItem) {
  return isMaterialAvailable(it);
}

/** 只有能安全合堆的实物才共享一格。装备、特殊批次和同名异品始终保留各自编号。 */
export function craftGroups(inventory: InventoryItem[]) {
  const byName = new Map<string, InventoryItem[][]>();
  const groups: InventoryItem[][] = [];
  for (const it of inventory) {
    if (!availableForCraft(it)) continue;
    const bucket = byName.get(it.name) ?? [];
    const match = bucket.find(group => canStackItems(group[0], it));
    if (match) match.push(it);
    else {
      const group = [it];
      groups.push(group);
      bucket.push(group);
      byName.set(it.name, bucket);
    }
  }
  return groups;
}

export function craftInputOf(it: InventoryItem, qty = 1, inventory = useItems.getState().items): CraftSessionInput {
  const rows = [it, ...inventory.filter(row => row.id !== it.id && row.name === it.name &&
    availableForCraft(row) && canStackItems(it, row))];
  const sources = rows.map(row => ({
    itemId: row.id, maxQty: row.quantity, itemFingerprint: materialFingerprint(row),
  }));
  return { itemId: it.id, name: it.name, category: it.category, subType: it.subType, effect: it.effect ?? '',
    gradeDesc: it.gradeDesc, maxQty: rows.reduce((sum, row) => sum + row.quantity, 0), qty, sources };
}

/** 预览锁定各组用量。确认时不因库存变化改扣新组，也不把分组计入品类加成。 */
type CraftMaterial = CraftInput & { itemFingerprint?: string };
export function craftMaterials(inputs: CraftSessionInput[]): CraftMaterial[] {
  return inputs.flatMap<CraftMaterial>(input => {
    const { itemId, name, category, subType, gradeDesc, effect, qty, sources } = input;
    const part = { name, category, subType, gradeDesc, effect };
    if (!sources) return [{ ...part, itemId, qty, itemFingerprint: undefined }];
    const rows: CraftMaterial[] = [];
    let remaining = qty;
    for (const source of sources) {
      if (!remaining) break;
      const count = Math.min(source.maxQty, remaining);
      rows.push({ ...part, itemId: source.itemId, qty: count, itemFingerprint: source.itemFingerprint });
      remaining -= count;
    }
    if (remaining || !rows.length || rows[0].itemId !== itemId)
      return [{ ...part, itemId, qty: 0, itemFingerprint: undefined }];
    return rows;
  });
}

type Part = CraftRecipe['inputs'][number];

/** 旧配比可能为同一材料保留多行。先按规格汇总，不能每行都复用同一份库存。 */
export function consolidateParts(parts: Part[]) {
  const combined = new Map<string, Part>();
  for (const part of parts) {
    const key = JSON.stringify([part.name, part.category, part.gradeDesc, part.subType, part.effect]);
    const qty = (combined.get(key)?.qty ?? 0) + part.qty;
    if (!Number.isSafeInteger(qty) || qty <= 0) return [];
    combined.set(key, { ...part, qty });
  }
  return [...combined.values()];
}

export function acceptsMaterial(part: Part, row: Pick<CraftSessionInput, 'name' | 'category' | 'gradeDesc' | 'subType' | 'effect'>) {
  return part.name === row.name && (!part.category || part.category === row.category) &&
    (part.gradeDesc === undefined || part.gradeDesc === (row.gradeDesc ?? '')) &&
    (part.subType === undefined || part.subType === (row.subType ?? '')) &&
    (part.effect === undefined || part.effect === (row.effect ?? ''));
}

export function craftInputsCurrent(inputs: CraftSessionInput[], inventory: InventoryItem[]) {
  const materials = craftMaterials(inputs);
  const rows = new Map<string, InventoryItem | undefined>();
  for (const it of inventory) rows.set(it.id, rows.has(it.id) ? undefined : it);
  return new Set(materials.map(p => p.itemId)).size === materials.length && materials.every(p => {
    const it = rows.get(p.itemId);
    return !!it && availableForCraft(it) && acceptsMaterial(p, it) &&
      Number.isSafeInteger(p.qty) && p.qty > 0 && it.quantity >= p.qty &&
      (!p.itemFingerprint || materialFingerprint(it) === p.itemFingerprint);
  });
}

export function materialLabel(part: Pick<Part, 'name' | 'gradeDesc' | 'effect'>) {
  const details = [part.gradeDesc, part.effect].filter(Boolean).join(' · ');
  return details ? part.name + '（' + details + '）' : part.name;
}

/** 未注明规格的旧配方遇到同名异品，不能根据哪一组恰好够数来替玩家选择。 */
export function inspectCraftParts(parts: Part[], inventory: InventoryItem[]) {
  const errors: string[] = [];
  const inputs: CraftSessionInput[] = [];
  const names = new Set(parts.map(p => p.name));
  const groups = craftGroups(inventory.filter(it => names.has(it.name)));
  let batches = Infinity;
  const materials = parts.map(part => {
    const matches = groups.filter(rows => acceptsMaterial(part, rows[0]));
    const totals = matches.map(rows => rows.reduce((sum, it) => sum + it.quantity, 0));
    const available = totals.reduce((max, n) => Math.max(max, n), 0);
    const label = materialLabel(part);
    if (matches.length > 1) errors.push(label + ' 有多件同名物品，请手动选取');
    else if (available < part.qty) errors.push(label + ' 还缺 ' + (part.qty - available) + ' 件');
    else {
      const rows = matches[0];
      const first = rows.find(it => it.quantity >= part.qty) ?? rows[0];
      inputs.push(craftInputOf(first, part.qty, rows));
      batches = Math.min(batches, Math.floor(available / part.qty));
    }
    return { ...part, available };
  });
  if (!errors.length && !craftInputsCurrent(inputs, inventory)) errors.push('材料编号重复或已变化，请重新选取');
  return { errors, inputs, batches, materials };
}

type RecipeMatch = { ok: true; inputs: CraftSessionInput[] } | { ok: false; reason: string };

export function matchCraftRecipe(
  recipe: CraftRecipe, inventory: InventoryItem[], enabledModes: Record<string, boolean>,
): RecipeMatch {
  const mode = CRAFT_MODES.find(m => m.id === recipe.modeId);
  if (!mode || enabledModes[mode.id] === false) return { ok: false, reason: '此门类未开启' };
  if (!Array.isArray(recipe.inputs) || !recipe.inputs.length || recipe.inputs.some(x => !x?.name || !Number.isSafeInteger(x.qty) || x.qty < 1)) {
    return { ok: false, reason: '配方用量无效' };
  }
  const { errors, inputs } = inspectCraftParts(consolidateParts(recipe.inputs), inventory);
  if (errors.length) return { ok: false, reason: errors.join('，') };
  const valid = validateInputs(mode, inputs, recipe.suitPieces);
  return valid.ok ? { ok: true, inputs } : { ok: false, reason: valid.why || '配方材料不足' };
}
