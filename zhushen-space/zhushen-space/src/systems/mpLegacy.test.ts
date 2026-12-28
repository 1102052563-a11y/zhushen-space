import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMp } from '../store/multiplayerStore';
import { legacyLock, legacyReceipt } from './mpLegacy';
import type { MpOutbound } from './mpProtocol';

const initial = useMp.getState();
const state = useMp.getState;
const room = { roomId: 'port', name: '码头', hostId: 'host', hostName: '甲', maxSeats: 4, status: 'open', protocolVersion: 1 as const };
const turn = { turnId: 3, phase: 'collecting', inputs: {} };
const send = vi.fn<(message: MpOutbound) => boolean>();
const finals = [
  { roundId: 'pov:3:1', toSeatId: 'S1', text: '甲在桥上', evoText: '甲' },
  { roundId: 'pov:3:1', toSeatId: 'S2', text: '乙在河畔', evoText: '乙' },
];

beforeEach(() => {
  vi.useFakeTimers();
  send.mockReset().mockReturnValue(true);
  useMp.setState({ status: 'connected', role: 'host', room, turn, connectionId: 11 });
});
afterEach(() => {
  useMp.setState(initial, true);
  vi.useRealTimers();
});

it('仅旧服无行动号时按原文确认，不能接受截断回执、近似文本或新版行动号', () => {
  const text = '桥'.repeat(4000);
  expect(legacyReceipt(state(), { text }, { text })).toBe(true);
  expect(legacyReceipt(state(), { text }, { text: text + '灯' })).toBe(false);
  expect(legacyReceipt(state(), { text: text + '灯' }, { text: text + '灯' })).toBe(false);
  expect(legacyReceipt(state(), { text: '灯' }, { text: '灯 ' })).toBe(false);
  expect(legacyReceipt(state(), undefined, { text })).toBe(false);
  for (const actionId of ['', 'other']) expect(legacyReceipt(state(), { text, actionId }, { text })).toBe(false);
  useMp.setState({ room: { ...room, protocolVersion: 2 } });
  expect(legacyReceipt(state(), { text }, { text })).toBe(false);
});

it('新版、独立见闻、非房主、离线或已结算均拒绝旧服发布', async () => {
  const start = state();
  for (const patch of [{ room: { ...room, protocolVersion: 2 as const } },
    { room: { ...room, privatePov: true } }, { role: 'player' as const },
    { status: 'connecting' as const }, { turn: { ...turn, phase: 'resolved' } }]) {
    useMp.setState({ ...start, ...patch });
    expect(await legacyLock(state(), send)).toBeUndefined();
  }
  expect(send).not.toHaveBeenCalled();
});

it('三段式逐席转发后发布世界，收到同回合原样回显后开轮，不写入 v2 确认', async () => {
  const lock = (await legacyLock(state(), send))!;
  expect(send).not.toHaveBeenCalled();
  const pending = lock.publish({ povMode: true }, finals);
  const snapshot = { povMode: true, turnId: 3, legacyPublishId: lock.requestId };
  expect(send.mock.calls.map(([m]) => m)).toEqual([
    ...finals.map(payload => ({ type: 'relay', event: 'pov_final', payload })),
    { type: 'publish_world_snapshot', requestId: lock.requestId, startNext: false, payload: snapshot },
  ]);
  expect(await lock.publish({})).toBe(false);
  useMp.setState({ worldSnapshot: { ...snapshot, legacyPublishId: 'other' } });
  useMp.setState({ worldSnapshot: { ...snapshot, turnId: 2 } });
  expect(send).toHaveBeenCalledTimes(3);
  useMp.setState({ worldSnapshot: snapshot });
  expect(await pending).toBe(true);
  expect(send).toHaveBeenLastCalledWith({ type: 'start_turn' });
  expect(state().room?.lastRequestId).toBeUndefined();
  useMp.setState({ worldSnapshot: snapshot });
  expect(await lock.publish({})).toBe(false);
  expect(send).toHaveBeenCalledTimes(4);
  expect(vi.getTimerCount()).toBe(0);
});

it('未开回合也能发布普通正文，开轮失败提示手动开启，不重发正文', async () => {
  useMp.setState({ turn: null });
  const lock = (await legacyLock(state(), send))!;
  send.mockReturnValueOnce(true).mockReturnValueOnce(false);
  const pending = lock.publish({ narrative: '灯亮了' });
  const snapshot = { narrative: '灯亮了', turnId: 0, legacyPublishId: lock.requestId };
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'publish_world_snapshot', payload: snapshot }));
  useMp.setState({ worldSnapshot: snapshot });
  expect(await pending).toBe(true);
  expect(state().error).toContain('手动开启');
  expect(await lock.publish({})).toBe(false);
  expect(send).toHaveBeenCalledTimes(2);
});

it('断线、换房、跨回合或切换为独立见闻都中止等待，迟到回显不能开轮', async () => {
  const start = state();
  for (const patch of [{ connectionId: 12 }, { room: { ...room, roomId: 'new' } },
    { turn: { ...turn, turnId: 4 } }, { room: { ...room, privatePov: true } }]) {
    send.mockClear();
    useMp.setState(start, true);
    const lock = (await legacyLock(start, send))!;
    const pending = lock.publish({});
    useMp.setState(patch);
    expect(await pending).toBe(false);
    useMp.setState({ worldSnapshot: { legacyPublishId: lock.requestId, turnId: 3 } });
    expect(send).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  }
});

it('超时、手动释放、发送失败或抛错都能清理等待，重复发布无效', async () => {
  for (const action of ['timeout', 'cancel', 'failure', 'exception']) {
    send.mockClear();
    const lock = (await legacyLock(state(), send))!;
    if (action === 'failure') send.mockReturnValueOnce(false);
    if (action === 'exception') send.mockImplementationOnce(() => { throw Error('已断线'); });
    const pending = lock.publish({});
    if (action === 'cancel') lock.release();
    if (action === 'timeout') vi.advanceTimersByTime(12_000);
    expect(await pending).toBe(false);
    lock.release();
    expect(await lock.publish({})).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  }
});

it('发出首份分支后换房，不继续发送其余正文', async () => {
  const start = state();
  const lock = (await legacyLock(start, send))!;
  send.mockImplementationOnce(() => { useMp.setState({ connectionId: 12 }); return true; });
  expect(await lock.publish({}, finals)).toBe(false);
  expect(send).toHaveBeenCalledTimes(1);
  expect(await legacyLock(start, send)).toBeUndefined();
});
