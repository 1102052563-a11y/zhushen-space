import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useArena, type PendingChallenge } from '../store/arenaStore';
import { useCombat } from '../store/combatStore';
import { useItems } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useNpc } from '../store/npcStore';
import { useSettings } from '../store/settingsStore';
import { useCharacters } from '../store/characterStore';
import { settleArena } from './arenaSettlement';
import { cancelBackground } from './backgroundTasks';
import * as api from './apiChat';

vi.mock('./facilityBridge', () => ({ reportFacilityOutcome: vi.fn() }));

const restore = [useArena, useCombat, useItems, usePlayer, useCharacters, useNpc].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});
const pending: PendingChallenge = {
  arenaId: 'camp', arenaName: '营地', opponentCid: 'C1', targetRank: 80,
  opponent: { name: '哨兵', rank: 80, job: '守卫', tier: '一阶', strength: '强' },
};
const answer = { content: JSON.stringify({ items: [{ name: '拂晓徽记' }] }), api: useSettings.getState().api };
let release: (data: typeof answer) => void;
const done = vi.fn();
const fail = vi.fn();

beforeEach(() => {
  done.mockClear();
  fail.mockClear();
  vi.spyOn(api, 'apiChatFallback').mockImplementation(() => new Promise(resolve => { release = resolve; }));
  useItems.setState({ items: [] });
  useNpc.getState().upsertNpc('C1', { name: '哨兵' });
  useArena.getState().setPendingChallenge(pending);
  const battle = useCombat.getState().battle;
  const foe = { side: 'enemy', name: '哨兵' } as typeof battle.initialState[string];
  useCombat.getState().setBattle({ ...battle, battleId: 'fight', stage: 'ended', initialState: { C1: foe } });
});
afterEach(() => {
  cancelBackground();
  vi.restoreAllMocks();
  restore.forEach(reset => reset());
});
async function respond() {
  release(answer);
  await new Promise(resolve => setTimeout(resolve, 0));
}

it('定制奖励只结算一次，关闭不重复发放', async () => {
  settleArena(useCombat.getState().battle, 'player', done, fail);
  await respond();
  useCombat.getState().exitCombat();
  expect(fail).not.toHaveBeenCalled();
  expect(done).toHaveBeenCalledOnce();
  expect(useItems.getState().items.map(it => it.name)).toEqual(['拂晓徽记']);
  expect(useArena.getState().pendingChallenge).toBeNull();
  expect(useArena.getState().defeated).toHaveLength(1);
});

it('提前关闭时领取一次保底，迟到的奖励不会追加', async () => {
  settleArena(useCombat.getState().battle, 'player', done, fail);
  useCombat.getState().exitCombat();
  expect(done).toHaveBeenCalledOnce();
  expect(useItems.getState().items[0]?.name).toContain('宝箱');
  const after = useItems.getState();
  await respond();
  expect(useItems.getState()).toBe(after);
  expect(useArena.getState().defeated).toHaveLength(1);
});

it.each(['换档', '新挑战'])('%s 后旧回复不发奖也不清除当前对手', async mode => {
  settleArena(useCombat.getState().battle, 'player', done, fail);
  if (mode === '换档') cancelBackground();
  else useArena.getState().setPendingChallenge({ ...pending, opponentCid: 'C2' });
  const current = useArena.getState().pendingChallenge;
  await respond();
  expect(done).not.toHaveBeenCalled();
  expect(useArena.getState().pendingChallenge).toBe(current);
  expect(useNpc.getState().npcs.C1.name).toBe('哨兵');
  expect(useItems.getState().items).toHaveLength(0);
});

it('奖励写入失败时回滚名次、连胜和物品', async () => {
  const initial = useArena.getState();
  const original = usePlayer.getState().profile;
  vi.spyOn(useItems.getState(), 'addItem').mockImplementationOnce(() => { throw new Error('写入失败'); });
  settleArena(useCombat.getState().battle, 'player', done, fail);
  await respond();
  expect(fail).toHaveBeenCalledOnce();
  expect(done).not.toHaveBeenCalled();
  expect(useArena.getState()).toBe(initial);
  expect(usePlayer.getState().profile).toBe(original);
  expect(useItems.getState().items).toEqual([]);
});
