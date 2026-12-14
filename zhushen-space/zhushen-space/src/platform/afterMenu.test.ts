import { afterEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import * as panels from './afterMenu.desktop';

const loaded = vi.hoisted(() => vi.fn());
// Vitest 默认清空 CSS 导入。模拟 Vite 的 ?url 静态资源解析结果。
vi.mock('./onlineFonts.css?url', () => ({ default: '/assets/onlineFonts.css' }));
vi.mock('../components/PlayerSidebar', () => { loaded('sidebar'); return { default: () => null }; });
vi.mock('../components/ItemListPanel', () => { loaded('items'); return { default: () => null }; });
vi.mock('../components/TtsSettings', () => { loaded('tts'); return { default: () => null }; });

afterEach(() => { vi.unstubAllGlobals(); });

it('桌面入口不立即加载功能模块，渲染一个面板时只加载所需依赖', async () => {
  expect(loaded).not.toHaveBeenCalled();
  renderToString(createElement(panels.PlayerSidebar));
  await vi.waitFor(() => expect(loaded).toHaveBeenCalledOnce());
  expect(loaded).toHaveBeenCalledWith('sidebar');
  renderToString(createElement(panels.PlayerSidebar));
  expect(loaded).toHaveBeenCalledOnce();
});

it('桌面进入菜单后按需接入在线字体，多个面板共享一次请求', () => {
  const links: HTMLLinkElement[] = [];
  vi.stubGlobal('document', {
    createElement: () => ({}),
    getElementById: (id: string) => links.find(link => link.id === id),
    head: { appendChild: (link: HTMLLinkElement) => links.push(link) },
  });
  panels.activateOnlineFonts();
  panels.activateOnlineFonts();
  expect(links).toHaveLength(1);
  expect(links[0].rel).toBe('stylesheet');
  expect(links[0].href).toContain('onlineFonts.css');
});
