import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { manualPhases } from '../systems/manualEvolution';
import ManualEvolutionPanel from './ManualEvolutionPanel';

function render(overrides: Partial<ComponentProps<typeof ManualEvolutionPanel>> = {}) {
  return renderToStaticMarkup(createElement(ManualEvolutionPanel, {
    rows: [], progress: {}, busy: {}, blocked: false, failed: {}, choicesRunning: false,
    onClose: vi.fn(), onHistory: vi.fn(), onAll: vi.fn(), onMemory: vi.fn(),
    onImages: vi.fn(), onChoices: vi.fn(), confirm: vi.fn(), onBatch: vi.fn(),
    ...overrides,
  }));
}

it('正文阶段只显示一次楼层入口，保留全部变量、记录、记忆、生图和选项', () => {
  const html = render();
  expect(html.match(/按楼层 ›/g)).toHaveLength(manualPhases.length);
  for (const phase of manualPhases) expect(html).toContain(phase.label);
  for (const label of ['变量记录', '全部变量', '记忆整理', '生图（肖像 + 装备）', '选项 / 同人 / 事实 / 小剧场']) {
    expect(html).toContain(label);
  }
});

function disabledLabels(html: string) {
  const labels = ['全部变量', ...manualPhases.map(p => p.label), '记忆整理', '生图（肖像 + 装备）', '选项 / 同人 / 事实 / 小剧场'];
  const buttons = html.match(/<button\b[^>]* disabled=""[^>]*>[\s\S]*?<\/button>/g) ?? [];
  return buttons.map(button => labels.find(label => button.includes(label)));
}

it('同时显示独立批量进度，禁用冲突的全部变量重算和正在执行的任务', () => {
  const html = render({
    progress: { item: { cur: 2, total: 7 }, npc: { cur: 3, total: 6 } },
    busy: { image: true }, failed: { item: true, image: true, misc: true }, choicesRunning: true,
  });
  expect(html).toContain('批量 2/7');
  expect(html).toContain('批量 3/6');
  expect(disabledLabels(html)).toEqual(['全部变量', '物品 / 背包', 'NPC', '生图（肖像 + 装备）', '选项 / 同人 / 事实 / 小剧场']);
  expect(html.match(/正在重 ROLL/g)).toHaveLength(2);
  expect(html.match(/更新失败/g)).toHaveLength(1);
});

it('有未完成的回合时禁用全部变量和每个变量阶段，保留非变量入口', () => {
  const html = render({ blocked: true });
  expect(html).toContain('请先完成当前回合');
  expect(disabledLabels(html)).toEqual(['全部变量', ...manualPhases.map(p => p.label)]);
  expect(disabledLabels(render())).toEqual([]);
});
