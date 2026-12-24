import { afterEach, describe, expect, it, vi } from 'vitest';
import { PARADISES } from './characterCreation';
import { CUSTOM_THEME, PARADISE_THEMES, paradiseForName, paradiseStyle, selectedParadise } from './paradiseThemes';
import { UI_THEMES, applyUiTheme, themeLabel } from './uiThemes';

const realms = [
  ['轮回乐园', 'reincarnation'], ['死亡乐园', 'death'], ['圣域乐园', 'sanctuary'],
  ['天启乐园', 'apocalypse'], ['圣光乐园', 'light'], ['曙光乐园', 'dawn'], ['守望乐园', 'watch'],
] as const;

describe('乐园主题与创角、外观设置的对应关系', () => {
  it('每座内置乐园都有独立的插画、配色和题记，通用主题不抢占乐园键', () => {
    const names = realms.map(([name]) => name);
    expect(PARADISES.filter(n => n !== '自定义')).toEqual(names);
    expect(PARADISE_THEMES.map(t => t.label)).toEqual(names);
    for (const field of ['id', 'key', 'art', 'motif', 'inscription', 'foil'] as const) {
      const values = PARADISE_THEMES.map(t => t[field].trim());
      expect(values).not.toContain('');
      expect(new Set(values).size, field).toBe(names.length);
    }
    expect(new Set(PARADISE_THEMES.map(t => t.vars.god)).size).toBe(names.length);
    for (const { key, label } of UI_THEMES) {
      expect(selectedParadise(key, '天启乐园')).toBeUndefined();
      expect(themeLabel(key)).toBe(label);
    }
  });

  it.each(realms)('%s 的全称、简称、跟随和固定模式都选对主题', (name, id) => {
    const t = paradiseForName(name);
    expect(t.id).toBe(id);
    expect(t.key).toBe('paradise-' + id);
    expect(t.art).toContain('/' + id + '.webp');
    expect(t.light).toBe(id === 'light');
    expect(paradiseForName(' ' + name.slice(0, -2) + ' ')).toBe(t);
    expect(selectedParadise('paradise', name)).toBe(t);
    expect(selectedParadise(t.key)).toBe(t);
    expect(selectedParadise(t.key, '自定义乐园')).toBe(t);
    expect(themeLabel(t.key)).toBe(name);
  });

  it('未创角时保留默认色，有自定义名称时使用独立主题', () => {
    expect(themeLabel('paradise')).toBe('跟随所属乐园');
    expect(selectedParadise('paradise')).toBeUndefined();
    expect(selectedParadise('paradise', '  ')).toBeUndefined();
    expect(selectedParadise('paradise', '天启乐园分部')).toBe(CUSTOM_THEME);
    expect(selectedParadise('paradise', '自定义')).toBe(CUSTOM_THEME);
    expect(themeLabel('unknown')).toBe(UI_THEMES[0].label);
  });
});

// sRGB 相对亮度。这里核对面板上的实色文字和控件，画面暗部的装饰箔色另行处理。
function luminance(rgb: string) {
  const [r, g, b] = rgb.split(' ').map(x => Number(x) / 255)
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

it.each([...PARADISE_THEMES, CUSTOM_THEME])('$label 的正文、辅助文字和控件在各层面板上清晰可辨', t => {
  const style = paradiseStyle(t);
  expect(Object.keys(t.vars).sort()).toEqual(Object.keys(UI_THEMES[0].vars).sort());
  for (const [key, value] of Object.entries(t.vars)) {
    expect(value).toMatch(/^\d+ \d+ \d+$/);
    expect(value.split(' ').every(c => Number(c) <= 255)).toBe(true);
    expect(style).toHaveProperty('--c-' + key, value);
  }
  for (const surface of ['void', 'panel', 'panel2'] as const) {
    const bg = luminance(t.vars[surface]);
    for (const key of ['ink', 'ink-dim', 'dim', 'god', 'gold', 'blood', 'san'] as const) {
      const fg = luminance(t.vars[key]);
      const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      expect(fg < bg, key + '/' + surface).toBe(t.light);
      expect(ratio, key + '/' + surface).toBeGreaterThanOrEqual(key === 'blood' || key === 'san' ? 3 : 4.5);
    }
  }
});

afterEach(() => vi.unstubAllGlobals());

it('换档、固定、切到自定义及退出乐园主题时不会残留旧色、插图或亮色标记', () => {
  const attrs = new Map<string, string>();
  const styles = new Map<string, string>();
  const root = {
    setAttribute: attrs.set.bind(attrs), removeAttribute: attrs.delete.bind(attrs),
    style: { setProperty: styles.set.bind(styles), removeProperty: styles.delete.bind(styles) },
  };
  vi.stubGlobal('document', { documentElement: root });

  applyUiTheme('paradise', '圣光乐园');
  expect(attrs.get('data-ui-theme')).toBe('paradise');
  expect(attrs.get('data-paradise')).toBe('light');
  expect(attrs.get('data-ui-light')).toBe('1');
  expect(styles.get('--realm-art')).toContain('light.webp');

  applyUiTheme('paradise', '轮回乐园');
  expect(attrs.get('data-paradise')).toBe('reincarnation');
  expect(attrs.get('data-ui-light')).toBe('0');
  expect(styles.get('--realm-art')).toContain('reincarnation.webp');

  applyUiTheme('paradise-death', '轮回乐园');
  expect(attrs.get('data-ui-theme')).toBe('paradise-death');
  expect(attrs.get('data-paradise')).toBe('death');
  expect(Object.fromEntries(styles)).toEqual(paradiseStyle(paradiseForName('死亡乐园')));

  applyUiTheme('paradise', '新世界');
  expect(attrs.get('data-paradise')).toBe('custom');
  expect(styles.get('--realm-art')).toBe('none');

  for (const key of ['default', 'unknown', 'paradise']) {
    applyUiTheme('paradise-light');
    applyUiTheme(key);
    expect(attrs.has('data-paradise')).toBe(false);
    expect(attrs.get('data-ui-theme')).toBe(key === 'paradise' ? key : 'default');
    expect(attrs.get('data-ui-light')).toBe('0');
    expect(attrs.get('data-ink')).toBe('0');
    expect([...styles.keys()].some(k => k.startsWith('--realm-'))).toBe(false);
    for (const [k, v] of Object.entries(UI_THEMES[0].vars)) expect(styles.get('--c-' + k)).toBe(v);
  }
});
