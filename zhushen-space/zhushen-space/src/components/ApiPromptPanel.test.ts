import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import ApiPromptPanel from './ApiPromptPanel';
import type { NarrativeTiming } from '../systems/narrativeTiming';
import type { ApiUsage } from '../systems/apiDebugLog';

const fixture = vi.hoisted(() => ({ timing: undefined as NarrativeTiming | undefined, usage: undefined as ApiUsage | undefined }));

vi.mock('../systems/apiDebugLog', () => ({
  DEBUG_LOG_MIB: 16,
  useApiDebugLog: (select: (state: unknown) => unknown) => select({
    capturing: true,
    calls: [{
      id: 1, label: '📖 正文', ts: 0, pending: !fixture.timing, ok: !fixture.timing?.aborted,
      timing: fixture.timing, usage: fixture.usage, messages: [{ role: 'user', content: '实发内容' }],
      parts: [
        { role: 'info', label: '正文输入统计', content: '均衡\n预计节省 3000 tokens' },
        { role: 'info', label: '📊 概览', content: '其他调试信息' },
        { role: 'system', label: '系统提示词', content: '完整系统提示词' },
      ],
    }],
  }),
}));

function renderPanel(timing?: NarrativeTiming, usage?: ApiUsage) {
  fixture.timing = timing;
  fixture.usage = usage;
  return renderToStaticMarkup(createElement(ApiPromptPanel, { onClose: vi.fn() })).replace(/<[^>]+>/g, '');
}

it('调试台默认展开正文输入统计，其他分段保持折叠', () => {
  const html = renderPanel();
  expect(html).toContain('正文输入统计');
  expect(html).toContain('仅供调试');
  expect(html).toContain('均衡\n预计节省 3000 tokens');
  expect(html).not.toContain('其他调试信息');
  expect(html).not.toContain('完整系统提示词');
  expect(html).not.toContain('正文耗时');
});

it('分别显示发起生成和首次请求后的正文首字时间，只展示推理信号的时间', () => {
  const timing = {
    prepareMs: 800, firstByteMs: 0, reasoningMs: 250, reasoningEndMs: 2300, visibleMs: 2400, totalMs: 5300,
    attempts: 2, aborted: false, reasoning: '不可展示的推理原文',
  };
  const text = renderPanel(timing);
  expect(text).toContain('请求 2 次');
  expect(text).toContain('发出请求 800 ms');
  expect(text).toContain('正文首字 3.20 秒');
  expect(text).toContain('总计 5.30 秒');
  expect(text).toContain('首包 0 ms');
  expect(text).toContain('首次推理信号 250 ms');
  expect(text).toContain('推理结束信号 2.30 秒');
  expect(text).toContain('正文首字 2.40 秒');
  expect(text).not.toContain(timing.reasoning);
});

it('未观察到推理信号时不将正文首字当作推理结束', () => {
  const text = renderPanel({ prepareMs: 50, firstByteMs: 60, visibleMs: 80, totalMs: 340, attempts: 1, aborted: false });
  expect(text).toContain('正文首字 80 ms');
  expect(text).toContain('推理结束信号 —');
});

it('中止时区分未观察到的事件与零毫秒', () => {
  const text = renderPanel({ prepareMs: 0, totalMs: 340, attempts: 1, aborted: true });
  expect(text).toContain('已中止');
  expect(text).toContain('发出请求 0 ms');
  expect(text).toContain('首包 —');
  expect(text).toContain('首次推理信号 —');
  expect(text).toContain('推理结束信号 —');
  expect(text).toContain('正文首字 —');
  expect(text).not.toContain('NaN');
});

it('按次显示上游用量与明细，区分零值和缺失值，不推算推理或缓存', () => {
  const text = renderPanel(undefined, { prompt: 100, completion: 50, total: 170, cached: 75, reasoning: 20 });
  expect(text).toContain('输入 100 · 输出 50 · 合计 170 · 缓存读取 75 · 推理 20');
  const partial = renderPanel(undefined, { prompt: 42, cached: 0 });
  expect(partial).toContain('输入 42 · 输出 — · 合计 — · 缓存读取 0 · 推理 —');
  expect(renderPanel({ prepareMs: 0, totalMs: 20, attempts: 1, aborted: false })).toContain('接口未报告用量');
});
