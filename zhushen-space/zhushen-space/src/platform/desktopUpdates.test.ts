import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const host = vi.hoisted(() => ({ invoke: vi.fn(), desktop: vi.fn(), flush: vi.fn() }));
vi.mock('./index', () => ({ isDesktop: host.desktop }));
vi.mock('./storageLifecycle', () => ({ flushDesktopWrites: host.flush }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: host.invoke,
  Channel: class {
    constructor(public onmessage: (received: number) => void) {}
  },
}));

const release = { version: '0.8.2', size: 12000, notes: '改进图片加载 <b>纯文本</b>' };
const commands = () => host.invoke.mock.calls.map(([command]) => command);
const load = async () => (await import('./desktopUpdates')).desktopUpdates;
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { resolve, reject, promise };
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  localStorage.clear();
  host.desktop.mockReturnValue(true);
  host.flush.mockResolvedValue(undefined);
  host.invoke.mockImplementation(async (command: string) => {
    if (command === 'desktop_update_info') return { version: '0.3.0' };
    if (command === 'check_desktop_update') return release;
    if (command === 'content_update') return { shell: '0.3.0', active: 0 };
    return undefined;
  });
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe('桌面版检查更新', () => {
  it('网页没有入口、定时任务和桌面调用', async () => {
    host.desktop.mockReturnValue(false);
    const updates = await load();
    const panel = await import('../components/DesktopUpdatePanel');
    expect(renderToStaticMarkup(createElement(panel.default))).toBe('');
    expect(renderToStaticMarkup(createElement(panel.DesktopUpdateNotice))).toBe('');
    updates.setAutomatic(true);
    expect(updates.scheduleAutomatic()).toBeUndefined();
    await updates.readVersion();
    await updates.check();
    await updates.download();
    await updates.install();
    expect(host.invoke).not.toHaveBeenCalled();
    expect(updates.snapshot().automatic).toBe(false);
  });

  it('默认提醒，明确关闭后跨启动保留选择，手动检查仍然可用', async () => {
    vi.useFakeTimers();
    const updates = await load();
    expect(updates.snapshot().automatic).toBe(true);
    updates.scheduleAutomatic();
    await vi.advanceTimersByTimeAsync(6000);
    expect(commands()).toEqual(['check_desktop_update']);
    updates.setAutomatic(false);
    vi.resetModules();
    const reopened = await load();
    expect(reopened.snapshot().automatic).toBe(false);
    expect(reopened.scheduleAutomatic()).toBeUndefined();
    await reopened.check();
    expect(commands()).toEqual(['check_desktop_update', 'check_desktop_update']);
  });

  it('读取本机版本不联网，更新说明仅渲染纯文本', async () => {
    const updates = await load();
    await Promise.all([updates.readVersion(), updates.readVersion()]);
    expect(commands()).toEqual(['desktop_update_info']);
    expect(updates.snapshot().version).toBe('0.3.0');
    await updates.check();
    const panel = (await import('../components/DesktopUpdatePanel')).default;
    const html = renderToStaticMarkup(createElement(panel));
    expect(html).toContain('0.3.0');
    expect(html).toContain('0.8.2');
    expect(html).toContain('&lt;b&gt;纯文本&lt;/b&gt;');
    expect(html).not.toContain('<b>纯文本</b>');
    expect(html).toContain('下载更新');
    expect(html).not.toContain('确认安装并退出');
    expect(commands()).toEqual(['desktop_update_info', 'check_desktop_update']);
  });

  it('离开主菜单时撤销待执行的自动检查，跨重载每天最多一次，手动检查不受限', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 14, 11));
    const updates = await load();
    updates.setAutomatic(true);
    const cleanup = updates.scheduleAutomatic();
    cleanup?.();
    await vi.advanceTimersByTimeAsync(6000);
    expect(host.invoke).not.toHaveBeenCalled();
    updates.scheduleAutomatic();
    updates.scheduleAutomatic();
    await vi.advanceTimersByTimeAsync(5999);
    expect(host.invoke).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(commands()).toEqual(['check_desktop_update']);
    expect(updates.snapshot().notice).toBe(true);
    updates.dismiss();
    expect(updates.snapshot().notice).toBe(false);
    vi.resetModules();
    const reopened = await load();
    expect(reopened.snapshot().automatic).toBe(true);
    reopened.scheduleAutomatic();
    await vi.advanceTimersByTimeAsync(6000);
    expect(host.invoke).toHaveBeenCalledOnce();
    host.invoke.mockResolvedValueOnce(null);
    await reopened.check();
    expect(reopened.snapshot().release).toBeUndefined();
    expect(reopened.snapshot().checked).toBe(Date.now());
    vi.setSystemTime(new Date(2026, 11, 15, 0, 5));
    reopened.scheduleAutomatic();
    await vi.advanceTimersByTimeAsync(6000);
    expect(commands()).toEqual(['check_desktop_update', 'check_desktop_update', 'content_update', 'check_desktop_update']);
    reopened.setAutomatic(false);
    expect(reopened.scheduleAutomatic()).toBeUndefined();
    expect(reopened.snapshot().notice).toBe(false);
  });

  it('无发布或断网只记录检查失败，当天不会自动重试，允许手动重试', async () => {
    vi.useFakeTimers();
    const updates = await load();
    updates.setAutomatic(true);
    host.invoke.mockRejectedValueOnce('尚无正式发布');
    updates.scheduleAutomatic();
    await vi.advanceTimersByTimeAsync(6000);
    expect(updates.snapshot()).toMatchObject({ notice: false, error: '尚无正式发布', phase: 'idle' });
    updates.scheduleAutomatic();
    await vi.advanceTimersByTimeAsync(6000);
    expect(host.invoke).toHaveBeenCalledOnce();
    await updates.check();
    expect(updates.snapshot()).toMatchObject({ release, notice: false, error: undefined });
  });
});

describe('更新下载及安装', () => {
  it('保留跨页面进度，累计字节不倒退，校验成功前不能安装，已下载时跳过自动检查', async () => {
    vi.useFakeTimers();
    const updates = await load();
    await updates.check();
    const download = pending<void>();
    host.invoke.mockReturnValueOnce(download.promise);
    const notify = vi.fn();
    const close = updates.subscribe(notify);
    const task = updates.download();
    const args = host.invoke.mock.calls[1][1];
    expect(args.version).toBe(release.version);
    close();
    args.progress.onmessage(4000);
    args.progress.onmessage(1000);
    expect((await load()).snapshot().received).toBe(4000);
    args.progress.onmessage(13000);
    await updates.install();
    await updates.download();
    await updates.check();
    expect(host.invoke).toHaveBeenCalledTimes(2);
    expect(updates.snapshot()).toMatchObject({ phase:'downloading',ready:false,received:12000 });
    download.resolve();
    await task;
    expect(notify).toHaveBeenCalledOnce();
    expect(updates.snapshot()).toMatchObject({ phase:'idle',ready:true });
    updates.setAutomatic(true);
    updates.scheduleAutomatic();
    await vi.advanceTimersByTimeAsync(6000);
    expect(host.invoke).toHaveBeenCalledTimes(2);
    await updates.check();
    expect(updates.snapshot()).toMatchObject({ ready:false, received:0 });
  });

  it('取消后可重新下载，忽略前一次传输的迟到进度，校验未通过时不会安装', async () => {
    const updates = await load();
    await updates.check();
    const first = pending<void>();
    host.invoke.mockReturnValueOnce(first.promise);
    const old = updates.download();
    const progress = host.invoke.mock.calls[1][1].progress;
    await updates.cancel();
    await updates.cancel();
    expect(commands()).toEqual(['check_desktop_update','download_desktop_update','cancel_desktop_update']);
    first.reject('下载已取消');
    await old;
    expect(updates.snapshot()).toMatchObject({ phase:'idle',ready:false,cancelled:true });
    const retry = pending<void>();
    host.invoke.mockReturnValueOnce(retry.promise);
    const active = updates.download();
    progress.onmessage(9999);
    expect(updates.snapshot().received).toBe(0);
    retry.reject(new Error('签名不正确'));
    await active;
    await updates.install();
    expect(updates.snapshot()).toMatchObject({ phase:'idle',ready:false,error:'签名不正确' });
    expect(commands()).not.toContain('install_desktop_update');
  });

  it('下载和安装分步授权，排队、刷盘失败与刷盘期间新任务都阻止退出', async () => {
    const updates = await load();
    const { beginModelTask } = await import('./modelTasks');
    await updates.check();
    await updates.download();
    expect(commands()).toEqual(['check_desktop_update','download_desktop_update']);
    const queued = beginModelTask('background');
    await updates.install();
    expect(host.flush).not.toHaveBeenCalled();
    expect(updates.snapshot().error).toMatch(/AI 请求/);
    queued.finish('cancelled');
    host.flush.mockRejectedValueOnce(new Error('无法保存'));
    await updates.install();
    expect(updates.snapshot()).toMatchObject({ phase:'idle',ready:true,error:'无法保存' });
    const saving = pending<void>();
    host.flush.mockReturnValueOnce(saving.promise);
    const task = updates.install();
    const live = beginModelTask('narrative');
    live.stage('receiving');
    saving.resolve();
    await task;
    expect(commands()).not.toContain('install_desktop_update');
    live.finish('completed');
    await Promise.all([updates.install(), updates.install()]);
    expect(commands()).toEqual(['check_desktop_update','download_desktop_update','install_desktop_update']);
    expect(host.invoke).toHaveBeenLastCalledWith('install_desktop_update',{ version:release.version });
    expect(host.flush).toHaveBeenCalledTimes(3);
  });
});
