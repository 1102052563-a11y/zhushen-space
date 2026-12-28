import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMp, type MpHandlers } from '../store/multiplayerStore';
import { mpClient } from './mpClient';

vi.mock('./mpConfig', () => ({ roomBase: () => 'http://example.invalid', roomWsBase: () => 'ws://example.invalid', myPlayerId: () => 'me', mpClientKey: () => 'local-test-session-key' }));
vi.mock('./mpSnapshot', () => ({ restoreWorldBackup: vi.fn(), buildPlayerSnapshot: () => ({ name: '来宾' }),
  buildWorldSnapshot: () => ({ misc: { weather: '雨' } }) }));

const sockets: LocalSocket[] = [];
class LocalSocket {
  readyState = 1;
  onclose?: () => void;
  onmessage?: (event: { data: string }) => void;
  onopen?: () => void;
  onerror?: () => void;
  constructor() { sockets.push(this); }
  close() { this.readyState = 3; }
  send = vi.fn();
  receive(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
  join(roomId = '台城', role = 'player') {
    this.receive({ type: 'room_state', room: { roomId, hostId: 'h', protocolVersion: 2 }, you: { role, seatId: 'A' } });
  }
}
const connect = (id = '台城') => {
  mpClient.connect(id, { name: '道友', want: 'play' });
  const socket = sockets.at(-1)!;
  socket.onopen?.();
  return socket;
};
function pending() {
  let finish!: () => void;
  const task = new Promise<void>(resolve => { finish = resolve; });
  return { task, finish };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const handlers = (changes: MpHandlers) => useMp.getState().setHandlers(changes);
const state = () => useMp.getState();
beforeEach(() => {
  vi.stubGlobal('WebSocket', LocalSocket);
  sockets.length = 0;
});
afterEach(async () => {
  mpClient.leave();
  await settle();
  handlers({});
  vi.unstubAllGlobals();
});

it('旧服不支持独立见闻，禁止偷偷创建普通房间', async () => {
  const fetch = vi.fn(async () => Response.json({ rooms: [] }));
  vi.stubGlobal('fetch', fetch);
  await expect(mpClient.createRoom({ name: '独立', hostName: '我', privatePov: true })).rejects.toThrow('不支持独立见闻');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.not.objectContaining({ method: 'POST' }));
});

it('旧服无标记时识别为兼容房，禁止自动发送同步角色卡命令', async () => {
  handlers({ onGuestJoin: async () => {} });
  const socket = connect();
  socket.receive({ type: 'room_state', room: { roomId: '台城' }, you: { role: 'player', seatId: 'A' } });
  await settle();
  expect(state().room?.protocolVersion).toBe(1);
  expect(mpClient.syncCard()).toBe(false);
  expect(socket.send).not.toHaveBeenCalled();
});

it('房主只在最新回合成功结算后补发世界，失败和迟到的请求静默失效', async () => {
  const socket = connect();
  socket.join('台城', 'host');
  const save = pending();
  socket.receive({ type: 'world_snapshot', requestId: 'a', payload: { narrative: '上一轮' } });
  const previous = mpClient.refreshAfterSettlement('a', async () => { await save.task; return true; });
  socket.receive({ type: 'world_snapshot', requestId: 'b', payload: { narrative: '本轮' } });
  save.finish();
  await previous;
  await mpClient.refreshAfterSettlement('b', async () => false);
  expect(socket.send).not.toHaveBeenCalled();
  await mpClient.refreshAfterSettlement('b', async () => true);
  expect(socket.send).toHaveBeenCalledExactlyOnceWith(JSON.stringify({
    type: 'refresh_world', requestId: 'b', world: { misc: { weather: '雨' } },
  }));
});

it('来宾备份完成前不应用任何房主快照或历史，离房只还原一次', async () => {
  const save = pending();
  const receive: string[] = [];
  const restore = vi.fn(async () => {});
  handlers({
    onGuestJoin: () => save.task, onGuestRestore: restore,
    onWorld: () => { receive.push('world'); },
    onNarrativeLog: () => { receive.push('log'); },
  });
  const socket = connect();
  socket.join();
  socket.receive({ type: 'world_snapshot', payload: {}, replay: true });
  socket.receive({ type: 'narrative_log', entries: [] });
  expect(receive).toEqual([]);
  expect(state().status).toBe('connecting');
  expect(mpClient.submitInput('提前提交')).toBe(false);
  save.finish();
  await settle();
  expect(receive).toEqual(['world', 'log']);
  expect(state().status).toBe('connected');
  socket.receive({ type: 'room_closed' });
  mpClient.leave();
  await settle();
  expect(restore).toHaveBeenCalledTimes(1);
});

it('备份失败保留原单机进度，不还原同名槽中的旧备份', async () => {
  const world = vi.fn();
  const restore = vi.fn(async () => {});
  handlers({ onGuestJoin: async () => { throw Error('空间不足'); }, onWorld: world, onGuestRestore: restore });
  const socket = connect();
  socket.join();
  socket.receive({ type: 'world_snapshot', payload: {} });
  await settle();
  expect(world).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
  expect(state().status).toBe('error');
  expect(state().error).toContain('备份失败');
  expect(socket.readyState).toBe(3);
});

it('保存时重连沿用一份备份，过期连接回包和错误不能修改新房间', async () => {
  const save = pending();
  const join = vi.fn(() => save.task);
  const world = vi.fn();
  handlers({ onGuestJoin: join, onWorld: world });
  const first = connect();
  first.join();
  first.receive({ type: 'world_snapshot', payload: '旧' });
  const second = connect();
  second.join();
  second.receive({ type: 'world_snapshot', payload: '新' });
  save.finish();
  await settle();
  first.receive({ type: 'room_closed' });
  first.onerror?.();
  expect(join).toHaveBeenCalledTimes(1);
  expect(world).toHaveBeenCalledExactlyOnceWith('新', false);
  expect(state().status).toBe('connected');
  expect(state().error).toBeNull();
});

it('进入另一个房间后旧连接不能替代当前角色、座位和回合', () => {
  const first = connect();
  first.join('台城', 'host');
  const stamp = state().connectionId;
  const next = connect('海港');
  next.join('海港', 'host');
  first.join();
  first.receive({ type: 'turn_started', turn: { turnId: 11 } });
  first.onopen?.();
  expect(state().connectionId).not.toBe(stamp);
  expect(state().room?.roomId).toBe('海港');
  expect(state().turn).toBeNull();
  expect(state().role).toBe('host');
});

it('备份尚未返回时离开，迟到结果不写入世界、不触发读档', async () => {
  const save = pending();
  const world = vi.fn();
  const restore = vi.fn(async () => {});
  handlers({ onGuestJoin: () => save.task, onWorld: world, onGuestRestore: restore });
  const socket = connect();
  socket.join();
  socket.receive({ type: 'world_snapshot', payload: {} });
  mpClient.leave();
  save.finish();
  await settle();
  expect(state().status).toBe('idle');
  expect(world).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
});
