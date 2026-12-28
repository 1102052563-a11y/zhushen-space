import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ChatMessage } from '../systems/chatMessage';
import MessageEditor, { createEditDraft } from './MessageEditor';

function render(msg: ChatMessage, current?: boolean) {
  const draft = createEditDraft(msg.id);
  return renderToStaticMarkup(createElement(MessageEditor, {
    msg, current, draft, onSaveEdit: vi.fn(async () => undefined), onCancelEdit: vi.fn(),
  }));
}

const action: ChatMessage = { id: 127, role: 'user', content: '查看地图' };

it('编辑历史只说明对旧记录与回退点的影响，不建议重写最新回合', () => {
  for (const role of ['user', 'assistant'] as const) {
    const html = render({ ...action, role, raw: '原始文本' }, false);
    expect(html).toContain('建议先存档');
    expect(html).toContain('当前回退点失效');
    expect(html).toContain('替代原始文本');
    expect(html).not.toContain('重新生成正文');
    const id = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain('<p id="' + id + '"');
  }
});

it('编辑最新行动提示已保存的检定与再次请求的费用，裸行动不误报', () => {
  const checked = render({ ...action, diceBlock: '力量检定' }, true);
  expect(checked).toContain('「重新生成正文」');
  expect(checked).toContain('可能再次计费');
  expect(checked).toContain('清除本楼的检定记录');
  expect(render({ ...action, diceBlock: '' }, true)).toContain('清除原来的免检记录');
  expect(render(action, true)).not.toContain('清除');
});

it('末页没有显示最近行动时，不猜测历史楼层或承诺可以重发', () => {
  const html = render(action);
  expect(html).toContain('只针对最新回合');
  expect(html).not.toMatch(/这是历史记录|可用「重新生成正文」/);
});

it('修改正文前说明会移除的选项数量，未挂选项时不警告', () => {
  const story: ChatMessage = { id: 130, role: 'assistant', content: '故事' };
  expect(render({ ...story, dndChoices: ['甲', '乙'] }, true)).toContain('2 个行动选项');
  expect(render(story, true)).not.toContain('行动选项');
});
