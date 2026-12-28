import { expect, it } from 'vitest';
import { useComposer } from '../store/composerStore';
import type { WorldBook } from '../store/settingsStore';
import { quickInsertTitles, findJoyBook } from './joyWorldBook';
import { compactClock, withoutWorldPrefix } from './displayClock';

it('禁用的整本书不会留下按钮，仍可选中另一本已启用的同类书', () => {
  const disabled = { name: '姿势', enabled: false, entries: [{ enabled: true, comment: '挥手' }] } as WorldBook;
  const enabled = { ...disabled, enabled: true, entries: [
    { enabled: true, comment: '抬头' }, { enabled: false, comment: '点头' }, { enabled: true, comment: '抬头' },
  ] } as WorldBook;
  expect(quickInsertTitles(disabled)).toEqual([]);
  expect(findJoyBook([disabled], 'pose')).toBeUndefined();
  expect(quickInsertTitles(findJoyBook([disabled, enabled], 'pose'))).toEqual(['抬头']);
});

it('反复点结算只保留一个指令，保留行动草稿并允许删掉后重新插入', () => {
  const composer = useComposer.getState();
  composer.setValue('先交凭证。');
  composer.appendOnce('【结算任务】');
  composer.appendOnce('【结算任务】');
  expect(useComposer.getState().value).toBe('先交凭证。\n【结算任务】');
  composer.clear();
  composer.appendOnce('【结算任务】');
  expect(useComposer.getState().value).toBe('【结算任务】');
  composer.clear();
});

it('时钟缩略优先保留时分，详细时间只移除确实重复的世界名', () => {
  const name = '云苔荒原·风筝邮路';
  const now = name + ' 投送第1日 19:10';
  expect(withoutWorldPrefix(name, now)).toBe('投送第1日 19:10');
  expect(withoutWorldPrefix(name, name + '·投送第1日 19:10')).toBe('投送第1日 19:10');
  expect(withoutWorldPrefix('白塔', '白塔历 122 年')).toBe('白塔历 122 年');
  expect(compactClock(now)).toBe('19:10');
  expect(compactClock('轮回历 次日 8：03')).toBe('08:03');
  expect(compactClock('08:00 → 08:15')).toBe('08:15');
  expect(compactClock('黎明前')).toBe('黎明前');
});
