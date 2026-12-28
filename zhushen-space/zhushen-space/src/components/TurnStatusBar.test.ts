import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import TurnStatusBar from './TurnStatusBar';
import { EvolutionUsage } from './EvolutionUsage';
import type { EvolutionKey } from '../systems/evolutionSchedule';
import { createConversationPreview } from '../systems/conversationPreview';
import { previewPage } from './PreviewText';
import { FailedSaveNotice, GameNotice, InterruptedTurnNotice } from './TurnNotices';

type Status = ComponentProps<typeof TurnStatusBar>;

function renderStatus(props: Partial<Status> = {}) {
  return renderToStaticMarkup(createElement(TurnStatusBar, {
    turn: 12, expanded: false, toggle: vi.fn(), running: {}, logs: {},
    preview: createConversationPreview(), DebugPanel: () => 'API 调试台',
    ...props,
  }));
}

describe('对话状态命令栏', () => {
  it('已开始新一轮时隐藏上一轮的完成日志，杂项失败和物品进度可以同时显示', () => {
    const html = renderStatus({
      running: { item: true, npc: true },
      logs: { misc: '⚠ 杂项更新失败', item: '上一批物品', npc: '上批 NPC', team: '队伍已更新' },
    });
    expect(html).toContain('NPC 演化处理中');
    expect(html).toContain('物品管理处理中');
    expect(html).toContain('⚠ 杂项更新失败');
    expect(html).toContain('队伍已更新');
    expect(html).not.toContain('上一批物品');
    expect(html).not.toContain('上批 NPC');
    expect(html).not.toContain('不应提前显示的记忆');
  });

  it('历史洞察只提示仍可重算的阶段，保留实际请求次数', () => {
    const render = (...blocked: string[]) => renderToStaticMarkup(createElement(EvolutionUsage, { data: {
      used: 4, limit: 4, calls: { item: 1 }, lastAppliedTurn: {}, skipped: [], blocked: blocked as EvolutionKey[],
    } }));
    expect(render('legacy')).not.toContain('有请求未执行');
    const mixed = render('legacy', 'item', 'legacy');
    expect(mixed).toContain('4 / 4 次');
    expect(mixed).toContain('物品有请求未执行');
    expect(mixed).not.toContain('、物品');
  });

  it('只显示当前预览，查看原文时保留标签的字面内容', () => {
    const preview = createConversationPreview();
    const memory = vi.fn(() => '旧记忆');
    preview.setNarrativePreview([{ role: 'user', content: '输入' }], memory);
    preview.setRawResponse('<正文>确认</正文>');
    preview.select('raw');
    const html = renderStatus({ preview });
    expect(memory).not.toHaveBeenCalled();
    expect(html.match(/<pre /g)).toHaveLength(1);
    expect(html).toContain('&lt;正文&gt;确认');
    expect(html).toContain('隐藏返回');
    expect(html).toContain('查看注入记忆');
    expect(html).not.toContain('隐藏输入');
    expect(html).not.toContain('本回合实际注入');
  });

  it('清空后同时关闭调试台，移除注入记忆和失效按钮', () => {
    const preview = createConversationPreview();
    const memory = vi.fn(() => '旧记忆');
    preview.setNarrativePreview([{ role: 'user', content: '输入' }], memory);
    expect(renderStatus({ preview })).not.toContain('旧记忆');
    expect(memory).not.toHaveBeenCalled();
    preview.select('memory');
    preview.openDebug();
    const opened = renderStatus({ preview });
    expect(opened).toContain('旧记忆');
    expect(opened).toContain('API 调试台');
    expect(memory).toHaveBeenCalledTimes(1);
    preview.resetConversationPreview();
    const html = renderStatus({ preview });
    expect(html).not.toContain('开发者');
    expect(html).not.toContain('API 调试台');
    expect(html).not.toContain('查看输入');
    expect(html).not.toContain('旧记忆');
    expect(html).not.toContain('<pre ');
  });
});

describe('长文本预览', () => {
  it('只挂载第一页，跨页的代理对与换行完整保留', () => {
    const preview = createConversationPreview();
    const text = '甲'.repeat(16383) + '🌕' + '乙'.repeat(16382) + '\r\n末行';
    preview.setWorldPrompt(text);
    preview.select('prompt');
    const html = renderStatus({ preview });
    expect(html).toContain('下一页');
    expect(html).toContain('显示全文');
    expect(html).not.toContain('末行');
    const pages = [0, 1, 2].map(i => previewPage(text, i));
    expect(pages[1].startsWith('🌕')).toBe(true);
    expect(pages[2]).toBe('\r\n末行');
    expect(pages.join('')).toBe(text);
  });
});

describe('回合恢复提示', () => {
  function render(turn: number, phase: 'generation' | 'settlement', undo?: () => void) {
    return renderToStaticMarkup(createElement(InterruptedTurnNotice, {
      record: { turn, inputId: 1, phase }, keep: vi.fn(), retryOpening: vi.fn(), undo,
    }));
  }

  it('只有开局生成中断又没有回退点时展示重试开局', () => {
    expect(render(1, 'generation')).toContain('重试开局');
    expect(render(1, 'generation', vi.fn())).not.toContain('重试开局');
    expect(render(1, 'settlement')).not.toContain('重试开局');
    expect(render(2, 'generation')).not.toContain('重试开局');
  });

  it('中断结算显示正确的回合与恢复操作', () => {
    const html = render(13, 'settlement', vi.fn());
    expect(html).toContain('第 13 回合结算中断');
    expect(html).toContain('撤销本次行动');
    expect(html).toContain('保留现状并继续');
  });
  it('生成中断时可以按原行动重试，结算阶段不重复请求', () => {
    const view = (phase: 'generation' | 'settlement') => renderToStaticMarkup(createElement(InterruptedTurnNotice, {
      record: { turn: 11, inputId: 21, phase }, keep: vi.fn(), retryOpening: vi.fn(), undo: vi.fn(), retry: vi.fn(),
    }));
    expect(view('generation')).toContain('用原行动重试正文');
    expect(view('settlement')).not.toContain('用原行动重试正文');
  });

  it('存档失败和恢复横幅不混用操作', () => {
    const failed = renderToStaticMarkup(createElement(FailedSaveNotice, { turn: 4, retry: vi.fn(), discard: vi.fn() }));
    expect(failed).toContain('第 4 回合自动存档未完成');
    expect(failed).toContain('重试存档');
    expect(failed).toContain('本回合跳过');
    const restored = renderToStaticMarkup(createElement(GameNotice, { text: '已恢复', dismiss: vi.fn() }));
    expect(restored).not.toContain('看路线图');
    expect(restored).not.toContain('重试存档');
  });
});
