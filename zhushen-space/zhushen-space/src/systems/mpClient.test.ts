import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMp, type MpHandlers } from '../store/multiplayerStore';
import { mpClient } from './mpClient';

vi.mock('./mpConfig', () => ({ mpWsBase: () => 'ws://example.invalid', myPlayerId: () => 'me' }));
vi.mock('./mpSnapshot', () => ({ restoreWorldBackup: vi.fn() }));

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
    this.receive({ type: 'room_state', room: { roomId, hostId: 'h' }, you: { role, seatId: 'A' } });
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
