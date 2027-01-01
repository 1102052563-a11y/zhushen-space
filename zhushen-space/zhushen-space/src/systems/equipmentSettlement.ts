import { generateId, useItems, type InventoryItem } from '../store/itemStore';
import { isMaterialAvailable } from './materialStock';
import { applyGemsToEffect, gemEffectBlocks, itemFromGem, stripGemEffect } from './gemEngine';
import { addProduct } from './manufacturingCommon';
import { recordEquipmentSplit } from './panelHistory';

/** 只认选中时的那一件，读档、替换或重用编号后不再接受旧操作。 */
export function isEquipmentCurrent(it: InventoryItem): boolean {
  if (!isMaterialAvailable(it, true)) return false;
  const { items } = useItems.getState();
  const index = items.indexOf(it);
  return index >= 0 && !items.some((row, i) => i !== index && row.id === it.id);
}

export function assertEquipmentCurrent(it: InventoryItem): void {
  if (!isEquipmentCurrent(it)) throw Error('装备编号、状态或锁定信息已变化，请重新选择。');
}

/** 必须在调用方付款、写入的同一事务中操作。旧叠装只有原编号带着装备槽和嵌石。 */
export function splitEquipmentUnit(it: InventoryItem): InventoryItem {
  assertEquipmentCurrent(it);
  if (it.quantity === 1) return it;
  const { items, personalVault, recentlyDeleted } = useItems.getState();
  const id = generateId([...items, ...personalVault, ...recentlyDeleted]);
  const unit = { ...it, quantity: 1 };
  const rest: InventoryItem = {
    ...it, id, quantity: it.quantity - 1, equipped: false, equipSlot: undefined,
    gems: undefined, effect: stripGemEffect(it.effect),
    tactical: undefined,
  };
  // 拆组不代表获得新物品，不能调用 addItem 重复记账。
  useItems.setState({ items: [...items.map(row => row === it ? unit : row), rest] });
  const after = useItems.getState().items;
  if (after.length !== items.length + 1 || !after.includes(rest) || !isEquipmentCurrent(unit))
    throw Error('装备拆分未能生效。');
  recordEquipmentSplit(it.id, rest);
  return unit;
}

/** 按实际占用的每个槽位返还一颗。来自同一堆的两颗宝石可能具有相同来源编号。 */
export function returnEquipmentGems(it: InventoryItem, acquisition: string): void {
  for (const gem of it.gems ?? []) {
    if (!gem?.name?.trim() || !gem.tier?.trim()) throw Error('镶嵌记录不完整，请核对后再分解。');
    addProduct({ ...itemFromGem(gem), quantity: 1, acquisition });
  }
}

/** 分解与精髓提取均为永久消耗，不能将带宝石的装备放入可恢复的回收站。 */
export function destroyEquipmentUnit(it: InventoryItem, acquisition: string): void {
  assertEquipmentCurrent(it);
  if (it.quantity !== 1) throw Error('分解目标必须为单件装备。');
  returnEquipmentGems(it, acquisition);
  assertEquipmentCurrent(it);
  useItems.getState().removeItem(it.id);
  if (useItems.getState().items.some(row => row.id === it.id)) throw Error('装备未能移除，已撤回本次分解。');
}

/** 新描述只更新本体。按实物槽重算，旧存档缺少宝石明细时保留原有文字加成。 */
export function equipmentEffect(it: InventoryItem, effect: string): string {
  const base = stripGemEffect(effect) || stripGemEffect(it.effect);
  if (Array.isArray(it.gems)) return applyGemsToEffect(base, it.gems);
  return [base, ...gemEffectBlocks(it.effect)].filter(Boolean).join(' ');
}
