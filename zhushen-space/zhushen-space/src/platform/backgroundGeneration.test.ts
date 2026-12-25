import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({
  invoke: vi.fn(), desktop: vi.fn(), setActive: vi.fn(), addListener: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: host.invoke }));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => host }));
vi.mock('./index', () => ({ isDesktop: host.desktop }));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  host.desktop.mockReturnValue(true);
  host.invoke.mockResolvedValue(undefined);
  host.addListener.mockResolvedValue({});
  host.setActive.mockImplementation(async arg => arg);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { Capacitor: { getPlatform: () => 'android' } }));
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('后台继续生成', () => {
  it('默认关闭，空闲开启不申请防休眠，用户偏好独立保存', async () => {
    const { beginBackgroundGeneration: begin, backgroundGeneration: control } = await import('./backgroundGeneration');
    expect(control.snapshot().enabled).toBe(false);
    begin()();
    control.setEnabled(true);
    expect(localStorage.setItem).toHaveBeenCalledWith('lunhui-background-generation-v1', '1');
    expect(host.invoke).not.toHaveBeenCalled();
  });

  it('并发、重复释放及切到后台都不提前停止，最后一个任务结束才提醒', async () => {
    vi.mocked(localStorage.getItem).mockReturnValue('1');
    const { beginBackgroundGeneration: begin, backgroundGeneration: control } = await import('./backgroundGeneration');
    const a = begin(), b = begin();
    await vi.advanceTimersByTimeAsync(0);
    a(); a();
    expect(host.invoke).toHaveBeenCalledTimes(1);
    expect(host.invoke).toHaveBeenCalledWith('set_background_generation', { active: true, notify: false });
    expect(control.snapshot().status).toBe('active');
    b();
    expect(host.invoke).toHaveBeenLastCalledWith('set_background_generation', { active: false, notify: true });
    expect(control.snapshot().busy).toBe(false);
  });

  it('任务中开关立即生效，超时只释放保护，不影响剩余任务', async () => {
    const { beginBackgroundGeneration: begin, backgroundGeneration: control } = await import('./backgroundGeneration');
    const finish = begin();
    control.setEnabled(true);
    control.setEnabled(false);
    expect(host.invoke).toHaveBeenLastCalledWith('set_background_generation', { active: false, notify: false });
    control.setEnabled(true);
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(control.snapshot()).toMatchObject({ busy: true, status: 'expired' });
    expect(host.invoke).toHaveBeenCalledTimes(4);
    finish();
    expect(host.invoke).toHaveBeenCalledTimes(4);
    expect(control.snapshot().status).toBe('idle');
  });

  it('安卓等待权限时结束任务，迟到的授权不再打开服务', async () => {
    host.desktop.mockReturnValue(false);
    vi.stubEnv('MODE', 'mobile');
    let grant!: () => void;
    host.setActive.mockImplementationOnce(() => new Promise(resolve => {
      grant = () => resolve({ active: true });
    }));
    const { beginBackgroundGeneration: begin, backgroundGeneration: control } = await import('./backgroundGeneration');
    control.setEnabled(true);
    begin()();
    expect(host.setActive.mock.calls).toEqual([[{ active: true }], [{ active: false }]]);
    grant();
    await vi.advanceTimersByTimeAsync(0);
    expect(control.snapshot()).toMatchObject({ busy: false, status: 'idle' });
  });

  it('安卓授权拒绝可见，后续任务可重试，页面卸载释放', async () => {
    host.desktop.mockReturnValue(false);
    vi.stubEnv('MODE', 'mobile');
    host.setActive.mockRejectedValueOnce(new Error('denied'));
    const { beginBackgroundGeneration: begin, backgroundGeneration: control } = await import('./backgroundGeneration');
    control.setEnabled(true);
    const finish = begin();
    await vi.advanceTimersByTimeAsync(0);
    expect(control.snapshot().status).toBe('failed');
    finish();
    const another = begin();
    await vi.advanceTimersByTimeAsync(0);
    expect(control.snapshot().status).toBe('active');
    window.dispatchEvent(new Event('pagehide'));
    expect(host.setActive).toHaveBeenLastCalledWith({ active: false });
    another();
  });

  it('普通网页不接入任何后台服务', async () => {
    host.desktop.mockReturnValue(false);
    const { beginBackgroundGeneration: begin, backgroundGeneration: control } = await import('./backgroundGeneration');
    control.setEnabled(true);
    begin()();
    expect(host.invoke).not.toHaveBeenCalled();
    expect(host.setActive).not.toHaveBeenCalled();
  });
});
