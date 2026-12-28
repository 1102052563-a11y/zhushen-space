import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMp, type MpTurn } from '../store/multiplayerStore';
import type { MpOutbound } from './mpProtocol';
import { createReceipts } from './mpReceipts';

const initial = useMp.getState();
const state = useMp.getState;
const room = { roomId: 'port', name: '海港', hostName: '甲', hostId: 'host', maxSeats: 4, status: 'open' };
function turn(turnId = 7, inputs: MpTurn['inputs'] = {}): MpTurn {
  return { turnId, phase: 'collecting', inputs, revision: 3 };
}
const posted = (actionId: string) => ({ actionId, name: '乙', text: '守桥', at: 1 });
function channel() {
  const send = vi.fn<(message: MpOutbound) => boolean>().mockReturnValue(true);
  const receipts = createReceipts(send);
  const sent = () => send.mock.calls.map(([message]) => message);
  return { send, sent, ...receipts };
}

beforeEach(() => {
  vi.useFakeTimers();
  useMp.setState({ status: 'connected', role: 'player', mySeatId: 'S1', room, turn: turn(), connectionId: 12 });
});
afterEach(() => {
  vi.useRealTimers();
  useMp.setState(initial, true);
});

it('行动回执前掉线，初次开轮后从原座位恢复，只确认一次且不重发', () => {
  const c = channel(), confirmed = vi.fn();
  useMp.setState({ turn: null });
  expect(c.submitInput('守桥', { hp: 17 }, confirmed)).toBe(true);
  const id = state().submission!.actionId;
  expect(c.sent()).toEqual([{ type: 'submit_input', text: '守桥', snapshot: { hp: 17 }, actionId: id, turnId: 0 }]);
  expect(c.submitInput('改为绕路')).toBe(false);
  expect(confirmed).not.toHaveBeenCalled();
  c.disconnected();
  useMp.setState({ status: 'connecting' });
  expect(state().submission).toMatchObject({ status: 'failed', text: '守桥' });
  useMp.setState({ connectionId: 13, status: 'connected', turn: turn(1, { S1: posted(id) }) });
  c.rejoined();
  c.reconcile();
  vi.runAllTimers();
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(state().submission).toMatchObject({ turnId: 1, actionId: id, status: 'confirmed' });
  expect(state().error).toBeNull();
  expect(c.resendInput({})).toBe(false);
  expect(c.sent()).toHaveLength(1);
});

it('重连无回执不擅自发送，主动重试沿用行动号和原稿，附最新角色卡', () => {
  const c = channel(), confirmed = vi.fn();
  c.submitInput('守桥', { hp: 17 }, confirmed);
  const id = state().submission!.actionId;
  c.disconnected();
  useMp.setState({ connectionId: 13, turn: turn(7, { S2: posted(id) }) });
  c.rejoined();
  expect(state().submission).toMatchObject({ status: 'failed', text: '守桥' });
  expect(c.sent()).toHaveLength(1);
  expect(c.resendInput({ hp: 16 })).toBe(true);
  expect(c.sent()[1]).toEqual({ type: 'submit_input', text: '守桥', actionId: id, turnId: 7, snapshot: { hp: 16 } });
  useMp.setState({ turn: turn(7, { S1: posted('old') }) });
  c.reconcile();
  expect(state().submission?.status).toBe('sending');
  expect(confirmed).not.toHaveBeenCalled();
  useMp.setState({ turn: turn(7, { S1: posted(id) }) });
  c.reconcile();
  expect(confirmed).toHaveBeenCalledTimes(1);
});

it('超时保留草稿，同文提交复用编号，改写后旧拒绝和迟到回执都不能覆盖新稿', () => {
  const c = channel(), old = vi.fn(), next = vi.fn();
  c.submitInput('守桥', {}, old);
  const id = state().submission!.actionId;
  vi.runAllTimers();
  expect(state().submission).toMatchObject({ actionId: id, text: '守桥', status: 'failed' });
  expect(c.submitInput('守桥')).toBe(true);
  expect(state().submission?.actionId).toBe(id);
  c.error('暂时不可提交', id);
  expect(state().submission?.error).toBe('暂时不可提交');
  expect(c.submitInput('护送', {}, next)).toBe(true);
  const replacement = state().submission!.actionId;
  expect(replacement).not.toBe(id);
  c.error('重复发送', id);
  useMp.setState({ turn: turn(7, { S1: posted(id) }) });
  c.reconcile();
  expect(state().submission).toMatchObject({ actionId: replacement, text: '护送', status: 'sending' });
  useMp.setState({ turn: turn(7, { S1: { ...posted(replacement), text: '护送' } }) });
  c.reconcile();
  expect(old).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledTimes(1);
});

it('首轮手动开启后再试，保留原行动编号并改用已经确认的轮号', () => {
  const c = channel();
  useMp.setState({ turn: null });
  c.submitInput('守桥');
  const id = state().submission!.actionId;
  vi.runAllTimers();
  useMp.setState({ turn: turn(1) });
  c.reconcile(true);
  expect(c.resendInput({})).toBe(true);
  expect(c.sent().at(-1)).toMatchObject({ actionId: id, turnId: 1 });
  c.reset();
});

it('发送失败后跨轮或换座，不重发旧稿，不以相同编号误确认', () => {
  for (const next of [{ turn: turn(8), mySeatId: 'S1' }, { turn: turn(7), mySeatId: 'S2' }]) {
    useMp.setState({ turn: turn(), mySeatId: 'S1' });
    const c = channel(), confirmed = vi.fn();
    c.send.mockReturnValueOnce(false);
    expect(c.submitInput('守桥', {}, confirmed)).toBe(false);
    expect(state().submission).toMatchObject({ status: 'failed', text: '守桥' });
    useMp.setState({ ...next, turn: { ...next.turn, inputs: { [next.mySeatId]: posted(state().submission!.actionId) } } });
    c.rejoined();
    expect(confirmed).not.toHaveBeenCalled();
    useMp.setState(next);
    c.reconcile();
    expect(state().submission).toBeNull();
    expect(c.resendInput({})).toBe(false);
    vi.runAllTimers();
    expect(confirmed).not.toHaveBeenCalled();
    expect(c.sent()).toHaveLength(1);
  }
});

function beginHost(initialTurn: MpTurn | null = turn()) {
  useMp.setState({ role: 'host', mySeatId: null, turn: initialTurn });
  const c = channel();
  const pending = c.lockTurn(state());
  const request = c.sent()[0];
  if (request?.type !== 'lock_turn') throw Error('未发出生成锁请求');
  const { requestId, turnId } = request;
  const grant = async () => {
    useMp.setState({ turn: { ...turn(turnId), phase: 'generating', requestId } });
    c.confirm(requestId, 'lock');
    const lock = await pending;
    if (!lock) throw Error('生成锁确认失败');
    return lock;
  };
  return { c, pending, requestId, grant };
}

it('生成锁携带行动版本，只接受对应阶段和编号的回执，正文与专属终稿合并发布一次', async () => {
  const { c, requestId, grant } = beginHost();
  expect(c.sent()[0]).toEqual({ type: 'lock_turn', requestId, turnId: 7, revision: 3 });
  c.confirm('other', 'lock');
  c.confirm(requestId, 'publish');
  c.error('无关拒绝', undefined, 'other');
  expect(await c.lockTurn(state())).toBeUndefined();
  const lock = await grant();
  const finals = [{ toSeatId: 'S1', text: '你守住了桥' }];
  const sent = lock.publish({ narrative: '前线稳定' }, finals);
  expect(await lock.publish({ narrative: '重复' })).toBe(false);
  expect(c.sent()[1]).toEqual({ type: 'publish_world_snapshot', startNext: true, requestId,
    payload: { turnId: 7, narrative: '前线稳定' }, finals });
  c.confirm(requestId, 'lock');
  c.confirm('other', 'publish');
  expect(await c.lockTurn(state())).toBeUndefined();
  c.confirm(requestId, 'publish');
  expect(await sent).toBe(true);
  lock.release();
  expect(await lock.publish({})).toBe(false);
  expect(c.sent()).toHaveLength(2);
});

it('锁被拒绝、断线或超时均不进入生成，迟到回执不能复活旧请求', async () => {
  for (const reason of ['deny', 'drop', 'timeout']) {
    const { c, pending, requestId } = beginHost();
    if (reason === 'deny') c.error('行动已变更', undefined, requestId);
    if (reason === 'drop') c.disconnected();
    if (reason === 'timeout') vi.runAllTimers();
    expect(await pending).toBeUndefined();
    if (reason === 'timeout') expect(c.sent().at(-1)).toEqual({type:'unlock_turn', turnId:7, requestId});
    c.confirm(requestId, 'lock');
    expect(c.sent().some(m => m.type === 'publish_world_snapshot')).toBe(false);
  }
});

it('锁定后取消、发布拒绝、发送失败或回执超时均只释放本轮锁一次', async () => {
  for (const reason of ['cancel', 'deny', 'send', 'timeout']) {
    const { c, grant, requestId } = beginHost();
    const lock = await grant();
    if (reason !== 'cancel') {
      if (reason === 'send') c.send.mockReturnValueOnce(false);
      const sent = lock.publish({ narrative: '结果' });
      if (reason === 'deny') c.error('发布失败', undefined, requestId);
      if (reason === 'timeout') vi.runAllTimers();
      expect(await sent).toBe(false);
      c.confirm(requestId, 'publish');
    }
    lock.release();
    lock.release();
    expect(await lock.publish({})).toBe(false);
    expect(c.sent().filter(m => m.type === 'unlock_turn')).toEqual([{ type: 'unlock_turn', requestId, turnId: 7 }]);
  }
});

it('房主空房首轮也能上锁，发布后立即断线仍接受重连快照里的匹配回执', async () => {
  const { c, requestId, grant } = beginHost(null);
  expect(c.sent()[0]).toMatchObject({ turnId: 0, revision: 0 });
  const lock = await grant();
  const sent = lock.publish({ narrative: '启程' });
  c.disconnected();
  useMp.setState({ connectionId: 13, room: { ...room, lastRequestId: requestId }, turn: turn(1) });
  vi.advanceTimersByTime(60000);
  c.rejoined(state().room?.lastRequestId);
  expect(await sent).toBe(true);
  lock.release();
  expect(c.sent()).toHaveLength(2);
});

it('重连回执不符或超过保留期，旧发布作废且后续重连不延长保留时间', async () => {
  for (const reason of ['wrong', 'expired']) {
    useMp.setState({ status: 'connected', connectionId: 12 });
    const { c, requestId, grant } = beginHost();
    const lock = await grant();
    const sent = lock.publish({ narrative: '港口封锁' });
    c.disconnected();
    useMp.setState({ status: 'connecting', connectionId: 13 });
    if (reason === 'expired') {
      vi.advanceTimersByTime(70_000);
      c.disconnected();
      vi.advanceTimersByTime(21_000);
    } else {
      useMp.setState({ status: 'connected', turn: turn(8) });
      c.rejoined('other');
    }
    expect(await sent).toBe(false);
    c.rejoined(requestId);
    expect(await lock.publish({})).toBe(false);
    expect(c.sent()).toHaveLength(2);
  }
});

it('切房或失去本轮锁后，旧生成既不发布也不解锁其他任务', async () => {
  for (const change of [{ room: { ...room, roomId: 'new' } }, { turn: turn(8) }, { turn: { ...turn(), requestId: 'other' } }]) {
    const { c, grant } = beginHost();
    const lock = await grant();
    useMp.setState(change);
    expect(await lock.publish({})).toBe(false);
    lock.release();
    expect(c.sent()).toHaveLength(1);
    useMp.setState({ room });
  }
});
