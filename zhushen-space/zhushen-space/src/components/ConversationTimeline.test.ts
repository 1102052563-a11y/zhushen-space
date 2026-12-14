import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import ConversationTimeline from './ConversationTimeline';
import type { ChatMessage } from '../systems/chatMessage';

// 这里只检查首屏文案，服务端渲染没有可测量的视口。
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const rows: ChatMessage[] = Array.from({ length: 96 }, (_, i) => ({
  id: 9905 + i, role: 'assistant', content: '测试正文',
}));
const props = {
  limit: 3, editing: null, navigation: null, renderRow: (msg: ChatMessage) => msg.content,
  onExpand: vi.fn(), children: null,
};

it('正在发送时显示整局楼层号并明确本页范围，避免把最近 97 楼标成全部历史', () => {
  const page = { start: 9904, total: 10000, rows, version: 'a' };
  const messages: ChatMessage[] = [...rows, { id: 10001, role: 'user', content: '行动' }];
  const html = renderToStaticMarkup(createElement(ConversationTimeline, { ...props, page, messages }));
  expect(html).toContain('/ 10001 楼');
  expect(html).toContain('查看最近 97 楼');
  expect(html).not.toContain('搜索正文或跳到楼层');
  expect(html).not.toContain('查看历史');
});

it('已完整载入的短对话保留全局搜索', () => {
  const html = renderToStaticMarkup(createElement(ConversationTimeline, { ...props, messages: rows }));
  expect(html).toContain('搜索正文或跳到楼层');
  expect(html).toContain('查看历史');
  expect(html).not.toContain('本回合写入完成');
});
