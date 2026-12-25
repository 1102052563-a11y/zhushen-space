import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
  desktop: vi.fn(), run: vi.fn(), invoke: vi.fn(), register: vi.fn(),
  flush: vi.fn(), flushChat: vi.fn(), flushLocal: vi.fn(), suspended: vi.fn(),
  generating: false, resume: vi.fn(), reload: vi.fn(),
}));
vi.mock('./index', () => ({ isDesktop: host.desktop }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: host.invoke }));
vi.mock('@capacitor/core', () => ({ registerPlugin: host.register }));
vi.mock('./storageLifecycle', () => ({ flushDesktopWrites: host.flush }));
vi.mock('./backgroundGeneration', () => ({ backgroundGeneration: { snapshot: () => ({ busy: host.generating }) } }));
vi.mock('./modelTasks', () => ({ modelTasks: { snapshot: () => [] } }));
vi.mock('../systems/chatDb', () => ({ flushChatWrites: host.flushChat }));
vi.mock('../systems/compressedStorage', () => ({ flushPersistWrites: host.flushLocal, persistWritesSuspended: host.suspended }));
vi.mock('../systems/resumeFlag', () => ({ prepareChunkReload: host.resume }));

const current = { shell: '1.2.3', active: 1 };
const offer = { revision: 2, notes: '<b>游戏修订</b>', size: 2 * 1024 ** 2 };
const input = (action: string, revision = 0) => ({ action, revision });
const load = async () => (await import('./contentUpdates')).contentUpdates;
const idle = () => undefined;
async function prepare() {
  const content = await load();
  expect(content.beginCheck()).toBe(true);
  await content.check();
  await content.download();
  return content;
}

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv('VITE_WEB_VERSION', current.shell);
  vi.stubGlobal('location', { reload: host.reload });
  vi.stubGlobal('document', { querySelector: () => ({ getAttribute: () => '1' }) });
  localStorage.clear();
  host.generating = false;
  host.desktop.mockReturnValue(true);
  host.register.mockReturnValue({ run: host.run });
  host.invoke.mockImplementation(async (cmd, data) => cmd === 'content_update' ? host.run(data) : null);
  host.run.mockImplementation(async ({ action, revision }) => {
    if (action === 'check') return { ...current, available: offer };
    if (action === 'download') return { ...current, ready: revision };
    if (action === 'apply' || action === 'rollback') return { ...current, active: revision };
    return current;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  localStorage.clear();
});

it.each([0, 1])('页面挂载只用页面中的修订号 %d 确认一次，离线不下载', async revision => {
  if (!revision) vi.stubGlobal('document', { querySelector: () => null });
  const content = await load();
  await Promise.all([content.confirm(), content.confirm()]);
  expect(host.invoke).toHaveBeenCalledOnce();
  expect(host.invoke).toHaveBeenCalledWith('content_update', input('confirm', revision));
  expect(host.reload).not.toHaveBeenCalled();
});

it('Windows 菜单自动提示内容更新，出现整包后优先显示整包', async () => {
  vi.useFakeTimers();
  const { desktopUpdates: desktop } = await import('./desktopUpdates');
  const { DesktopUpdateNotice, default: Page } = await import('../components/DesktopUpdatePanel');
  desktop.scheduleAutomatic();
  await vi.advanceTimersByTimeAsync(6000);
  expect(renderToStaticMarkup(createElement(DesktopUpdateNotice))).toContain('游戏内容修订 2');
  const page = renderToStaticMarkup(createElement(Page));
  expect(page).toContain('下载内容更新');
  expect(page).toContain('&lt;b&gt;游戏修订&lt;/b&gt;');
  expect(host.run).toHaveBeenCalledOnce();
  host.invoke.mockResolvedValueOnce({ version: '1.2.4', size: 32, notes: '' });
  await desktop.check();
  expect(renderToStaticMarkup(createElement(Page))).not.toContain('下载内容更新');
  expect(host.run).toHaveBeenCalledOnce();
  expect(host.reload).not.toHaveBeenCalled();
});

it('安卓通过原生插件下载，确认后先保存再切换内容与重载', async () => {
  host.desktop.mockReturnValue(false);
  vi.stubEnv('MODE', 'mobile');
  vi.stubGlobal('window', { Capacitor: { getPlatform: () => 'android' } });
  vi.stubGlobal('fetch', async () => Response.json({ draft: false, prerelease: false, assets: [], tag_name: 'desktop-v1.2.3' }));
  const { mobileUpdates: mobile } = await import('./mobileUpdates');
  await mobile.check();
  expect(mobile.snapshot().contentRevision).toBe(2);
  expect(host.register).toHaveBeenCalledWith('ContentUpdate');
  const content = await load();
  await content.download();
  expect(host.reload).not.toHaveBeenCalled();
  await content.apply(2, idle);
  expect(host.run.mock.calls.map(([arg]) => arg)).toEqual([input('check'), input('download', 2), input('apply', 2)]);
  expect(host.flush).not.toHaveBeenCalled();
  expect(host.flushChat).toHaveBeenCalledTimes(2);
  expect(host.flushLocal).toHaveBeenCalledTimes(4);
  expect(host.resume).toHaveBeenCalledBefore(host.reload);
});

it('只允许已下载且通过校验的目标修订号，拒绝错误外壳与错包', async () => {
  const content = await load();
  content.beginCheck();
  host.run.mockResolvedValueOnce({ ...current, shell: '1.2.4', available: offer });
  await content.check();
  expect(content.snapshot().available).toBeUndefined();
  content.beginCheck();
  await content.check();
  host.run.mockResolvedValueOnce({ ...current, ready: 3 });
  await content.download();
  expect(content.snapshot().error).toContain('校验');
  await content.apply(2, idle);
  expect(host.flush).not.toHaveBeenCalled();
  expect(host.reload).not.toHaveBeenCalled();
});

it('任务进行中、切档、写入失败和刷盘期间开始生成都会阻止应用', async () => {
  const content = await prepare();
  await content.apply(2, () => '正在结算');
  host.suspended.mockReturnValueOnce(true);
  await content.apply(2, idle);
  expect(host.flush).not.toHaveBeenCalled();
  host.flush.mockRejectedValueOnce(Error('保存失败'));
  await content.apply(2, idle);
  expect(content.snapshot().error).toBe('保存失败');
  host.flush.mockImplementationOnce(() => { host.generating = true; });
  await content.apply(2, idle);
  expect(content.snapshot().error).toContain('生成任务');
  expect(host.run).toHaveBeenCalledTimes(2);
  expect(host.reload).not.toHaveBeenCalled();
  expect(content.snapshot().ready).toBe(2);
});

it('原生切换期间离开页面时不强制刷新，重新确认后只重载一次', async () => {
  const content = await prepare();
  let blocked: string | undefined;
  host.run.mockImplementationOnce(async () => {
    blocked = '已离开更新页';
    return { ...current, active: 2 };
  });
  await content.apply(2, () => blocked);
  expect(host.reload).not.toHaveBeenCalled();
  expect(content.snapshot().pendingReload).toBe(2);
  expect(content.beginCheck()).toBe(false);
  await Promise.all([content.apply(2, idle), content.apply(2, idle)]);
  expect(host.run).toHaveBeenCalledTimes(3);
  expect(host.reload).toHaveBeenCalledOnce();
});

it('离线也能读取修订号，手动回退到内置版本前必须完成写入', async () => {
  const content = await load();
  await content.readStatus();
  expect(content.snapshot().active).toBe(1);
  await content.apply(0, idle);
  expect(host.run.mock.calls.map(([arg]) => arg)).toEqual([input('status'), input('rollback')]);
  expect(host.flush).toHaveBeenCalledTimes(2);
  expect(host.reload).toHaveBeenCalledOnce();
});
