import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveDb } from './saveDb';
import { cachedSlotDate, clearSlotDates, forgetSlotDate, rememberSlotDate } from './webSlotDates';

vi.mock('../platform', () => ({ isDesktop: () => false }));

const auto = { id: 'autosave', createdAt: 41 };
const undo = { id: 'undo-point', createdAt: 15 };
const manual = { id: 'slot_1', createdAt: 9 };
const channels: TestChannel[] = [];

class TestChannel {
  onmessage?: (event: { data: string }) => void;
  postMessage = vi.fn();
  close = vi.fn();
  constructor(readonly name: string) { channels.push(this); }
}

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('BroadcastChannel', TestChannel);
});
afterEach(() => {
  clearSlotDates();
  channels.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// IDB 入队和事务提交是两个时点。测试自行触发 complete / abort，不使用本机数据库。
function transaction(upgrade = false) {
  let ready!: () => void;
  const queued = new Promise<void>(resolve => { ready = resolve; });
  const store = {
    put: vi.fn((slot: { id: string }) => ({ result: slot.id })),
    add: vi.fn(), delete: vi.fn(() => ({ result: undefined })), get: vi.fn(),
  };
  const tx = {
    objectStore: () => store,
    oncomplete: () => {}, onabort: () => {}, abort: vi.fn(), error: Error('存档事务失败'),
  };
  const db = {
    transaction: () => { queueMicrotask(ready); return tx; },
    objectStoreNames: { contains: () => true }, close: vi.fn(),
  };
  vi.stubGlobal('indexedDB', { open: () => {
    const req = { result: db, onupgradeneeded: () => {}, onsuccess: () => {} };
    queueMicrotask(() => {
      if (upgrade) req.onupgradeneeded();
      req.onsuccess();
    });
    return req;
  } });
  return { store, queued, tx, db };
}

it('只记录固定自动档与回退点的有限时间值，不访问正文或缓存滚动档', () => {
  rememberSlotDate({ ...auto, get data() { throw Error('不应访问正文'); } });
  rememberSlotDate({ ...undo, createdAt: 0 });
  rememberSlotDate(manual);
  rememberSlotDate({ id: 'autosnap_1', createdAt: 9 });
  expect(cachedSlotDate(auto.id)).toBe(41);
  expect(cachedSlotDate(undo.id)).toBe(0);
  expect(cachedSlotDate(manual.id)).toBeUndefined();
  expect(cachedSlotDate('autosnap_1')).toBeUndefined();
  expect(channels[0].postMessage.mock.calls).toEqual([[auto.id], [undo.id]]);
  rememberSlotDate({ ...auto, createdAt: Number.NaN });
  rememberSlotDate({ ...undo, createdAt: '15' });
  expect(cachedSlotDate(auto.id)).toBeUndefined();
  expect(cachedSlotDate(undo.id)).toBeUndefined();
});

it('收到跨页消息仅使对应槽失效，删除通知其它页面，页面隐藏清空并关闭通道', () => {
  rememberSlotDate(auto);
  rememberSlotDate(undo);
  expect(channels).toHaveLength(1);
  const channel = channels[0];
  channel.onmessage?.({ data: auto.id });
  expect(cachedSlotDate(auto.id)).toBeUndefined();
  expect(cachedSlotDate(undo.id)).toBe(15);
  expect(channel.postMessage).toHaveBeenCalledTimes(2);
  forgetSlotDate(undo.id);
  expect(channel.postMessage).toHaveBeenCalledTimes(3);
  expect(channel.postMessage).toHaveBeenLastCalledWith(undo.id);
  rememberSlotDate(auto);
  window.dispatchEvent(new Event('pagehide'));
  expect(channel.close).toHaveBeenCalledOnce();
  expect(cachedSlotDate(auto.id)).toBeUndefined();
  rememberSlotDate(undo);
  expect(channels).toHaveLength(2);
  expect(channels[1].name).toBe(channel.name);
});

it('网页环境没有 BroadcastChannel 时不复用可能已被其他页面修改的创建时间', () => {
  vi.stubGlobal('BroadcastChannel', undefined);
  rememberSlotDate(auto);
  expect(cachedSlotDate(auto.id)).toBeUndefined();
});

it('通知其它页面失败后清空缓存并关闭失效通道', () => {
  rememberSlotDate(undo);
  channels[0].postMessage.mockImplementationOnce(() => { throw Error('通道已断开'); });
  rememberSlotDate(auto);
  expect(cachedSlotDate(auto.id)).toBeUndefined();
  expect(cachedSlotDate(undo.id)).toBeUndefined();
  expect(channels[0].close).toHaveBeenCalledOnce();
});

it.each(['put', 'addMany', 'del'] as const)('%s 已排队但事务中止，保留原时间且不通知其它页面', async op => {
  rememberSlotDate(auto);
  const { tx, queued, db } = transaction();
  const next = { ...auto, createdAt: 90 };
  const pending = op === 'put' ? saveDb.put(next) : op === 'del' ? saveDb.del(auto.id) : saveDb.addMany([next, undo]);
  await queued;
  expect(cachedSlotDate(auto.id)).toBe(41);
  expect(cachedSlotDate(undo.id)).toBeUndefined();
  tx.onabort();
  await expect(pending).rejects.toThrow('存档事务失败');
  expect(cachedSlotDate(auto.id)).toBe(41);
  expect(cachedSlotDate(undo.id)).toBeUndefined();
  expect(channels[0].postMessage).toHaveBeenCalledOnce();
  expect(db.close).toHaveBeenCalledOnce();
});

it('写入和删除都只在事务完成后改变时间，未发起额外读档请求', async () => {
  const put = transaction();
  const write = saveDb.put(auto);
  await put.queued;
  expect(cachedSlotDate(auto.id)).toBeUndefined();
  expect(channels).toHaveLength(0);
  put.tx.oncomplete();
  expect(await write).toBe(auto.id);
  expect(cachedSlotDate(auto.id)).toBe(41);
  const del = transaction();
  const remove = saveDb.del(auto.id);
  await del.queued;
  expect(cachedSlotDate(auto.id)).toBe(41);
  del.tx.oncomplete();
  await remove;
  expect(cachedSlotDate(auto.id)).toBeUndefined();
  expect(channels[0].postMessage.mock.calls).toEqual([[auto.id], [auto.id]]);
  expect(put.store.get).not.toHaveBeenCalled();
  expect(del.store.get).not.toHaveBeenCalled();
});

it('整批导入提交后只缓存两个固定槽的创建时间', async () => {
  const { tx, queued, store } = transaction();
  const pending = saveDb.addMany([auto, manual, undo]);
  await queued;
  expect(store.add).toHaveBeenCalledTimes(3);
  expect(channels).toHaveLength(0);
  tx.oncomplete();
  await pending;
  expect(cachedSlotDate(auto.id)).toBe(41);
  expect(cachedSlotDate(undo.id)).toBe(15);
  expect(cachedSlotDate(manual.id)).toBeUndefined();
  expect(channels[0].postMessage.mock.calls).toEqual([[auto.id], [undo.id]]);
});

it('旧库已重建时不能复用上一次数据库的时间', async () => {
  rememberSlotDate(undo);
  const { queued, tx } = transaction(true);
  const write = saveDb.put(auto);
  await queued;
  expect(cachedSlotDate(undo.id)).toBeUndefined();
  tx.oncomplete();
  await write;
  expect(cachedSlotDate(auto.id)).toBe(41);
});
