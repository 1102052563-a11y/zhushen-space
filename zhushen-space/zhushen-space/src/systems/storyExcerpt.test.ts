import { expect, it } from 'vitest';
import { hitExcerpt, importedExcerpt, latestStoryExcerpt, saveExcerpt } from './storyExcerpt';

const head = '> **【时间结算块｜固定放开头】**\n> 时间结算：+2分钟｜白塔 21:59\n> 任务期限：22:00\n>（临界：剩余 1 分钟）\n\n';
const rows = [
  { role: 'assistant', content: head + '灰石廊下，海雾散去。' },
  { role: 'user', content: '打开房门。' },
  { role: 'assistant', content: '未结算草稿', narrativeDraft: '123' },
];

it('现存、导入和格式不同的正文预览都不以时间模板开头，正文中的时间不受影响', () => {
  expect(latestStoryExcerpt(rows)).toBe('灰石廊下，海雾散去。');
  expect(importedExcerpt(head.replace(/\n/g, ' '), rows)).toBe('灰石廊下，海雾散去。');
  expect(importedExcerpt('保留已有的摘要。', rows)).toBe('保留已有的摘要。');
  expect(saveExcerpt('时间结算：+3分钟\n\n路牌写着 **08:20**。')).toBe('路牌写着 08:20。');
  expect(saveExcerpt('> 听，风向变了。')).toBe('听，风向变了。');
  expect(saveExcerpt('甲'.repeat(120))).toHaveLength(90);
});

it('截取命中词的可读上下文，不把隐藏块或属性写入预览', () => {
  const text = '<think>隐藏</think><p title="副齿盘">桥头' + '…'.repeat(120) + '找到**副齿盘**。白塔重新鸣钟。</p><UpdateVariable>其他</UpdateVariable>';
  const hit = hitExcerpt(text, '副齿盘');
  expect(hit?.prefix).toContain('找到');
  expect(hit?.suffix).toBe('。白塔重新鸣钟。');
  expect(hit?.match).toBe('副齿盘');
  expect(hitExcerpt(text, '隐藏')).toBeUndefined();
  expect(hitExcerpt(text, '#22')).toBeUndefined();
  expect(hitExcerpt('Done!', 'DONE')?.match).toBe('Done');
  expect(saveExcerpt('<think>隐藏</think>灰石廊下<UpdateVariable>原始内容')).toBe('灰石廊下');
});
