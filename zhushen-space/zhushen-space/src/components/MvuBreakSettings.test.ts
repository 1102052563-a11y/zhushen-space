import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { useSettings, type TextGenPreset } from '../store/settingsStore';
import MvuBreakSettings from './MvuBreakSettings';
import { searchSettings } from './settingsCatalog';

// 服务端渲染时 Zustand 默认返回初始快照。这里按客户端行为读取刚刚修改的设置。
vi.mock('../store/settingsStore', async importOriginal => {
  const actual = await importOriginal<typeof import('../store/settingsStore')>();
  type Settings = ReturnType<typeof actual.useSettings.getState>;
  const read = (selector: (s: Settings) => unknown) => selector(actual.useSettings.getState());
  return { ...actual, useSettings: Object.assign(read, actual.useSettings) };
});

const initial = useSettings.getState();
const render = (disabled = false) => renderToStaticMarkup(createElement(MvuBreakSettings, { disabled }));
const preset = (id: string, name: string, builtin = false): TextGenPreset =>
  ({ id, name, builtin, entries: [], regexScripts: [] });

afterEach(() => {
  useSettings.setState(initial, true);
  localStorage.clear();
});

it('可搜索破甲、破限和随机头部，内置方案展示 Gemini 开关', () => {
  for (const query of ['MVU 破甲', '破限方案', '随机头部', 'mvu_update']) {
    expect(searchSettings(query)[0]).toMatchObject({ page: 'general', tab: 'schedule' });
  }
  expect(initial.mvuBreak.strategy).toBe('builtin');
  const html = render();
  for (const text of ['使用内置破限', '使用当前预设', '使用其他预设', '关闭', '重 Roll MVU',
    '随机头部', 'Gemini', '[mvu_plot]', '[mvu_update]']) expect(html).toContain(text);
  expect(html).toContain('aria-pressed="true">使用内置破限');
  expect(html).not.toMatch(/<fieldset[^>]+disabled/);
  expect(render(true)).toMatch(/<fieldset[^>]+disabled/);
});

it('跟随当前正文时优先使用个人副本，未载入预设时有说明', () => {
  initial.setMvuBreak({ strategy: 'current' });
  expect(render()).toContain('当前没有可用的正文预设');
  useSettings.setState({ activeTextPresetId: 'a', textPresets: [
    preset('a', '内置副本', true), preset('a', '个人副本'),
  ] });
  const html = render();
  expect(html).toContain('个人副本');
  expect(html).not.toContain('内置副本');
  expect(html).not.toContain('随机头部');
  expect(html).not.toContain('<select');
});

it('按 ID 选择其他预设，同号只显示一项，删除后提示重新选择', () => {
  initial.setMvuBreak({ strategy: 'other', presetId: 'b' });
  const a = preset('a', '当前');
  useSettings.setState({ activeTextPresetId: 'a', textPresets: [
    a, preset('b', '内置副本', true), preset('b', '个人副本'),
  ] });
  const html = render();
  expect(html).toContain('value="b" selected="">个人副本');
  expect(html).not.toContain('内置副本');
  expect(html).not.toContain('随机头部');
  expect(useSettings.getState().activeTextPresetId).toBe('a');
  useSettings.setState({ textPresets: [a] });
  expect(render()).toContain('原预设已不可用');
  initial.setMvuBreak({ presetId: '' });
  expect(render()).toContain('请先选择预设');
  useSettings.setState({ textPresets: [] });
  expect(render()).toContain('暂无可用预设');
});

it('关闭破限后隐藏专用设置，保留预设与随机头部选择', () => {
  initial.setMvuBreak({ strategy: 'other', presetId: 'b', randomHeader: true });
  initial.setMvuBreak({ strategy: 'off' });
  const html = render();
  expect(html).toContain('变量仍按 MVU 规则更新');
  expect(html).not.toContain('<select');
  expect(html).not.toContain('随机头部');
  expect(useSettings.getState().mvuBreak).toMatchObject({ presetId: 'b', randomHeader: true });
});
