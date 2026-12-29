import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import VariableModeSettings from './VariableModeSettings';
import VariableOptions from './VariableOptions';

const state = vi.hoisted(() => ({
  current: { mode: 'mvu', setMode: vi.fn() },
  next: { mode: 'standard', setMode: vi.fn() },
  single: true,
}));
vi.mock('../store/variableMode', () => ({
  supportsVariableMode: () => state.single,
  useVariableMode: () => state.current,
  useNextGameVariableMode: () => state.next,
}));

function initial(forNewGame = false, busy = false) {
  const html = renderToStaticMarkup(createElement(VariableModeSettings, {
    forNewGame, busy, children: createElement('div', null, 'MVU 配置区'),
    sharedOptions: options => createElement(VariableOptions, options),
  }));
  expect(html).toContain('aria-expanded="false"');
  expect(html).toContain('变量生成与纠错');
  expect(html).not.toMatch(/MVU 配置区|MVU 更新范围|MVU 代码|指定的 MVU 接口|独立更新的 MVU/);
  expect(state.current.setMode).not.toHaveBeenCalled();
  expect(state.next.setMode).not.toHaveBeenCalled();
  return html;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.current.mode = 'mvu';
  state.next.mode = 'standard';
  state.single = true;
});

it('存档与新游戏分别显示原有选择，首次打开都收起 MVU 专属设置', () => {
  expect(initial()).toMatch(/aria-pressed="true" aria-expanded="false"[^>]*>MVU 同步更新/);
  expect(initial(true)).toMatch(/aria-pressed="true"[^>]*>常规演化/);
  state.next.mode = 'mvu';
  state.current.mode = 'standard';
  expect(initial(true)).toMatch(/aria-pressed="true" aria-expanded="false"[^>]*>MVU 同步更新/);
  expect(initial()).toMatch(/aria-pressed="true"[^>]*>常规演化/);
});

it('忙碌和联机时保留原选择与操作限制', () => {
  expect(initial(false, true)).toMatch(/aria-pressed="true" aria-expanded="false" disabled=""[^>]*>MVU 同步更新/);
  state.single = false;
  expect(initial()).toMatch(/aria-pressed="true" disabled=""[^>]*>常规演化/);
  expect(initial()).toContain('联机时使用常规演化');
});
