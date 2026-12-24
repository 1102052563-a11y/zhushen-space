import { expect, it } from 'vitest';
import { archivedEdits, historyEdits, noteHistoryEdit, reusableRanges } from './webHistoryEdits';

const old = { origin: 'old', version: 'current', total: 10000 };

it('中间修改和跨块连续修改只排除受影响的块，末页不进入候选', () => {
  noteHistoryEdit(old, 'a', 129);
  expect(reusableRanges(historyEdits('a')!, old.total)).toEqual([[0, 128], [256, 9856]]);
  noteHistoryEdit({ ...old, origin: 'a' }, 'b', 128);
  noteHistoryEdit({ ...old, origin: 'b' }, 'c', 511);
  expect(historyEdits('a')).toBeUndefined();
  const plan = historyEdits('c')!;
  expect(plan.source).toBe('old');
  expect(reusableRanges(plan, 768)).toEqual([[0, 128], [256, 384], [512, 768]]);
  archivedEdits('a');
  expect(historyEdits('c')).toBe(plan);
  archivedEdits('c');
  expect(historyEdits('c')).toBeUndefined();
});

it('沿用原档只到读档时的边界，原档后来新增的块没有资格参与', () => {
  noteHistoryEdit({ ...old, inherited: { origin: 'fork', count: 384 } }, 'd', 510);
  noteHistoryEdit({ ...old, origin: 'd', total: 12000 }, 'e', 0);
  expect(historyEdits('e')?.source).toBe('fork');
  expect(reusableRanges(historyEdits('e')!, 9984)).toEqual([[128, 384]]);
});

it('不同来源不得沿用旧改动，边界无效时取消复用', () => {
  noteHistoryEdit(old, 'f', 0);
  noteHistoryEdit({ ...old, origin: 'new' }, 'g', 128);
  expect(historyEdits('g')?.source).toBe('new');
  expect(historyEdits('g')?.changed).toEqual(new Set([128]));
  noteHistoryEdit({ ...old, inherited: { origin: 'fork', count: 270 } }, 'h', 1);
  expect(historyEdits('h')).toBeUndefined();
});

it('没有可借用的完整块或改动过于分散时回到数据库', () => {
  noteHistoryEdit({ ...old, total: 383 }, 'i', 127);
  expect(historyEdits('i')).toBeUndefined();
  let origin = 'source';
  for (let i = 0; i < 65; i++) {
    const next = 'edit-' + i;
    noteHistoryEdit({ ...old, origin }, next, i * 128);
    origin = next;
  }
  expect(historyEdits(origin)).toBeUndefined();
});
