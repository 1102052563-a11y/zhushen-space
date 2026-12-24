import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import ChoicesRegeneratePanel from './ChoicesRegeneratePanel';

const settings = { plotChoices: false, fanficMode: true, factCheck: true, miniTheater: false };

vi.mock('../store/settingsStore', () => ({
  useSettings: (select: (value: typeof settings) => unknown) => select(settings),
}));

function render(available = true, busy = false) {
  return renderToStaticMarkup(createElement(ChoicesRegeneratePanel, {
    available, busy, onClose: vi.fn(), onRun: vi.fn(),
  }));
}

it('重算弹窗只列出开启的项目并保留可访问的方向输入框', () => {
  const html = render();
  expect(html).toContain('同人 · 事实');
  expect(html).toContain('aria-label="方向提示词"');
  expect(html).not.toContain('disabled=""');
});

it('没有成稿、仍在生成或关闭全部功能时禁止发送', () => {
  expect(render(false)).toContain('暂无可重算的完整正文');
  expect(render(false)).toContain('disabled=""');
  expect(render(true, true)).toContain('disabled=""');
  settings.fanficMode = settings.factCheck = false;
  try {
    expect(render()).toContain('开启至少一项');
    expect(render()).toContain('disabled=""');
  } finally {
    settings.fanficMode = settings.factCheck = true;
  }
});
