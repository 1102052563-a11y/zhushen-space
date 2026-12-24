import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { PowerMeter, PowerStyles, STYLE_NAMES, type PowerMeterProps } from './PowerMeter';

function render(props: Partial<PowerMeterProps> = {}) {
  return renderToStaticMarkup(createElement(PowerMeter, {
    styleId: 3, kind: 'resource', label: '测试项', value: 18, max: 120, ...props,
  }));
}

it('按绝对值定位阈值，低量和激活可同时显示', () => {
  const html = render({ mark: 36, active: true, color: '#1Ab39c' });
  expect(html).toContain('--pwm-level:15%');
  expect(html).toContain('--pwm-input:#1Ab39c');
  expect(html).toContain('left:30%');
  expect(html).toContain('aria-valuetext="18 / 120，阈值 36，已激活，余量低"');
  expect(html).toContain('data-low="true"');
  expect(html).toContain('data-active="true"');
});

it('紧凑模式隐藏标题与数字，保留辅助读数及端点标记', () => {
  const html = render({ compact: true, value: 0, mark: 0 });
  expect(html).not.toContain('pwm-caption');
  expect(html).not.toContain('pwm-tip');
  expect(html).toContain('aria-label="测试项"');
  expect(html).toContain('left:0%');
  expect(render({ mark: 120 })).toContain('left:100%');
  expect(render({ mark: 121 })).not.toContain('pwm-mark');
});

it('容量异常、越界读数与非法外观安全回退', () => {
  const html = render({ value: NaN, max: Infinity, mark: 1, styleId: 1.5, color: 'red;opacity:0' });
  expect(html).toContain('data-skin="0"');
  expect(html).toContain('--pwm-level:0%');
  expect(html).not.toMatch(/NaN|Infinity|opacity|pwm-mark|data-low/);
  expect(render({ value: 230 })).toContain('--pwm-level:100%');
  expect(render({ value: 24 })).toContain('data-low="true"');
  expect(render({ value: 24.01 })).not.toContain('data-low');
});

it('十种外观分别预览两种颜色，选中项唯一，渲染不修改设置', () => {
  const onChange = vi.fn();
  const html = renderToStaticMarkup(createElement(PowerStyles, { value: 9, onChange }));
  expect(new Set(STYLE_NAMES).size).toBe(10);
  expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  expect(html).toContain('aria-pressed="true" aria-label="' + STYLE_NAMES[9] + '"');
  expect(html.match(/data-kind="hp"/g)).toHaveLength(10);
  expect(html.match(/data-kind="ep"/g)).toHaveLength(10);
  for (let id = 0; id < STYLE_NAMES.length; id++) {
    expect(html.split('data-skin="' + id + '"')).toHaveLength(3);
  }
  expect(onChange).not.toHaveBeenCalled();
});
