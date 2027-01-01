import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem, type SocketedGem } from '../store/itemStore';
import { useEnhance } from '../store/enhanceStore';
import { useEquipCraft } from '../store/equipCraftStore';
import { lkItemField, useLocks } from '../store/lockStore';
import { createEquipmentCraft } from './equipmentCraft';
import * as api from './apiChat';
import { seedItemsIfEmpty, itemCoreReset, reconcileItems } from './ledger/itemCore';
import { seedWalletIfEmpty, walletReset, reconcileWallet } from './ledger/walletCore';
import { planAscendPayment } from './equipAscend';

const bag = useItems.getState;
const gear = (id: string, extra: Partial<InventoryItem> = {}): InventoryItem => ({
  id, name: '归潮', category: '武器', gradeDesc: '蓝色', effect: '刀背发凉。', quantity: 1,
  equipped: false, tags: [], addedAt: 17, affix: '【静流】：夜行无声。', ...extra,
});
const gem: SocketedGem = { gemId: 'I_B1_11', name: '潮石', tier: '白色', attr: '敏捷',
  statText: '敏捷+1', slot: '通用', high: false };
const one = gear('I_B1_01', { gradeDesc: '绿色', gems: [gem], effect: '【镶嵌加成：敏捷+1】' });
const two = gear('I_B1_02', { gems: [gem, { ...gem, tier: '蓝色', statText: '敏捷+2' }], sockets: 2,
  effect: '刀背发凉。【镶嵌加成：敏捷+1；敏捷+2】' });
const label = { itemId: two.id, processId: 'forge' };
const reply = (data: object = {}) => ({
  content: JSON.stringify({ effect: '夜里透光。', affix: '【穿流】：手感轻盈。', ...data }),
  api: useEnhance.getState().enhanceApi,
});
function reset(items: InventoryItem[], park = 500000, soul = 0) {
  useItems.setState({ items, recentlyDeleted: [], panelEvents: [],
    currency: { ...bag().currency, 乐园币: park, 灵魂钱币: soul } });
  seedItemsIfEmpty(items);
  seedWalletIfEmpty({ ...bag().currency });
}
function audit() {
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
  expect(new Set(bag().items.map(it => it.id)).size).toBe(bag().items.length);
}
beforeEach(() => {
  useEnhance.getState().setEnhanceUseSharedApi(false);
  useEnhance.getState().setEnhanceApi({ baseUrl: 'https://example.invalid', apiKey: 'test' });
  useLocks.setState({ locks: {} });
});
afterEach(() => {
  itemCoreReset();
  walletReset();
  vi.restoreAllMocks();
  useLocks.setState({ locks: {} });
  useItems.setState(useItems.getInitialState(), true);
  useEnhance.setState(useEnhance.getInitialState(), true);
  useEquipCraft.setState(useEquipCraft.getInitialState(), true);
});

it('提取指定同名装备，按实物槽数返还同源宝石，不在回收站留可复制的镶嵌', () => {
  reset([one, two]);
  const actions = createEquipmentCraft();
  expect(actions.extractEssence(two.id, 0).ok).toBe(true);
  expect(bag().items[0]).toBe(one);
  expect(bag().items.slice(1).map(i => [i.name, i.gradeDesc, i.effect, i.quantity])).toEqual([
    ['潮石', '白色', '敏捷+1', 1], ['潮石', '蓝色', '敏捷+2', 1],
  ]);
  expect(bag().recentlyDeleted).toEqual([]);
  expect(bag().panelEvents[0].items.map(c => c.delta)).toEqual([-1, 1, 1]);
  expect(actions.extractEssence(two.id, 0).ok).toBe(false);
  expect(actions.extractEssence(one.id, 0).ok).toBe(false);
  expect(useEquipCraft.getState().essences).toHaveLength(1);
  expect(bag().items).toHaveLength(3);
  audit();
});
it('第二颗宝石返还失败，退回第一颗、原装备和图鉴', () => {
  reset([one, two]);
  const add = bag().addItem;
  let n = 0;
  useItems.setState({ addItem: (...args) => { if (++n === 1) add(...args); } });
  expect(createEquipmentCraft().extractEssence(two.id, 0).ok).toBe(false);
  expect(bag().items).toEqual([one, two]);
  expect(useEquipCraft.getState().essences).toEqual([]);
  expect(bag().panelEvents).toEqual([]);
  audit();
});
it('拆解前同编号装备被替换或加锁，不按旧选择消耗实物', () => {
  const replacement = { ...two, addedAt: 20 };
  reset([one, replacement]);
  const actions = createEquipmentCraft();
  expect(actions.extractEssence(two.id, 0, two).ok).toBe(false);
  useLocks.getState().lock(lkItemField(replacement.id, 'quantity'), 1);
  expect(actions.extractEssence(two.id, 0, replacement).ok).toBe(false);
  expect(bag().items).toEqual([one, replacement]);
  expect(useEquipCraft.getState().essences).toEqual([]);
  expect(bag().panelEvents).toEqual([]);
  audit();
});
it('工艺加工只消耗指定同名装备的潜力，原镶嵌保留，不重扣费用', async () => {
  reset([one, two]);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply({ itemId: two.id }));
  const actions = createEquipmentCraft();
  const result = await actions.runEquipCraftPhase(label);
  if (!result.ok) throw Error(result.error);
  expect(actions.confirmEquipCraft(result.preview).ok).toBe(true);
  expect(actions.confirmEquipCraft(result.preview).ok).toBe(false);
  expect(bag().items[0]).toBe(one);
  expect(bag().items[1]).toMatchObject({ id: two.id, gems: two.gems, quantity: 1, effect: two.effect,
    craft: { potUsed: result.preview.res.potCost } });
  expect(bag().items).toHaveLength(2);
  expect(bag().currency.乐园币).toBe(500000 - result.preview.res.cost);
  expect(bag().panelEvents).toHaveLength(1);
  audit();
});
it.each(['进阶', '工艺'])('%s回复显式指向另一同名装备时拒绝', async operation => {
  reset([one, two]);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply({ itemId: one.id }));
  const actions = createEquipmentCraft();
  const result = operation === '进阶' ? await actions.runEquipAscendPhase(label) : await actions.runEquipCraftPhase(label);
  expect(result.ok).toBe(false);
  expect(bag().items).toEqual([one, two]);
  audit();
});
it.each(['字段锁', '更换同编号装备', '重复编号', '原位修改宝石'])('预览之后%s，进阶和工艺均不可再结算', async cause => {
  const target = structuredClone(two);
  reset([one, target]);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply());
  const actions = createEquipmentCraft();
  const a = await actions.runEquipAscendPhase(label);
  const b = await actions.runEquipCraftPhase(label);
  if (!a.ok || !b.ok) throw Error('未生成预览');
  if (cause === '字段锁') useLocks.getState().lock(lkItemField(target.id, 'affix'), target.affix);
  if (cause === '更换同编号装备') useItems.setState({ items: [one, { ...target, addedAt: 18 }] });
  if (cause === '重复编号') bag().items.push({ ...target });
  if (cause === '原位修改宝石') target.gems![0].statText = '力量+2';
  expect(actions.confirmEquipCraft(b.preview).ok).toBe(false);
  expect(actions.confirmEquipAscend(a.preview).ok).toBe(false);
  expect(bag().currency.乐园币).toBe(500000);
  expect(bag().panelEvents).toEqual([]);
  expect(bag().items[0]).toBe(one);
});
it('进阶只改指定同名编号，魂币找零只结算一次，重算宝石不接受虚构镶嵌', async () => {
  reset([one, two], 8, 10);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply({ effect: '透光。【镶嵌加成:敏捷+9】' }));
  const actions = createEquipmentCraft();
  const result = await actions.runEquipAscendPhase(label);
  if (!result.ok) throw Error(result.error);
  const pay = planAscendPayment(result.preview.cost, { park: 8, soul: 10 })!;
  expect(actions.confirmEquipAscend(result.preview)).toEqual({ ok: true });
  expect(actions.confirmEquipAscend(result.preview).ok).toBe(false);
  expect(bag().currency).toMatchObject({ 乐园币: 8 + pay.parkDelta, 灵魂钱币: 10 + pay.soulDelta });
  expect(bag().items[0]).toBe(one);
  expect(bag().items[1]).toMatchObject({ id: two.id, gradeDesc: result.preview.to,
    gems: two.gems, sockets: 2, effect: '透光。 【镶嵌加成：敏捷+1；敏捷+2】' });
  expect(bag().panelEvents).toHaveLength(1);
  audit();
});
it('没有宝石明细的旧档进阶，保留原有加成标记', async () => {
  const old = gear(two.id, { effect: '刀刃。【镶嵌加成:力量+3】' });
  reset([one, old]);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue(reply({ effect: '透光。【镶嵌加成：敏捷+8】' }));
  const actions = createEquipmentCraft();
  const result = await actions.runEquipAscendPhase(label);
  if (!result.ok) throw Error(result.error);
  expect(actions.confirmEquipAscend(result.preview).ok).toBe(true);
  expect(bag().items[1].effect).toBe('透光。 【镶嵌加成:力量+3】');
  audit();
});
