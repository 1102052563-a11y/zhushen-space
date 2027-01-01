import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { emptyBattle, useCombat } from '../store/combatStore';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { currentGrowthContext } from './growthContext';
import { acceptMiefaStory, runMiefaAction } from './miefaRuntime';
import { MIEFA_TREE_ID } from './miefaTree';
import { MOLIAN_TREE_ID } from './molian';
import { acceptMolianStory, runMolianAction } from './molianRuntime';

const reset = [useSkillTree, useCharacters, useCombat, useItems, useMisc, usePlayer, useSubProfTree, useWorldRecord].map(store => {
  const before = store.getState();
  return () => store.setState(before as never, true);
});
const tree = useSkillTree.getState;
const hero = () => tree().progress.B1;

beforeEach(() => {
  useCharacters.setState({ characters: {} });
  useItems.setState({ items: [], panelEvents: [] });
  useSkillTree.setState({ progress: {} });
  useSubProfTree.setState({ progress: {} });
  useCombat.setState({ battle: emptyBattle() });
  useWorldRecord.setState({ records: [], activeId: 'visit-2' });
  useMisc.setState({ turnCount: 4, worldName: '云城', worldTime: '第1天' });
  usePlayer.getState().setProfile({ profession: '猎人', tier: '一阶', level: 10 });
});
afterEach(() => reset.forEach(restore => restore()));

function patrol() {
  usePlayer.getState().setProfile({ profession: '灭法之影' });
  tree().setActiveTree('B1', MIEFA_TREE_ID);
  runMiefaAction('init', 0, true);
  // 只构造越线后尚未入城的角色状态。提示和入账走正式入口。
  const p = hero();
  useSkillTree.setState({ progress: { B1: {
    ...p, miefa: { ...p.miefa!, route: 'daomo', corruption: 74, daomo: { revealed: true, awake: false } },
  } } });
}

const receipt = '【入城查验·收刀入城】';
it('刀魔回忆上次入城不要求新盘查，模型错回查验行也不消耗本世界首次选择', () => {
  patrol();
  const input = '我只回忆上次在城门收刀入城，不行动。';
  expect.soft(currentGrowthContext(input, [])).not.toContain(receipt);
  acceptMiefaStory('回想起当时的城门。\n' + receipt, 5, input);
  expect(hero().miefa?.daomo?.patrol).toBeUndefined();
});

it('实际收刀进城仍登记一次，之后不重复盘查', () => {
  patrol();
  const input = '我在城门收刀入鞘，进城。';
  expect(currentGrowthContext(input, [])).toContain(receipt);
  acceptMiefaStory('巡逻队放行。\n' + receipt, 5, input);
  expect(hero().miefa?.daomo?.patrol).toEqual({ world: 'visit-2', result: '收刀入城' });
  expect(currentGrowthContext('再次经过城门', [])).not.toContain(receipt);
});

function openTrial(kind: string) {
  const scythe = kind === '魔镰';
  tree().setActiveTree('B1', scythe ? MOLIAN_TREE_ID : MIEFA_TREE_ID);
  // 入门不再走正文。使用真正需要玩家在后续回合完成的试炼，验证回忆不能误交付。
  expect(tree().rankUpNode('B1', 'A0')).toBe(true);
  if (scythe) {
    usePlayer.getState().setProfile({ tier: '三阶', level: 30 });
    runMolianAction('practice', hero().molian!.revision, true);
    tree().grantBonusPP('B1', 30);
    for (const id of ['A2', 'A3', 'B2', 'B3', 'C2', 'C3']) {
      const node = tree().trees[MOLIAN_TREE_ID].nodes.find(n => n.id === id)!;
      for (let rank = 0; rank < (node.maxRank ?? 3); rank++) expect(tree().rankUpNode('B1', id), id).toBe(true);
    }
    runMolianAction('blood.try1', hero().molian!.revision, true);
  } else {
    runMiefaAction('blue.1', hero().miefa!.revision, true);
  }
  const state = () => scythe ? hero().molian! : hero().miefa!;
  const trial = state().trial!;
  const tag = '【' + (scythe ? '魔镰' : '') + '试炼通过·' + trial.token + '】';
  return { state, trial, tag, accept: scythe ? acceptMolianStory : acceptMiefaStory };
}

it.each(['魔镰', '灭法'])('%s 只回忆同名试炼不索取标记，错误的当轮通过标记也不入账', kind => {
  const { state, trial, tag, accept } = openTrial(kind);
  const input = '只回忆试炼「' + trial.title + '」的来历，不推进。';
  expect.soft(currentGrowthContext(input, [])).not.toContain(tag);
  expect.soft(accept('想到旧时的事。\n' + tag, trial.round + 1, input)).toBe(false);
  expect(state().evidence).not.toContain(trial.id);
  expect(state().trial).toEqual(trial);
});

it.each(['魔镰', '灭法'])('%s 正式进行试炼可获一次交付凭据，不自动完成交付', kind => {
  const { state, trial, tag, accept } = openTrial(kind);
  const input = '我进行' + kind + '试炼「' + trial.title + '」，亲自完成考验。';
  expect(currentGrowthContext(input, [])).toContain(tag);
  expect(accept('已完成本次考验。\n' + tag, trial.round + 1, input)).toBe(true);
  expect(accept(tag, trial.round + 2, input)).toBe(false);
  expect(state().evidence.filter(id => id === trial.id)).toHaveLength(1);
  expect(state().trial?.id).toBe(trial.id);
});

it('回忆旧选择后实际拒绝入城，旧选择的错误标记无效，新选择仍能写入', () => {
  patrol();
  const input = '我只回忆上次收刀入城，随后拒绝交刀，转走城外。';
  expect(currentGrowthContext(input, [])).toContain(receipt);
  acceptMiefaStory(receipt, 5, input);
  expect(hero().miefa?.daomo?.patrol).toBeUndefined();
  acceptMiefaStory('【入城查验·转走城外】', 5, input);
  expect(hero().miefa?.daomo?.patrol?.result).toBe('转走城外');
});

it.each(['魔镰', '灭法'])('%s 回忆中的战斗和现在真正进行的试炼分开判定', kind => {
  const { state, trial, tag, accept } = openTrial(kind);
  const past = '我只回忆当时战斗中怎么完成试炼「' + trial.title + '」，不行动。';
  expect(currentGrowthContext(past, [])).not.toContain(tag);
  expect(accept(tag, trial.round + 1, past)).toBe(false);
  const fresh = '我只回忆当初的事，现在开始进行' + kind + '试炼。';
  expect(currentGrowthContext(fresh, [])).toContain(tag);
  expect(accept(tag, trial.round + 2, fresh)).toBe(true);
  expect(state().evidence.filter(id => id === trial.id)).toHaveLength(1);
});

it('旧事有先后顺序，本轮明确不行动时仍不会消耗首次选择', () => {
  patrol();
  const input = '只回忆当时我先绕过哨卡，随后收刀入城，这次不行动。';
  expect(currentGrowthContext(input, [])).not.toContain(receipt);
  acceptMiefaStory(receipt, 5, input);
  expect(hero().miefa?.daomo?.patrol).toBeUndefined();
});
