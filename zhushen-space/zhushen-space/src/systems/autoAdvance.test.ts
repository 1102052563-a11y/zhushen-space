import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoAdvance } from './autoAdvance';
import { TurnManager } from './turnManager';

const config = { maxLoops: 3, delayMs: 20 };
function start() {
  const changed = vi.fn();
  const failed = vi.fn();
  const loop = new AutoAdvance(changed);
  return { changed, failed, loop };
}

describe('循环自动推进', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('前一拍结束才起算间隔，达到次数后释放计时器', async () => {
    const { loop, changed, failed } = start();
    const step = vi.fn(() => new Promise<boolean>(resolve => setTimeout(() => resolve(true), 80)));
    loop.toggle(config, step, failed);
    await vi.advanceTimersByTimeAsync(99);
    expect(step).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(step).toHaveBeenCalledTimes(2);
    await vi.runAllTimersAsync();
    expect(step).toHaveBeenCalledTimes(3);
    expect(changed.mock.calls).toEqual([[true], [false]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['成功', '拒绝', '异常'])('旧请求迟到（%s）不改变新一批的运行状态和次数', async outcome => {
    const { loop, failed, changed } = start();
    let release!: () => void;
    let valid!: () => boolean;
    loop.toggle(config, async current => {
      valid = current;
      await new Promise<void>(resolve => { release = resolve; });
      if (outcome === '异常') throw Error('迟到');
      return outcome === '成功';
    }, failed);
    expect(valid()).toBe(true);
    loop.stop();
    const next = vi.fn(async () => true);
    loop.toggle(config, next, failed);
    release();
    await vi.advanceTimersByTimeAsync(1);
    expect(valid()).toBe(false);
    expect(changed).toHaveBeenLastCalledWith(true);
    await vi.runAllTimersAsync();
    expect(next).toHaveBeenCalledTimes(3);
    expect(failed).not.toHaveBeenCalled();
  });

  it('审核取消、写盘失败等未完成情况不自动重试', async () => {
    const { loop, changed, failed } = start();
    const step = vi.fn(async () => false);
    loop.toggle(config, step, failed);
    await vi.runAllTimersAsync();
    expect(step).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenLastCalledWith(false);
    expect(failed).not.toHaveBeenCalled();
  });

  it('间隔期再次按按钮取消，零延迟也要能取消', async () => {
    const { loop, changed, failed } = start();
    const step = vi.fn(async () => true);
    loop.toggle({ ...config, delayMs: 0 }, step, failed);
    await Promise.resolve();
    expect(vi.getTimerCount()).toBe(1);
    loop.toggle(config, step, failed);
    await vi.runAllTimersAsync();
    expect(step).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenLastCalledWith(false);
  });

  it('导入异常配置不无限循环，错误向上报告一次', async () => {
    const { loop, changed, failed } = start();
    const step = vi.fn(async () => true);
    loop.toggle({ maxLoops: Infinity, delayMs: NaN }, step, failed);
    await vi.runAllTimersAsync();
    expect(step).toHaveBeenCalledOnce();
    loop.toggle(config, async () => { throw Error('无法写入'); }, failed);
    await vi.runAllTimersAsync();
    expect(changed).toHaveBeenLastCalledWith(false);
    expect(failed).toHaveBeenCalledOnce();
  });

  it('等待慢结算不沿用手动操作的 10 秒上限，停止后不能确认旧回合', async () => {
    const turns = new TurnManager();
    const phase = () => new Promise<void>(resolve => setTimeout(resolve, 15_000));
    void turns.settle([phase()]);
    const manual = turns.waitForSettlement();
    const automatic = turns.waitForSettlement(null);
    await vi.advanceTimersByTimeAsync(10_001);
    expect(await manual).toBe(false);
    expect(turns.isSettling()).toBe(true);
    await vi.runAllTimersAsync();
    expect(await automatic).toBe(true);
    void turns.settle([phase()]);
    const cancelled = turns.waitForSettlement(null);
    turns.stopAll();
    await vi.runAllTimersAsync();
    expect(await cancelled).toBe(false);
  });
});
