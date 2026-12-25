import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import MvuCode from './MvuCode';

const code = '<UpdateVariable>\n  <Analysis>新人物登场。</Analysis>\n  <JSONPatch>' +
  JSON.stringify([{ op: 'insert', path: '/新增NPC/-', value: { 姓名: '柜台小姐', 基础属性: { 智力: '看不清' } } }]) +
  '</JSONPatch>\n</UpdateVariable>';

it('失败楼层提供逐条定位和人工修改入口，并标明本批未写入', () => {
  const html = renderToStaticMarkup(createElement(MvuCode, {
    id: 3, latest: true, story: '柜台小姐迎上前来。',
    result: {
      code, pending: 'MVU 人物更新失败：新增NPC 第1人（柜台小姐），智力须为有效数字',
      issues: [{ code: 'MVU-400', module: 'NPC', reason: '新增NPC 第1人（柜台小姐），智力须为有效数字', level: '拦截', indices: [0] }],
    },
    canUndo: true, onReRoll: vi.fn(), onRepairMvu: vi.fn(), onApplyEditedMvu: vi.fn(),
  }));
  expect(html).toContain('本批未写入');
  expect(html).toContain('定位并修改');
  expect(html).toMatch(/人工修改代码|定位错误并人工修改/);
  expect(html).toContain('修复并重新应用 MVU');
  expect(html).toContain('已拦截');
});

it('自动放行后的跳过记录不显示成拦截，仍可打开人工修改', () => {
  const html = renderToStaticMarkup(createElement(MvuCode, {
    id: 3, latest: true, story: '柜台小姐迎上前来。',
    result: {
      code, issues: [{ code: 'MVU-420', module: '人物子项', reason: '新增NPC 第1人（柜台小姐） · 跳过基础属性/智力', level: '跳过', indices: [0] }],
    },
    canUndo: true, onReRoll: vi.fn(), onApplyEditedMvu: vi.fn(),
  }));
  expect(html).toContain('其余更新已应用');
  expect(html).toContain('已跳过');
  expect(html).not.toContain('已拦截');
  expect(html).toContain('定位并修改');
});
