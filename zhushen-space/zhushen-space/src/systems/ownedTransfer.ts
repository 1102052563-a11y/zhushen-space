import { useItems, isResourcePseudoItem, type InventoryItem, heldSeal, heldMechanism } from '../store/itemStore';
import { useNpc, type NpcOwnedItem } from '../store/npcStore';

type Move = {
  from?: string; to?: string | null; quantity?: number; reason?: string;
  name?: string; itemName?: string; itemId?: string; '1'?: string;
};

/** 交易按明确姓名优先、ID 消歧。禁止用近似名扣除不可逆的资产。 */
export function exactSource<T extends { id: string; name: string }>(bag: T[], data: Move) {
  const name = String(data.name ?? data.itemName ?? data['1'] ?? '').trim();
  const id = String(data.itemId ?? '').trim();
  const matches = name ? bag.filter(x => x.name === name) : [];
  if (name) return matches.length === 1 ? matches[0] : matches.find(x => x.id === id);
  const item = bag.find(x => x.id === id);
  if (item) return item;
  const byName = bag.filter(x => x.name === id);
  return byName.length === 1 ? byName[0] : undefined;
}

/** 只用于尚未写入的规则拒绝，不能把实际交付失败当成单条无效指令。 */
export class TransferRejected extends Error {}

/** 同步完成两端交付。校验失败不创建角色，任一端写入失败恢复原背包。 */
export function transferOwnedItem(data: Move): void {
  const player = useItems.getState();
  const npc = useNpc.getState();
  const from = data.from, to = data.to;
  const qty = Number(data.quantity ?? 1);
  if (!Number.isSafeInteger(qty) || qty <= 0) throw new TransferRejected('移交数量必须是正整数');
  if (!from || from === to || (from !== 'B1' && to !== 'B1')) throw new TransferRejected('移交对象不明确');
  const otherId = from === 'B1' ? to : from;
  const other = otherId && Object.hasOwn(npc.npcs, otherId) ? npc.npcs[otherId] : undefined;
  if (otherId != null && !other) throw new TransferRejected('没有该移交角色，未改动背包');
  const fromPlayer = from === 'B1';
  const original: (InventoryItem | NpcOwnedItem)[] = fromPlayer ? player.items : other?.items ?? [];
  const src = exactSource(original, data);
  if (!src || src.locked || isResourcePseudoItem(src)) throw new TransferRejected('未找到唯一可转移的物品或物品已锁定');
  if (heldSeal(src as InventoryItem)) throw new TransferRejected('封具与在押物须从封印工坊交接。');
  if (heldMechanism(src as InventoryItem)) throw new TransferRejected('请先从机械工坊卸挂或撤回驻站。');
  const count = src.quantity ?? 1;
  if (!Number.isSafeInteger(count) || count < qty) throw new TransferRejected('移交物品数量不足');
  const { id: originalId, ...copy } = src;
  const moved = { ...copy, quantity: qty, equipped: false, equipSlot: undefined, locked: false, tags: copy.tags ?? [] };
  const total = (bag: (InventoryItem | NpcOwnedItem)[]) =>
    bag.reduce((n, item) => n + (item.quantity ?? 1), 0);
  const oldCount = total(player.items), oldOtherCount = total(other?.items ?? []);
  try {
    if (fromPlayer) {
      if (to && other) {
        const ids = new Set((other.items ?? []).map(x => x.id));
        let i = 1;
        while (ids.has('I_' + to + '_' + i)) ++i;
        npc.addNpcItem(to, { ...moved, id: 'I_' + to + '_' + i } as NpcOwnedItem);
      }
      if (count === qty) {
        if (src.equipped) player.unequipItem(originalId);
        if (to && ((src as InventoryItem).mechanic || (src as InventoryItem).mechPart)) player.removeItem(originalId);
        else player.binItem(src as InventoryItem, { kind: 'used', reason: data.reason || (to ? '转给 ' + to : '交易 / 转出') });
      } else player.consumeItem(originalId, qty);
    } else {
      player.addItem(moved as Omit<InventoryItem, 'id' | 'addedAt'>);
      if (count === qty) npc.removeNpcItem(from, originalId);
      else npc.updateNpcItem(from, originalId, { quantity: count - qty });
    }
    const delta = fromPlayer ? -qty : qty;
    if (total(useItems.getState().items) !== oldCount + delta ||
        (otherId && total(useNpc.getState().npcs[otherId]?.items ?? []) !== oldOtherCount - delta)) {
      throw new Error('双方数量校验未通过，已恢复移交前背包');
    }
  } catch (error) {
    useItems.setState({ items: player.items, recentlyDeleted: player.recentlyDeleted });
    if (otherId && other) useNpc.setState(s => ({ npcs: { ...s.npcs, [otherId]: other } }));
    throw error;
  }
}
