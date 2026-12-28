import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { mobileRelease } from './mobileUpdates';

const open = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/browser', () => ({ Browser: { open } }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false }));
const root = 'https://github.com/1102052563-a11y/zhushen-space/releases';
function release(version = '0.20.1') {
  return {
    draft: false, prerelease: false, tag_name: 'desktop-v' + version,
    assets: ['x64.msi', 'android.apk', 'ios-unsigned.ipa'].map(suffix => {
      const name = `Lunhui-${version}-${suffix}`;
      return { name, state: 'uploaded', size: 1024 ** 2, browser_download_url: `${root}/download/desktop-v${version}/${name}` };
    }),
  };
}

async function setup(system: string) {
  vi.stubEnv('MODE', 'mobile');
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_WEB_VERSION', '0.19.0');
  const request = vi.fn(async () => ({ ok: true, json: async () => release() }));
  const register = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { Capacitor: { getPlatform: () => system } }));
  vi.stubGlobal('document', { readyState: 'complete' });
  vi.stubGlobal('navigator', { serviceWorker: { register } });
  vi.resetModules();
  const { mobileUpdates: updates } = await import('./mobileUpdates');
  const { registerWebServiceWorker } = await import('./index');
  const { default: Page } = await import('../components/MobileUpdatesPage');
  const { default: Cover } = await import('../components/StartScreen');
  const render = (blocked?: string) => renderToStaticMarkup(createElement(Page, { onSave: vi.fn(), blocked }));
  const cover = () => renderToStaticMarkup(createElement(Cover, {
    onStart: vi.fn(), onContinue: vi.fn(), canContinue: false, onLoad: vi.fn(), onSettings: vi.fn(), onUpdates: vi.fn(),
  }));
  return { updates, register, request, start: registerWebServiceWorker, render, cover };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  vi.resetModules();
});

it('只允许三段式正式版本升级，按数字比较相邻版本', () => {
  expect(mobileRelease(release('0.10.0'), 'android', '0.9.99').available?.version).toBe('0.10.0');
  for (const v of ['0.19.0', '0.9.9', '0.18.22']) expect(mobileRelease(release(v), 'ios', '0.19.0')).toEqual({});
  for (const v of ['1.2.3-beta', '0.020.1', '1.2.0/../../foo', '12345678901234567890.2.0']) {
    expect(() => mobileRelease(release(v), 'android', '0.19.0')).toThrow();
  }
  for (const patch of [{ prerelease: true }, { draft: true }, { tag_name: 'other-v0.20.1' }]) {
    expect(() => mobileRelease({ ...release(), ...patch }, 'android', '0.19.0')).toThrow();
  }
});

it('未完成、空包、文件名或下载地址不符时，绝不链接到其他附件', () => {
  for (const patch of [
    { state: 'starter' }, { size: 0 }, { size: -1 }, { name: 'app.apk' },
    { browser_download_url: 'https://example.com/android.apk' },
    { browser_download_url: release('0.19.0').assets[1].browser_download_url },
  ]) {
    const doc = release();
    Object.assign(doc.assets[1], patch);
    expect(mobileRelease(doc, 'android', '0.19.0')).toEqual({ missing: '0.20.1' });
  }
});

it.each(['android', 'ios'])('原生 %s 启动仅检查一次，没有 PWA 注册或安装提示，确认下载后打开对应附件', async system => {
  const { start, updates, register, request, cover, render } = await setup(system);
  expect(cover()).toContain('版本与更新');
  start();
  start();
  await vi.waitFor(() => expect(updates.snapshot().checking).toBe(false));
  expect(register).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith('https://api.github.com/repos/1102052563-a11y/zhushen-space/releases/latest',
    expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
  expect(open).not.toHaveBeenCalled();
  expect(cover()).toContain('发现新版');
  expect(render()).not.toContain('添加到主屏幕');
  expect(render()).toContain(system === 'android' ? '下载新版 APK' : '未签名 IPA 仅供自行签名，无法直接安装');
  expect(render('请等待回合结束')).not.toMatch(/下载新版 APK|下载未签名 IPA/);
  await updates.download();
  expect(open).toHaveBeenCalledWith({ url: release().assets[system === 'android' ? 1 : 2].browser_download_url });
  await updates.showRelease();
  expect(open).toHaveBeenCalledWith({ url: root + '/latest' });
});

it('未识别的平台不请求或下载，不能退回网页缓存', async () => {
  const { start, updates, register, request, render } = await setup('web');
  start();
  expect(render()).toContain('无法读取手机系统');
  await updates.download();
  expect(request).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it('超时会中止检查，可手动重试。浏览器启动失败时提供可复制的地址', async () => {
  const { request, updates, render } = await setup('android');
  vi.useFakeTimers();
  request.mockImplementationOnce((...args: unknown[]) => new Promise((_, reject) => {
    (args[1] as RequestInit).signal!.addEventListener('abort', () => reject(new Error('timeout')));
  }));
  const task = updates.check();
  await updates.check();
  expect(request).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(15_000);
  await task;
  expect(updates.snapshot().error).toContain('重试');
  await updates.check();
  expect(updates.snapshot().error).toBeUndefined();
  open.mockRejectedValueOnce(new Error('cannot open'));
  await updates.download();
  expect(render()).toContain(root + '/latest');
});
