import type { InventoryItem } from '../store/itemStore';
import { lkItemField, useLocks } from '../store/lockStore';
import { isLoanItem } from './mpExchangeGuard';
import { isBoundScythe } from './molianBinding';

/** 选材和结算使用同一条件，避免把不可扣的库存计入可用量。 */
export function isMaterialAvailable(it: InventoryItem, allowEquipped = false): boolean {
  return !it.mechanic && !it.mechPart && !it.mechMount && stockUnlocked(it, allowEquipped);
}

// 机械工坊复核工号和挂载关系后才可操作，其他工坊不得消耗已装件。
export function stockUnlocked(it: InventoryItem, allowEquipped = false): boolean {
  return !!it.id && Number.isSafeInteger(it.quantity) && it.quantity > 0 &&
    !it.seal && !it.sealHold && !it.locked && !it.archived && (allowEquipped || !it.equipped) && !isBoundScythe(it) && !isLoanItem(it) &&
    !useLocks.getState().locksWithPrefix(lkItemField(it.id, '')).length;
}

/** 数量按实扣另验。持久化重排键顺序时不应误判材料变质。 */
export function materialFingerprint(it: InventoryItem): string {
  // 锁定和归档由实时可用性检查，解锁后 false 与旧档未定义等价。
  const { id: _id, addedAt: _addedAt, quantity: _quantity, locked: _locked, archived: _archived, ...attributes } = it;
  return JSON.stringify(attributes, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}
