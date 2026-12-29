import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { createDraft, creationBudget, resolveCreation } from '../../systems/characterCreation';
import * as variables from '../../store/variableMode';
import AttributePanel from './AttributePanel';
import CreationSummary, { CreationModeSelector } from './CreationSummary';

it('超额时界面保留减点入口，锁住增加和空属性的减号', () => {
  const draft = createDraft();
  draft.difficulty = '绝望';
  Object.assign(draft.attrs, { str: 8, con: 10, int: 7 });
  const html = renderToStaticMarkup(createElement(AttributePanel, {
    draft, onDifficulty: vi.fn(), onAttribute: vi.fn(),
  }));
  expect(html).toContain('超出 5 点');
  const button = (title: string) => html.match(/<button[^>]*>/g)?.find(b => b.includes('title="' + title + '"'));
  expect(button('减少力量')).toBeDefined();
  expect(button('减少力量')).not.toContain('disabled=""');
  expect(button('减少敏捷')).toContain('disabled=""');
  expect(button('增加力量')).toContain('disabled=""');
  expect(html.match(/inputMode="numeric"/gi)).toHaveLength(6);
});

it('确认页显示解析后的自定义名称、未分配点数、物品与随行人物', () => {
  const draft = {
    ...createDraft(), name: ' 林溪 ', paradise: '自定义', paradiseCustom: '群星之城',
    gender: '其他', genderCustom: '保密', race: '自定义', raceCustom: '异乡人',
    startItems: [{ name: '望远镜' }], companions: [{ name: '向导' }],
  };
  const data = resolveCreation(draft);
  const html = renderToStaticMarkup(createElement(CreationSummary, { data, used: creationBudget(draft).used }));
  for (const text of ['林溪', '群星之城', '保密', '异乡人', '望远镜', '向导', '40 点未分配', '本局变量模式', '按演化调度']) {
    expect(html).toContain(text);
  }
});

it('仅单机 MVU 在未指定天赋时提示入园分配，已有名称照常显示', () => {
  const draft = createDraft();
  const render = (talentName: string) => renderToStaticMarkup(createElement(CreationSummary, {
    data: resolveCreation({ ...draft, talentName }), used: 0,
  }));
  expect(render('')).not.toContain('入园时由乐园分配');
  const mode = vi.spyOn(variables, 'useNextGameVariableMode').mockReturnValue({ mode: 'mvu', setMode: vi.fn() });
  try {
    expect(render('')).toContain('入园时由乐园分配');
    expect(render('回声')).toContain('「回声」');
    expect(render('回声')).not.toContain('入园时由乐园分配');
  } finally { mode.mockRestore(); }
});

it('创角可预览两种 MVU 请求方式，提交中和联机时不能切换，预览本身不切换选择', () => {
  const setMode = vi.fn();
  const html = (changes: { busy?: boolean; single?: boolean; separate?: boolean } = {}) => renderToStaticMarkup(
    createElement(CreationModeSelector, { mode: 'mvu', busy: false, single: true, separate: true, setMode, ...changes }));
  expect(html()).toContain('单独请求一次变量更新');
  expect(html().match(/aria-pressed="true"/g)).toHaveLength(1);
  expect(html()).toMatch(/aria-pressed="true"[^>]*>MVU 同步更新/);
  expect(html({ busy: true }).match(/disabled=""/g)).toHaveLength(2);
  expect(html({ separate: false })).toContain('同一次请求生成正文和变量');
  expect(html({ single: false })).toContain('联机时使用常规演化');
  expect(html({ single: false }).match(/disabled=""/g)).toHaveLength(2);
  expect(setMode).not.toHaveBeenCalled();
});
