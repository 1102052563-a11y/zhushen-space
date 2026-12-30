import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { emptyStudio } from '../systems/advisorDraft';
import AdvisorHelp from './AdvisorHelp';
import { Direction, StoryPlan } from './AdvisorStory';
import { AdvisorModes } from './AdvisorStudio';

vi.mock('../systems/advisorPlan', async () => {
  const { DEFAULT_TEMPLATE, emptyStudio } = await import('../systems/advisorDraft');
  return { DEFAULT_TEMPLATE, useStudio: () => emptyStudio };
});

it('保留五个参谋入口，只选中当前页面', () => {
  const html = render(createElement(AdvisorModes, { mode: 'outline', disabled: false, select: vi.fn() }));
  expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  expect(html.match(/<button/g)).toHaveLength(5);
  expect(html).toMatch(/参谋问答.*剧情引导.*剧情大纲.*剧情序列.*平行推演/);
});

const help = [
  ['chat', '确认应用'], ['guide', '暂停引导'], ['outline', '回退最近一次自动修订'],
  ['sequence', '重排后续'], ['simulate', '清空推演'],
] as const;
it.each(help)('%s 的说明默认收起，展开后说明操作、影响、费用和调整方式', (mode, keyword) => {
  const props = { mode, toggle: vi.fn() };
  const closed = render(createElement(AdvisorHelp, { ...props, open: false }));
  expect(closed).toContain('aria-expanded="false"');
  expect(closed).not.toContain('接口费用');
  const open = render(createElement(AdvisorHelp, { ...props, open: true }));
  expect(open).toContain('aria-expanded="true"');
  expect(open).toMatch(/怎么用.*对正文.*接口费用.*如何调整/);
  expect(open).toContain(keyword);
});

it('示例仅供填入，查看各页不调用模型。关闭动态调整后清楚显示为手动推进', () => {
  const props = { draft: '', studio: emptyStudio, setDraft: vi.fn(), commit: vi.fn(), confirm: vi.fn(), generate: vi.fn() };
  expect(render(createElement(Direction, props))).toContain('填入示例');
  const outline = render(createElement(StoryPlan, { ...props, mode: 'outline' }));
  expect(outline).toContain('填入示例');
  expect(outline).toContain('额外调用一次');
  const sequence = render(createElement(StoryPlan, { ...props, mode: 'sequence', studio: { ...emptyStudio, dynamic: false } }));
  expect(sequence).toContain('三幕示例');
  expect(sequence).toContain('手动推进');
  expect(props.generate).not.toHaveBeenCalled();
  expect(props.commit).not.toHaveBeenCalled();
});
