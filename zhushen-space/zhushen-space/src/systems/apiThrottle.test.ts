import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('API 请求队列', () => {
  let acquire: typeof import('./apiThrottle').acquireApiSlot;
  let background: typeof import('./apiThrottle').backgroundQueue;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const throttle = await import('./apiThrottle');
    acquire = throttle.acquireApiSlot;
    background = throttle.backgroundQueue;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function schedule(id: number, cap = 1, gap = 0) {
    const controller = new AbortController();
    return acquire(cap, gap, controller.signal, { id, cancel: () => controller.abort() });
  }

  it('前置优先且繁忙时给后台保留轮次，置顶不改变前置顺序', async () => {
    const first = await schedule(1);
    const starts: number[] = [];
    const record = (id: number) => (finish: () => void) => { starts.push(id); finish(); };
    const back = [2, 3, 4].map(id => schedule(id).then(record(id)));
    const front = Array.from({ length: 8 }, (_, i) => acquire(1, 0).then(record(i + 11)));
    background.promote(4);
    first();
    await Promise.all([...back, ...front]);
    expect(starts).toEqual([11, 12, 13, 4, 14, 15, 16, 2, 17, 18, 3]);
  });

  it('间隔内撤销的前置和唤醒重排不消耗轮次，扩大并发后仍然错峰', async () => {
    const first = await schedule(1, 1, 100);
    const starts: [number, number][] = [];
    const record = (id: number) => (finish: () => void) => { starts.push([id, performance.now()]); finish(); };
    const back = schedule(2, 1, 100).then(record(2));
    const ctrl = new AbortController();
    const cancelled = acquire(1, 100, ctrl.signal);
    const front = [3, 4, 5, 6].map(id => acquire(1, 100).then(record(id)));
    background.setMaxConcurrent(3);
    ctrl.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(500);
    await Promise.all([...front, back]);
    expect(starts).toEqual([[3, 100], [4, 200], [5, 300], [2, 400], [6, 500]]);
    expect(vi.getTimerCount()).toBe(0);
    first();
  });

  it('批量取消不依赖外部回调触发 signal，取消后释放监听', async () => {
    background.setPaused(true);
    const ctrl = new AbortController();
    const remove = vi.spyOn(ctrl.signal, 'removeEventListener');
    const cancel = vi.fn();
    const result = Promise.allSettled([acquire(1, 0, ctrl.signal, { id: 1, cancel }), acquire(1, 0, undefined, { id: 2, cancel })]);
    background.cancelWaiting();
    for (const item of await result) expect(item).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } });
    expect(remove).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(background.snapshot().waiting).toEqual([]);
  });

  it('暂停撤下唤醒定时器，置顶只改顺序，恢复时仍按间隔和并发上限放行', async () => {
    const first = await schedule(1, 2, 250);
    const second = schedule(2, 2, 250);
    const third = schedule(3, 2, 250);
    const fourth = schedule(4, 2, 250);
    await vi.advanceTimersByTimeAsync(100);
    background.setPaused(true);
    background.promote(4);
    expect(vi.getTimerCount()).toBe(0);
    const state = background.snapshot();
    expect(state).toEqual({ paused: true, waiting: [4, 2, 3] });
    background.promote(4);
    background.promote(1);
    background.setPaused(true);
    expect(background.snapshot()).toBe(state);
    background.setPaused(false);
    await vi.advanceTimersByTimeAsync(149);
    expect(background.snapshot().waiting).toEqual([4, 2, 3]);
    await vi.advanceTimersByTimeAsync(1);
    const release = await fourth;
    await vi.advanceTimersByTimeAsync(500);
    expect(background.snapshot().waiting).toEqual([2, 3]);
    release();
    (await second)();
    first();
    await vi.advanceTimersByTimeAsync(250);
    (await third)();
    expect(background.snapshot().waiting).toEqual([]);
  });

  it('批量取消只处理确认时仍在排队的原任务，后加入和已放行的任务保留', async () => {
    background.setPaused(true);
    const first = schedule(1);
    const second = schedule(2);
    const third = schedule(3);
    const confirmed = background.snapshot().waiting;
    const fourth = schedule(4);
    background.setPaused(false);
    const active = await first;
    const changed = vi.fn();
    const unsubscribe = background.subscribe(changed);
    background.cancelWaiting(confirmed);
    expect(changed).toHaveBeenCalledOnce();
    unsubscribe();
    expect(background.snapshot().waiting).toEqual([4]);
    await expect(second).rejects.toMatchObject({ name: 'AbortError' });
    await expect(third).rejects.toMatchObject({ name: 'AbortError' });
    active();
    (await fourth)();
    expect(changed).toHaveBeenCalledOnce();
  });

  it('恢复时使用最新并发上限，运行中扩大上限立即放行更多等待项', async () => {
    background.setPaused(true);
    const a = schedule(1, 3);
    const b = schedule(2, 3);
    const c = schedule(3, 3);
    background.setMaxConcurrent(1);
    background.setPaused(false);
    expect(background.snapshot().waiting).toEqual([2, 3]);
    background.setMaxConcurrent(2);
    expect(background.snapshot().waiting).toEqual([3]);
    background.setMaxConcurrent(1);
    (await a)();
    expect(background.snapshot().waiting).toEqual([3]);
    (await b)();
    (await c)();
  });

  it('暂停时允许正文前置调用共享空闲名额，仍需等已放行的后台调用清理', async () => {
    const active = await schedule(1);
    const blocked = schedule(2);
    background.setPaused(true);
    const ready = vi.fn();
    const front = acquire(1, 0).then(release => { ready(); release(); });
    await Promise.resolve();
    expect(ready).not.toHaveBeenCalled();
    active();
    await front;
    expect(ready).toHaveBeenCalledOnce();
    expect(background.snapshot().waiting).toEqual([2]);
    background.cancelWaiting();
    await expect(blocked).rejects.toMatchObject({ name: 'AbortError' });
    expect(background.snapshot()).toEqual({ paused: true, waiting: [] });
  });

  it('多个名额空闲时也按 FIFO 逐个错峰，达到并发上限后等待释放', async () => {
    const starts: [number, number][] = [];
    const calls = [1, 2, 3, 4].map(id => acquire(3, 250).then(release => {
      starts.push([id, performance.now()]);
      return release;
    }));
    const first = await calls[0];
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(starts).toEqual([[1, 0], [2, 250], [3, 500]]);
    expect(vi.getTimerCount()).toBe(0);
    first();
    const releases = await Promise.all(calls);
    expect(starts[3]).toEqual([4, 1000]);
    releases.forEach(release => release());
  });

  it('取消已排队和入队前已中止的调用，保留下一个等待者', async () => {
    const release = await acquire(1, 0);
    const controller = new AbortController();
    const queued = acquire(1, 0, controller.signal);
    const next = acquire(1, 0);
    controller.abort();
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    await expect(acquire(1, 0, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    release();
    const finish = await next;
    finish();
  });

  it('错峰等待时取消不消耗间隔，最后一个等待者退出后清理定时器', async () => {
    const release = await acquire(3, 100);
    const ctrl = new AbortController();
    const delayed = acquire(3, 100, ctrl.signal);
    await vi.advanceTimersByTimeAsync(75);
    ctrl.abort();
    await expect(delayed).rejects.toMatchObject({ name: 'AbortError' });
    expect(vi.getTimerCount()).toBe(0);
    const start = vi.fn();
    const next = acquire(3, 100).then(finish => { start(); finish(); });
    await vi.advanceTimersByTimeAsync(24);
    expect(start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await next;
    expect(start).toHaveBeenCalledOnce();
    release();
  });

  it('已放行的调用中止后仍等待实际清理，重复释放名额没有副作用', async () => {
    const ctrl = new AbortController();
    const first = await acquire(1, 0, ctrl.signal);
    const start = vi.fn();
    const b = acquire(1, 0).then(release => { start('b'); return release; });
    const c = acquire(1, 0).then(release => { start('c'); return release; });
    ctrl.abort();
    await Promise.resolve();
    expect(start).not.toHaveBeenCalled();
    first();
    first();
    const second = await b;
    expect(start.mock.calls).toEqual([['b']]);
    second();
    const third = await c;
    expect(start.mock.calls).toEqual([['b'], ['c']]);
    third();
  });

  it('新配置会重新安排队列，旧请求释放时不会恢复原并发上限', async () => {
    const first = await acquire(2, 1000);
    const second = acquire(2, 1000);
    const start = vi.fn();
    const third = acquire(3, 50).then(release => { start(); return release; });
    await vi.advanceTimersByTimeAsync(100);
    expect(start).toHaveBeenCalledOnce();
    const fourth = acquire(1, 0).then(release => { start(); return release; });
    first();
    (await second)();
    await Promise.resolve();
    expect(start).toHaveBeenCalledOnce();
    (await third)();
    (await fourth)();
    expect(start).toHaveBeenCalledTimes(2);
  });
});
