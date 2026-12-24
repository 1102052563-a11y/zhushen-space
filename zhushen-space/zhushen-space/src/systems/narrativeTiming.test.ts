import { afterEach, describe, expect, it, vi } from 'vitest';
import { NarrativeTimer } from './narrativeTiming';

afterEach(() => vi.useRealTimers());

describe('正文分段计时', () => {
  it('从点击计准备和总计，从第一次请求计其余里程碑，重试和重复事件不改起点', () => {
    vi.useFakeTimers();
    const click = performance.now();
    vi.advanceTimersByTime(25);
    const t = new NarrativeTimer(click);
    t.request();
    t.reasoningEnd(); // 没有开始信号，不能推断结束
    vi.advanceTimersByTime(50);
    t.request();
    vi.advanceTimersByTime(100);
    t.firstByte();
    vi.advanceTimersByTime(30);
    t.firstByte();
    t.reasoning();
    vi.advanceTimersByTime(40);
    t.reasoning();
    t.reasoningEnd();
    vi.advanceTimersByTime(10);
    t.reasoningEnd();
    t.visible();
    vi.advanceTimersByTime(60);
    t.visible();
    expect(t.finish()).toEqual({
      prepareMs: 25, firstByteMs: 150, reasoningMs: 180, reasoningEndMs: 220, visibleMs: 230,
      totalMs: 315, attempts: 2, aborted: false,
    });
  });

  it('准备中止不补写缺失时间，结束后收到事件也不改变结果', () => {
    vi.useFakeTimers();
    const t = new NarrativeTimer();
    const result = t.finish(true);
    vi.advanceTimersByTime(100);
    t.request();
    t.firstByte();
    t.visible();
    expect(t.finish()).toBe(result);
    expect(result).toEqual({ totalMs: 0, attempts: 0, aborted: true });
  });
});
