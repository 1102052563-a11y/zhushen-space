import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { historyIndex, resetHistoryIndex } from './webHistoryIndex';
import {
  finishHistoryPreparation, prepareVisibleHistory, prioritizeHistoryPreparation, scheduleHistoryPreparation,
} from './webHistoryPreparation';

const covered = vi.hoisted(() => vi.fn(async () => 0));
vi.mock('./saveDb', () => ({ coveredHistory: covered }));
const state = { version: 'v1', origin: 'game', total: 1664 };
const batch = (n = 512): ChatMessage[] => Array.from({ length: n }, (_, i) => ({
  id: i * 3 + 1, role: 'assistant', content: '楼层' + i,
}));

beforeEach(() => {
  vi.useFakeTimers();
  covered.mockClear();
  vi.stubGlobal('document', { hidden: false });
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 16));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  vi.stubGlobal('window', { requestIdleCallback: (fn: () => void) => setTimeout(fn, 2), cancelIdleCallback: clearTimeout });
});

afterEach(async () => {
  await finishHistoryPreparation(state.version);
  resetHistoryIndex();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('首屏可见并空闲后才读，撤销首屏、重复聚焦和不相干版本都不抢跑', async () => {
  const read = vi.fn(async () => batch());
  scheduleHistoryPreparation(historyIndex(state.origin), state, read);
  prepareVisibleHistory('stale');
  const cleanup = prepareVisibleHistory(state.version);
  await vi.advanceTimersByTimeAsync(33);
  cleanup?.();
  await vi.advanceTimersByTimeAsync(100);
  expect(covered).not.toHaveBeenCalled();
  prepareVisibleHistory(state.version);
  await vi.advanceTimersByTimeAsync(33);
  expect(covered).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  prioritizeHistoryPreparation();
  prioritizeHistoryPreparation();
  await vi.advanceTimersByTimeAsync(1800);
  expect(covered).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(3);
});

it('发送接手正在读取的批次，停止后续扫描，不等待空闲调度', async () => {
  const index = historyIndex(state.origin);
  let release!: (rows: ChatMessage[]) => void;
  const read = vi.fn(() => new Promise<ChatMessage[]>(resolve => { release = resolve; }));
  scheduleHistoryPreparation(index, state, read);
  prioritizeHistoryPreparation();
  await vi.advanceTimersByTimeAsync(10);
  expect(read).toHaveBeenCalledOnce();
  expect(finishHistoryPreparation('other')).toBeUndefined();
  const handoff = finishHistoryPreparation(state.version);
  expect(handoff).toBeInstanceOf(Promise);
  release(batch());
  await handoff;
  expect([...index.take().keys()]).toEqual([0, 128, 256, 384]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(read).toHaveBeenCalledOnce();
});

it('预读事务失败时允许存档另读，不使用尚未提交的副本', async () => {
  const index = historyIndex(state.origin);
  let abort!: (error: Error) => void;
  scheduleHistoryPreparation(index, state, () => new Promise((_, reject) => { abort = reject; }));
  prioritizeHistoryPreparation();
  await vi.advanceTimersByTimeAsync(10);
  const handoff = finishHistoryPreparation(state.version);
  abort(Error('transaction aborted'));
  await expect(handoff).resolves.toBeUndefined();
  expect(index.take().size).toBe(0);
});

it('旧存档接手后新读档仅在后台按原计划建索引，旧批次迟到不留内容', async () => {
  const old = historyIndex(state.origin);
  let release!: (rows: ChatMessage[]) => void;
  scheduleHistoryPreparation(old, state, () => new Promise(resolve => { release = resolve; }));
  prioritizeHistoryPreparation();
  await vi.advanceTimersByTimeAsync(10);
  const next = historyIndex('new');
  const read = vi.fn(async () => batch());
  scheduleHistoryPreparation(next, { ...state, origin: next.origin, inherited: { origin: old.origin, count: 1536 } }, read);
  release(batch());
  expect(prepareVisibleHistory(state.version)).toBeUndefined();
  prioritizeHistoryPreparation();
  await vi.advanceTimersByTimeAsync(1200);
  expect(old.masks.size).toBe(0);
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(next.masks.size).toBe(12);
  expect(next.take().size).toBe(0);
});
