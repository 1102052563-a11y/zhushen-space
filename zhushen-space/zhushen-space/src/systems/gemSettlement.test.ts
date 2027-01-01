import { afterEach, expect, it } from 'vitest';
import { useItems, type InventoryItem, type SocketedGem } from '../store/itemStore';
import { useLocks, lkItemField } from '../store/lockStore';
import { itemCoreReset, seedItemsIfEmpty, reconcileItems } from './ledger/itemCore';
import { walletReset, seedWalletIfEmpty, reconcileWallet } from './ledger/walletCore';
import { applyGemsToEffect, drillCost, gemEffectBlocks, gemFromItem, itemFromGem, safeRemoveCost, stripGemEffect } from './gemEngine';
import { settleGemDrill, settleGemPurchase, settleGemRemoval, settleGemSocket } from './gemSettlement';
import { runStateTransaction } from './stateTransaction';
import { destroyEquipmentUnit } from './equipmentSettlement';

const bag = useItems.getState;
const gem: InventoryItem = { id: 'I_B1_05', name: '炽石', category: '宝石', gradeDesc: '紫色', tags: ['自定义', '宝石'],
  subType: '火系宝石', quantity: 3, equipped: false, addedAt: 6, gemSlot: '武器', gemSet: 'fire',
  gemAttr: '破甲', effect: '【业火】穿透+9%', effectDetail: '旧矿石', numeric: { grade: 4, bonus: { power: 9 } },
  score: '75', notes: '重铸' };
const plain: InventoryItem = { ...gem, id: 'I_B1_04', effect: '力量+1', gradeDesc: '白色', score: '8' };
const sword: InventoryItem = { id: 'I_B1_03', name: '同名剑', category: '武器', gradeDesc: '绿色',
  quantity: 1, equipped: true, equipSlot: '右手', effect: '基础威力', sockets: 2, tags: [], addedAt: 4 };
const other = { ...sword, id: 'I_B1_02', equipped: false, equipSlot: undefined, sockets: 1 };
const mounted = (...gems: SocketedGem[]): InventoryItem =>
  ({ ...sword, gems, effect: applyGemsToEffect(sword.effect, gems) });
const coins = 100000;
const balance = () => bag().currency.乐园币;
function setup(equip = sword, loose = gem, money = coins) {
  useItems.setState({ items: [other, equip, plain, loose], panelEvents: [], recentlyDeleted: [],
    currency: { ...bag().currency, 乐园币: money } });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
}
const get = (id = sword.id) => bag().items.find(it => it.id === id)!;
const close = () => {
  expect(new Set(bag().items.map(it => it.id)).size).toBe(bag().items.length);
  expect(get(plain.id)).toBe(plain);
  expect(get(other.id)).toBe(other);
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
};
afterEach(() => {
  useItems.setState(useItems.getInitialState(), true);
  useLocks.setState({ locks: {} });
  itemCoreReset();
  walletReset();
});

it('同名装备与异品级宝石仅按选中的编号镶嵌，拆卸保留原石属性与数量账', () => {
  setup();
  settleGemSocket(sword, gem);
  const slotted = get();
  expect(get(gem.id).quantity).toBe(2);
  expect(slotted.gems).toHaveLength(1);
  expect(slotted.effect).toContain('穿透+9%');
  expect(() => settleGemSocket(sword, gem)).toThrow();
  expect(settleGemRemoval(slotted, 0, true)).toEqual({ name: gem.name, shattered: false });
  expect(() => settleGemRemoval(slotted, 0, true)).toThrow();
  expect(get()).toMatchObject({ gems: [], effect: sword.effect, equipped: true });
  const restored = bag().items.at(-1)!;
  expect(restored.id).not.toBe(gem.id);
  expect(restored).toMatchObject({ name: gem.name, quantity: 1, effect: gem.effect, gradeDesc: gem.gradeDesc,
    tags: gem.tags, effectDetail: gem.effectDetail, numeric: gem.numeric, score: gem.score, gemSet: gem.gemSet,
    gemSlot: gem.gemSlot, gemAttr: gem.gemAttr, notes: gem.notes, subType: gem.subType });
  expect(restored.numeric).not.toBe(gem.numeric);
  expect(balance()).toBe(coins - safeRemoveCost(gem.gradeDesc));
  expect(bag().panelEvents.map(e => e.source)).toEqual(['宝石镶嵌', '宝石取出']);
  close();
});

it('同一组多颗共用来源编号时只移除指定槽，后续分解只返还剩余宝石', () => {
  const first = gemFromItem(gem), second = { ...first, statText: '穿透+3%' };
  const target = mounted(first, second);
  setup(target);
  settleGemRemoval(target, 1, false, () => 0.99);
  expect(get().gems).toEqual([first]);
  expect(get().effect).not.toContain('穿透+3%');
  expect(bag().items.at(-1)).toMatchObject({ effect: '穿透+3%', quantity: 1 });
  expect(() => settleGemRemoval(target, 0, true)).toThrow();
  runStateTransaction('精髓提取', () => destroyEquipmentUnit(get(), '精髓提取返还'));
  expect(bag().items.slice(-2).map(it => [it.effect, it.quantity])).toEqual([['穿透+3%', 1], [gem.effect, 1]]);
  expect(balance()).toBe(coins);
  close();
});

it('普通拆卸碎裂后不发宝石、不扣费，旧存档无快照元数据仍可无损拆卸', () => {
  const legacy: SocketedGem = { name: '古石', tier: '传说', slot: '通用', gemId: 'g', statText: '穿透+5%', attr: '破甲', high: true };
  const target = mounted(gemFromItem(gem), legacy);
  setup(target);
  expect(settleGemRemoval(target, 0, false, () => 0).shattered).toBe(true);
  expect(get().gems).toEqual([legacy]);
  expect(bag().items).toHaveLength(4);
  expect(balance()).toBe(coins);
  settleGemRemoval(get(), 0, true);
  const back = bag().items.at(-1)!;
  expect(back).toMatchObject({ name: '古石', gradeDesc: '传说', quantity: 1 });
  settleGemSocket(get(), back);
  expect(get().gems?.[0]).toMatchObject({ name: '古石', tier: '传说' });
  close();
});

it('旧叠装拆成单件后再镶嵌，原有宝石和装备槽仅留在原编号', () => {
  const equip = { ...mounted(gemFromItem(plain)), quantity: 3 };
  setup(equip);
  settleGemSocket(equip, gem);
  expect(get()).toMatchObject({ quantity: 1, equipped: true, equipSlot: sword.equipSlot });
  expect(get().gems).toHaveLength(2);
  const remainder = bag().items.at(-1)!;
  expect(remainder).toMatchObject({ quantity: 2, equipped: false, effect: sword.effect });
  expect(remainder.gems?.length ?? 0).toBe(0);
  expect(() => settleGemSocket(get(), get(gem.id))).toThrow();
  close();
});

it('文字加成兼容半角冒号与旧式嵌套标签，连续刷新和移除不残留属性', () => {
  const base = '武器【旧名】';
  const blocks = ['【镶嵌加成:【火】力量+7】', '【镶嵌加成：攻击力+8】'];
  const effect = [base, ...blocks].join(' ');
  expect(gemEffectBlocks(effect)).toEqual(blocks);
  expect(stripGemEffect(effect)).toBe(base);
  const refreshed = applyGemsToEffect(effect, [gemFromItem(gem)]);
  expect(applyGemsToEffect(refreshed, [gemFromItem(gem)])).toBe(refreshed);
  expect(applyGemsToEffect(refreshed, [])).toBe(base);
});

it('返还时忽略快照附带的编号、嵌套宝石与数量', () => {
  const old = gemFromItem(gem);
  const restored = itemFromGem({ ...old, original: { ...gem, gems: [old], quantity: 8888 } as InventoryItem });
  expect(restored).toMatchObject({ category: '宝石', quantity: 1 });
  expect(restored).not.toHaveProperty('id');
  expect(restored).not.toHaveProperty('gems');
});

it('同编号旧库存、失效槽位与缺损快照不能重复扣费或返还', () => {
  const invalid = { ...gemFromItem(gem), name: '' };
  const equip = mounted(gemFromItem(gem), invalid);
  setup(equip);
  expect(() => settleGemRemoval(equip, 1, true)).toThrow();
  expect(() => settleGemRemoval(equip, -1, true)).toThrow();
  // 正常 setState 会先清理重复编号，模拟清理前的旧库存。
  bag().items.push({ ...equip });
  expect(() => settleGemRemoval(equip, 0, true)).toThrow();
  expect(bag().items).toHaveLength(5);
  expect(get().gems).toHaveLength(2);
  expect(balance()).toBe(coins);
  expect(bag().panelEvents).toEqual([]);
});

it('旧档只保存文字加成时，不用新宝石覆盖旧加成或凭空返石', () => {
  const legacy = { ...sword, effect: '基础威力 【镶嵌加成:敏捷+3】' };
  setup(legacy);
  expect(() => settleGemSocket(legacy, gem)).toThrow();
  expect(() => settleGemRemoval(legacy, 0, true)).toThrow();
  expect(get()).toBe(legacy);
  expect(get(gem.id)).toBe(gem);
  expect(balance()).toBe(coins);
  close();
});

it.each(['已换件', '已锁定', '归档', '借入', '字段锁', '不足额', '入库失效', '孔位失效'])('拆卸遇到%s原子撤销，不得返石、丢槽或扣款', mode => {
  const equip = { ...mounted(gemFromItem(gem)), locked: mode === '已锁定', archived: mode === '归档',
    id: mode === '借入' ? 'I_B1_03__mp_loan_x' : sword.id };
  setup(mode === '已换件' ? { ...equip, addedAt: 100 } : equip, gem, mode === '不足额' ? 0 : coins);
  if (mode === '字段锁') useLocks.getState().lock(lkItemField(equip.id, 'gems'), equip.gems);
  if (mode === '入库失效') useItems.setState({ addItem: () => {} });
  if (mode === '孔位失效') useItems.setState({ updateItem: () => {} });
  const before = bag().items;
  const fee = balance();
  expect(() => settleGemRemoval(equip, 0, true)).toThrow();
  expect(balance()).toBe(fee);
  expect(bag().items).toEqual(before);
  expect(bag().panelEvents).toEqual([]);
  close();
});

it.each(['换石', '宝石锁定', '部位不符', '孔位已满', '操作失败'])('镶嵌遇到%s不扣材料', mode => {
  const stone: InventoryItem = { ...gem, gemSlot: mode === '部位不符' ? '防具' : '武器', locked: mode === '宝石锁定' };
  const target = { ...sword, quantity: 2, sockets: mode === '孔位已满' ? 0 : 2 };
  setup(target, mode === '换石' ? { ...stone, effect: '力量+9' } : stone);
  if (mode === '操作失败') useItems.setState({ updateItem: () => {} });
  const before = bag().items;
  expect(() => settleGemSocket(target, stone)).toThrow();
  expect(bag().items).toEqual(before);
  expect(bag().panelEvents).toEqual([]);
  close();
});

it('打孔只增加原编号单件的孔数，失败仅扣一次费用，失效操作不再收费', () => {
  const equip = { ...sword, quantity: 3 };
  setup(equip);
  expect(settleGemDrill(equip, () => 0.99)).toBe(false);
  expect(bag().items).toHaveLength(4);
  expect(settleGemDrill(equip, () => 0)).toBe(true);
  expect(get()).toMatchObject({ quantity: 1, sockets: 3 });
  expect(bag().items.at(-1)).toMatchObject({ quantity: 2, sockets: 2 });
  expect(() => settleGemDrill(equip, () => 0)).toThrow();
  expect(balance()).toBe(coins - drillCost(2) * 2);
  close();
});

it('打孔写入失败，退回整笔费用', () => {
  setup();
  useItems.setState({ updateItem: () => {} });
  expect(() => settleGemDrill(sword, () => 0)).toThrow();
  expect(balance()).toBe(coins);
  expect(bag().items).toEqual([other, sword, plain, gem]);
  close();
});

it('购买返回失败时保留原余额和背包，成功后同名宝石分别入账', () => {
  setup();
  const offer = { item: { ...gem, quantity: 1 }, price: 100 };
  const addItem = bag().addItem;
  useItems.setState({ addItem: () => {} });
  expect(() => settleGemPurchase(offer)).toThrow();
  expect(balance()).toBe(coins);
  useItems.setState({ addItem });
  settleGemPurchase(offer);
  expect(balance()).toBe(coins - 100);
  expect(get(gem.id)).toBe(gem);
  expect(bag().items.at(-1)).toMatchObject({ effect: gem.effect, quantity: 1 });
  close();
});
