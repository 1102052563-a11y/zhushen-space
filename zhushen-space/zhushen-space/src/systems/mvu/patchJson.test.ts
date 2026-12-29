import { expect, it } from 'vitest';
import { readMvuEnvelope } from './envelope';
import { readNativePatch } from './nativePatch';

const wrap = (body: string, endPatch = true) =>
  '<UpdateVariable><Analysis>Scene updated.</Analysis><JSONPatch>' + body +
  (endPatch ? '</JSONPatch>' : '') + '</UpdateVariable>';
const first = { op: 'insert', path: '/NPC/林桥', value: { 姓名: '林桥', 身份: '信使', 附加信息: { 位置: '城北' } } };
const last = { op: 'replace', path: '/世界/天气', value: '晴' };
const missingBrace = JSON.stringify(first).slice(0, -1);
const weather = JSON.stringify(last);
const note = '引号 "职业": "甲", 括号 },{ 和反斜线 \\ 均是原文。';
const text = JSON.stringify(note);
const second = '{"op":"insert","path":"/NPC/陶笙","value":{"姓名":"陶笙","身份":"店主","职业":"掌柜",' +
  '"附加信息":{"备注":' + text + ',"位置":"城南","备注": ' + text + '},' +
  '"物品":[{"名称":"甲"},{"名称":"乙"}],"\\u804c\\u4e1a":"掌柜"}}';
const expected = { op: 'insert', path: '/NPC/陶笙', value: {
  姓名: '陶笙', 身份: '店主', 职业: '掌柜', 附加信息: { 备注: note, 位置: '城南' }, 物品: [{ 名称: '甲' }, { 名称: '乙' }],
} };

it.each(['separate', 'joint'] as const)('正式回合 %s 只合并同对象同值文字，保持引号、操作及嵌套数组顺序', mode => {
  const result = readMvuEnvelope(wrap('[' + second + ',' + weather + ']'), mode);
  expect(result.patch).toEqual([expected, last]);
  expect(result.note).toBeTruthy();
});

it.each(['separate', 'joint'] as const)('正式回合 %s 补齐两条完整操作之间漏掉的新人物操作右括号', mode => {
  const result = readMvuEnvelope(wrap('[' + missingBrace + ' ,\n  ' + weather + ']'), mode);
  expect(result.patch).toEqual([first, last]);
  expect(result.note).toBeTruthy();
});

it('独立回复同时缺少结束标签和一个操作右括号，后续操作有等值重复键', () => {
  const source = wrap('[' + weather + ',\n' + missingBrace + ',\n' + second + ']', false);
  expect(readMvuEnvelope(source, 'separate').patch).toEqual([last, first, expected]);
  expect(() => readMvuEnvelope(source, 'joint')).toThrow();
  expect(() => readMvuEnvelope(source, 'strict')).toThrow();
});

it('严格补录不合并等值键，也不补操作右括号', () => {
  for (const body of ['[' + second + ']', '[' + missingBrace + ',' + weather + ']'])
    expect(() => readMvuEnvelope(wrap(body), 'strict')).toThrow();
});

it.each([
  '{"op":"replace","op":"replace","path":"/世界/天气","value":"晴"}',
  '{"op":"replace","path":"/世界/天气","pa\\u0074h":"/世界/天气","value":"晴"}',
  '{"op":"replace","path":"/世界/天气","value":"晴","value":"晴"}',
  '{"op":"insert","path":"/NPC/林桥","value":{"职业":"信使","职业":"乐师"}}',
  '{"op":"insert","path":"/NPC/林桥","value":{"物品":[{"名称":"甲","名称":"乙"}]}}',
  '{"op":"insert","path":"/NPC/林桥","value":{"职业":"信使","职业":"信使","职业":"乐师"}}',
  '{"op":"insert","path":"/NPC/林桥","value":{"_锁定":"甲","_锁定":"甲"}}',
  '{"op":"insert","path":"/NPC/林桥","value":{"__proto__":"甲","__proto__":"甲"}}',
])('控制字段、保留字段和冲突值均整批拒绝 %#', op => {
  const source = wrap('[' + weather + ',' + op + ']');
  for (const mode of ['separate', 'joint', 'strict'] as const)
    expect(() => readMvuEnvelope(source, mode)).toThrow(/重复字段/);
});

it.each([
  '[' + missingBrace + ']',
  '[' + missingBrace + ',' + weather,
  '[' + missingBrace + ',,' + weather + ']',
  '[' + missingBrace.slice(0, -1) + ',' + weather + ']',
  '[' + missingBrace + ',' + missingBrace + ',' + weather + ']',
  '[' + missingBrace + ',{"extra":"意外的对象"}]',
  '[' + missingBrace.replace('"insert"', '"delta"') + ',' + weather + ']',
  '[' + missingBrace.replace('"path"', '"extra"') + ',' + weather + ']',
  '[' + missingBrace + ',' + weather + ']附注',
  '[' + second + ',,' + weather + ']',
])('不推测截断、缺值、空洞、多个缺口或非 NPC 操作的边界 %#', body => {
  expect(() => readMvuEnvelope(wrap(body), 'joint')).toThrow();
  expect(() => readMvuEnvelope(wrap(body), 'separate')).toThrow();
  expect(() => readMvuEnvelope(wrap(body, false), 'separate')).toThrow();
});

it('原生入口也核对重复字段，保留普通回合原有的对象和多块格式', () => {
  expect(readNativePatch(wrap('[' + second + ']'), true)).toEqual([expected]);
  expect(readNativePatch('{"更新":[' + weather + ']}', true)).toEqual([last]);
  expect(readNativePatch(wrap('[' + weather + ']') + wrap('[' + second + ']'), true)).toEqual([last, expected]);
  const bad = second.replace('"职业":"掌柜"', '"职业":"甲"');
  expect(() => readNativePatch(wrap('[' + bad + ']'), true)).toThrow(/重复字段/);
  expect(() => readNativePatch('{"更新":[' + bad + ']}', true)).toThrow();
});

it('括号恢复后仍按实际序号提示冲突，不回显字段值', () => {
  const source = wrap('[' + missingBrace + ',' + weather + ',' + second.replace('"职业":"掌柜"', '"职业":"乙"') + ']', false);
  expect(() => readMvuEnvelope(source, 'separate')).toThrow(/第3条.*重复字段.*职业/);
  expect(() => readMvuEnvelope(source, 'separate')).not.toThrow(/掌柜/);
});
