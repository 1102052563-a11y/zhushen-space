import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTeam } from '../../store/adventureTeamStore';
import { useCharacters } from '../../store/characterStore';
import { lkItemField, lkNpcField, useLocks } from '../../store/lockStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { runStateTransaction, StateTransactionError } from '../stateTransaction';
import { planFallbackMinimum } from './fallbackMinimum';

const npcs = () => useNpc.getState().npcs;
const characters = () => useCharacters.getState().characters;
const plan = (...ids: string[]) => planFallbackMinimum(ids, '向导沈姝拿起短弓，林川在一旁等候。');
const add = useNpc.getState().upsertNpc;

beforeEach(() => {
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  add('C1', { name: '沈姝', profession: '向导', personality: '沉稳', hp: 40, favor: 13 });
  add('C2', { name: '林川', profession: '巡卫' });
});
afterEach(() => {
  vi.restoreAllMocks();
  useNpc.setState(useNpc.getInitialState(), true);
  useCharacters.setState(useCharacters.getInitialState(), true);
  useTeam.setState(useTeam.getInitialState(), true);
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it('只补所选人物缺额，旧字段、原装备与主角不变，已初始化后卖出和遗忘均不补发', () => {
  useNpc.getState().addNpcItem('C1', { id: 'I_C1_01', name: '旧短弓', category: '武器', quantity: 1,
    gradeDesc: '绿色', effect: '引弓', equipped: false, locked: true, addedAt: 1 });
  useCharacters.getState().addSkill('C1', { id: 'S_C1_01', name: '辨路', level: 'Lv.2', skillType: '主动',
    rarity: '普通', effect: '辨认山路', desc: '' });
  const hero = usePlayer.getState(), before = npcs(), old = characters();
  const result = plan('C1', 'C1');
  expect(result).toMatchObject({ count: 6, loadout: { local: 6, generated: 0, completed: 1, missing: [] }, skipped: [] });
  expect(npcs()).toBe(before);
  expect(characters()).toBe(old);
  runStateTransaction('本地补齐', result.apply!);
  expect(usePlayer.getState()).toBe(hero);
  expect(npcs().C2).toBe(before.C2);
  expect(characters().C2).toBeUndefined();
  expect(npcs().C1).toMatchObject({ personality: '沉稳', background: '', hp: 40, favor: 13,
    mvuLoadoutReady: { gear: true, skills: true, traits: true } });
  expect(npcs().C1.items).toHaveLength(3);
  expect(characters().C1.skills).toHaveLength(3);
  expect(characters().C1.traits).toHaveLength(2);
  expect(npcs().C1.items[0]).toEqual(before.C1.items[0]);
  expect(characters().C1.skills[0]).toEqual(old.C1.skills[0]);
  expect(result.apply).toThrow(/变化/);
  useNpc.getState().consumeNpcItem('C1', npcs().C1.items[1].id, 1);
  useCharacters.getState().removeSkill('C1', 'S_C1_01');
  useCharacters.getState().removeTrait('C1', characters().C1.traits[0].name);
  const again = plan('C1');
  expect(again).toMatchObject({ count: 0, loadout: { local: 0, completed: 1 } });
  expect(again.apply).toBeUndefined();
});

it('逐人隔离校验失败，组锁只阻止本组，锁定初始化标记不能发放，失败者不计入本地数量', () => {
  add('C3', { name: '苏宁' });
  add('C4', { name: '白芷' });
  const locks = useLocks.getState();
  locks.lock(lkNpcField('C1', 'items'));
  locks.lock(lkItemField('I_C2_01', 'name'));
  locks.lock(lkNpcField('C3', 'mvuLoadoutReady'));
  const before = npcs();
  const result = plan('C1', 'C2', 'C3', 'C4');
  expect(result).toMatchObject({ count: 13, loadout: { local: 13, completed: 1,
    missing: [expect.stringMatching(/沈姝.*装备缺3.*锁定/)] } });
  expect(result.skipped).toEqual([expect.stringMatching(/C2.*锁定/), expect.stringMatching(/C3.*锁定/)]);
  runStateTransaction('按人补齐', result.apply!);
  expect(npcs().C1.items).toHaveLength(0);
  expect(npcs().C1.mvuLoadoutReady).toEqual({ skills: true, traits: true });
  expect(npcs().C2).toBe(before.C2);
  expect(npcs().C3).toBe(before.C3);
  expect(npcs().C4.items).toHaveLength(3);
  const blocked = plan('C1', 'C2', 'C3');
  expect(blocked.apply).toBeUndefined();
  expect(blocked.count).toBe(0);
  expect(blocked.loadout.missing).toHaveLength(1);
  expect(blocked.skipped).toHaveLength(2);
  locks.unlock(lkNpcField('C1', 'items'));
  expect(plan('C1').count).toBe(3);
});

it('不对无效编号、宠物、离场、死亡、冻结、封存、外派或受保护的角色写入', () => {
  add('C1', { onScene: false });
  add('C3', { name: '钟羽', isDead: true });
  add('C4', { name: '长安', status: '已死亡' });
  add('C5', { name: '小狼', npcTag: '宠物' });
  add('C6', { name: '叶青', isCanonLocked: true });
  add('C7', { name: '商人', archived: true });
  add('C8', { name: '柳盈', frozenAt: 0 });
  add('G1', { name: '阿羽' });
  useTeam.getState().beginDispatch({
    id: 'd1', startTurn: 1, endTurn: 4, memberIds: ['C2'], memberNames: ['林川'],
    offer: { id: 'q1', title: '护送', world: '雪山', tier: 1, turns: 3, slots: 1, minPower: 1, danger: 0 },
  });
  const before = npcs(), ids = [...Object.keys(before), 'B1', 'C50', '林川', '__proto__'];
  const result = plan(...ids);
  expect(result.apply).toBeUndefined();
  expect(result.count).toBe(0);
  expect(result.skipped).toHaveLength(ids.length);
  expect(plan().skipped).toHaveLength(1);
  expect(npcs()).toBe(before);
  expect(characters()).toEqual({});
});

it('预览后换锁或人物离场会拒绝写入，提交阶段失败交由外层事务完整回滚', () => {
  const first = plan('C1');
  useLocks.getState().lock(lkNpcField('C1', 'skills'));
  expect(first.apply).toThrow(/变化/);
  useLocks.getState().clearLocks();
  const second = plan('C1');
  add('C1', { onScene: false });
  expect(second.apply).toThrow(/变化/);
  add('C1', { onScene: true });
  const old = npcs(), oldChars = characters(), addItem = useNpc.getState().addNpcItem;
  vi.spyOn(useNpc.getState(), 'addNpcItem').mockImplementation((id, item) => {
    if (id === 'C2') throw Error('第二人写入失败');
    addItem(id, item);
  });
  const batch = plan('C1', 'C2');
  expect(batch.count).toBe(16);
  expect(() => runStateTransaction('本地补齐', batch.apply!)).toThrow(StateTransactionError);
  expect(npcs()).toEqual(old);
  expect(characters()).toEqual(oldChars);
});
