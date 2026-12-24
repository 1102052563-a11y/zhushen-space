import { afterEach, expect, it, vi } from 'vitest';

function worker(build: string, state = 'activated') {
  const messages: string[] = [];
  const w = Object.assign(new EventTarget(), {
    state, messages,
    postMessage({ type }: { type: string }, ports?: MessagePort[]) {
      messages.push(type);
      if (type === 'GET_VERSION') {
        ports?.[0].postMessage({ version: '1.2.3', build });
        ports?.[0].close();
      }
      if (type === 'SKIP_WAITING') {
        w.state = 'activated';
        w.dispatchEvent(new Event('statechange'));
      }
    },
  });
  return w;
}
async function setup(waiting: ReturnType<typeof worker> | null = null, iosStandalone = false) {
  vi.stubEnv('VITE_WEB_BUILD', '100');
  const reg = Object.assign(new EventTarget(), {
    active: worker('100'), waiting, installing: null as ReturnType<typeof worker> | null,
    update: vi.fn(async () => {}),
  });
  const container = Object.assign(new EventTarget(), { register: vi.fn(async () => reg) });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { readyState: 'complete' }));
  vi.stubGlobal('navigator', { standalone: iosStandalone, serviceWorker: container });
  const { webUpdates: updates } = await import('./webUpdates');
  updates.start();
  await vi.waitFor(() => expect(updates.snapshot().phase).toBe('idle'));
  return { updates, reg, container };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('首次检查识别 iOS 主屏幕模式，重复进入前台不连续联网', async () => {
  const { updates, reg } = await setup(null, true);
  expect(updates.snapshot().installed).toBe(true);
  expect(updates.snapshot().available).toBeUndefined();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(reg.update).toHaveBeenCalledTimes(1);
  reg.update.mockRejectedValueOnce(new Error('offline'));
  await updates.check();
  expect(updates.snapshot().error).toContain('未能检查更新');
});

it('安卓安装提示只在点击后调用一次，取消时仍可使用菜单安装', async () => {
  const { updates } = await setup();
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn(), userChoice: Promise.resolve({ outcome: 'dismissed' }),
  });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(updates.snapshot().installable).toBe(true);
  expect(event.prompt).not.toHaveBeenCalled();
  await updates.install();
  await updates.install();
  expect(event.prompt).toHaveBeenCalledTimes(1);
  expect(updates.snapshot().installable).toBe(false);
});

it('同一版本的新构建准备完成后等待确认，存档失败不切换也不刷新', async () => {
  const next = worker('101', 'installed');
  const { updates } = await setup(next);
  expect(updates.snapshot().available?.build).toBe('101');
  const reload = vi.fn();
  await updates.apply(async () => { throw new Error('写入失败'); }, reload);
  expect(updates.snapshot().error).toBe('写入失败');
  expect(next.messages).not.toContain('SKIP_WAITING');
  expect(reload).not.toHaveBeenCalled();
  const save = vi.fn(async () => {});
  await updates.apply(save, reload);
  expect(next.messages).toContain('SKIP_WAITING');
  expect(save).toHaveBeenCalledTimes(2);
  expect(reload).toHaveBeenCalledTimes(1);
});

it('监测资源下载失败，允许重试，同一页面已在使用的版本不反复提示', async () => {
  const { updates, reg } = await setup();
  const incoming = worker('101', 'installing');
  reg.installing = incoming;
  reg.dispatchEvent(new Event('updatefound'));
  expect(updates.snapshot().phase).toBe('preparing');
  reg.installing = null;
  incoming.state = 'redundant';
  incoming.dispatchEvent(new Event('statechange'));
  expect(updates.snapshot().error).toContain('下载');
  reg.waiting = worker('100', 'installed');
  await updates.check();
  expect(updates.snapshot().pendingFirstStart).toBe(true);
  expect(updates.snapshot().available).toBeUndefined();
});

it('其他标签页激活时只发出通知，刷新必须由本页确认', async () => {
  const { updates, reg, container } = await setup();
  reg.active = worker('101');
  container.dispatchEvent(new Event('controllerchange'));
  await vi.waitFor(() => expect(updates.snapshot().available?.build).toBe('101'));
  const reload = vi.fn();
  await updates.apply(async () => {}, reload);
  expect(reg.active.messages).not.toContain('SKIP_WAITING');
  expect(reload).toHaveBeenCalledTimes(1);
});
