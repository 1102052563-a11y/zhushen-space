import { expect, it } from 'vitest';
import { locateMvuGroupDraft, locateMvuIssue, locationText } from './locate';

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

const questOps = [
  { op: 'insert', path: '/任务/另一个组', value: { 环: [] } },
  { op: 'replace', path: '/世界/时间', value: '第1天 10:00' },
  { op: 'replace', path: '/世界/地点', value: '雪山·山脚' },
  { op: 'replace', path: '/世界/天气', value: '雨' },
  { op: 'insert', path: '/任务/寻物', value: { 描述: '环', 分环: [{ 目标: '找回指环' }] } },
  { op: 'replace', path: '/杂项/契约者人数', value: 3 },
  { op: 'replace', path: '/主角/生命值', value: 50 },
  { op: 'replace', path: '/杂项/契约者动向', value: '进山' },
  { op: 'insert', path: '/任务/护送', value: { 描述: '通过山口', 环: [{ 目标: '前往山口' }] } },
  { op: 'insert', path: '/NPC/商人', value: { 环: '银色' } },
];
const render = (rows: object[]) => '<UpdateVariable><Analysis>已核对</Analysis><JSONPatch>\n' +
  JSON.stringify(rows, null, 2) + '\n</JSONPatch></UpdateVariable>';
const questIssue = {
  code: 'MVU-500', indices: [1, 2, 3, 4, 5, 7, 8, 9],
  reason: '/世界/时间、/世界/地点、/世界/天气 等 · MVU 任务更新失败：字段缺失或试图修改未开放的任务字段，请核对「环」',
};

it('时钟关联组按精确字段定位到第九条任务，忽略其他组、NPC、分环及文本中的环', () => {
  const raw = render(questOps);
  const location = locateMvuIssue(raw, false, questIssue, 1);
  expect(location).toMatchObject({ operation: 8, path: '/任务/护送', field: '环' });
  expect(JSON.parse(raw.slice(location.start, location.end))).toEqual([{ 目标: '前往山口' }]);
  expect(locateMvuIssue(raw, false, questIssue, 4).operation).toBe(4);
});

it('局部修正使用草稿自己的序号，保留原始下标和顺序', () => {
  const indices = [...questIssue.indices];
  const draft = render(indices.map(i => questOps[i]));
  expect(locateMvuGroupDraft(draft, questIssue)).toMatchObject({ operation: 6, path: '/任务/护送', field: '环' });
  expect(questIssue.indices).toEqual(indices);
});

it('旧消息仅存报错文本时仍能识别新增任务路径及分环中的旧字段', () => {
  const raw = render([questOps[1], questOps[4], { op: 'insert', path: '/新增任务/-',
    value: { 名称: '护送', 描述: '通过山口', 分环: [{ 环: 1, 目标: '前往山口' }] } }]);
  const location = locateMvuIssue(raw, true, { reason: questIssue.reason });
  expect(location).toMatchObject({ operation: 2, path: '/新增任务/-', field: '环' });
  expect(raw.slice(location.start, location.end)).toBe('1');
  expect(locateMvuIssue(raw, true, { code: 'MVU-500', reason: '任务数据异常', indices: [0, 1] }).operation).toBe(1);
});
