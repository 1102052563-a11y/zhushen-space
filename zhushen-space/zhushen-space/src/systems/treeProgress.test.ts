import { afterEach, beforeEach, expect, it } from 'vitest';
import { newMiefa } from './miefa';
import { useCharacters } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import {
  migrateSkillTreeProgress, nodeEffectiveGrant, setGrowthTarget, skillTreeProgress, useSkillTree, type CharTreeProgress,
} from '../store/skillTreeStore';
import {
  learnedNodeRecipe, migrateSubProfTreeProgress, subProfMastery, subProfTreeProgress, useSubProfTree,
} from '../store/subProfTreeStore';
import { availablePP, canRankUp } from './skillTree';
import { allTreePool } from './treePool';
import { settleSkillUpgrade, settleSubProfTraining } from './skillTraining';

const backups = [useCharacters, useItems, usePlayer, useSkillTree, useSubProfTree].map(store => {
  const original = store.getState();
  return () => store.setState(original as never, true);
});
const s = useSkillTree.getState(), u = useSubProfTree.getState();
const hero = () => useCharacters.getState().characters.B1;
const [sword, magic, legacyMagic] = [s.trees.tree_jianshi_v1, s.trees.tree_miefa_v2, s.trees.tree_miefa_v1];
const [alch, forge] = [u.trees.subtree_alchemy_v1, u.trees.subtree_forge_v1];
const wallet = () => availablePP(undefined, { level: 2, tier: '一阶', charId: 'B1' });
const spend = (nodes: string[]) => nodes.forEach(id => expect(u.rankUpNode('B1', id)).toBe(true));

beforeEach(() => {
  useCharacters.setState({ characters: {} });
  useItems.setState({ items: [], currency: { 乐园币: 10000, 技能点: 4, 黄金技能点: 1, 灵魂钱币: 0 }, panelEvents: [] });
  usePlayer.setState({ profile: { ...usePlayer.getState().profile, profession: '未转职', level: 2, tier: '一阶' } });
  useSkillTree.setState({ progress: {} });
  useSubProfTree.setState({ progress: {} });
  s.grantBonusPP('B1', 3);
});
afterEach(() => backups.forEach(restore => restore()));

it('只学炼金不点亮锻造，切回、改成本、移除和重新安装树都不改变实付与配方', () => {
  expect(wallet()).toBe(5);
  u.setActiveTree('B1', alch.id);
  spend(['core','r1','r2']);
  expect(wallet()).toBe(0);
  expect(subProfMastery('炼金术').spent).toBe(5);
  const r = hero().subProfessions?.[0].recipes[0];
  expect(r).toMatchObject({ name: '初级治疗药剂', progress: 30 });
  u.setActiveTree('B1', forge.id);
  expect(subProfTreeProgress()?.ranks).toEqual({});
  expect(subProfMastery('锻造').spent).toBe(0);
  expect(hero().subProfessions).toHaveLength(1);
  expect(learnedNodeRecipe(subProfTreeProgress(), forge, forge.nodes[2])).toBeUndefined();
  expect(allTreePool('B1')).toMatchObject({ spent: 5, skillSpent: 0, subProfSpent: 5 });
  spend(['core']);
  expect(u.rankUpNode('B1', 'r1')).toBe(false);
  u.updateNode(alch.id, 'r1', { cost: 40 });
  expect(subProfMastery('炼金术').spent).toBe(5);
  u.removeTree(alch.id);
  expect(subProfMastery('炼金术').spent).toBe(5);
  u.upsertTree(alch);
  u.setActiveTree('B1', alch.id);
  expect(learnedNodeRecipe(subProfTreeProgress(), alch, alch.nodes[2])).toBe(r);
  expect(subProfTreeProgress()?.ranks).toEqual({ core: 1, r1: 1, r2: 1 });
  expect(wallet()).toBe(0);
});

it('不同主修树的点数、微星实付、星核和门槛分离，档案职业和追踪不变', () => {
  s.setActiveTree('B1', sword.id);
  s.rankUpNode('B1', 'core');
  s.rankUpNode('B1', 'n1');
  s.rankUpNode('B1', 'n1');
  s.embedSocket('B1', 'n3', { name: '核' });
  setGrowthTarget({ kind: 'skill', treeId: sword.id, nodeId: 'n4', profession: '剑士', name: '剑气斩' });
  s.setActiveTree('B1', magic.id);
  expect(usePlayer.getState().profile.profession).toBe('未转职');
  expect(skillTreeProgress()).toMatchObject({ ranks: {}, treeSpent: 0, spent: 2, target: { name: '剑气斩' } });
  expect(skillTreeProgress()?.sockets?.n3).toBeUndefined();
  const t = { ...magic, nodes: [{ ...magic.nodes[0], spentGate: 2 }] };
  expect(canRankUp(t,'A0',{ ...skillTreeProgress(), miefa:{ ...newMiefa(), eligible:true } },{level: 2, charId: 'B1'}).reason).toContain('本树需累计投入');
  expect(s.respec('B1')).toBe(0);
  expect(s.setMaxRankOverride(sword.id, 1)).toEqual({ refund: 1, clamped: 1 });
  expect(skillTreeProgress()?.activeTreeId).toBe(magic.id);
  s.setActiveTree('B1', sword.id);
  expect(skillTreeProgress()).toMatchObject({ treeSpent: 1, spent: 1, ranks: { n1: 1 }, sockets: { n3: { name: '核' } } });
  expect(s.respec('B1')).toBe(200);
  expect(wallet()).toBe(5);
});

it('同名外来技能保留原状态，进修及改名后按实体读取，失去后无法覆盖', () => {
  usePlayer.getState().setProfile({ level: 25, tier: '三阶' });
  s.setActiveTree('B1', sword.id);
  useCharacters.getState().addSkill('B1', { id: 'S_B1_09', name: '剑气斩', level: 'Lv.7', rarity: '精良', desc: '外来技能', effect: '原效果' });
  for (const id of ['core','n1','n1','n1','n4']) expect(s.rankUpNode('B1',id)).toBe(true);
  const node = sword.nodes.find(n => n.id === 'n4')!;
  const live = () => nodeEffectiveGrant(skillTreeProgress(), node).skill;
  expect(live()).toMatchObject({ level: 'Lv.7', effect: '原效果' });
  const entry = hero().skills[0];
  settleSkillUpgrade({ ownerId: 'B1', entry, points: 1, mode: 'normal', pay: 'points', isTalent: false }, { level: 'Lv.8' });
  expect(live()?.level).toBe('Lv.8');
  useCharacters.getState().updateSkill('B1', entry.id, { name: '新剑气' });
  expect(live()?.name).toBe('新剑气');
  useCharacters.getState().removeSkill('B1', entry.id);
  expect(live()).toBeUndefined();
  expect(s.applyNodeUpgrade('B1','n4', { skill: { ...entry, name: '剑气斩' } })).toBe(false);
  expect(hero().skills).toHaveLength(0);
});

it('旧档配方和职业识别归属，重复迁移保留总额与原始编号', () => {
  const c = useCharacters.getState();
  c.addSubProfession('B1', { name: '炼金术', tier: '新手', recipes: [] });
  c.addRecipe('B1', '炼金术', { id: 'RT_r2', name: '初级治疗药剂', progress: 58 });
  const p = migrateSubProfTreeProgress({ activeTreeId: forge.id, ranks: { core: 1, r1: 1, r2: 1 }, spent: 5, aiBonusPP: 0 }, u.trees);
  expect(p).toMatchObject({ spent: 5, treeSpent: 0, ranks: {} });
  useSubProfTree.setState({ progress: { B1: p } });
  expect(subProfMastery('锻造').spent).toBe(0);
  expect(subProfMastery('炼金术').spent).toBe(5);
  expect(migrateSubProfTreeProgress(p,u.trees)).toBe(p);
  u.setActiveTree('B1', alch.id);
  expect(learnedNodeRecipe(subProfTreeProgress(), alch, alch.nodes[2])).toMatchObject({ id: 'RT_r2', progress: 58 });
  expect(wallet()).toBe(0);
});

it('旧档不凭最后预览树认领重复节点，确认归属只生效一次且不多扣点', () => {
  const p = migrateSkillTreeProgress({ activeTreeId: legacyMagic.id, unlockedNodeIds: ['core','n1'], spent: 1, aiBonusPP: 3 } as unknown as CharTreeProgress, s.trees);
  useSkillTree.setState({ progress: { B1: p } });
  expect(p.pendingLegacy?.ranks).toEqual({ core: 1, n1: 1 });
  expect(p.unassignedSpent).toBe(1);
  expect(wallet()).toBe(4);
  expect(s.rankUpNode('B1','core')).toBe(false);
  expect(s.resolveLegacy('B1', sword.id)).toBe(true);
  expect(s.resolveLegacy('B1', legacyMagic.id)).toBe(false);
  expect(wallet()).toBe(4);
  expect(skillTreeProgress()?.ranks).toEqual({});
  expect(skillTreeProgress('B1',sword.id)?.ranks).toEqual({ core: 1, n1: 1 });
  expect(hero()).toBeUndefined();
});

it('早期仅角色信息的职业保留原档和累计进度，同名图纸保留熟练度与编号', () => {
  const c = useCharacters.getState();
  c.addSubProfession('B1', { name: '炼金术', tier: '熟练', progress: 25, recipes: [] });
  c.addRecipe('B1','炼金术',{ id: '外来配方', name: '初级治疗药剂', progress: 96 });
  expect(subProfMastery('炼金术')).toMatchObject({ spent: 70, pct: 25, legacy: true });
  expect(settleSubProfTraining('炼金术',1,'points').spent).toBe(90);
  u.setActiveTree('B1', alch.id);
  spend(['core','r1','r2']);
  expect(subProfMastery('炼金术').spent).toBe(95);
  expect(learnedNodeRecipe(subProfTreeProgress(),alch,alch.nodes[2])).toMatchObject({ id: '外来配方', progress: 96 });
  expect(hero().subProfessions?.[0].recipes).toHaveLength(1);
});

it.each([
  ['medicine','医术','战地包扎'], ['appraisal','鉴定','材质辨识'], ['scout','侦查','足迹追踪'],
])('非制造职业 %s 使用独立节点，学习实际技法不发成品', (key, job, first) => {
  const id = 'subtree_' + key + '_v1';
  const tree = u.trees[id];
  expect(tree.profession).toBe(job);
  expect(tree.recipeLabel).toBe('技法');
  expect(tree.nodes.every(n => n.id.startsWith(key + '_'))).toBe(true);
  u.setActiveTree('B1',id);
  spend([key + '_core',key + '_r1',key + '_r2']);
  expect(wallet()).toBe(0);
  expect(subProfMastery(job).spent).toBe(5);
  expect(hero().subProfessions?.[0].recipes[0]).toMatchObject({ name: first, progress: 30 });
  expect(hero().skills).toHaveLength(0);
  expect(useItems.getState().items).toHaveLength(0);
  const saved = useSubProfTree.persist.getOptions();
  const restored = saved.merge!(JSON.parse(JSON.stringify(saved.partialize!(useSubProfTree.getState()))), useSubProfTree.getInitialState());
  expect(restored.progress.B1.byTree?.[id]?.treeSpent).toBe(5);
  expect(restored.progress.B1.ranks[key + '_r2']).toBe(1);
  expect(Object.values(restored.trees).filter(t => t.id === id)).toHaveLength(1);
});
