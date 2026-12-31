import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { usePlayer } from '../store/playerStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useSkillTree, type TreeDef, type TreeNode } from '../store/skillTreeStore';
import { useLedger } from './ledger/ledgerStore';
import { buildMvuSnapshot } from './mvu/snapshot';
import { panelEntries } from './panelHistory';
import { panelGuard } from './panelGuard';
import { settleSkillUpgrade, settleSubProfTraining } from './skillTraining';
import { constellationStatus, readConstellationReward } from './skillTree';
import { parseLastObjectReply } from './modelJson';

const snapshots = [useCharacters, usePlayer, useItems, useNpc, useSkillTree, useSubProfTree, useLedger].map(store => {
  const s = store.getState();
  return () => store.setState(s as never, true);
});
const skill = { name: '霜步', level: 'Lv.1', effect: '短暂加速', desc: '基础步法', rarity: '普通' };
const trait = { name: '星纹', rarity: 'D', effect: '提升感知', desc: '星空纹路' };
const minor: TreeNode = { id: 'foot', branch: 'star', name: '步法', layer: 1, tierGate: '', prereqs: [], cost: 2, kind: 'minor', grants: {} };
const major: TreeNode = { ...minor, id: 'ice', name: skill.name, cost: 3, kind: 'major', grants: { skill } };
const tree: TreeDef = { id: 'knight', profession: '骑手', branches: [], nodes: [minor, major], version: 1, source: 'manual',
  constellations: [{ id: 'stars', name: '星群', nodeIds: ['ice'], reward: { trait } }] };
const recipe = { ...minor, id: 'tea', name: '雪茶', kind: 'medium' as const, grants: {
  recipe: { name: '雪茶', materials: '雪水、茶叶', output: '清凉可口', tier: '新手' },
} };
const recipes = { ...tree, id: 'cook', profession: '茶艺', nodes: [recipe], constellations: [] };
const s = useSkillTree.getState(), sub = useSubProfTree.getState();
const wallet = () => useItems.getState().currency;
const events = () => useItems.getState().panelEvents;
const hero = () => useCharacters.getState().characters.B1;
const state = () => buildMvuSnapshot().data;

beforeEach(() => {
  useCharacters.setState({ characters: {} });
  useItems.setState({ items: [], currency: { 乐园币: 10000, 技能点: 3, 黄金技能点: 2, 灵魂钱币: 0 }, panelEvents: [] });
  usePlayer.setState({ profile: { ...usePlayer.getState().profile, level: 1, tier: '一阶' } });
  useSkillTree.setState({ trees: { knight: tree }, progress: {} });
  useSubProfTree.setState({ trees: { cook: recipes }, progress: {} });
  s.setActiveTree('B1', 'knight');
  s.grantBonusPP('B1', 20);
  sub.setActiveTree('B1', 'cook');
});
afterEach(() => { vi.restoreAllMocks(); snapshots.forEach(reset => reset()); });

it.each(['skill', 'trait'] as const)('星座觉醒接收单层 %s 包装，显示实得奖励并保留成型模板和余额', kind => {
  const name = kind === 'skill' ? '落星' : '踏星';
  const item = { name, effect: '借星光定向', rarity: 'SS' };
  const raw = parseLastObjectReply(JSON.stringify({ [kind]: item }));
  const reward = readConstellationReward(raw)!;
  expect(reward[kind]).toMatchObject(item);
  expect(s.applyConstellationReward('B1', 'stars', reward)).toBe(false);
  expect(events()).toHaveLength(0);
  expect(s.rankUpNode('B1', 'ice')).toBe(true);
  const stats = () => constellationStatus(tree, useSkillTree.getState().progress.B1)[0];
  expect(stats().displayReward).toEqual({ trait });
  const coins = wallet().乐园币;
  expect(s.applyConstellationReward('B1', 'stars', reward)).toBe(true);
  s.reconcileConstellations('B1');
  expect(stats().displayReward).toEqual(reward);
  expect(stats().reward).toEqual({ trait });
  expect([...hero().skills, ...hero().traits].filter(v => v.name === name)).toHaveLength(1);
  expect(hero().traits.filter(v => v.name === trait.name)).toHaveLength(1);
  expect(state()._面板已结算).toContain(name);
  expect(events().map(e => e.source)).toEqual(['技能树学习', '星座觉醒']);
  expect(wallet().乐园币).toBe(coins);
  expect(useSkillTree.getState().progress.B1.spent).toBe(3);
});

it('星座觉醒保留原有扁平返回，忽略外层杂项，拒绝混合奖励和空名', () => {
  expect(readConstellationReward({ ...skill, target: '自身' })?.skill).toMatchObject(skill);
  expect(readConstellationReward(trait)?.trait).toMatchObject(trait);
  expect(readConstellationReward({ trait, attr: { str: 10 }, recipe })).toEqual({ trait: expect.objectContaining(trait) });
  for (const raw of [null, [], { trait, skill }, { ...skill, trait }, { skill: [] }, { trait: { name: '  ' } },
    { skill: { name: 12 } }, { trait: { trait } }, { reward: { skill } }]) {
    expect(readConstellationReward(raw)).toBeUndefined();
  }
});

it('同一次点亮写入技能、星座天赋、潜能余额及收据，回顾不重复发放', () => {
  expect(s.rankUpNode('B1', 'ice')).toBe(true);
  const view = state();
  expect(view).toMatchObject({ 主角档案: { _潜能点: 17 }, 技能: { S_B1_01: { 名称: '霜步' } }, 天赋: { 星纹: { 品级: 'D' } } });
  expect(view._面板已结算).toContain('消耗 3 潜能点');
  expect(view._面板已结算).toContain('星纹');
  expect(events()).toHaveLength(1);
  expect(panelEntries(events())).toEqual(events());
  const guard = panelGuard(events(), '继续', '回想方才在面板学会霜步。');
  const candidate = { ...view, 新增技能: [{ 名称: '霜步' }], 新增天赋: [{ 名称: '星纹' }] };
  expect(guard.stripMvu(view, candidate)).toHaveLength(2);
  expect(candidate.新增技能).toEqual([]);
  expect(candidate.新增天赋).toEqual([]);
  expect(guard.character({ type: 'addSkill', charId: 'B1', payload: { name: '霜步' }, raw: '' })).toBe(true);
});

it('传承折扣按实付记账，进阶和洗点不按原价多扣，洗点保留技能与已付大节点', () => {
  useSkillTree.setState({ trees: { knight: { ...tree, nodes: [...tree.nodes,
    { ...major, id: 'core', kind: 'capstone', grants: { trait: { ...trait, name: '传承' } } }] } } });
  useCharacters.getState().addTrait('B1', { ...trait, name: '传承' });
  s.rankUpNode('B1', 'foot');
  s.rankUpNode('B1', 'foot');
  s.rankUpNode('B1', 'ice');
  expect(s.applyNodeUpgrade('B1', 'ice', { skill: { ...skill, level: 'Lv.2' } })).toBe(true);
  expect(s.respecCoinCost('B1')).toBe(400);
  expect(s.respec('B1')).toBe(400);
  expect(s.respec('B1')).toBe(0);
  expect(wallet().乐园币).toBe(9600);
  expect(state()).toMatchObject({ 主角: { 乐园币: 9600 }, 主角档案: { _潜能点: 18 }, 技能: { S_B1_01: { 等级: 'Lv.2' } } });
  expect(events().at(-1)).toMatchObject({ source: '技能树洗点', coins: [{ name: '乐园币', delta: -400, left: 9600 }] });
  expect(events()).toHaveLength(5);
});

it('共享池记录两处兑换，按各自实际扣款，余额不足不产生收据', () => {
  expect(s.exchangePP('B1', 2)).toBe(2);
  expect(sub.exchangePP('B1', 1)).toBe(1);
  expect(state()).toMatchObject({ 主角档案: { _潜能点: 23 }, 主角: { 乐园币: 6750 } });
  const before = state();
  const candidate = { ...before, 主角: { 乐园币: 3500 } };
  panelGuard(events(), '', '回顾刚刚的两次兑换。').stripMvu(before, candidate);
  expect(candidate.主角.乐园币).toBe(6750);
  useItems.setState({ currency: { ...wallet(), 乐园币: 0 } });
  expect(s.exchangePP('B1', 1)).toBe(0);
  expect(events()).toHaveLength(2);
});

it('同一回复不能重复升级，已扣技能点和黄金技能点均投影到 MVU', () => {
  s.rankUpNode('B1', 'ice');
  const args = { entry: hero().skills[0], ownerId: 'B1', mode: 'normal' as const, isTalent: false, points: 2, pay: 'points' as const };
  settleSkillUpgrade(args, { level: 'Lv.3' });
  expect(() => settleSkillUpgrade(args, { level: 'Lv.3' })).toThrow(/变更/);
  settleSkillUpgrade({ ...args, entry: hero().traits[0], isTalent: true, mode: 'golden', points: 1 }, { rarity: 'C' });
  expect(state()).toMatchObject({ 主角档案: { _技能点: 1, _黄金技能点: 1 }, 技能: { S_B1_01: { 等级: 'Lv.3' } }, 天赋: { 星纹: { 品级: 'C' } } });
  expect(events()).toHaveLength(3);
  expect(events()[1].coins).toEqual([{ name: '技能点', delta: -2, left: 1 }]);
});

it('实付前检查余额，扣费后写入异常会回滚', () => {
  s.rankUpNode('B1', 'ice');
  const args = { entry: hero().skills[0], ownerId: 'B1', mode: 'normal' as const, isTalent: false, points: 2, pay: 'coin' as const };
  useItems.setState({ currency: { ...wallet(), 乐园币: 1500 } });
  expect(() => settleSkillUpgrade(args, { level: 'Lv.3' })).toThrow(/不足/);
  expect(hero().skills[0].level).toBe('Lv.1');
  useCharacters.setState({ updateSkill: () => { throw Error('写入异常'); } });
  expect(() => settleSkillUpgrade({ ...args, points: 1 }, { level: 'Lv.2' })).toThrow(/写入异常/);
  expect(wallet().乐园币).toBe(1500);
  expect(events()).toHaveLength(1);
});

it('配方点亮和升级只收一次，旧材料保留，进修使用实际技能点', () => {
  expect(sub.rankUpNode('B1', 'tea')).toBe(true);
  expect(sub.rankUpNode('B1', 'tea')).toBe(false);
  expect(sub.applyRecipeUpgrade('B1', 'tea', { output: '回甘' })).toBe(true);
  const result = settleSubProfTraining('茶艺', 2, 'points');
  expect(result.spent).toBe(44);
  expect(state()).toMatchObject({ 主角档案: { _技能点: 1, _潜能点: 16 }, 副职业: { 茶艺: {
    _累计投入: 44, 配方: { 雪茶: { _熟练度: 55, 产物: '回甘', 材料: '雪水、茶叶' } },
  } } });
  expect(events()).toHaveLength(3);
  const guard = panelGuard(events(), '回顾', '面板上已学会雪茶。');
  expect(guard.character({ type: 'addRecipe', charId: 'B1', payload: { name: '雪茶', prof: '茶艺' }, raw: '' })).toBe(true);
});

it('随从使用自己的技能点，主角的钱包不扣款', () => {
  useNpc.getState().upsertNpc('C1', { name: '阿岚', npcTag: '随从', skillPoints: 3 });
  useCharacters.getState().addSkill('C1', { ...skill, id: 'S_C1_01' });
  const entry = useCharacters.getState().characters.C1.skills[0];
  settleSkillUpgrade({ entry, isTalent: false, ownerId: 'C1', mode: 'normal', pay: 'points', points: 2 }, { level: 'Lv.3' });
  expect(wallet().技能点).toBe(3);
  expect(useNpc.getState().npcs.C1.skillPoints).toBe(1);
  expect(events()[0]).toMatchObject({ source: '技能升级', coins: [], facts: [
    { target: { kind: '技能', owner: 'C1', name: '霜步' } },
  ] });
  expect(state()._面板已结算).toContain('随从技能点 3→1');
});

it('重载后保留兑换计数、进修加成和小节点实付记录', () => {
  s.rankUpNode('B1', 'foot');
  s.exchangePP('B1', 1);
  sub.rankUpNode('B1', 'tea');
  settleSubProfTraining('茶艺', 2, 'points');
  const a = useSkillTree.persist.getOptions(), b = useSubProfTree.persist.getOptions();
  const restored = a.merge!(JSON.parse(JSON.stringify(a.partialize!(useSkillTree.getState()))), useSkillTree.getInitialState());
  const recipes = b.merge!(JSON.parse(JSON.stringify(b.partialize!(useSubProfTree.getState()))), useSubProfTree.getInitialState());
  expect(restored.progress.B1).toMatchObject({ exchangedPP: 1, minorPaid: { foot: [2] } });
  expect(recipes.progress.B1.bonusMastery).toEqual({ 茶艺: 40 });
});

it('技能被角色校验拒绝时不扣点、不记收据', () => {
  useCharacters.setState({ addSkill: () => {} });
  expect(() => s.rankUpNode('B1', 'ice')).toThrow(/技能未写入/);
  expect(state().主角档案).toMatchObject({ _潜能点: 20 });
  expect(events()).toEqual([]);
});
