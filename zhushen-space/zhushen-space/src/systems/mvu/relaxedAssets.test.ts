import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useGame } from '../../store/gameStore';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { lkCharSkill, lkCharTrait, lkItemField, lkPlayerAttr, lkPlayerField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { useResource } from '../../store/resourceStore';
import { useSettings } from '../../store/settingsStore';
import { useSubProfTree } from '../../store/subProfTreeStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { isChest } from '../chestEngine';
import { blankForm, emptyPower } from '../powerRules';
import { planPlayerStatuses, playerStatusView } from './castRows';
import { buildMvuGameData, planMvuGameChanges } from './game';
import { buildGear, planGear } from './gear';
import { projectMvuContext } from './context';
import { buildMvuSnapshot } from './snapshot';
import { buildHero, planHero } from './hero';
import { buildHonors, planHonors } from './honors';
import { buildInventory, planInventory } from './inventory';
import { prepareMvuSettlement } from './narrative';
import { buildProfessions, planProfessions } from './professions';
import { applyMvuPatch, parseMvuReply } from './protocol';
import { withRelaxedMvu } from './relaxed';

const relax = <T>(run: () => T) => withRelaxedMvu(true, run);
const edit = (path: string, value: unknown) => ({ op: path.endsWith('/-') ? 'insert' : 'replace', path, value });
const code = (...ops: object[]) => '<UpdateVariable><Analysis>Check.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const patch = (before: Record<string, unknown>, ...ops: object[]) => parseMvuReply(code(...ops), before);
const hero = () => usePlayer.getState().profile;
const bag = () => useItems.getState();
const character = () => useCharacters.getState().characters.B1;
const sword: InventoryItem = { id: 'I_B1_01', name: '旧剑', category: '武器', equipped: true, equipSlot: 'weapon:main',
  gradeDesc: '白色', durability: '10/10', quantity: 1, effect: '附带【剑意】', tags: [], addedAt: 1 };
const pill: InventoryItem = { id: 'I_B1_02', name: '止血药', category: '消耗品', equipped: false, gradeDesc: '白色',
  quantity: 3, effect: '止血', tags: [], addedAt: 2 };
const stores = [useItems, useGame, usePlayer, useCharacters, useLocks, useMisc, useResource, useSettings, useSubProfTree];
const restore = stores.map(store => {
  const original = store.getState();
  return () => store.setState(original as never, true);
});
beforeEach(() => {
  useSettings.setState({ allowAutoEquip: true });
  useLocks.getState().clearLocks();
  usePlayer.getState().setProfile({ name: '旅人', identity: '契约者', profession: '药师', level: 2, tier: '一阶' });
  useItems.setState({ items: [sword, pill, { ...pill, id: 'I_B1_03', name: '解毒药' }], recentlyDeleted: [] });
  seedItemsIfEmpty(bag().items);
  useCharacters.setState({ characters: { B1: { id: 'B1', traits: [], skills: [
    { id: 'S_B1_01', name: '格挡', level: 'Lv.3', rarity: '稀有', effect: '格挡', skillType: '主动',
      desc: '格挡', numeric: { kind: 'skill', grade: 3, resCost: { id: 'rage', amount: 2 } }, addedAt: 1 },
  ] } } });
});
afterEach(() => {
  restore.forEach(reset => reset());
  itemCoreReset();
});

it.each([false, true])('完整结算传递原生宽松策略，已发装备不重复入库，独立更新=%s', separate => {
  const story = '你没有遗忘格挡。你临时担任向导。';
  const update = code(edit('/技能/S_B1_01/遗忘', true), edit('/主角档案/职业', '向导'),
    edit('/装备/-', { 名称: '青剑', 类型: '武器', 品级: '白色', 效果: '锋利' }));
  const run = (relaxed: boolean) => prepareMvuSettlement(separate ? story : story + update,
    separate ? { update } : {}, '', ['青剑'], { relaxed, lenient: true });
  const result = run(true);
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues ?? []).toEqual([]);
  // 两次规划交错，真正写入时仍使用原计划设置。
  const guarded = run(false);
  expect(guarded.issues?.length).toBeGreaterThan(0);
  expect(character().skills).toHaveLength(1);
  result.apply!();
  expect(character().skills).toEqual([]);
  expect(hero().profession).toBe('向导');
  expect(bag().items.map(it => it.name)).toEqual(['旧剑', '止血药', '解毒药']);
});

const potion = { ...pill, id: 'I_B1_42', name: '初级治疗药剂', quantity: 1 };
const note = { op: 'insert', path: '/物品/I_B1_42/备注', value: '本瓶已在工坊核对。' };
function seedPotion(patch: Partial<InventoryItem> = {}) {
  useMisc.setState({ turnCount: 66 });
  useItems.setState({ items: [{ ...potion, ...patch }] });
  itemCoreReset();
  seedItemsIfEmpty(bag().items);
}

it('宽松独立 MVU 为已入库药剂填入精简表省略的备注、外观和简介，不再新增物品', () => {
  seedPotion();
  const input = '核对初级治疗药剂。', story = '你核对刚在工坊入库的那瓶初级治疗药剂。';
  const before = buildMvuSnapshot(input);
  expect(before.data).toMatchObject({ 背包: { I_B1_42: { 备注: '', 外观: '', 简介: '' } } });
  const visible = projectMvuContext(before, input, story, '独立更新').data;
  expect(visible).toHaveProperty('背包.I_B1_42.名称', potion.name);
  for (const key of ['备注', '外观', '简介']) expect(visible).not.toHaveProperty('背包.I_B1_42.' + key);
  const ops = [note, { ...note, path: '/物品/I_B1_42/外观', value: '透明小瓶' },
    { ...note, path: '/物品/I_B1_42/简介', value: '红草调制' }];
  const update = code(...ops);
  expect(() => applyMvuPatch(ops, before.data)).toThrow(/insert/);
  const result = prepareMvuSettlement(story, { update, actionData: before.data, actionRules: before.rules },
    input, [], { relaxed: true, lenient: true });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues ?? []).toEqual([]);
  expect(bag().items).toEqual([potion]);
  result.apply!();
  expect(bag().items).toMatchObject([{ ...potion, notes: note.value, appearance: '透明小瓶', intro: '红草调制' }]);
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(code(...ops)).toBe(update);
});

it('物品空栏仅允许单次补录，冲突、重复指令和锁定时不覆盖原记录', () => {
  const check = (...ops: object[]) => applyMvuPatch(ops, buildMvuSnapshot().data, undefined, [], { relaxed: true });
  seedPotion({ notes: '玩家手写记录' });
  expect(() => check(note)).toThrow(/insert/);
  seedPotion();
  expect(() => check(note, note)).toThrow(/insert/);
  expect(() => check(note, edit(note.path, '再改一次'))).toThrow(/insert/);
  useLocks.getState().lock(lkItemField(potion.id, 'notes'));
  expect(() => check(note)).toThrow(/insert|锁定/);
  useLocks.getState().clearLocks();
  seedPotion({ locked: true });
  expect(() => check(note)).toThrow(/insert|锁定/);
  expect(bag().items).toEqual([{ ...potion, locked: true }]);
});

const chest = { 名称: '白色宝箱', 类型: '特殊物品', 细分类型: '宝箱', 品级: '白色', 数量: 1, 标签: ['宝箱'],
  效果: '开箱后随机获得物品', 获得途径: '隧道守卫掉落', 备注: '未开启' };
const weaponNote = { op: 'insert', path: '/装备/I_B1_01/备注', value: '余弹八发' };

it.each([false, true])('宝箱与已有装备备注可以同组写入，整批重算=%s', strict => {
  useItems.setState({ items: [{ ...sword, notes: '借用，需归还' }] });
  itemCoreReset();
  seedItemsIfEmpty(bag().items);
  const ops = [edit('/物品/-', chest), weaponNote, edit('/装备/I_B1_01/耐久', '8/10'),
    edit('/经历/-', { 描述: '守卫倒下，取得宝箱。', _加入时间: 123 })];
  const original = code(...ops);
  const data = buildMvuSnapshot().data;
  expect(() => applyMvuPatch([weaponNote], data)).toThrow(/insert/);
  expect(() => applyMvuPatch([ops[3]], data)).toThrow(/只读/);
  const plan = (...rows: object[]) => prepareMvuSettlement('你击败守卫，拾起白色宝箱。',
    { update: code(...rows) }, '', [], { relaxed: true, strict });
  const result = plan(...ops);
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues ?? []).toEqual([]);
  expect(result.repairs?.join()).toContain('加入时间');
  expect(bag().items).toHaveLength(1);
  result.apply!();
  expect(code(...ops)).toBe(original);
  expect(bag().items).toMatchObject([{ id: sword.id, notes: '借用，需归还；余弹八发', durability: '8/10' },
    { name: chest.名称, category: chest.类型, subType: chest.细分类型, gradeDesc: chest.品级, tags: chest.标签,
      acquisition: chest.获得途径, notes: chest.备注, equipped: false, quantity: 1 }]);
  expect(isChest(bag().items[1])).toBe(true);
  expect(hero().deedLog?.at(-1)?.addedAt).not.toBe(123);
  const again = plan(weaponNote);
  expect(again.issues ?? []).toEqual([]);
  again.apply!();
  expect(bag().items[0].notes).toBe('借用，需归还；余弹八发');
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('已有备注只兼容一次未锁定的装备记录，经历不接收其他只读列', () => {
  const run = (...ops: object[]) => applyMvuPatch(ops, buildMvuSnapshot().data, undefined, [], { relaxed: true });
  const seed = (patch: Partial<InventoryItem>) => useItems.setState({ items: [{ ...sword, notes: '旧记录', ...patch }] });
  seed({});
  expect(() => run(weaponNote, weaponNote)).toThrow(/insert/);
  expect(() => run(weaponNote, edit(weaponNote.path, '冲突'))).toThrow(/insert/);
  expect(() => run({ ...weaponNote, value: '' })).toThrow(/insert/);
  for (const invalid of [{ _加入时间: -1 }, { _加入时间: 1, _编号: '旧档' }])
    expect(() => run(edit('/经历/-', { 描述: '新记录', ...invalid }))).toThrow(/只读/);
  for (const patch of [{ locked: true }, { archived: true }]) {
    seed(patch);
    expect(() => run(weaponNote)).toThrow(/insert|锁定/);
  }
  seed({});
  useLocks.getState().lock(lkItemField(sword.id, 'notes'));
  expect(() => run(weaponNote)).toThrow(/insert|锁定/);
  expect(bag().items[0].notes).toBe('旧记录');
});

it('同名宝箱按不同来源分别入库，拦截重复操作、结算期间的重复发放及非宝箱', () => {
  const receive = (...rows: object[]) => {
    const before = buildInventory().data;
    return planInventory(before, { ...before, 新增物品: rows });
  };
  for (const invalid of [{ 名称: '宝箱钥匙', 细分类型: '钥匙', 标签: [] }, { 槽位: 'weapon:main' }, { 数量: '一件' }])
    expect(() => receive({ ...chest, ...invalid }), JSON.stringify(invalid)).toThrow();
  receive(chest)();
  const second = { ...chest, 获得途径: '哨塔首领掉落' };
  expect(() => receive(chest)).toThrow(/同名/);
  expect(() => receive(second, second)).toThrow(/同名/);
  const first = receive(second), late = receive(second);
  first();
  expect(late).toThrow(/已发放/);
  const boxes = bag().items.filter(isChest);
  expect(boxes.map(box => box.acquisition)).toEqual([chest.获得途径, second.获得途径]);
  expect(boxes[0].id).not.toBe(boxes[1].id);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('药品按明确编号核销，叙述中的泛称或用量不覆盖补丁，不重复扣除', () => {
  const before = buildInventory().data;
  const next = patch(before, edit('/物品/I_B1_02/数量', 0), edit('/物品/I_B1_03/数量', 2));
  const plan = () => planInventory(before, next, '你喝下一瓶止血药，另一瓶药剂尚未喝下。');
  expect(plan).toThrow('扣除');
  const apply = relax(plan);
  expect(plan).toThrow('扣除');
  apply();
  expect(bag().items.map(it => [it.id, it.quantity])).toEqual([[sword.id, 1], ['I_B1_03', 2]]);
  expect(bag().recentlyDeleted).toMatchObject([{ id: pill.id, quantity: 3, deleteKind: 'used' }]);
  expect(() => apply()).toThrow();
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('装备丢弃、损毁以数量和耐久为准，仍区分已核准的交付，不重复进回收站', () => {
  const before = buildGear('').data;
  const consumed = patch(before, edit('/装备/I_B1_01/数量', 0));
  const damaged = patch(before, edit('/装备/I_B1_01/数量', 0), edit('/装备/I_B1_01/耐久', '0/10'));
  expect(() => planGear(before, consumed)).toThrow('扣除');
  const discard = relax(() => planGear(before, consumed));
  useLocks.getState().lock(lkItemField(sword.id, 'effect'));
  expect(discard).toThrow('锁定');
  useLocks.getState().clearLocks();
  relax(() => planGear(before, damaged, '旧剑耐久归零。'))();
  expect(bag().recentlyDeleted).toMatchObject([{ id: sword.id, equipped: false, durability: '0/10', deleteKind: 'broken' }]);
  expect(() => discard()).toThrow();
  const items = buildInventory().data;
  relax(() => planInventory(items, patch(items, edit('/物品/I_B1_02/数量', 0)), '', new Set([pill.id])))();
  expect(bag().items.map(it => it.id)).toEqual(['I_B1_03']);
  expect(bag().recentlyDeleted.map(it => it.id)).toEqual([sword.id]);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('宽松重算同时卸下信风铃扣和结算材质辨识时，同槽回写的布尔值不影响技法成长', () => {
  const clasp: InventoryItem = { ...sword, id: 'I_B1_31', name: '信风铃扣', category: '饰品', equipSlot: 'accessory:#1' };
  useItems.setState({ items: [clasp] });
  itemCoreReset();
  seedItemsIfEmpty(bag().items);
  useCharacters.getState().addRecipe('B1', '鉴定', { id: 'R1', name: '材质辨识', progress: 30 });
  const update = code(edit('/装备/I_B1_31/槽位', ''), edit('/装备/I_B1_31/已装备', false),
    edit('/副职业/鉴定/配方/材质辨识/基础增量', 12));
  const result = prepareMvuSettlement('你解下信风铃扣，反复练习材质辨识。', { update, replayRecent: '' },
    '使用材质辨识。', [], { relaxed: true, lenient: true });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues ?? []).toEqual([]);
  result.apply!();
  expect(bag().items).toMatchObject([{ id: clasp.id, equipped: false, quantity: 1 }]);
  expect(character().subProfessions?.[0]?.recipes?.[0]?.progress).toBe(42);
  expect(reconcileItems(bag().items)).toEqual([]);
});

it('宽松模式不独立写已装备，不能借冗余字段绕过装备锁、类型和自动穿戴限制', () => {
  const before = buildGear('').data;
  const off = edit('/装备/I_B1_01/槽位', ''), flag = edit('/装备/I_B1_01/已装备', false);
  const pair = patch(before, off, flag);
  expect(() => planGear(before, pair)).toThrow('已装备');
  for (const ops of [[flag], [edit('/装备/I_B1_01/槽位', 'weapon:off2'), flag], [off, edit('/装备/I_B1_01/已装备', 'false')]]) {
    expect(() => relax(() => planGear(before, patch(before, ...ops)))).toThrow('已装备');
  }
  const unequip = relax(() => planGear(before, pair));
  useLocks.getState().lock(lkItemField(sword.id, 'equipped'));
  expect(unequip).toThrow('锁定');
  useLocks.getState().clearLocks();
  unequip();
  const after = buildGear('').data;
  const equip = (slot: string) => relax(() => planGear(after,
    patch(after, edit('/装备/I_B1_01/槽位', slot), edit('/装备/I_B1_01/已装备', true))));
  expect(() => equip('accessory:#1')).toThrow('槽位');
  useSettings.setState({ allowAutoEquip: false });
  expect(() => equip('weapon:main')).toThrow('自动装备已关闭');
  useSettings.setState({ allowAutoEquip: true });
  equip('weapon:main')();
  expect(bag().items[0]).toMatchObject({ equipped: true, equipSlot: 'weapon:main' });
});

it('允许明确修复和重新穿戴，不能越过耐久上限、槽位与物品编号限制', () => {
  bag().updateItem(sword.id, { durability: '0/10', equipped: false, equipSlot: undefined });
  const before = buildGear('').data;
  const equip = edit('/装备/I_B1_01/槽位', 'weapon:main');
  const next = patch(before, equip, edit('/装备/I_B1_01/耐久', '30/30'));
  const plan = () => planGear(before, next, '旧剑仍然破损。');
  expect(plan).toThrow('修复');
  expect(() => relax(() => planGear(before, patch(before, equip)))).toThrow('破损');
  expect(() => relax(() => planGear(before, patch(before, edit('/装备/不存在/数量', 0))))).toThrow();
  relax(plan)();
  expect(bag().items[0]).toEqual(sword);
});

it('技能等级、品级及数值可下降，原有绑定保持，技能遗忘可以独立执行但不能绕锁', () => {
  const before = buildGear('').data;
  const next = patch(before, edit('/技能/S_B1_01/等级', 'Lv.1'), edit('/技能/S_B1_01/品级', '普通'),
    edit('/技能/S_B1_01/数值/grade', 0));
  expect(() => planGear(before, next)).toThrow('等级');
  relax(() => planGear(before, next))();
  expect(character().skills[0]).toMatchObject({ level: 'Lv.1', rarity: '普通',
    numeric: { grade: 1, resCost: { id: 'rage', amount: 2 } } });
  const now = buildGear('').data;
  const forget = edit('/技能/S_B1_01/遗忘', true);
  const plan = () => planGear(now, patch(now, forget), '你没有遗忘格挡。');
  expect(plan).toThrow('遗忘');
  expect(() => relax(() => planGear(now, patch(now, forget, edit('/技能/S_B1_01/效果', '新效果'))))).toThrow('冲突');
  const apply = relax(plan);
  useLocks.getState().lock(lkCharSkill('B1', '格挡', 'effect'));
  expect(apply).toThrow('锁定');
  useLocks.getState().clearLocks();
  apply();
  expect(character().skills).toEqual([]);
});

it('技能与装备附带能力同名时不推定来源，不能重复创建或改写底层配置', () => {
  const before = buildGear('').data;
  const skill = { 名称: '剑意', 等级: 'Lv.1', 类型: '被动', 品级: '普通', 效果: '反击' };
  const add = edit('/技能/-', skill);
  const plan = () => planGear(before, patch(before, add), '你拾起旧剑。');
  expect(plan).toThrow('卷轴');
  expect(() => relax(() => planGear(before, patch(before, add, add)))).toThrow('重复');
  expect(() => relax(() => planGear(before, patch(before, edit('/技能/-', { ...skill, 数值: { combat: {} } }))))).toThrow();
  relax(plan)();
  expect(character().skills.map(s => s.name)).toEqual(['格挡', '剑意']);
});

const slash = {
  名称: '泰伦脉冲超频斩', 类型: '主动', 等级: 'Lv.1', 品级: '稀有', 目标: '身前单体', 消耗: '12 EP', 冷却: '3回合', 伤害: '物理攻击150%',
  效果: '挥动手中金属兵刃灌入高频脉冲斩击，附带高频脉冲破甲，物理穿透+20%，命中后25%概率使目标麻痹1回合；对异虫外骨骼伤害额外+20%。',
  描述: '由泰伦脉冲超频斩技能卷轴习得，右前臂肌肉留有清晰的发力轨迹与脉冲震荡调动节奏。',
  标签: ['近战', '脉冲', '破甲'], 备注: '无职业限制，一阶可用', 遗忘: false,
  数值: { grade: 1, activeProfile: 'attack', targetMode: 'enemy', targetScope: 'single', maxTargets: 1 },
};
const scroll: InventoryItem = { ...pill, id: 'I_B1_04', name: slash.名称 + '技能卷轴', quantity: 1, effect: '使用后习得【泰伦脉冲超频斩】' };
function learnScroll(path: string, value: object, relaxed: boolean, locked = false,
  story = '你使用泰伦脉冲超频斩技能卷轴，习得泰伦脉冲超频斩。') {
  itemCoreReset();
  useItems.setState({ items: [{ ...scroll, locked }] });
  seedItemsIfEmpty(bag().items);
  const update = code({ op: 'remove', path: '/物品/' + scroll.id }, { op: 'insert', path, value }, edit('/世界/天气', '阴'));
  return prepareMvuSettlement(story, { update }, '使用技能卷轴', [], { lenient: true, relaxed });
}

it.each(['/技能/' + slash.名称, '/技能/-', '/新增技能/-'])('新技能只略过遗忘的布尔默认值，扣卷轴与习得一同结算 · %s', path => {
  const result = learnScroll(path, slash, path !== '/技能/-');
  expect(result.issues).toBeUndefined();
  expect(result.plan.pending).toBeUndefined();
  expect(result.repairs?.join()).toContain('遗忘');
  expect(bag().items[0].quantity).toBe(1);
  expect(character().skills).toHaveLength(1);
  result.apply!();
  expect(bag().items).toHaveLength(0);
  expect(reconcileItems(bag().items)).toEqual([]);
  expect(character().skills.map(s => s.name)).toEqual(['格挡', slash.名称]);
  expect(character().skills[1]).toMatchObject({
    effect: slash.效果, desc: slash.描述, cooldown: slash.冷却, damage: slash.伤害, numeric: slash.数值,
  });
  expect(slash.遗忘).toBe(false);
});

it.each(['使用技能卷轴，习得泰伦脉冲超频斩。', '她使用技能卷轴，习得泰伦脉冲超频斩。', '如果你使用技能卷轴，习得泰伦脉冲超频斩。',
  '你使用技能卷轴，习得泰伦脉冲超频斩，但失败了。', '你使用技能卷轴，习得泰伦脉冲超频斩？',
  '你使用其他技能卷轴，习得泰伦脉冲超频斩。', '你使用技能卷轴，习得泰伦脉冲超频斩进阶版。'])(
  '普通审核不把他人、假设或其他技能视为本人的学习结果 · %s', story => {
    const result = learnScroll('/技能/-', slash, false, false, story);
    expect(result.issues).toMatchObject([{ indices: [0, 1] }]);
    result.apply!();
    expect(bag().items).toMatchObject([{ id: scroll.id, quantity: 1 }]);
    expect(character().skills.map(s => s.name)).toEqual(['格挡']);
  });

it.each([{ 遗忘: true }, { 遗忘: 'false' }, { 遗忘: 0 }, { 数值: { combat: {} } }, { 名称: '格挡' }, { 未知字段: 0 }, { 锁定卷轴: true }])(
  '非法新技能、重名或卷轴锁定均保留原物与技能 · %#', changes => {
    const locked = '锁定卷轴' in changes;
    const result = learnScroll('/技能/-', locked ? slash : { ...slash, ...changes }, true, locked);
    expect(result.issues).toMatchObject([{ code: 'MVU-300', indices: [0, 1] }]);
    result.apply!();
    expect(bag().items).toMatchObject([{ id: scroll.id, quantity: 1 }]);
    expect(character().skills.map(s => s.name)).toEqual(['格挡']);
    expect(useMisc.getState().weather).toBe('阴');
  });

it('主角属性和职业按明确值更新，经历不按关键词筛掉，同轮仍去重，已锁定属性保持', () => {
  const before = buildHero().data;
  const job = edit('/主角档案/职业', '向导');
  const entry = edit('/经历/-', { 描述: '拜访驿站' });
  const text = '你临时担任向导。力量临时提升了2点。';
  planHero(before, patch(before, job, entry), text, 2)();
  expect(hero()).toMatchObject({ profession: '药师', deedLog: [] });
  const plan = () => planHero(before, patch(before, job, entry, entry, edit('/基础属性/力量', 7)), text, 2);
  expect(plan).toThrow('临时');
  const apply = relax(plan);
  useLocks.getState().lock(lkPlayerAttr('str'));
  expect(() => relax(plan)).toThrow('锁定');
  useLocks.getState().clearLocks();
  apply();
  expect(hero()).toMatchObject({ profession: '向导', attrs: { str: 7 }, deedLog: [{ description: '拜访驿站' }] });
  const now = buildHero().data;
  const clear = () => planHero(now, patch(now, edit('/主角档案/职业', '')), '', 2);
  expect(clear).toThrow();
  relax(clear)();
  expect(hero().profession).toBe('');
});

it('正文中的技能升级不复判主角等级，保留防重复领奖的角色等级下限', () => {
  const base = buildMvuGameData().data;
  const level = (v: number) => planMvuGameChanges(base, patch(base, edit('/主角/等级', v)), '', '格挡技能升级到3级。');
  expect(() => level(3)).toThrow('升级');
  expect(relax(() => level(3)).commands).toContain('character.B1.level = 3');
  expect(relax(() => level(1)).commands).toBe('');
  const attack = () => planMvuGameChanges(base, patch(base, edit('/主角/攻击', 35)), '', '攻击临时提升。');
  expect(attack).toThrow('临时');
  expect(relax(attack).commands).toContain('atk = 35');
});

it('允许天赋按条目新增或改为负面，移除仍受字段锁约束', () => {
  const before = buildHonors().data;
  const gain = () => planHonors(before, patch(before, edit('/天赋/-',
    { 名称: '回响', 品级: 'B', 类型: '感知', 等级: 'Lv.1', 效果: '听觉灵敏' })), '即将觉醒回响。');
  expect(gain).toThrow('觉醒');
  relax(gain)();
  const now = buildHonors().data;
  const negative = () => planHonors(now, patch(now, edit('/天赋/回响/品级', '负面')), '');
  expect(negative).toThrow('负面');
  relax(negative)();
  expect(character().traits[0]).toMatchObject({ name: '回响', rarity: '负面' });
  useLocks.getState().lock(lkCharTrait('B1', '回响', 'effect'));
  const locked = buildHonors().data;
  expect(() => relax(() => planHonors(locked, patch(locked, edit('/天赋/回响/移除', true)), ''))).toThrow('锁定');
});

it('树外配方和熟练度按结构更新，保留已学编号、成长上限和树节点边界', () => {
  const chars = useCharacters.getState();
  chars.addSubProfession('B1', { name: '制茶师', tier: '新手', recipes: [] });
  chars.addRecipe('B1', '制茶师', { id: 'R1', name: '雪茶', progress: 10 });
  const before = buildProfessions().data;
  const path = '/副职业/制茶师/配方/';
  const add = (名称: string) => edit(path + '-', { 名称, 材料: '茶叶', 产物: '回甘' });
  const plan = (...ops: object[]) => planProfessions(before, patch(before, ...ops), '尚未制作雪茶。');
  const increase = edit(path + '雪茶/基础增量', 60), fill = edit(path + '雪茶/材料', '雪水');
  expect(() => plan(increase)).toThrow('熟练度');
  expect(() => plan(fill)).toThrow('补录');
  expect(() => plan(add('桂花茶'))).toThrow('学会');
  expect(() => relax(() => plan(add('初级治疗药剂')))).toThrow('配方树');
  expect(() => relax(() => plan(add('配方：雪茶')))).toThrow('已存在');
  relax(() => plan(increase, fill, add('桂花茶')))();
  expect(character().subProfessions![0].recipes).toMatchObject([
    { id: 'R1', name: '雪茶', progress: 30, materials: '雪水' }, { name: '桂花茶', progress: 0 },
  ]);
});

it('仅允许新增限时状态照抄解除=false，拒绝新建即解除和非布尔值', () => {
  const before = playerStatusView();
  const add = (解除: unknown) => planPlayerStatuses(before, patch(before,
    edit('/限时状态/-', { 名称: '停留整备期', 时长: '72小时', 解除 })));
  expect(() => add(false)).toThrow();
  expect(() => relax(() => add(true))).toThrow();
  expect(() => relax(() => add('false'))).toThrow();
  relax(() => add(false))();
  expect(hero().statusEffects).toMatchObject([{ name: '停留整备期', durationDesc: '72小时' }]);
});

it('限时状态保留时长和数值边界、写入前锁检查和本地形态防重', () => {
  const form = { ...blankForm('rage'), name: '炎魔' };
  useResource.setState({ power: { ...emptyPower(), activeId: form.id, forms: [form] } });
  const before = playerStatusView();
  const status = (名称: string) => planPlayerStatuses(before, patch(before,
    edit('/限时状态/-', { 名称, 时长: '2回合', 属性加成: { 敏捷: 20000 } })));
  expect(() => relax(() => status('炎魔'))).toThrow('力量体系');
  const apply = relax(() => status('疾行'));
  useLocks.getState().lock(lkPlayerField('statusEffects'));
  expect(apply).toThrow('锁定');
  useLocks.getState().clearLocks();
  apply();
  expect(hero().statusEffects).toMatchObject([{ name: '疾行', durationTurns: 2, attrs: { agi: 9999 } }]);
});
