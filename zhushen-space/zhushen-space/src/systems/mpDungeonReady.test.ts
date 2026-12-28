import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCombat } from '../store/combatStore';
import { useMp } from '../store/multiplayerStore';
import { mpClient } from './mpClient';
import { generateAntonDungeon, generateBakalDungeon, generateVykasDungeon } from './raidBoss';
import {
  availableEncounter, bindDungeonReady, cancelDungeonTarget, chooseDungeonTarget, dungeonReadyToStart,
  handleDungeonReady, launchDungeonTarget, useDungeonReady, voteDungeonReady, type RaidReadyPayload,
} from './mpDungeonReady';

vi.mock('./mpClient', () => ({ mpClient: { relay: vi.fn() } }));

const room = { roomId: 'r1', hostId: 'h', hostName: '队长', name: '远征', maxSeats: 4, status: 'open', mode: 'raid' };
const host = { role: 'host', playerId: room.hostId };
const guest = { seatId: 's1', playerId: 'p1', name: '同名', hasCard: true };
const ally = { ...guest, seatId: 's2', playerId: 'p2' };
const card = {
  name: '剑士', attrs: { str: 6, agi: 8, con: 9, int: 4, cha: 4, luck: 3 },
  maxHp: 400, skills: [], traits: [], items: [],
};
const cards = [guest, ally].map(s => ({ ...s, snapshot: card }));
const state = useDungeonReady.getState;
const target = () => state().target!;
const canStart = () => dungeonReadyToStart(useMp.getState(), target());
const echo = (payload: RaidReadyPayload) => handleDungeonReady({ from: host, payload });
function vote(ready = true, seat = guest, id = target().id) {
  handleDungeonReady({ from: { role: 'player', ...seat }, payload: { kind: 'vote', id, ready } });
}
function launch() {
  launchDungeonTarget(target().id);
  const event = vi.mocked(mpClient.relay).mock.lastCall!;
  expect(event[0]).toBe('raid_ready');
  expect(event[1]).toMatchObject({ kind: 'ask', launchId: expect.any(String) });
  return event[1] as RaidReadyPayload;
}
const start = vi.fn((_id: string) => {
  useCombat.getState().updateBattle(b => ({ ...b, active: true }));
});
let stop: () => void;
beforeEach(() => {
  vi.mocked(mpClient.relay).mockReset().mockReturnValue(true);
  useCombat.getState().exitCombat();
  useMp.getState().reset();
  useMp.setState({ status: 'connected', role: 'host', room, seats: [guest], cards,
    raidDungeon: generateBakalDungeon('normal'), handlers: { onStartDungeonEncounter: start } });
  stop = bindDungeonReady();
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
  start.mockClear();
  useMp.getState().reset();
  useMp.getState().setHandlers({});
  useCombat.getState().exitCombat();
});

describe('副本集结', () => {
  it('血锁、线性门、可选关和终局状态与战斗条件一致', () => {
    const a = generateAntonDungeon('normal');
    expect(availableEncounter(a, 'anton')).toBeUndefined();
    expect(availableEncounter(a, 'quake')?.kind).toBe('side');
    for (const e of a.encounters) if (e.kind === 'dragon') e.status = 'cleared';
    expect(availableEncounter(a, 'anton')?.kind).toBe('boss');
    expect(availableEncounter({ ...a, stage: 'cleared' }, 'quake')).toBeUndefined();
    expect(availableEncounter({ ...a, stage: 'failed' }, 'anton')).toBeUndefined();
    const v = generateVykasDungeon('normal');
    expect(availableEncounter(v, 'clone2')).toBeUndefined();
    v.encounters[0].status = 'cleared';
    expect(availableEncounter(v, 'clone1')).toBeUndefined();
    expect(availableEncounter(v, 'clone2')?.id).toBe('clone2');
  });

  it('同名玩家以服务端席位分开计票，撤销会拦下在途开战；全部确认且房主重试后只开一次', () => {
    useMp.setState({ seats: [guest, ally] });
    chooseDungeonTarget('ice');
    vote();
    vote();
    expect(canStart()).toBe(false);
    vote(true, ally);
    const stale = launch();
    vote(false, guest);
    vote();
    echo(stale);
    expect(start).not.toHaveBeenCalled();
    const active = launch();
    echo(active);
    echo(active);
    expect(start).toHaveBeenCalledExactlyOnceWith('ice');
    expect(state().target).toBeNull();
  });

  it('改选、取消、解散后旧投票和旧开战无效', () => {
    chooseDungeonTarget('stun');
    vote();
    const old = launch();
    chooseDungeonTarget('poison');
    vote(true, guest, old.id);
    echo(old);
    cancelDungeonTarget(old.id);
    expect(target().encId).toBe('poison');
    expect(canStart()).toBe(false);
    cancelDungeonTarget(target().id);
    expect(state().target).toBeNull();
    chooseDungeonTarget('ice');
    vote();
    const packet = launch();
    useMp.setState({ raidDungeon: null });
    echo(packet);
    expect(start).not.toHaveBeenCalled();
    expect(state().target).toBeNull();
  });

  it('掉线者需重新准备，其他在线玩家保留准备；回房、席位接替、全体离开均不误开', () => {
    useMp.setState({ seats: [guest, ally] });
    chooseDungeonTarget('ice');
    vote();
    vote(true, ally);
    const pending = launch();
    useMp.setState({ seats: [{ ...guest, offlineUntil: Date.now() + 90000 }, ally] });
    vote();
    expect(target().readySeats).toEqual([ally.seatId]);
    useMp.setState({ seats: [guest, ally] });
    vote(true, guest, pending.id);
    echo(pending);
    expect(canStart()).toBe(false);
    vote();
    const next = launch();
    useMp.setState({ seats: [{ ...guest, playerId: 'other' }, ally] });
    vote();
    echo(next);
    expect(canStart()).toBe(false);
    useMp.setState({ seats: [] });
    expect(state().target).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });

  it('掉线后房主重连重播当前副本，不接受旧开战确认，旁观者只能请求重播', () => {
    chooseDungeonTarget('ice');
    vote();
    const packet = launch();
    useMp.setState({ status: 'connecting' });
    useMp.setState({ status: 'connected', connectionId: 2 });
    expect(target().id).not.toBe(packet.id);
    echo(packet);
    expect(start).not.toHaveBeenCalled();
    vi.mocked(mpClient.relay).mockClear();
    const from = { role: 'spectator', ...guest };
    handleDungeonReady({ from, payload: { kind: 'vote', id: target().id, ready: true } });
    handleDungeonReady({ from, payload: { kind: 'ask', id: 'sync' } });
    expect(mpClient.relay).toHaveBeenNthCalledWith(1, 'raid_dungeon', useMp.getState().raidDungeon);
    expect(mpClient.relay).toHaveBeenNthCalledWith(2, 'raid_ready', expect.objectContaining({ encId: 'ice', readySeats: [] }));
  });

  it('无效角色卡撤销准备；重新同步后仍需本人确认', () => {
    chooseDungeonTarget('stun');
    vote();
    const pending = launch();
    useMp.setState({ cards: [{ ...guest, snapshot: {} }] });
    vote();
    useMp.setState({ cards });
    echo(pending);
    expect(start).not.toHaveBeenCalled();
    expect(canStart()).toBe(false);
  });

  it('同一身份换端但未广播离线时，回房同步也撤销旧端确认，只影响本人', () => {
    useMp.setState({ seats: [guest, ally] });
    chooseDungeonTarget('stun');
    vote();
    vote(true, ally);
    const pending = launch();
    handleDungeonReady({ from: { role: 'player', ...guest }, payload: { kind: 'ask', id: 'sync' } });
    expect(target().readySeats).toEqual([ally.seatId]);
    vote(true, guest, pending.id);
    echo(pending);
    expect(start).not.toHaveBeenCalled();
    expect(canStart()).toBe(false);
  });

  it('已经开始其他战斗时，旧集结不能覆盖当前战斗', () => {
    chooseDungeonTarget('stun');
    vote();
    const pending = launch();
    useCombat.getState().updateBattle(b => ({ ...b, active: true }));
    echo(pending);
    expect(start).not.toHaveBeenCalled();
  });

  it('来宾只能投自己一票并以房主快照确认，拒绝冒充的集结和撤销，回房主动拉取', () => {
    useMp.setState({ role: 'player', mySeatId: guest.seatId });
    const ask = { kind: 'ask', id: 'a', encId: 'ice', dungeonId: useMp.getState().raidDungeon.id, readySeats: [] } as const;
    handleDungeonReady({ from: { role: 'player', ...ally }, payload: { ...ask, readySeats: [] } });
    expect(state().target).toBeNull();
    echo({ ...ask, readySeats: [] });
    voteDungeonReady(ask.id, true);
    expect(mpClient.relay).toHaveBeenLastCalledWith('raid_ready', { kind: 'vote', id: ask.id, ready: true });
    expect(target().readySeats).toEqual([]);
    expect(state().voting).toBe(true);
    echo({ ...ask, readySeats: [guest.seatId] });
    handleDungeonReady({ from: { role: 'player', ...ally }, payload: { kind: 'cancel', id: ask.id } });
    expect(target().readySeats).toEqual([guest.seatId]);
    expect(state().voting).toBeUndefined();
    useMp.setState({ status: 'connecting' });
    useMp.setState({ status: 'connected', connectionId: 9 });
    expect(state().target).toBeNull();
    expect(mpClient.relay).toHaveBeenLastCalledWith('raid_ready', { kind: 'ask', id: 'sync' });
  });

  it('超时回声不会再开战，新请求需要重新确认', () => {
    vi.useFakeTimers();
    chooseDungeonTarget('ice');
    vote();
    const expired = launch();
    vi.advanceTimersByTime(7000);
    expect(state().error).toBeTruthy();
    echo(expired);
    expect(start).not.toHaveBeenCalled();
    echo(launch());
    expect(start).toHaveBeenCalledOnce();
  });

  it('普通房间不参与副本集结', () => {
    useMp.setState({ room: { ...room, mode: 'adventure' } });
    chooseDungeonTarget('ice');
    expect(state().target).toBeNull();
    expect(mpClient.relay).not.toHaveBeenCalled();
  });
});
