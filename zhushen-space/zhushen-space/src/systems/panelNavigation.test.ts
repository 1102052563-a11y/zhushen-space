import { expect, it } from 'vitest';
import { buildNavigation, initialPanels, navTarget, paletteShortcut, panelReducer, settingsPage, type PanelId } from './panelNavigation';

it('分组、平铺、命令菜单都能按显示名打开相同目标，分组没有遗漏或重复', () => {
  const grouped = buildNavigation(true, true);
  const flat = buildNavigation(false, false);
  const labels = grouped.sections.flatMap(s => s.items.map(item => item.label));
  expect(labels.sort()).toEqual(flat.sections[0].items.map(i => i.label).sort());
  expect(new Set(labels).size).toBe(labels.length);
  for (const label of ['分支树', '坐标', '公会', '采访', '直播', '幽冥', '深渊', '赌场', '地图', '编年史', '参谋', '世界竞技场']) {
    expect(navTarget(label)).toBeUndefined();
    expect(labels).not.toContain(label);
  }
  expect(grouped.palette.some(i => i.label === '欢愉宫')).toBe(true);
  expect(flat.palette.some(i => i.label === '欢愉宫')).toBe(false);
  for (const item of grouped.palette) expect(navTarget(item.label)).toBe(item.panel);
  expect(navTarget('竞技场')).toBe('arena');
  expect(navTarget('生理周期')).toBe(navTarget('调教'));
  expect(navTarget('toString')).toBeUndefined();
});

it.each([true, false])('仅启用插件时显示一个插件入口和一条查找命令，分组 %s', grouped => {
  for (const enabled of [true, false]) {
    const { sections, palette } = buildNavigation(grouped, false, enabled);
    for (const list of [sections.flatMap(group => group.items), palette]) {
      expect(list.filter(item => item.label === '插件')).toHaveLength(enabled ? 1 : 0);
    }
  }
  expect(navTarget('插件')).toBe('pluginTools');
});

it('弹窗异常恢复清除每个入口及临时弹窗，单独关闭子面板保留父面板', () => {
  const empty = initialPanels();
  let state = empty;
  for (const id of Object.keys(empty) as PanelId[]) state = panelReducer(state, { type: 'show', id });
  expect(Object.values(state).every(Boolean)).toBe(true);
  expect(panelReducer(state, { type: 'show', id: 'npc' })).toBe(state);
  state = panelReducer(state, { type: 'hide', id: 'equip' });
  expect(state.equip).toBe(false);
  expect(state.npc).toBe(true);
  expect(panelReducer(state, { type: 'reset' })).toEqual(empty);
});

it('从封面进存档、资源包、更新、模型任务时，直达正确入口', () => {
  for (const page of ['resource-packs', 'model-tasks', 'desktop-updates', 'web-updates']) {
    expect(initialPanels(page).settings).toBe(true);
    expect(settingsPage(page)).toBe(page);
  }
  expect(initialPanels('load').save).toBe(true);
  expect(initialPanels('return')).toEqual(initialPanels());
  expect(settingsPage('settings')).toBeUndefined();
});

it('快捷键忽略输入法、重复长按和已被面板消费的事件', () => {
  const key = { key: 'k', ctrlKey: true, metaKey: false, isComposing: false, repeat: false, altKey: false, defaultPrevented: false };
  expect(paletteShortcut(key)).toBe(true);
  expect(paletteShortcut({ ...key, key: 'K', ctrlKey: false, metaKey: true })).toBe(true);
  for (const prop of ['repeat', 'isComposing', 'defaultPrevented', 'altKey']) expect(paletteShortcut({ ...key, [prop]: true })).toBe(false);
});
