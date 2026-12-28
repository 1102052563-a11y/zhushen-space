import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { discardInventoryItem } from './inventoryActions';

const before = useItems.getState();
const badge = { id: 'I_B1_3', name: '工牌', quantity: 2, category: '重要物品' } as InventoryItem;
beforeEach(() => useItems.setState({ items: [badge], recentlyDeleted: [] }));
afterEach(() => { useItems.setState(before, true); localStorage.clear(); });

it.each([{locked:true}, {equipped:true}, {id: 'I__mp_loan_a'}])('受保护的物品不允许个人丢弃 %o', patch => {
  const item = { ...badge, ...patch };
  useItems.setState({ items: [item] });
  const ask = vi.fn(() => true);
  expect(discardInventoryItem(item, ask)).toBe(false);
  expect(ask).not.toHaveBeenCalled();
  expect(useItems.getState().items).toEqual([item]);
});
it('确认框打开时库存已变更，旧确认无效', () => {
  expect(discardInventoryItem(badge, () => {
    useItems.getState().updateItem(badge.id, { locked:true });
    return true;
  })).toBe(false);
  expect(discardInventoryItem(badge, () => true)).toBe(false);
  expect(useItems.getState().items[0]).toMatchObject({ locked:true });
});
it('单件丢弃和批量删除一样可恢复，取消和过期点击不删除', () => {
  expect(discardInventoryItem(badge, () => false)).toBe(false);
  expect(discardInventoryItem(badge, () => true)).toBe(true);
  expect(useItems.getState().items).toHaveLength(0);
  expect(discardInventoryItem(badge, () => true)).toBe(false);
  useItems.getState().restoreDeleted(badge.id);
  expect(useItems.getState().items).toMatchObject([badge]);
});
