import { beforeEach, afterEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useNpc } from '../../store/npcStore';
import { captureTurnValues } from '../turnChanges';
import { autoCompleteMvuProfiles } from './autoProfiles';

const live = () => useNpc.getState().npcs.C1;
const actor = () => useCharacters.getState().characters.C1;
const run = (before = captureTurnValues()) => autoCompleteMvuProfiles(before, '林川走近了。');
beforeEach(() => {
  useNpc.getState().upsertNpc('C1', { name: '林川', profession: '猎人', onScene: true });
});
afterEach(() => {
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useLocks.setState({ locks: {} });
});

it('旧档在场人物首轮补结构化数值，保留已有数值和说明，不覆盖原物品', () => {
  const effect = '射击一名敌人，造成物理攻击135%的伤害。';
  useCharacters.getState().addSkill('C1', { id: 'S_C1_1', name: '射击', skillType: '主动', level: 'Lv.1', rarity: '普通',
    cost: '12 EP', effect, desc: '' });
  useCharacters.getState().addTrait('C1', { name: '坚韧', rarity: 'D', effect: '体质+1。', desc: '' });
  useNpc.getState().addNpcItem('C1', { id: 'I_C1_1', name: '旧弓', category: '武器', quantity: 1, gradeDesc: '白色',
    effect: '猎人用短弓', equipped: false, addedAt: 0 });
  expect(run().checks).toEqual([]);
  expect(actor().skills[0]).toMatchObject({ effect, damage: '物理攻击135%', cost: '12 EP', cooldown: '1回合', numeric: { kind: 'skill' } });
  expect(actor().traits[0]).toMatchObject({ attrBonus: '体质+1', numeric: { kind: 'talent' } });
  expect(live().items?.[0]).toMatchObject({ name: '旧弓', equipped: false, combatStat: expect.any(String) });
  expect(live().items).toHaveLength(3);
  expect(actor().skills).toHaveLength(3);
  expect(actor().traits).toHaveLength(2);
  expect(run()).toEqual({ changes: [], checks: [] });
});

it('分组锁定只跳过该组，解锁后补齐。删除和消耗不会重新发放', () => {
  const key = lkNpcField('C1', 'skills');
  useLocks.getState().lock(key);
  expect(run().checks.join()).toContain('已锁定');
  expect(actor().skills).toHaveLength(0);
  expect(live().items).toHaveLength(3);
  useLocks.getState().unlock(key);
  run();
  expect(actor().skills).toHaveLength(3);
  useNpc.getState().consumeNpcItem('C1', live().items![0].id, 1);
  useCharacters.getState().removeSkill('C1', actor().skills[0].id);
  useCharacters.getState().removeTrait('C1', actor().traits[0].name);
  expect(run().changes).toHaveLength(0);
  expect(live().items).toHaveLength(2);
  expect(actor().skills).toHaveLength(2);
  expect(actor().traits).toHaveLength(1);
});

it('旧档首轮售出最后一件装备不补发，离场与冻结人物均不处理', () => {
  useNpc.getState().upsertNpc('C2', { name: '小何', onScene: false });
  useNpc.getState().upsertNpc('C3', { name: '白朗', onScene: true, frozenAt: 3 });
  useNpc.getState().addNpcItem('C1', { id: 'I_C1_1', name: '旧弓', category: '武器', quantity: 1, gradeDesc: '白色',
    effect: '猎人用短弓', equipped: false, addedAt: 0 });
  const before = captureTurnValues();
  useNpc.getState().consumeNpcItem('C1', 'I_C1_1', 1);
  run(before);
  run();
  expect(live().items).toHaveLength(0);
  expect(actor().skills).toHaveLength(3);
  for (const id of ['C2', 'C3']) expect(useNpc.getState().npcs[id].mvuLoadoutReady).toBeUndefined();
});
