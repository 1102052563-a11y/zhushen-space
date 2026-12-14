import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ConversationStatus from './ConversationStatus';

vi.mock('../platform/storageLifecycle', () => ({ reloadGame: vi.fn() }));

const render = (loading: boolean, failure = '', canRetry = false) => renderToStaticMarkup(
  createElement(ConversationStatus, { loading, failure, onBack: vi.fn(), onRetry: canRetry ? vi.fn() : undefined }),
);

describe('对话读取状态', () => {
  it('正常状态不盖住对话，切换期间提示正在核对', () => {
    expect(render(false)).toBe('');
    expect(render(true)).toContain('正在核对完整对话');
  });
  it('浏览器首次读取失败覆盖等待提示，允许取消或重新载入', () => {
    const html = render(true, '浏览器读取失败');
    expect(html).toContain('role="alert"');
    expect(html).toContain('浏览器读取失败');
    expect(html).toContain('重新载入游戏');
    expect(html).toContain('返回');
    expect(html).not.toContain('正在核对');
    expect(html).not.toContain('重试读取');
  });
  it('分页切换失败时可重试原对话，错误信息按文本显示', () => {
    const html = render(false, '<读取失败>', true);
    expect(html).toContain('重试读取');
    expect(html).toContain('&lt;读取失败&gt;');
  });
});
