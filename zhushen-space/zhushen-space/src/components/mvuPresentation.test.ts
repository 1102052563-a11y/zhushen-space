import { expect, it } from 'vitest';
import { describeIssue, readIssueRows } from './mvuPresentation';

const ops = [
  { op: 'replace', path: '/世界/时间', value: '第 2 日' },
  { op: 'insert', path: '/物品/-', value: { 名称: '扳手', 类型: '材料' } },
];
const pair = '/物品/- · 扳手类型不符。物品类型为「材料」，请核对是否应为「工具」。';

it('仅对照本组指令和诊断明确指出的字段，保留原序号和路径', () => {
  const code = '<UpdateVariable><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const rows = readIssueRows(code, true);
  const result = describeIssue(pair, [1], rows);
  expect(result.title).toBe('扳手类型不符');
  expect(result.comparison).toEqual({ original: '材料', label: '建议类型', value: '工具' });
  expect(result.paths).toEqual([{ number: 2, operation: 'insert', path: '/物品/-' }]);
  expect(rows).toEqual(ops);
});

it('指令丢失、字段不符、歧义或诊断没有建议时不推断替代值', () => {
  expect(describeIssue(pair, [0], ops).comparison).toBeUndefined();
  expect(describeIssue(pair, [1, 2], [...ops, ops[1]]).comparison).toBeUndefined();
  expect(describeIssue(pair.replace('材料', '消耗品'), [1], ops).comparison).toBeUndefined();
  expect(describeIssue('类型不符', [1], ops).comparison).toBeUndefined();
  expect(readIssueRows('<UpdateVariable>', true)).toEqual([]);
});

it('若只指出要核对的字段，可直接显示该字段的原值', () => {
  const task = [{ op: 'insert', path: '/任务/-', value: { 时限: '一天' } }];
  expect(describeIssue('MVU 任务更新失败：请核对「时限」', [0], task).comparison)
    .toEqual({ original: '一天', label: '核对字段', value: '时限' });
});
