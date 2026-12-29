import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { buildNavigation } from '../systems/panelNavigation';
import GameNavigation from './GameNavigation';
import ItemListPanel from './ItemListPanel';

vi.mock('../store/itemStore', () => {
  const items = Array.from({ length: 1000 }, () => ({
    get category() { throw Error('收起的物品栏不应逐个读取物品'); },
  }));
  return { useItems: (select: (state: { items: unknown[] }) => unknown) => select({ items }) };
});
vi.mock('./ItemVisuals', () => ({}));
vi.mock('./itemEffects/ItemIcon', () => ({}));
vi.mock('./resonance/ForgeMark', () => ({}));
vi.mock('./DeferredItemDetail', () => ({}));
vi.mock('../store/settingsStore', () => ({
  useSettings: (select: (state: object) => unknown) => select({ navGrouped: true, navCollapsed: [] }),
}));
vi.mock('../store/adventureTeamStore', () => ({ useTeam: () => 0 }));
vi.mock('../store/dmStore', () => ({ useDm: () => ({}) }));

afterEach(() => vi.unstubAllGlobals());

it('收起物品栏时只读取数量，列表和筛选器等展开后再挂载', () => {
  const html = renderToStaticMarkup(createElement(ItemListPanel));
  expect(html).toContain('物品栏<b>1000</b>');
  expect(html).not.toContain('<select');
  expect(html).not.toContain('data-open-detail');
});

function menu(wide: boolean, menuOpen: boolean, commandsOpen = false, mvuMode = false) {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: wide }) });
  return renderToStaticMarkup(createElement(GameNavigation, {
    menuOpen, commandsOpen, mvuMode, chatUnread: 3, joyEnabled: false, pluginTools: true,
    toggleCommands: vi.fn(), closeCommands: vi.fn(), onPick: vi.fn(),
  }));
}

it.each([[true, false], [false, true], [false, false]])('桌面、手机和独立命令面板按模式显示审计，宽屏 %s、菜单展开 %s', (wide, open) => {
  const commands = !wide && !open;
  expect(menu(wide, open, commands, false)).toContain('>审计<');
  const mvu = menu(wide, open, commands, true);
  expect(mvu).not.toContain('>审计<');
  expect(mvu).toContain('>回合洞察<');
});

it('手机收起菜单后保留导航目标，命令面板能独立显示插件等入口', () => {
  const html = menu(false, false, true);
  expect(html).toContain('id="game-menu"');
  expect(html).not.toContain('gn-item');
  expect(html).not.toContain('gn-heading');
  expect(html).toContain('data-sheet="CommandPalette"');
  expect(html).toContain('>插件<');
});

it.each([[false, true], [true, false]])('宽屏 %s、抽屉展开 %s 时显示全部按钮、分组和未读数', (wide, open) => {
  const html = menu(wide, open);
  const { sections } = buildNavigation(true, false, true);
  expect(html.match(/gn-heading/g)).toHaveLength(sections.length);
  expect(html.match(/gn-item nav-btn/g)).toHaveLength(sections.flatMap(s => s.items).length);
  expect(html).toContain('aria-label="3 条未读"');
});
