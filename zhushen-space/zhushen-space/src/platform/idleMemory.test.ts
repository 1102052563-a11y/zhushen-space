import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchIdleMemory } from './idleMemory';
import { registerIdleCache } from '../systems/idleCaches';

const host = vi.hoisted(() => ({ sql: vi.fn(), tasks: vi.fn() }));
vi.mock('./sqlite', () => ({ sqlite: host.sql }));
vi.mock('./modelTasks', () => ({ modelTasks: { snapshot: host.tasks } }));

describe('桌面闲置回收', () => {
  const text = vi.fn();
  const cache = vi.fn();
  const busy = vi.fn();
  let release: () => void;
  let stop: () => void;
  const hide = (hidden: boolean) => {
    Object.assign(document, { hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
    host.sql.mockResolvedValue(undefined);
    host.tasks.mockReturnValue([]);
    busy.mockReturnValue(false);
    release = registerIdleCache(cache);
  });
  afterEach(() => {
    stop();
    release();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
    vi.useRealTimers();
  });

  it('可见对话不回收，短暂隐藏不回收，停留后台只回收一次', () => {
    stop = watchIdleMemory(false, busy, text);
    vi.advanceTimersByTime(60000);
    hide(true);
    vi.advanceTimersByTime(29999);
    hide(false);
    vi.advanceTimersByTime(60000);
    expect(cache).not.toHaveBeenCalled();
    hide(true);
    vi.advanceTimersByTime(90000);
    expect(text).toHaveBeenCalledOnce();
    expect(cache).toHaveBeenCalledOnce();
    expect(host.sql).toHaveBeenCalledExactlyOnceWith({ op: 'trimCaches' });
    hide(false);
    hide(true);
    vi.advanceTimersByTime(30000);
    expect(cache).toHaveBeenCalledTimes(2);
  });

  it('快速离开菜单取消任务，回到游戏后不再接收旧事件', () => {
    stop = watchIdleMemory(true, busy, text);
    vi.advanceTimersByTime(9999);
    stop();
    hide(true);
    vi.advanceTimersByTime(60000);
    expect(host.sql).not.toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
  });

  it('等待进行中的生成和模型任务结束，清理失败不改存档或创建循环重试', async () => {
    stop = watchIdleMemory(true, busy, text);
    busy.mockReturnValueOnce(true);
    host.tasks.mockReturnValueOnce([{ stage: 'receiving' }]).mockReturnValue([{ ended: 0 }]);
    host.sql.mockRejectedValueOnce(new Error('索引已不可用'));
    await vi.advanceTimersByTimeAsync(29999);
    expect(host.sql).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60000);
    expect(cache).toHaveBeenCalledOnce();
    expect(host.sql).toHaveBeenCalledExactlyOnceWith({ op: 'trimCaches' });
  });
});

it('停留封面时不初始化图片镜像，进入游戏后刷盘失败仍交给关窗保护', async () => {
  const { registerImageFlush, flushImageMirror } = await import('./images');
  const flush = vi.fn().mockRejectedValueOnce(new Error('镜像写入失败')).mockResolvedValue(undefined);
  await flushImageMirror();
  registerImageFlush(flush);
  await expect(flushImageMirror()).rejects.toThrow('镜像写入失败');
  await flushImageMirror();
  expect(flush).toHaveBeenCalledTimes(2);
});
