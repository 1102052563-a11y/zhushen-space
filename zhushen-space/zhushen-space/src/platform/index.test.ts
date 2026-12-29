import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTauri } from '@tauri-apps/api/core';
import { hasSameOriginPages, isDesktop, registerWebServiceWorker } from './index';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn() }));

function setupHost(url: string, desktop: boolean) {
  const register = vi.fn().mockResolvedValue({});
  vi.mocked(isTauri).mockReturnValue(desktop);
  vi.stubEnv('DEV', false);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget(), setInterval: vi.fn() }));
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('location', new URL(url));
  vi.stubGlobal('navigator', { serviceWorker: Object.assign(new EventTarget(), { register }) });
  return register;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('宿主平台能力', () => {
  it.each(['http://tauri.localhost', 'https://game.example.org'])('桌面宿主 %s 跳过同源服务及 PWA 注册', (url) => {
    const register = setupHost(url, true);
    expect(isDesktop()).toBe(true);
    expect(hasSameOriginPages()).toBe(false);
    registerWebServiceWorker();
    window.dispatchEvent(new Event('load'));
    expect(register).not.toHaveBeenCalled();
  });

  it('部署在自定义域名的网页保留同源服务及 PWA', () => {
    const register = setupHost('https://game.example.org', false);
    expect(isDesktop()).toBe(false);
    expect(hasSameOriginPages()).toBe(true);
    registerWebServiceWorker();
    expect(register).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('load'));
    expect(register).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' });
  });

  it('开发服务器不接入离线缓存', () => {
    const register = setupHost('http://localhost:5173', false);
    vi.stubEnv('DEV', true);
    registerWebServiceWorker();
    window.dispatchEvent(new Event('load'));
    expect(register).not.toHaveBeenCalled();
  });

  it.each(['http://localhost:5173', 'http://127.0.0.1', 'http://[::1]', 'file:///app/index.html'])(
    '本地 %s 无同源服务', (url) => {
      setupHost(url, false);
      expect(hasSameOriginPages()).toBe(false);
    },
  );

  it('无浏览器全局对象时可导入并调用', () => {
    expect(isDesktop()).toBe(false);
    expect(hasSameOriginPages()).toBe(false);
    expect(registerWebServiceWorker).not.toThrow();
  });
});
