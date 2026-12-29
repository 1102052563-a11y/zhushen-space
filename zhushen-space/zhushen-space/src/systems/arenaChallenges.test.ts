import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useArena, emptyLadder } from '../store/arenaStore';
import { useCombat } from '../store/combatStore';
import { useNpc } from '../store/npcStore';
import { useCharacters } from '../store/characterStore';
import { useCanonRoute } from '../store/canonRouteStore';
import { usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { cancelBackground } from './backgroundTasks';
import { createArenaChallenges, discardArenaOpponent, sweepArenaOpponents } from './arenaChallenges';
import { runArenaLadderPhase, scoutArenaOpponent } from './arenaOpponents';
import { settleArena } from './arenaSettlement';
import type { ArenaDef, LadderEntry } from './arena';

vi.mock('./facilityBridge', () => ({ reportFacilityOutcome: vi.fn() }));

const restore = [useArena, useCombat, useNpc, useCharacters, useCanonRoute, usePlayer, useSettings].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
const def: ArenaDef = { id: 'local', name: '内部竞技场', kind: 'normal', emoji: '🏆', desc: '', locked: false };
const target: LadderEntry = { rank: 200, name: '守卫', job: '弓手', tier: '一阶', strength: '精锐' };
const canon = { ...target, name: '白夜', rank: 201 };
const A = () => useArena.getState();
const npcs = () => useNpc.getState().npcs;
const chars = () => useCharacters.getState().characters;
let respond: (data: unknown) => void;
const context = (start = (picks: { enemyIds: string[] }) => {
  const battle = useCombat.getState().battle;
  const id = picks.enemyIds[0];
  const enemy = { name: npcs()[id].name, side: 'enemy' } as typeof battle.initialState[string];
  useCombat.getState().setBattle({ ...battle, active: true, initialState: { [id]: enemy } });
}) => createArenaChallenges({ startCombatWithSelection: start });

beforeEach(() => {
  useArena.setState({ ladders: { local: { ...emptyLadder(250), entries: [target, canon] } }, pendingChallenge: null });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  vi.spyOn(api, 'apiChatFallback').mockImplementation(() => new Promise(resolve => {
    respond = data => resolve({ content: JSON.stringify(data), api: useSettings.getState().api });
  }));
});
afterEach(() => {
  cancelBackground();
  vi.restoreAllMocks();
  restore.forEach(reset => reset());
});

it.each(['取消', '换档', '榜单变动'])('%s 时，迟到回复不能生成临时档案', async mode => {
  const job = new AbortController();
  const pending = scoutArenaOpponent(def, target, job.signal);
  expect(npcs()).toEqual({});
  if (mode === '取消') job.abort();
  else if (mode === '换档') cancelBackground();
  else A().setEntries(def.id, [canon], 'home');
  respond({ items: [{ name: '长剑' }] });
  expect(await pending).toBeNull();
  expect(npcs()).toEqual({});
  expect(chars()).toEqual({});
});

it('背包里已有六件消耗品时也补足六个可穿戴部位', async () => {
  const pending = scoutArenaOpponent(def, target);
  respond({ items: Array.from({ length: 6 }, (_, i) => ({ name: '药剂' + i, category: '消耗品' })) });
  const id = (await pending)!;
  const bag = npcs()[id].items ?? [];
  const worn = bag.filter(item => item.equipped);
  expect(bag.filter(item => item.category === '消耗品' && !item.equipped)).toHaveLength(6);
  expect(worn).toHaveLength(6);
  expect(new Set(worn.map(item => item.equipSlot)).size).toBe(6);
  expect(worn.map(item => item.equipSlot)).toContain('armor:feet');
});

it('对手装备、技能、天赋一次建成。清理跳过本场对手，结算后仅删除临时角色', async () => {
  const pending = scoutArenaOpponent(def, target);
  respond({ skills: [null], traits: [null] });
  const id = (await pending)!;
  expect(npcs()[id].items?.filter(item => item.equipped)).toHaveLength(6);
  expect(npcs()[id].onScene).toBe(false);
  expect(chars()[id].skills).toHaveLength(4);
  expect(chars()[id].traits).toHaveLength(4);
  context().startArenaBattleWith(def, target, id);
  sweepArenaOpponents();
  expect(npcs()[id]).toBeDefined();
  settleArena(useCombat.getState().battle, 'enemy', vi.fn(), e => { throw e; });
  expect(npcs()[id]).toBeUndefined();
  expect(chars()[id]).toBeUndefined();
});

it('原著路线借用常驻角色，查看关闭、清扫、挑战和胜负结算全程保留档案与技能', async () => {
  useNpc.getState().upsertNpc('C3', { name: '白夜', isCanonLocked: true, npcTag: '竞技对手' });
  useCharacters.getState().addTrait('C3', { name: '试炼', rarity: 'A', effect: '格挡', desc: '' });
  useCanonRoute.setState({ enabled: true, suxiao: { state: 'on-track', npcId: 'C3' } });
  const id = (await scoutArenaOpponent(def, canon))!;
  expect(id).toBe('C3');
  expect(api.apiChatFallback).not.toHaveBeenCalled();
  discardArenaOpponent(id);
  sweepArenaOpponents();
  context().startArenaBattleWith(def, canon, id);
  settleArena(useCombat.getState().battle, 'player', vi.fn(), e => { throw e; });
  expect(npcs()[id]?.name).toBe('白夜');
  expect(chars()[id].traits?.[0]?.name).toBe('试炼');
  expect(A().pendingChallenge).toBeNull();
});

it('建档末尾写入失败时撤销对手、装备与技能', async () => {
  vi.spyOn(useCharacters.getState(), 'addTrait').mockImplementationOnce(() => { throw Error('写入失败'); });
  const pending = scoutArenaOpponent(def, target);
  respond({});
  await expect(pending).rejects.toThrow();
  expect(npcs()).toEqual({});
  expect(chars()).toEqual({});
});

it('开战失败回退挑战记录与战斗，保留可重试的预览', async () => {
  const pending = scoutArenaOpponent(def, target);
  respond({});
  const id = (await pending)!;
  const ctx = context(() => { throw Error('开战失败'); });
  expect(() => ctx.startArenaBattleWith(def, target, id)).toThrow();
  expect(A().pendingChallenge).toBeNull();
  expect(useCombat.getState().battle.active).toBe(false);
  expect(npcs()[id]?.name).toBe(target.name);
});

it('恢复旧进度后再次选择同一个对手，开战不能提前清理该临时角色', async () => {
  const pending = scoutArenaOpponent(def, target);
  respond({});
  const id = (await pending)!;
  const ctx = context();
  ctx.startArenaBattleWith(def, target, id);
  const combat = useCombat.getState();
  combat.setBattle({ ...combat.battle, active: false });
  ctx.startArenaBattleWith(def, target, id);
  expect(A().pendingChallenge?.opponentCid).toBe(id);
  expect(npcs()[id]?.name).toBe(target.name);
  expect(useCombat.getState().battle.initialState[id]?.name).toBe(target.name);
});

it('榜单写回时角色档案异常，排名和前五十名缓存一并回滚', async () => {
  A().setLadder(def.id, { playerRank: 3 });
  const ladder = A().ladders.local;
  vi.spyOn(usePlayer.getState(), 'setProfile').mockImplementationOnce(() => { throw Error('写入失败'); });
  const pending = runArenaLadderPhase(def.id, def, [1,2,3], 'home');
  respond([{ rank: 1, name: '新手' }]);
  await expect(pending).rejects.toThrow();
  expect(A().ladders.local).toBe(ladder);
});

it('玩家资料缺项不借用模型生成的对手数据，榜单请求跳过本人', async () => {
  usePlayer.getState().setProfile({ name: '江渡', tier: '一阶', level: 2, profession: '', bioStrength: '', personality: '守信' });
  const pending = runArenaLadderPhase(def.id, def, [249,250,251], 'home');
  expect(vi.mocked(api.apiChatFallback).mock.calls[0][1].at(-1)?.content).toContain('249、251');
  respond([{ rank: 249, name: '阿掘' }, { rank: 250, name: '路人', job: '弓手', strength: 'T1', persona: '寡言' }]);
  await pending;
  const rows = A().ladders.local.entries;
  expect(rows).toHaveLength(3);
  expect(rows[0]).toMatchObject({ name: '阿掘' });
  expect(rows[1]).toMatchObject({ isPlayer: true, name: '江渡', job: '', strength: '', persona: '守信' });
});

it('对手建档和榜单请求均使用强化组的主备接口顺序，覆盖旧竞技场路由', async () => {
  const base = useSettings.getState().api;
  useSettings.setState({
    apiLibrary: ['forge', 'backup', 'old-arena', 'story'].map(id => ({
      ...base, id, name: id, modelId: id, enabled: true, baseUrl: 'https://example.test/v1', apiKey: 'mock',
    })),
    apiRoutes: { enhance: ['forge', 'backup'], arena: ['old-arena'], text: ['story'] },
  });
  const scout = scoutArenaOpponent(def, target);
  respond({});
  expect(await scout).toBeTruthy();
  const ladder = runArenaLadderPhase(def.id, def, [249, 250], 'home');
  respond([{ rank: 249, name: '阿掘' }]);
  await ladder;
  expect(vi.mocked(api.apiChatFallback).mock.calls.map(([chain, , opts]) =>
    [opts?.promptTask, chain.map(a => a.modelId)])).toEqual([
    ['arenaOpponent', ['forge', 'backup']],
    ['arenaLadder', ['forge', 'backup']],
  ]);
});

it('仅刷新本人行无需请求接口', async () => {
  usePlayer.getState().setProfile({ name: '测绘员', profession: '夜航员', bioStrength: 'T2' });
  await runArenaLadderPhase(def.id, def, [250], 'home');
  expect(api.apiChatFallback).not.toHaveBeenCalled();
  expect(A().ladders.local.entries[0]).toMatchObject({ name: '测绘员', job: '夜航员', strength: 'T2', isPlayer: true });
});

it('生成途中名次改变，拒绝旧榜覆盖', async () => {
  const pending = runArenaLadderPhase(def.id, def, [1,2,3], 'home');
  A().winAtRank(def.id, 15);
  const current = A().ladders.local;
  respond([{ rank: 1, name: '新手' }]);
  await pending;
  expect(A().ladders.local).toBe(current);
});
