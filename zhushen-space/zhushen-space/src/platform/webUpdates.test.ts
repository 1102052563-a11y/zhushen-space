import { afterEach, expect, it, vi } from 'vitest';

const io = vi.hoisted(() => ({
  persist: vi.fn(), suspended: vi.fn(() => false), chat: vi.fn(async () => {}),
  resume: vi.fn(), reload: vi.fn(), tasks: vi.fn<() => { ended?: number }[]>(() => []),
}));
vi.mock('./index', () => ({ isDesktop: () => false }));
vi.mock('./backgroundGeneration', () => ({ backgroundGeneration: { snapshot: () => ({ busy: false }) } }));
vi.mock('./modelTasks', () => ({ modelTasks: { snapshot: io.tasks } }));
vi.mock('./storageLifecycle', () => ({ flushDesktopWrites: vi.fn() }));
vi.mock('../systems/chatDb', () => ({ flushChatWrites: io.chat }));
vi.mock('../systems/compressedStorage', () => ({ flushPersistWrites: io.persist, persistWritesSuspended: io.suspended }));
vi.mock('../systems/resumeFlag', () => ({ prepareChunkReload: io.resume }));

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
  const interval = vi.fn();
  vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget(), setInterval: interval }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { readyState: 'complete', hidden: false }));
  vi.stubGlobal('navigator', { standalone: iosStandalone, serviceWorker: container });
  const { webUpdates: updates } = await import('./webUpdates');
  updates.start();
  await vi.waitFor(() => expect(updates.snapshot().phase).toBe('idle'));
  return { updates, reg, container, interval };
}
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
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

it('同一版本的新构建准备完成后，存档失败不切换也不刷新', async () => {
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

it('其他标签页激活后，本页仍要走保存流程，无需再次激活', async () => {
  const { updates, reg, container } = await setup();
  reg.active = worker('101');
  container.dispatchEvent(new Event('controllerchange'));
  await vi.waitFor(() => expect(updates.snapshot().available?.build).toBe('101'));
  const reload = vi.fn();
  await updates.apply(async () => {}, reload);
  expect(reg.active.messages).not.toContain('SKIP_WAITING');
  expect(reload).toHaveBeenCalledTimes(1);
});

it('持续在前台每 15 分钟检查，后台不轮询，恢复联网立即检查', async () => {
  const { updates, reg, interval } = await setup();
  const [tick, delay] = interval.mock.calls[0];
  expect(delay).toBe(15 * 60 * 1000);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + delay);
  Object.assign(document, { hidden: true });
  tick();
  expect(reg.update).toHaveBeenCalledTimes(1);
  Object.assign(document, { hidden: false });
  tick();
  await vi.waitFor(() => expect(updates.snapshot().phase).toBe('idle'));
  expect(reg.update).toHaveBeenCalledTimes(2);
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => expect(updates.snapshot().phase).toBe('idle'));
  expect(reg.update).toHaveBeenCalledTimes(3);
});

it.each(['99', 'bad'])('旧版或无效构建号 %s 不触发降级刷新', async build => {
  const { updates } = await setup(worker(build));
  expect(updates.snapshot().available).toBeUndefined();
});

it('存档期间另一个标签又激活新构建时，重新识别目标，不按原目标刷新', async () => {
  const { updates, reg, container } = await setup(worker('101', 'installed'));
  const reload = vi.fn();
  const save = vi.fn(async () => {}).mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
    reg.waiting = null;
    reg.active = worker('102');
    container.dispatchEvent(new Event('controllerchange'));
  });
  await updates.apply(save, reload);
  expect(reload).not.toHaveBeenCalled();
  expect(updates.snapshot().available?.build).toBe('102');
  await updates.apply(save, reload);
  expect(reload).toHaveBeenCalledOnce();
});

async function automatic() {
  const { updates, reg } = await setup(worker('101', 'installed'));
  const { waitForIdle } = await import('./useWebAutoUpdate');
  vi.useFakeTimers();
  Object.assign(window, { setTimeout, clearTimeout });
  const storage = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key), setItem: (key: string, v: string) => storage.set(key, v),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal('location', { reload: io.reload });
  const game = { busy: vi.fn(() => false), beforeChange: vi.fn(async () => true) };
  const start = () => waitForIdle('101', () => game);
  return { updates, reg, game, storage, start, stop: start() };
}

it('等待本页可见、操作结束、存档可写、AI 空闲并停止输入，自动保存并只刷新一次', async () => {
  const { game, start, stop, storage } = await automatic();
  Object.assign(document, { hidden: true });
  await vi.advanceTimersByTimeAsync(3000);
  Object.assign(document, { hidden: false });
  game.busy.mockReturnValueOnce(true);
  await vi.advanceTimersByTimeAsync(3000);
  io.suspended.mockReturnValueOnce(true);
  await vi.advanceTimersByTimeAsync(3000);
  io.tasks.mockReturnValueOnce([{}]);
  await vi.advanceTimersByTimeAsync(5000);
  document.dispatchEvent(new Event('input'));
  await vi.advanceTimersByTimeAsync(1000);
  expect(game.beforeChange).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3000);
  await vi.waitFor(() => expect(io.reload).toHaveBeenCalledTimes(1));
  expect(game.beforeChange).toHaveBeenCalledTimes(2);
  expect(io.chat).toHaveBeenCalledTimes(2);
  expect(io.persist).toHaveBeenCalledTimes(4);
  expect(io.resume).toHaveBeenCalledTimes(1);
  expect([...storage.values()]).toEqual(['100>101']);
  stop?.();
  expect(start()).toBeUndefined();
});

it('自动档失败或写入中出现草稿时保留页面，之后可自动重试', async () => {
  const { game, updates, storage, stop } = await automatic();
  game.beforeChange.mockResolvedValueOnce(false);
  await vi.advanceTimersByTimeAsync(3000);
  expect(updates.snapshot().error).toContain('尚未保存');
  io.chat.mockImplementationOnce(async () => { game.busy.mockReturnValue(true); });
  await vi.advanceTimersByTimeAsync(30000);
  expect(io.reload).not.toHaveBeenCalled();
  expect(storage.size).toBe(0);
  game.busy.mockReturnValue(false);
  await vi.advanceTimersByTimeAsync(30000);
  await vi.waitFor(() => expect(io.reload).toHaveBeenCalledTimes(1));
  stop?.();
});

it('页面卸载后即使异步落盘完成也不刷新', async () => {
  const { stop } = await automatic();
  io.chat.mockImplementationOnce(async () => { stop?.(); });
  await vi.advanceTimersByTimeAsync(60000);
  expect(io.chat).toHaveBeenCalledOnce();
  expect(io.reload).not.toHaveBeenCalled();
});
