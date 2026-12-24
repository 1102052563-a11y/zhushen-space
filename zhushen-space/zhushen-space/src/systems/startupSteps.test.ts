import { afterEach, expect, it, vi } from 'vitest';
import { startSteps } from './startupSteps';

afterEach(() => { vi.restoreAllMocks(); });

it('读取失败后连点只重试失败步骤，已成功步骤及其订阅均只运行一次', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const off = vi.fn();
  const library = vi.fn(async () => off);
  const read = vi.fn(async () => {}).mockRejectedValueOnce(Error('事务中止'));
  const ready = vi.fn(async () => {});
  const failure = vi.fn();
  const runner = startSteps([
    { name: 'library', load: library },
    { name: 'chat', load: read },
    { name: 'restore', load: ready },
  ], failure);
  await vi.waitFor(() => expect(failure).toHaveBeenCalledWith('chat'));
  expect(ready).not.toHaveBeenCalled();
  await Promise.all([runner.retry(), runner.retry()]);
  await runner.retry();
  expect(failure.mock.calls).toEqual([['chat'], [null]]);
  expect(library).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(ready).toHaveBeenCalledTimes(1);
  expect(off).not.toHaveBeenCalled();
  runner.dispose();
  runner.dispose();
  expect(off).toHaveBeenCalledTimes(1);
});

it('立即卸载的首次挂载不提前领取重放记录', async () => {
  const claim = vi.fn(async () => {});
  const runner = startSteps([{ name: 'intent', load: claim }], vi.fn());
  runner.dispose();
  await runner.retry();
  expect(claim).not.toHaveBeenCalled();
});

it('挂载结束后才完成的加载立即解除监听，后续步骤不继续', async () => {
  const off = vi.fn(), ready = vi.fn(async () => {}), failure = vi.fn();
  let release!: (fn: () => void) => void;
  const loaded = new Promise<() => void>(resolve => { release = resolve; });
  const runner = startSteps([
    { name: 'images', load: () => loaded }, { name: 'restore', load: ready },
  ], failure);
  await Promise.resolve();
  runner.dispose();
  release(off);
  await loaded;
  expect(off).toHaveBeenCalledOnce();
  expect(ready).not.toHaveBeenCalled();
  expect(failure).not.toHaveBeenCalled();
});
