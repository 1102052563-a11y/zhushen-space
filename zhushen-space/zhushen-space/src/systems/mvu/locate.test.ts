import { expect, it } from 'vitest';
import { locateMvuIssue, locationText } from './locate';

const ops = [
  { op: 'replace', path: '/杂项/天气', value: '晴' },
  {
    op: 'insert', path: '/新增NPC/-',
    value: {
      姓名: '柜台小姐', 身份: '柜台接待',
      基础属性: { 力量: 6, 敏捷: 6, 体质: 6, 智力: '看不清', 魅力: 8 },
      新增技能: [{ 名称: '记账', 类型: '被动', 等级: 'Lv.1', 效果: '快速对账' }],
    },
  },
];
const code = '<UpdateVariable>\n  <Analysis>新人物登场。</Analysis>\n  <JSONPatch>\n' +
  JSON.stringify(ops, null, 2) + '\n  </JSONPatch>\n</UpdateVariable>';

it('按原始操作序号把错误定位到对应人物的字段值', () => {
  const at = locateMvuIssue(code, false, {
    indices: [1], reason: '新增NPC 第1人（柜台小姐），智力应为 0 至 10 的整数',
  });
  expect(at.field).toBe('智力');
  expect(at.operation).toBe(1);
  expect(at.path).toBe('/新增NPC/-');
  expect(code.slice(at.start, at.end)).toBe('"看不清"');
  expect(at.start).toBe(code.indexOf('"看不清"'));
  expect(locationText(at)).toMatch(/第 \d+ 行，第 \d+ 列 · 第 2 条 · 智力/);
});

it('没有原始序号时也按错误里的字段找操作；找不到字段时停在操作附近而非执行代码', () => {
  const byField = locateMvuIssue(code, false, { reason: '新增NPC 第1人（柜台小姐），智力应为 0 至 10 的整数' });
  expect(byField.operation).toBe(1);
  expect(code.slice(byField.start, byField.end)).toBe('"看不清"');

  const byOp = locateMvuIssue(code, false, { indices: [0], reason: '某个无法匹配的汇总错误' }, 0);
  expect(byOp.operation).toBe(0);
  expect(code.slice(byOp.start, byOp.end)).toBe('"/杂项/天气"');
});

it('语法还不能解析时仍返回开头附近的近似位置', () => {
  const at = locateMvuIssue('{"broken": ', true, { reason: 'JSONPatch 不是合法 JSON' });
  expect(at.approximate).toBe(true);
  expect(at.start).toBe(0);
  expect(at.end).toBeLessThanOrEqual(11);
});
