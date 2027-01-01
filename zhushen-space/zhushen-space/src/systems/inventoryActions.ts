import { useItems, type InventoryItem, heldMechanism } from '../store/itemStore';
import { isLoanItem } from './mpExchangeGuard';

export function canDiscard(item: InventoryItem) {
  return !item.seal && !item.sealHold && !item.locked && !item.equipped && !isLoanItem(item) && !heldMechanism(item);
}

/** 丢弃按整摞处理。确认弹窗期间可能发生结算，绝不拿旧快照替换实时库存。 */
export function discardInventoryItem(item: InventoryItem, ask: (text: string) => boolean = text => window.confirm(text)) {
  const current = () => useItems.getState().items.find(it => it.id === item.id);
  if (current() !== item || !canDiscard(item)) return false;
  if (!ask(`确认丢弃「${item.name}」×${item.quantity}？3 回合内可从最近删除恢复。`)) return false;
  const live = current();
  if (!live || live !== item || !canDiscard(live)) return false;
  useItems.getState().binItem(live, { reason: '背包·手动丢弃' });
  return true;
}
