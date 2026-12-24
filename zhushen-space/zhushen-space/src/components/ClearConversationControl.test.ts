import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ClearConversationControl from './ClearConversationControl';

describe('清空对话', () => {
  it('入口明确标识清空，确认框默认关闭，说明影响范围及恢复位置，取消排在首位', () => {
    const onConfirm = vi.fn();
    const html = renderToStaticMarkup(createElement(ClearConversationControl, {
      count: 183, recoveryHint: '从「读档」恢复对话。', onConfirm,
    }));
    expect(html).toContain('aria-label="清空对话"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toMatch(/<dialog[^>]*\bopen\b/);
    expect(html).toContain('183');
    expect(html).toContain('未显示的历史楼层');
    expect(html).toContain('从「读档」恢复对话。');
    expect(html).toMatch(/<dialog.*取消.*确认清空.*<\/dialog>/);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it.each([[0, false], [-1, false], [250, true]] as const)('楼层数 %i、禁用状态 %s 时不可清空', (count, disabled) => {
    const html = renderToStaticMarkup(createElement(ClearConversationControl, { count, disabled, onConfirm: vi.fn() }));
    expect(html).toMatch(/^<button[^>]*disabled/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>确认清空/);
  });
});
