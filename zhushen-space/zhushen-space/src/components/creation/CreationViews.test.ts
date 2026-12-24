import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { createDraft, creationBudget, resolveCreation } from '../../systems/characterCreation';
import AttributePanel from './AttributePanel';
import CreationSummary from './CreationSummary';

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
  for (const text of ['林溪', '群星之城', '保密', '异乡人', '望远镜', '向导', '40 点未分配']) {
    expect(html).toContain(text);
  }
});
