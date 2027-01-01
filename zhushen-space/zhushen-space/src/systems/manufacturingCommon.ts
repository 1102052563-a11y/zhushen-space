import { useItems, type InventoryItem, type ItemCategory, ITEM_CATEGORIES, gradeToNum, scoreToGradeNum, normalizeGradeLabel, canStackItems } from '../store/itemStore';
import { targetScoreFor } from './equipAscend';
import { evolutionReply } from './evolutionRequest';
import { lenientJsonParse } from './stateParser';
import { runStateTransaction } from './stateTransaction';
import { isLoanItem } from './mpExchangeGuard';
import { resolveForgeApiChain } from './forgeApi';
import { isMaterialAvailable, materialFingerprint } from './materialStock';
export { isMaterialAvailable, materialFingerprint } from './materialStock';

/** 工艺、进阶、开箱、强化和合成共用同一条接口链。 */
export function manufacturingChain(_feature: 'craft' | 'enhance') {
  return resolveForgeApiChain();
}

export type Receipt = { ok: true } | { ok: false; error: string };
export const manufacturingError = (error: unknown) => String(error instanceof Error ? error.message : error).slice(0, 180);

export function commitProduction(label: string, change: () => void): Receipt {
  try {
    runStateTransaction(label, change);
    return { ok: true };
  } catch (error) { return { ok: false, error: manufacturingError(error) }; }
}

export function payManufacturing(type: '乐园币' | '灵魂钱币', delta: number, reason: string) {
  const { currency, adjustCurrency } = useItems.getState();
  const balance = currency[type] + delta;
  if (!Number.isSafeInteger(delta) || !Number.isFinite(balance) || balance > Number.MAX_SAFE_INTEGER) throw Error(type + '结算金额无效，请重新检查。');
  if (balance < 0) throw Error(type + '不足，请重新检查。');
  adjustCurrency(type, delta, reason);
  if (useItems.getState().currency[type] !== balance) throw Error(type + '扣费未生效。');
}

export type Material = {
  itemId: string; name: string; gradeDesc?: string; category?: string; qty: number;
  subType?: string; effect?: string; itemFingerprint?: string;
};
export function validateMaterials(inputs: Material[], allowEquipped: boolean) {
  const inventory = useItems.getState().items;
  const materials = new Map<InventoryItem, number>();
  if (!inputs.length) throw Error('尚未选择要消耗的物品。');
  const selected = new Set(inputs.map(i => i.itemId));
  const stock = new Map<string, InventoryItem>();
  for (const it of inventory) {
    if (!selected.has(it.id)) continue;
    if (stock.has(it.id)) throw Error('「' + it.name + '」编号重复，无法安全扣除。');
    stock.set(it.id, it);
  }
  for (const input of inputs) {
    const it = stock.get(input.itemId);
    if (it && isLoanItem(it)) throw Error('「' + it.name + '」是借入物品，不能消耗。');
    if (!it || it.name !== input.name || (it.gradeDesc || '') !== (input.gradeDesc || '') ||
        (input.category && it.category !== input.category) ||
        (input.subType != null && (it.subType ?? '') !== input.subType) ||
        (input.effect != null && (it.effect ?? '') !== input.effect) ||
        (input.itemFingerprint != null && materialFingerprint(it) !== input.itemFingerprint) ||
        !isMaterialAvailable(it, allowEquipped)) {
      throw Error('「' + input.name + '」已变化或不可用，请重新选择。');
    }
    const total = (materials.get(it) || 0) + input.qty;
    if (!Number.isSafeInteger(input.qty) || input.qty < 1 || !Number.isSafeInteger(it.quantity) || total > it.quantity) {
      throw Error('「' + it.name + '」数量不足，请重新选择。');
    }
    materials.set(it, total);
  }
  return materials;
}

// 同组的多条用料先汇总，每个编号只扣一次。奖励最后才入库，不能拿本次产物补足缺口。
export function consumeMaterials(inputs: Material[], allowEquipped: boolean) {
  const items = useItems.getState();
  for (const [it, qty] of validateMaterials(inputs, allowEquipped)) {
    if (it.equipped) items.unequipItem(it.id);
    items.consumeItem(it.id, qty);
    const after = useItems.getState().items.find(x => x.id === it.id);
    if ((after?.quantity ?? 0) !== it.quantity - qty) throw Error('「' + it.name + '」扣除数量不符。');
  }
}

export function addProduct(item: Parameters<ReturnType<typeof useItems.getState>['addItem']>[0]) {
  if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) throw Error('「' + item.name + '」产出数量无效。');
  const before = useItems.getState().items;
  const old = new Map(before.map(it => [it.id, it]));
  if (old.size !== before.length) throw Error('物品编号重复，无法核对产物。');
  const rank = item.numeric?.grade;
  const grade = normalizeGradeLabel(item.gradeDesc, { score: item.score,
    grade: typeof rank === 'number' || typeof rank === 'string' ? rank : undefined });
  const expected = grade.changed ? { ...item, gradeDesc: grade.grade } : item;
  useItems.getState().addItem(item, 'production');
  const after = useItems.getState().items;
  // 同一批产物可能先补满原堆再分到新编号。按编号核对各行实增量，不只看第一行。
  let received = 0;
  const ids = new Set<string>();
  for (const row of after) {
    if (!row.id || ids.has(row.id)) throw Error('产物编号无效或重复。');
    ids.add(row.id);
    const prior = old.get(row.id);
    old.delete(row.id);
    if (prior === row) continue;
    const delta = row.quantity - (prior?.quantity ?? 0);
    const compatible = prior ? canStackItems(prior, expected) && canStackItems(prior, row) :
      row.name === expected.name && row.category === expected.category &&
      row.gradeDesc === expected.gradeDesc && row.effect === expected.effect;
    if (!compatible || !Number.isSafeInteger(delta) || delta <= 0) throw Error('「' + item.name + '」入库明细有误。');
    received += delta;
  }
  if (old.size || received !== item.quantity) {
    throw Error('「' + item.name + '」未能入库。');
  }
}

export function isCategory(value: string): value is ItemCategory {
  return ITEM_CATEGORIES.some(cat => cat === value);
}

// 品级由槽位锁定。入库时物品仓库会按评分降档，预览先校正模型给出的跨档评分。
export function productScore(score: string, grade: string) {
  const rank = gradeToNum(grade), level = scoreToGradeNum(score);
  if (!score.trim()) return undefined;
  if (!rank || level === rank || (rank === 15 && level >= 13)) return score.slice(0, 60);
  return String(targetScoreFor(rank));
}

export function productReply(content: string, label: string) {
  const text = evolutionReply(content, label, false);
  const body = text.replace(/<(合成|开箱|套装|工艺|进阶)推演>[\s\S]*?<\/\1推演>/g, ' ');
  if (/<\/?(?:合成|开箱|套装|工艺|进阶)推演>/.test(body)) throw Error(label + '推演不完整，请重新生成。');
  return body.trim();
}

type ProductFields = Record<string, unknown>;
export function productObject(content: string, label: string): ProductFields {
  const match = productReply(content, label).match(/\{[\s\S]*\}/);
  const value = match && lenientJsonParse(match[0]);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('未返回有效' + label + '结果。');
  return value;
}

// 有槽号时按槽号重排，未编号的兼容回复按原顺序填空。缺件和重复槽不能变成占位物品入库。
export function productSlots(input: unknown, count: number) {
  if (!Array.isArray(input) || input.length !== count || !count) throw Error('产物数量与预期不符，请重新生成。');
  const slots = new Map<number, ProductFields>();
  const unnumbered: ProductFields[] = [];
  for (const row of input) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.name !== 'string' || !row.name.trim()) {
      throw Error('生成的产物缺少名称，请重新生成。');
    }
    if (row.slot == null) { unnumbered.push(row); continue; }
    const slot = Number(row.slot);
    if (!Number.isInteger(slot) || slot < 1 || slot > count || slots.has(slot)) throw Error('产物槽位无效，请重新生成。');
    slots.set(slot, row);
  }
  return Array.from({ length: count }, (_, index) => slots.get(index + 1) ?? unnumbered.shift()!);
}

export function parseProductSlots(content: string, label: string, count: number) {
  const body = productReply(content, label);
  const start = body.indexOf('['), end = body.lastIndexOf(']');
  return productSlots(start >= 0 && end > start ? lenientJsonParse(body.slice(start, end + 1)) : undefined, count);
}
