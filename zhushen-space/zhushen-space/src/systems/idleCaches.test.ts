import { describe, expect, it, vi } from 'vitest';
import { registerIdleCache, trimIdleCaches } from './idleCaches';

describe('空闲回收', () => {
  it('某个可选模块异常仍能清理其余缓存，解除登记后不再调用', () => {
    const release = vi.fn();
    const stopBad = registerIdleCache(() => { throw new Error('worker unavailable'); });
    const stop = registerIdleCache(release);
    trimIdleCaches();
    stopBad();
    stop();
    trimIdleCaches();
    expect(release).toHaveBeenCalledOnce();
  });
});
