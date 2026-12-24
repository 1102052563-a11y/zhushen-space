import { beforeEach, describe, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useNpc, defaultNpcRecord } from '../store/npcStore';
import { transferOwnedItem } from './ownedTransfer';

describe('双方移交', () => {
  const drug: InventoryItem = { id: 'I_B1_01', name: '药剂', category: '消耗品', gradeDesc: '蓝色',
    quantity: 4, effect: '', equipped: false, tags: [], addedAt: 0 };
  const gift = { name: '药剂', from: 'B1', to: 'C1', quantity: 2 };
  beforeEach(() => {
    useItems.setState({ items: [{ ...drug }], recentlyDeleted: [] });
    useNpc.setState({ npcs: { C1: defaultNpcRecord('C1') } });
  });
  it('两次赠予分配有效 ID，取回只减指定数量', () => {
    transferOwnedItem(gift);
    transferOwnedItem({ ...gift, quantity: 1 });
    expect(useNpc.getState().npcs.C1.items?.[0].id).toBeTruthy();
    expect(useNpc.getState().npcs.C1.items?.[0].quantity).toBe(3);
    transferOwnedItem({ from: 'C1', to: 'B1', quantity: 1, name: '药剂' });
    expect(useItems.getState().items[0].quantity).toBe(2);
    expect(useNpc.getState().npcs.C1.items?.[0].quantity).toBe(2);
  });
  it.each([{ quantity: 0 }, { quantity: -1 }, { quantity: 0.5 }, { quantity: 5 }, { to: 'C999' }, { name: '药' }])('拒绝 %o', patch => {
    expect(() => transferOwnedItem({ ...gift, ...patch })).toThrow();
    expect(useItems.getState().items[0].quantity).toBe(4);
    expect(useNpc.getState().npcs.C999).toBeUndefined();
  });
  it('收方未落地则恢复双方数据', () => {
    const { addNpcItem } = useNpc.getState();
    try {
      useNpc.setState({ addNpcItem: () => {} });
      expect(() => transferOwnedItem(gift)).toThrow('数量校验');
      expect(useItems.getState().items[0].quantity).toBe(4);
    } finally { useNpc.setState({ addNpcItem }); }
  });
});
