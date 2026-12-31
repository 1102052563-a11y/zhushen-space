import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters, type Skill } from '../../store/characterStore';
import { clearAccountedRemovals, isAccountedRemoval, useItems, type InventoryItem } from '../../store/itemStore';
import { lkCharSkill, lkItemField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useSettings } from '../../store/settingsStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { reconcileWallet, seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { buildGear } from './gear';
import { buildInventory } from './inventory';
import { applyNativeAssets, nativeInventory, nativeSkills } from './nativeAssets';

it('原生更新可写入耐久变化，但不会改写已锁定的真名或真名履历',()=>{
  const original = {...sword,forgeName:{original:'短剑',aliases:['短剑'],locked:true}};
  const prev = {装备:{[sword.id]:{名称:sword.name,耐久:sword.durability}}};
  const next = {装备:{[sword.id]:{名称:'替换名称',耐久:'1/5'}}};
  const [result]=nativeInventory('B1',[original],prev,next);
  expect(result).toMatchObject({name:sword.name,forgeName:original.forgeName,durability:'1/5'});
});

it('魔镰传承实物可磨损，原生整行删除、消耗、改名和赠送都不转走实物', () => {
  const bound: InventoryItem = { ...sword, molianBinding: 'relic' };
  const row = { 名称: bound.name, 数量: 1, 已锁定: true, 耐久: '2/5' };
  const before = { 背包: { [bound.id]: row } };
  for (const edit of [undefined, { 数量: 0 }, { 移除: true }]) {
    const after = { 背包: edit ? { [bound.id]: { ...row, ...edit } } : {} };
    expect(nativeInventory('B1', [bound], before, after)).toEqual([bound]);
    expect(isAccountedRemoval(bound.id)).toBe(false);
  }
  const change = { ...row, 名称: '仿品', 数量: 2, 已锁定: false, 耐久: '1/5' };
  expect(nativeInventory('B1', [bound], before, { 背包: { [bound.id]: change } }))
    .toMatchObject([{ name: bound.name, locked: true, quantity: 1, durability: '1/5' }]);
  useItems.setState({ items: [bound] });
  expect(() => applyNativeAssets(before, { ...before, 交易事件: [
    { 类型: '赠送', 对方: 'C1', 交出: [{ 编号: bound.id, 数量: 1 }] },
  ] })).toThrow('魔镰传承绑定');
  expect(useItems.getState().items).toEqual([bound]);
});

const bag = useItems.getState;
const hero = () => useCharacters.getState().characters.B1;
const potion: InventoryItem = { id: 'I_B1_01', name: '药剂', category: '消耗品', effect: '恢复', gradeDesc: '白色',
  quantity: 3, locked: true, equipped: false, tags: [], addedAt: 1 };
const sword: InventoryItem = { ...potion, id: 'I_B1_02', name: '旧剑', category: '武器', quantity: 1, durability: '2/5',
  image: 'data:image/png;base64,aaa', numeric: { grade: 1, rarityTier: 'ren', binding: 12 } };
const skill: Skill = { id: 'S_B1_01', name: '回避', level: 'Lv.2', desc: '回避术', effect: '闪躲', addedAt: 3,
  rarity: '稀有', numeric: { kind: 'skill', grade: 3, resCost: { id: 'rage', amount: 10 } } };
const restore = [useItems, useCharacters, useLocks, useMisc, useSettings].map(store => {
  const original = store.getState();
  return () => store.setState(original as never, true);
});
beforeEach(() => {
  useItems.setState({ items: [potion, sword], recentlyDeleted: [],
    currency: { ...bag().currency, 乐园币: 10, 灵魂钱币: 0 } });
  useMisc.setState({ localCurrency: 13, localCurrencyName: '铜币' });
  useSettings.setState({ allowAutoEquip: false });
  useCharacters.setState({ characters: { B1: { id: 'B1', skills: [skill], traits: [] } } });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
});
afterEach(() => {
  itemCoreReset();
  walletReset();
  clearAccountedRemovals();
  restore.forEach(fn => fn());
});

type Row = Record<string, unknown>;
function snapshot(): Row {
  return { ...buildInventory().data, ...buildGear('').data, 世界: { 当地货币名: '铜币', 当地货币: 13 },
    主角: { 乐园币: 10, 灵魂钱币: 0 }, 交易事件: [] };
}
const table = (state: Row, key: string) => state[key] as Record<string, Row>;

it('直接改写锁定物品、等级、技能、耐久、槽位和数值，保留面板未列出的图片和绑定', () => {
  useLocks.getState().lock(lkItemField(sword.id, 'durability'));
  useLocks.getState().lock(lkCharSkill('B1', skill.name, 'level'));
  const before = snapshot(), after = structuredClone(before);
  Object.assign(table(after, '装备')[sword.id], { 名称: '重剑', 耐久: '25/20', 数量: 5, 槽位: 'weapon:main', 数值: { grade: 90 } });
  Object.assign(table(after, '技能')[skill.id], { 名称: '跃动', 等级: 'Lv.0', 数值: { grade: -1 } });
  applyNativeAssets(before, after);
  expect(bag().items[0]).toBe(potion);
  expect(bag().items[1]).toMatchObject({ name: '重剑', durability: '25/20', quantity: 5, equipped: true,
    equipSlot: 'weapon:main', image: sword.image, numeric: { grade: 90, binding: 12 } });
  expect(bag().items[1].numeric?.rarityTier).toBeUndefined();
  expect(hero().skills[0]).toMatchObject({ name: '跃动', level: 'Lv.0', numeric: { grade: -1, resCost: skill.numeric?.resCost } });
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('删除整行、直接遗忘和同名多次新增都作用于实际库存', () => {
  const before = snapshot(), after = structuredClone(before);
  delete table(after, '背包')[potion.id];
  table(after, '装备')[sword.id].数量 = 0;
  table(after, '技能')[skill.id].遗忘 = true;
  after.新增物品 = [{ 名称: '药剂', 数量: 123456 }, { 名称: '药剂' }];
  after.新增技能 = [{ 名称: '新招', 等级: 'Lv.15000', 数值: { maxTargets: 1000 } }];
  applyNativeAssets(before, after);
  expect(bag().items.map(i => [i.id, i.quantity])).toEqual([['I_B1_03', 123456], ['I_B1_04', 1]]);
  expect(hero().skills).toMatchObject([{ id: 'S_B1_02', name: '新招', level: 'Lv.15000', numeric: { maxTargets: 1000 } }]);
  expect(isAccountedRemoval(potion.id)).toBe(true);
  expect(isAccountedRemoval(sword.id)).toBe(true);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('事件可按金额直接结算，多笔同额照记，余额不足仍照写，支持独立商品增减', () => {
  const before = snapshot(), after = structuredClone(before);
  after.交易事件 = [
    { 类型: '购买', 金额: 9, 货币: '乐园币' },
    { 类型: '购买', 金额: 9, 货币: '乐园币' },
    { 类型: '服务支出', 金额: 17, 货币: '铜币' },
    { 类型: '出售', 金额: 2, 货币: '魂币', 交出: [{ 编号: potion.id, 数量: 1 }] },
    { 类型: '转移', 交出: [{ 编号: potion.id, 数量: 1 }] },
  ];
  applyNativeAssets(before, after);
  expect(bag().currency).toMatchObject({ 乐园币: -8, 灵魂钱币: 2 });
  expect(useMisc.getState().localCurrency).toBe(-4);
  expect(bag().items[0].quantity).toBe(1);
  expect(reconcileWallet({ ...bag().currency })).toEqual([]);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('显式钱包和库存优先，重复声明、金额矛盾和不完整交易都不挡其他写入', () => {
  const before = snapshot(), after = structuredClone(before);
  useMisc.setState({ localCurrency: 4 }); // 由主表先写入
  after.世界 = { 当地货币名: '铜币', 当地货币: 4 };
  table(after, '背包')[potion.id].数量 = 0;
  after.新增物品 = [{ 名称: '白瓷凭证' }];
  after.交易事件 = [
    { 类型: '出售', 交出: [{ 编号: potion.id, 数量: 1 }], 金额: 25, 货币: '当地货币' },
    ...[24, 6, 4].map(金额 => ({ 类型: '购买', 金额, 货币: '当地货币' })),
    { 类型: '购买', 金额: 6, 货币: '乐园币', 收到: [{ 编号: '/物品/0', 数量: 3 }] },
    { 类型: '出售', 交出: [{ 编号: '不存在', 数量: 2 }] },
  ];
  applyNativeAssets(before, after, ['/主角/乐园币']);
  expect(bag().currency.乐园币).toBe(10);
  expect(useMisc.getState().localCurrency).toBe(4);
  expect(bag().items.map(i => [i.name, i.quantity])).toEqual([['旧剑', 1], ['白瓷凭证', 1]]);
});

it('转交物品同步人物候选背包，明确重复扣除只生效一次', () => {
  const before = snapshot();
  const actor = { 姓名: '店主', 背包: { I_C1_01: { 名称: '药剂', 数量: 3 } }, 新增物品: [] };
  before.在场NPC = { C1: actor };
  const after = structuredClone(before);
  after.交易事件 = [{ 类型: '赠送', 对方: '店主', 交出: [{ 编号: potion.id, 数量: 1 }, { 编号: sword.id, 数量: 1 }] }];
  table(table(after, '在场NPC').C1, '背包').I_C1_01.数量 = 4;
  applyNativeAssets(before, after);
  expect(bag().items).toMatchObject([{ name: '药剂', quantity: 2 }]);
  const actorBag = nativeInventory('C1', [{ ...potion, id: 'I_C1_01' }], actor, table(after, '在场NPC').C1);
  expect(actorBag).toMatchObject([{ name: '药剂', quantity: 4 }, { id: 'I_C1_02', name: '旧剑', quantity: 1 }]);
  expect(actor.背包.I_C1_01.数量).toBe(3);
});

it('人物新档支持物品、装备和技能的列表与名称字典', () => {
  const after = { 物品: [{ 名称: '铜针', 数量: 2 }], 装备: { 护腕: { 类型: '防具', 槽位: 'armor:arms' } },
    技能: [{ 名称: '格挡' }], 新增技能: [{ 名称: '跳跃' }] };
  expect(nativeInventory('C2', [], {}, after)).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: '护腕', equipped: true }), expect.objectContaining({ name: '铜针', quantity: 2 }),
  ]));
  expect(nativeSkills('C2', [], {}, after)).toMatchObject([{ id: 'S_C2_01', name: '格挡' }, { id: 'S_C2_02', name: '跳跃' }]);
});

it('允许替换锁定装备，随从明确丢掉的物品不会被回合末盘点找回', () => {
  const wearing = { ...sword, id: 'I_C1_01', equipped: true, equipSlot: 'weapon:main' };
  const before = { 背包: { I_C1_01: { 名称: '旧剑', 槽位: 'weapon:main' } } };
  const after = { ...before, 新增物品: [{ 名称: '新剑', 类型: '武器', 槽位: 'weapon:main' }] };
  expect(nativeInventory('C1', [wearing], before, after)).toMatchObject([
    { name: '旧剑', equipped: false }, { name: '新剑', equipped: true, equipSlot: 'weapon:main' },
  ]);
  expect(nativeInventory('C1', [wearing], before, { 背包: {} })).toEqual([]);
  expect(isAccountedRemoval('I_C1_01')).toBe(true);
});
