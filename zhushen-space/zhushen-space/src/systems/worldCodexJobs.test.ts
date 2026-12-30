import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { abortAllApiCalls } from './apiChat';
import { pauseBackground } from './backgroundTasks';
import { generateCodexTask } from './worldCodex';
import { useCodexJobs, type CodexResult, type CodexTask } from './worldCodexJobs';

vi.mock('./worldCodex', () => ({ generateCodexTask: vi.fn() }));

const task = (id: string): CodexTask => ({ id, key: 'factions', ipName: '星港', edition: '剧场版' });
const save = vi.fn();
const state = useCodexJobs.getState;
const calls: {
  signal?: AbortSignal;
  progress?: (chars: number) => void;
  resolve: (result: CodexResult) => void;
  reject: (error: Error) => void;
}[] = [];
const good = { content: '正文', sources: ['https://example.org/'] };

beforeEach(() => {
  vi.mocked(generateCodexTask).mockImplementation((_task, signal, progress) =>
    new Promise((resolve, reject) => calls.push({ resolve, reject, signal, progress })));
});
afterEach(async () => {
  state().reset();
  for (const call of calls) call.resolve(good);
  await Promise.resolve();
  calls.length = 0;
  vi.clearAllMocks();
});

describe('世界百科后台队列', () => {
  it('跨批次限制两个在途请求，去重，忽略外部改名，单项失败不替换上次结果也不影响其他栏', async () => {
    const first = task('a');
    state().start([first, task('b')], save);
    first.ipName = '已经改名';
    state().start([task('b'), task('c')], save);
    expect(calls).toHaveLength(2);
    expect(state().jobs.c.status).toBe('queued');
    calls[0].progress?.(220);
    expect(state().jobs.a).toMatchObject({ status: 'running', chars: 220 });
    calls[0].reject(new Error('超过输出上限'));
    await Promise.resolve();
    expect(state().jobs.a).toMatchObject({ status: 'failed', error: '超过输出上限' });
    expect(save).not.toHaveBeenCalled();
    expect(calls).toHaveLength(3);
    expect(state().jobs.c.status).toBe('running');
    state().start([task('a')], save);
    calls[1].resolve(good);
    calls[2].resolve(good);
    await Promise.resolve();
    expect(calls).toHaveLength(4);
    expect(state().jobs.a.error).toBeUndefined();
    calls[3].resolve(good);
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenCalledWith(task('a'), good);
    expect(state().jobs.a).toMatchObject({ status: 'done', chars: 2 });
  });

  it('排队、运行时都能取消；用同一编号重试后丢弃已取消请求的迟到结果', async () => {
    state().start(['a', 'b', 'c'].map(task), save);
    state().cancel('c');
    state().cancel('b');
    expect(calls[1].signal?.aborted).toBe(true);
    expect(calls[0].signal?.aborted).toBe(false);
    state().start([task('b')], save);
    calls[1].resolve({ ...good, content: '取消后才到' });
    await Promise.resolve();
    expect(calls).toHaveLength(3);
    expect(state().jobs.c.status).toBe('cancelled');
    expect(state().jobs.b.status).toBe('running');
    expect(save).not.toHaveBeenCalled();
    calls[2].resolve(good);
    await Promise.resolve();
    expect(save).toHaveBeenCalledExactlyOnceWith(task('b'), good);
  });

  it('全局停止包括尚未进入 API 的任务，下一批仍可开始', async () => {
    state().start(['a', 'b', 'c'].map(task), save);
    abortAllApiCalls();
    expect(Object.values(state().jobs).every(j => j.status === 'cancelled')).toBe(true);
    calls[0].resolve(good);
    calls[1].resolve(good);
    await Promise.resolve();
    expect(calls).toHaveLength(2);
    expect(save).not.toHaveBeenCalled();
    state().start([task('d')], save);
    expect(state().jobs.d.status).toBe('running');
  });

  it('切档清理并发任务和当前状态，在恢复存档前不接受新任务', async () => {
    state().start(['a', 'b', 'c'].map(task), save);
    const resume = pauseBackground();
    try {
      state().start([task('d')], save);
      expect(state().jobs).toEqual({});
      expect(calls.every(c => c.signal?.aborted)).toBe(true);
      for (const call of calls) call.resolve(good);
      await Promise.resolve();
      expect(save).not.toHaveBeenCalled();
      expect(calls).toHaveLength(2);
    } finally { resume(); }
  });

  it('存储失败只影响本栏，已完成的相邻栏目不回滚', async () => {
    state().start([task('a')], () => { throw new Error('存储空间不足'); });
    state().start([task('b')], save);
    for (const call of calls) call.resolve(good);
    await Promise.resolve();
    expect(state().jobs.a).toMatchObject({ status: 'failed', error: '存储空间不足' });
    expect(state().jobs.b.status).toBe('done');
  });
});
