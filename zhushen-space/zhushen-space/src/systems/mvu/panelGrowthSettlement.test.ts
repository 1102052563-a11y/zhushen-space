import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useCharacters } from '../../store/characterStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings, type MvuGuardMode } from '../../store/settingsStore';
import { useSkillTree } from '../../store/skillTreeStore';
import { useSubProfTree } from '../../store/subProfTreeStore';
import { useMisc } from '../../store/miscStore';
import { itemCoreReset, seedItemsIfEmpty } from '../ledger/itemCore';
import { seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { recordPanelFact } from '../panelHistory';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { prepareMvuSettlement } from './narrative';
import { mvuGuardOptions } from './guardMode';

const reset = [useItems, useCharacters, usePlayer, useSettings, useSkillTree, useSubProfTree, useMisc].map(store => {
  const initial = store.getState();
  return () => store.setState(initial as never, true);
});
const bag = useItems.getState;
const hero = () => useCharacters.getState().characters.B1;
const qty = (name: string) => bag().items.filter(i => i.name === name).reduce((n, i) => n + i.quantity, 0);
const progress = (job: string) => hero().subProfessions!.find(p => p.name === job)!.recipes[0].progress;
const potion: InventoryItem = { id: 'I_B1_1', name: '试制药水', category: '消耗品', quantity: 2, gradeDesc: '白色',
  effect: '止血', tags: [], equipped: false, addedAt: 0 };
const herb: InventoryItem = { ...potion, id: 'I_B1_2', name: '红草', quantity: 6, category: '材料' };
const delta = (path: string, value: number) => ({ op: 'delta', path, value });
const add = (name: string) => ({ op: 'insert', path: '/新增物品/-',
  value: { 名称: name, 类型: '材料', 品级: '白色', 数量: 1, 效果: '研读' } });
const product = delta('/背包/I_B1_1/数量', 1), material = delta('/背包/I_B1_2/数量', -2);
const recipe = delta('/副职业/炼金术/配方/试制药水/基础增量', 5);
const medicine = delta('/副职业/医术/配方/战地包扎/基础增量', 5);

beforeEach(() => {
  useCharacters.setState({ characters: {} });
  useSkillTree.setState({ progress: {} });
  useSubProfTree.setState({ progress: {} });
  useMisc.setState({ turnCount: 3 });
  usePlayer.getState().setProfile({ level: 25, tier: '三阶' });
  useItems.setState({ panelEvents: [], items: [{ ...potion }, { ...herb }], recentlyDeleted: [],
    currency: { 乐园币: 500, 灵魂钱币: 0, 黄金技能点: 0, 技能点: 0 } });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
  useCharacters.getState().addRecipe('B1', '炼金术', { name: potion.name, id: 'R88', progress: 10,
    materials: '红草 ×2', output: '试制药水：止血' });
  const skill = useSkillTree.getState(), sub = useSubProfTree.getState();
  skill.grantBonusPP('B1', 30);
  skill.setActiveTree('B1', 'tree_jianshi_v1');
  for (const id of ['core', 'n1', 'n1', 'n1', 'n4']) expect(skill.rankUpNode('B1', id)).toBe(true);
  sub.setActiveTree('B1', 'subtree_medicine_v1');
  for (const id of ['medicine_core', 'medicine_r1', 'medicine_r2']) expect(sub.rankUpNode('B1', id)).toBe(true);
  runStateTransaction('合成入库', () => {
    bag().consumeItem(herb.id, 2);
    bag().addItem({ ...potion, id: 'I_B1_3', quantity: 1 });
    bag().adjustCurrency('乐园币', -100, '合成费用');
    recordPanelFact('合成入库', '按图制作「试制药水」，配方熟练度 10%',
      { kind: '配方', owner: 'B1', name: potion.name, profession: '炼金术' });
  });
});
afterEach(() => { reset.forEach(fn => fn()); itemCoreReset(); walletReset(); });

function settle(mode: MvuGuardMode, input: string, story: string, ops: object[], route = '联合') {
  useSettings.setState({ mvuGuardMode: mode });
  const update = '<UpdateVariable><Analysis>Checking changes</Analysis><JSONPatch>' +
    JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const text = route === '联合' ? story + update : story;
  const source = route === '联合' ? {} : route === '独立' ? { update } : { update, replayRecent: '' };
  const mvu = prepareMvuSettlement(text, source, input, [potion.name], mvuGuardOptions(route === '重算'));
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.issues ?? []).toEqual([]);
  const book = new TurnSettlement(3);
  book.stagePanelHistory(input);
  runStateTransaction('本轮结算', () => book.apply(text, 'narrative', { mvu }));
  expect(bag().panelEvents).toEqual([]);
  return mvu;
}

const total = { op: 'replace', path: '/副职业/医术/配方/战地包扎/_熟练度', value: 40 };
it.each(['manual', 'lenient', 'relaxed', 'native'] as const)('%s 询问导师不能把旧世界牌照补成正式职业', mode => {
  usePlayer.getState().setProfile({ profession: '' });
  const result = settle(mode, '我只询问训练条件、代价和线索，暂不付款或学习。', '你打听剑士导师，了解验手费。', [
    { op: 'replace', path: '/主角档案/职业', value: '钟表匠' },
    { op: 'replace', path: '/世界/天气', value: '阴' },
  ]);
  expect(usePlayer.getState().profile.profession).toBe('');
  expect(JSON.stringify(result.receipt)).toContain('保留主角原有职业栏');
});

it('先请教再正式转职仍可获得新职业', () => {
  settle('relaxed', '我请教过导师后正式转职。', '你正式转职为剑士。', [
    { op: 'replace', path: '/主角档案/职业', value: '剑士' },
  ]);
  expect(usePlayer.getState().profile.profession).toBe('剑士');
});
const increment = { op: 'replace', path: medicine.path, value: 10 };
it.each(['联合', '独立', '重算'])('%s 同一技法的只读熟练度和基础增量同时返回，只结算增量', route => {
  const mvu = settle('relaxed', '使用战地包扎', '你使用战地包扎救治伤员。', [total, increment], route);
  expect(progress('医术')).toBe(40);
  expect(mvu.receipt?.repairs?.join()).toContain('第1条：忽略只读熟练度');
});

it.each([[total], [total, { ...increment, value: 7 }], [total, recipe], [total, increment, increment]])
('不从孤立、矛盾、跨配方或重复指令推算增量 %#', (...ops) => {
  useSettings.setState({ mvuGuardMode: 'relaxed' });
  const update = '<UpdateVariable><Analysis>Check.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement('你使用战地包扎。', { update }, '使用战地包扎', [], mvuGuardOptions());
  expect(mvu.issues?.some(issue => issue.reason.includes('_熟练度'))).toBe(true);
  expect(progress('医术')).toBe(30);
});

for (const mode of ['manual', 'lenient', 'relaxed', 'native'] as const) {
  it.each(['联合', '独立', '重算'])(mode + ' %s 不重复结算本楼行动前的技能、技法和工坊收据', route => {
    const skill = hero().skills[0];
    const mvu = settle(mode, '回顾剑气斩、战地包扎和试制药水。', '你回顾刚学的剑气斩和战地包扎，收起刚在工坊制成的试制药水。', [
      { op: 'replace', path: '/技能/' + skill.id + '/等级', value: 'Lv.2' },
      medicine, recipe, product, material, delta('/主角/乐园币', -100),
    ], route);
    expect(hero().skills[0].level).toBe(skill.level);
    expect([progress('医术'), progress('炼金术')]).toEqual([30, 10]);
    expect([qty(potion.name), qty(herb.name), bag().currency.乐园币]).toEqual([3, 4, 400]);
    expect(mvu.panelSkips).toHaveLength(6);
    expect(mvu.receipt?.checks.filter(s => s.includes('面板已结算'))).toHaveLength(6);
  });
  it(mode + ' 再制一炉只结算本次实际耗材、产物和练习，新学医术可以当场实操', () => {
    settle(mode, '我再次制作试制药水。使用战地包扎。', '你再次制作试制药水，消耗两株红草，制成一瓶试制药水。你使用战地包扎救治队友。',
      [product, material, recipe, medicine]);
    expect([qty(potion.name), qty(herb.name), progress('炼金术'), progress('医术')]).toEqual([4, 2, 15, 35]);
  });
  it(mode + ' 交付已有成品不再涨熟练度，名字含成品名的图纸独立领取', () => {
    settle(mode, '我把制作的试制药水交给队友。领取试制药水图纸。', '你把刚在工坊制作的试制药水交给队友。你领取了试制药水图纸。',
      [recipe, delta('/背包/I_B1_1/数量', -1), add('试制药水图纸')]);
    expect([qty(potion.name), qty('试制药水图纸'), progress('炼金术')]).toEqual([2, 1, 10]);
  });
}

it('原生除准确匹配的收据外保留直写，包括同方向不同数量和无关主角字段', () => {
  settle('native', '离开工坊。', '你离开工坊。', [delta('/背包/I_B1_1/数量', 3),
    delta('/主角/乐园币', -120), { op: 'replace', path: '/主角/等级', value: 1 }]);
  expect([qty(potion.name), bag().currency.乐园币, usePlayer.getState().profile.level]).toEqual([6, 280, 1]);
});

it('已发成品不拦截购买其同名前缀图纸的交易', () => {
  settle('manual', '我买试制药水图纸。', '你支付20乐园币，买下试制药水图纸。', [
    add('试制药水图纸'), { op: 'insert', path: '/交易事件/-',
      value: { 类型: '购买', 收到: [{ 编号: '/新增物品/0', 数量: 1 }], 货币: '乐园币', 金额: 20 } },
  ]);
  expect([qty('试制药水图纸'), bag().currency.乐园币]).toEqual([1, 380]);
});

const charge = delta('/主角/乐园币', -100);
it.each([
  ['回顾上次工坊的入库。你又在工坊调制了一瓶试制药水，再次支付100乐园币。', 300],
  ['回顾上次工坊的入库，你又在工坊调制了一瓶试制药水并支付100乐园币。', 300],
  ['回顾上次工坊的入库，你又在工坊调制了一瓶试制药水，支付100乐园币。', 300],
  ['回顾上次工坊的入库，支付100乐园币，你又在工坊调制了一瓶试制药水。', 400],
  ['回顾上次支付100乐园币，你再次在工坊调制了一瓶试制药水，不再支付100乐园币。', 400],
  ['你又在工坊调制了一瓶试制药水。', 400],
  ['你又在工坊调制了一瓶试制药水并支付100。', 300],
  ['你又在工坊调制了一瓶容量100毫升的试制药水并支付了部分费用。', 400],
] as const)('新一炉和新费用按分句各自核对：%s', (story, balance) => {
  settle('manual', '查看试制药水配方。', story, [product, recipe, charge]);
  expect([qty(potion.name), progress('炼金术'), bag().currency.乐园币]).toEqual([4, 15, balance]);
});

it.each(['native', 'manual'] as const)('%s 回顾和明确不再支付不能当成再次制作、再次支付', mode => {
  settle(mode, '不再做试制药水，不再支付100乐园币。', '回顾上次工坊的入库，你不再做试制药水，也不再支付100乐园币。',
    [product, recipe, material, charge]);
  expect([qty(potion.name), qty(herb.name), progress('炼金术'), bag().currency.乐园币]).toEqual([3, 4, 10, 400]);
});

it('两张同配方收据的成品名不同，后一次产物被点名时仍放行对应练习', () => {
  runStateTransaction('合成入库', () => {
    bag().addItem({ ...potion, id: 'I_B1_4', name: '澄净药剂', quantity: 1 });
    bag().adjustCurrency('乐园币', -100, '合成费用');
    recordPanelFact('合成入库', '按图制作「试制药水」，获得澄净药剂',
      { kind: '配方', owner: 'B1', name: potion.name, profession: '炼金术' });
  });
  const id = bag().items.find(i => i.name === '澄净药剂')!.id;
  settle('native', '复核上次收据。', '回顾上次工坊的入库，你又在工坊调制了一瓶澄净药剂，再次支付100乐园币。',
    [delta('/背包/' + id + '/数量', 1), recipe, charge]);
  expect([qty('澄净药剂'), progress('炼金术'), bag().currency.乐园币]).toEqual([2, 15, 200]);
});

it('同一配方两张收据合计回放，不再扣两炉费用或多发成品', () => {
  runStateTransaction('合成入库', () => {
    bag().addItem({ ...potion, id: 'I_B1_4', quantity: 1 });
    bag().adjustCurrency('乐园币', -100, '合成费用');
    recordPanelFact('合成入库', '再次制作「试制药水」',
      { kind: '配方', owner: 'B1', name: potion.name, profession: '炼金术' });
  });
  settle('native', '复核两次收据。', '你回顾两次制作试制药水的经过，支付200乐园币。现在不再做试制药水，不再支付。',
    [delta('/背包/I_B1_1/数量', 2), recipe, delta('/主角/乐园币', -200)]);
  expect([qty(potion.name), progress('炼金术'), bag().currency.乐园币]).toEqual([4, 10, 300]);
});

it('同一句后半段再次付费，不把前半段回顾的成品和耗材一起放行', () => {
  settle('native', '复核上次收据。', '你回顾上次工坊获得试制药水，消耗两株红草，你再次支付100乐园币门票。',
    [product, material, recipe, charge]);
  expect([qty(potion.name), qty(herb.name), progress('炼金术'), bag().currency.乐园币]).toEqual([3, 4, 10, 300]);
});
