import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterFirstPaint } from './firstPaint';

// 动画帧与定时器分别推进，模拟后台窗口中 RAF 长时间不运行。
function frames() {
  const queue = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = nextId++;
    queue.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id));
  return {
    queue,
    paint() {
      // RAF 回调中新注册的任务必须留到下一帧。
      for (const [id, callback] of [...queue]) {
        if (queue.delete(id)) callback(performance.now());
      }
    },
  };
}

describe('封面首帧调度', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('第二个动画帧才启动运行时，之后取消超时任务且不能重复启动', () => {
    const { queue, paint } = frames();
    const begin = vi.fn();
    const cancel = afterFirstPaint(begin);
    expect(begin).not.toHaveBeenCalled();
    paint();
    expect(begin).not.toHaveBeenCalled();
    expect(queue.size).toBe(1);
    paint();
    expect(begin).toHaveBeenCalledOnce();
    expect(queue.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    cancel();
    paint();
    vi.advanceTimersByTime(500);
    expect(begin).toHaveBeenCalledOnce();
  });

  it.each([0, 1])('只收到 %i 帧时在 180 ms 兜底，清除尚未触发的动画帧', count => {
    const { queue, paint } = frames();
    const begin = vi.fn();
    afterFirstPaint(begin);
    vi.advanceTimersByTime(179);
    if (count) paint();
    expect(begin).not.toHaveBeenCalled();
    expect(queue.size).toBe(1);
    vi.advanceTimersByTime(1);
    expect(begin).toHaveBeenCalledOnce();
    expect(queue.size).toBe(0);
    paint();
    paint();
    expect(begin).toHaveBeenCalledOnce();
  });

  it.each([0, 1])('第 %i 帧后提前进入或卸载，取消动画帧与兜底定时器', count => {
    const { queue, paint } = frames();
    const begin = vi.fn();
    const cancel = afterFirstPaint(begin);
    if (count) paint();
    cancel();
    cancel();
    expect(queue.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    paint();
    paint();
    vi.advanceTimersByTime(500);
    expect(begin).not.toHaveBeenCalled();
  });

  it('StrictMode 清理再挂载时只有后一次调度生效', () => {
    const { paint } = frames();
    const first = vi.fn();
    const second = vi.fn();
    const cleanup = afterFirstPaint(first);
    cleanup();
    afterFirstPaint(second);
    paint();
    paint();
    vi.runAllTimers();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });
});
