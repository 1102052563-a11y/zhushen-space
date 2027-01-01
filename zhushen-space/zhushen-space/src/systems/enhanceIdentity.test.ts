import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem, type SocketedGem } from '../store/itemStore';
import { useEnhance } from '../store/enhanceStore';
import { useLocks, lkItemField } from '../store/lockStore';
import { useShop, type ShopEntity } from '../store/shopStore';
import { performEnhancement, canSelectEquipment } from './enhanceAttempt';
import { createEquipmentUpgrade } from './equipmentUpgrade';
import { enhanceAtSmithy, smithPrice } from './industrySettlement';
import { seedItemsIfEmpty, reconcileItems, itemCoreReset } from './ledger/itemCore';
import { walletReset, seedWalletIfEmpty, reconcileWallet } from './ledger/walletCore';
import * as api from './apiChat';

const bag = useItems.getState;
const forge = useEnhance.getState;
const sword: InventoryItem = { id: 'I_B1_11', name: '银刃', category: '武器', gradeDesc: '蓝色', quantity: 1,
  effect: '锋利', tags: [], addedAt: 1, equipped: false, enhanceLevel: 0 };
const other = { ...sword, id: 'I_B1_10', gradeDesc: '绿色' };
const gem: SocketedGem = { name: '星辉石', tier: '蓝色', gemId: 'I_B1_03', slot: '通用', attr: '力量', statText: '力量+3', high: false };
const shop: ShopEntity = { id: 's', name: '店', type: 'smithy', createdAt: 0, currency: '乐园币',
  smith: { boss: { id: 'b', name: '铁匠', gender: '', persona: '', costMul: 1, rateAdd: -1, displayLie: 0, critJump: 0 } } };
const finalize = () => createEquipmentUpgrade(vi.fn()).runEnhanceFinalizePhase({ itemId: sword.id, startLevel: 0, newLevel: 3 });
const pending = { ...sword, enhanceLevel: 3, maxEnhanceLevel: 3, affixLevel: 0 };
function select(item = sword) {
  useItems.setState({ items: [other, item], recentlyDeleted: [{ ...sword, id: 'I_B1_12', deletedTurn: 1 }],
    currency: { ...bag().currency, 乐园币: 100_000_000 }, panelEvents: [] });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
  forge().startSession(item.id, item.name, item.enhanceLevel ?? 0, item.enhanceLevel ?? 0);
  return item;
}
function audit() {
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
}
beforeEach(() => {
  useLocks.setState({ locks: {} });
  useShop.setState({ shops: [shop], earnings: {} });
  forge().setPity(0);
  forge().setEnhanceUseSharedApi(false);
  forge().setEnhanceApi({ baseUrl: 'https://example.invalid', apiKey: 'test' });
});
afterEach(() => {
  vi.restoreAllMocks();
  useLocks.setState({ locks: {} });
  forge().endSession();
  walletReset(); itemCoreReset();
});
it('强化选中某件后同编号同名替代品不能沿用原会话', () => {
  select();
  const replacement = { ...sword, addedAt: 4, effect: '护体' };
  useItems.setState({ items: [other, replacement] });
  expect(() => performEnhancement(replacement, false, false)).toThrow();
  expect(bag().items).toEqual([other, replacement]);
  expect(bag().panelEvents).toEqual([]);
  audit();
});
it('字段锁同时拒绝强化所和铁匠铺，其他同名装备不受影响', () => {
  select();
  useLocks.getState().lock(lkItemField(sword.id, 'enhanceLevel'), 0);
  expect(canSelectEquipment(sword)).toBe(false);
  expect(canSelectEquipment(other)).toBe(true);
  expect(() => performEnhancement(sword, false, false)).toThrow();
  expect(() => enhanceAtSmithy(shop, sword, 0, vi.fn())).toThrow();
  expect(bag().panelEvents).toEqual([]);
  audit();
});
it('重复编号的旧档不能一次操作同时强化两件', () => {
  select();
  bag().items.push({ ...sword, effect: '护体' });
  expect(() => performEnhancement(sword, false, false)).toThrow();
  expect(bag().currency.乐园币).toBe(100_000_000);
  expect(bag().panelEvents).toEqual([]);
});
it('旧装备强化分组避开回收站，原编号可以接续第二次强化', () => {
  vi.spyOn(Math, 'random').mockReturnValue(.4);
  const stack = select({ ...sword, quantity: 4, gems: [gem] });
  performEnhancement(stack, false, false);
  expect(bag().items[0]).toBe(other);
  expect(bag().items[2].id).not.toBe('I_B1_12');
  expect(bag().items[2]).toMatchObject({ quantity: 3, enhanceLevel: 0 });
  expect(bag().items[2].gems).toBeUndefined();
  performEnhancement(bag().items[1], false, false);
  expect(bag().items[1]).toMatchObject({ id: stack.id, enhanceLevel: 2, gems: [gem], quantity: 1 });
  audit();
});
it('强化损毁仅移除原编号一件，两个同名宝石保留各自效果，只退一轮', () => {
  vi.spyOn(Math, 'random').mockReturnValue(.999);
  const stack = select({ ...sword, enhanceLevel: 10, quantity: 4, gems: [gem, { ...gem, gemId: 'I_B1_04', statText: '力量+8' }] });
  expect(performEnhancement(stack, false, false).destroyed).toBe(true);
  expect(() => performEnhancement(stack, false, false)).toThrow();
  expect(bag().items[0]).toBe(other);
  expect(bag().items.find(i => i.id === stack.id)).toBeUndefined();
  expect(bag().items.filter(i => i.category === '宝石').map(i => [i.effect, i.quantity])).toEqual([['力量+3', 1], ['力量+8', 1]]);
  const rest = bag().items.find(i => i.quantity === 3);
  expect(rest).toBeTruthy();
  expect(rest?.gems).toBeUndefined();
  expect(bag().panelEvents).toHaveLength(1);
  audit();
});
it('铁匠铺不降级失败仍消耗本次报价，重复提交不二次扣款', () => {
  select();
  vi.spyOn(Math, 'random').mockReturnValue(.999);
  const report = vi.fn();
  const cost = smithPrice(shop.smith!, sword);
  expect(enhanceAtSmithy(shop, sword, 0, report).outcome).toBe('fail');
  expect(() => enhanceAtSmithy(shop, sword, 0, report)).toThrow();
  expect(bag().currency.乐园币).toBe(100_000_000 - cost);
  expect(bag().items[0]).toBe(other);
  expect(bag().panelEvents).toHaveLength(1);
  audit();
});
it('强化收尾等候期间加锁，不写回旧结果', async () => {
  select(pending);
  vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    useLocks.getState().lock(lkItemField(sword.id, 'affix'), '');
    return { content: JSON.stringify({ itemId: sword.id, name: sword.name, affix: '【星辉】：散发微光。', effect: '光亮' }), api: forge().enhanceApi };
  });
  expect((await finalize()).ok).toBe(false);
  expect(bag().items).toEqual([other, pending]);
});
it('强化收尾拒绝冲突编号以及仅给同名的回复，明确指定时只刷新目标', async () => {
  select(pending);
  const respond = vi.spyOn(api, 'apiChatFallback');
  for (const ids of [{ itemId: sword.id, id: other.id }, { itemId: sword.id, itemName: '战斧' }, { id: other.id }, {}, { itemId: sword.id }]) {
    const content = '<upstore>updateItem(' + JSON.stringify({ ...ids, name: sword.name, patch: { affix: '【星辉】：散发微光。' } }) + ')</upstore>';
    respond.mockResolvedValueOnce({ content, api: forge().enhanceApi });
    const result = await finalize();
    expect(result.ok).toBe(!!ids.itemId && !ids.id && !ids.itemName);
    expect(bag().items[0]).toBe(other);
  }
  expect(bag().items[1].affix).toContain('星辉');
});
