import { expect, it } from 'vitest';
import { mvuCode, parseMvuReply, stripMvuUpdates } from './protocol';
import { envelopeProblem, readMvuEnvelope } from './envelope';

const data = { 主角: { 乐园币: 10 }, 世界: {}, 杂项: { 契约者人数: 1 }, 新增NPC: [], 返场NPC: [] };
const delta = { op: 'delta', path: '/主角/乐园币', value: 4 };
const json = JSON.stringify([delta]);
const tags = '<JSONPatch>' + json + '</JSONPatch>';
const analysis = '<Analysis>Received payment.</Analysis>';
const full = '<UpdateVariable>' + analysis + tags + '</UpdateVariable>';
const fence = (body: string) => '```json\n' + body + '\n```';
const parse = (source: string, separate: boolean, notes: string[] = []) =>
  parseMvuReply(source, data, undefined, notes, { separate });

it('仅在正式回合纠正完整数组及对象尾逗号，原始代码仍可复查，严格补录不修复', () => {
  const extra = json.slice(0, -2) + ', \r\n},\t]';
  const body = full.replace(json, extra);
  for (const source of [body, fence(body), body.replace(extra, fence(extra)), tags.replace(json, extra)]) {
    for (const separate of [true, false]) {
      const notes: string[] = [];
      expect(parse(source, separate, notes).主角).toEqual({ 乐园币: 14 });
      expect(notes).toHaveLength(1);
      expect(notes[0]).toContain('2 个多余尾逗号');
      expect(mvuCode(source)).toBe(source);
      expect(envelopeProblem(source, separate)).toBeUndefined();
    }
  }
  expect(parse(extra, true).主角).toEqual({ 乐园币: 14 });
  expect(() => parse(extra, false)).toThrow();
  expect(() => parseMvuReply(body, data, () => {}, [], { separate: true })).toThrow(/合法 JSON/);
  expect(() => readMvuEnvelope(body, 'strict')).toThrow(/合法 JSON/);
  expect(data.主角.乐园币).toBe(10);
});

it('字符串内的转义、引号、标点和同名子键不变，嵌套的尾逗号只移除一次', () => {
  const text = 'a,] b,} "value": "value": \' ,} ] \\" ,] \\\\';
  const input = '[{"op":"insert","path":"/a/-","value":{"value":' + JSON.stringify(text) +
    ',"more":[{"value":true,},false,null,],},},{"op":"insert","path":"/b/-","value":"c,]",},]';
  const result = readMvuEnvelope(input, 'separate');
  expect(result.patch).toEqual([{ op: 'insert', path: '/a/-', value: { value: text, more: [{ value: true }, false, null] } },
    { op: 'insert', path: '/b/-', value: 'c,]' }]);
  expect(result.note).toContain('6 个多余尾逗号');
  const canonical = full.replace(json, () => JSON.stringify(result.patch));
  expect(readMvuEnvelope(canonical, 'strict')).toEqual({ patch: result.patch });
});

it.each(['{"op":"delta","op":"replace"}', '{"path":"/a","pa\\u0074h":"/b"}',
  '{"value":1,"value":2,}', '{"value":{"等级":1,"\\u7b49级":2}}',
  '{"value":[{"名称":"旧名","名称":"新名"}]}', '{"a\\"b":1,"a\\u0022b":2}'])(
  '同一对象的重复键，包括转义拼写，不能被后一个值静默覆盖 %#', item => {
    const body = full.replace(json, '[' + item + ']');
    for (const mode of ['strict', 'separate', 'joint'] as const)
      expect(() => readMvuEnvelope(body, mode)).toThrow(/重复字段/);
  });

it.each(['[,]', '[{,}]', '[,{}]', '[1,,]', '[1, , ]', '[{"x":,}]', '[{"x":[1,,]}]',
  '[{"x":"悬空,}]', '[{"x":1},', '[{"x":1,},][{"x":2,},]', '[{"x":1，}]',
  '[{"x":1,/*comment*/}]', '[{"x":1,},]其他文字'])('空洞、截断、额外文本和多份数组不能被尾逗号修复放行 %#', body => {
  expect(() => readMvuEnvelope(full.replace(json, body), 'joint')).toThrow();
  expect(() => readMvuEnvelope(body, 'separate')).toThrow();
});

it.each([tags, analysis + tags, '<UpdateVariable>' + tags + '</UpdateVariable>',
  full.slice(0, -'</UpdateVariable>'.length), '<UpdateVariable>' + analysis + '<JSONPatch>' + json,
  full.replace('UpdateVariable>', 'updatevariable >'), full.replace(json, fence(json)), fence(full),
])('完整操作不因传输外层不规范而丢失 %#', code => {
  for (const separate of [true, false]) {
    const text = (separate ? '' : '收到酬金。\n') + code, fixes: string[] = [];
    expect(parse(text, separate, fixes).主角).toEqual({ 乐园币: 14 });
    expect(fixes).toHaveLength(1);
    expect(envelopeProblem(code, separate)).toBeUndefined();
    expect(mvuCode(text)).toBe(code);
    if (!separate) expect(stripMvuUpdates(text)).toBe('收到酬金。');
  }
  expect(data.主角.乐园币).toBe(10);
});

it('只在独立正式回合接收整条裸数组，不扫正文、受限补录或示例片段', () => {
  for (const source of [json, fence(json)]) {
    expect(parse(source, true).主角).toEqual({ 乐园币: 14 });
    expect(() => parse(source, false)).toThrow();
    expect(() => parse('仅供参考\n' + source, true)).toThrow();
    expect(() => parseMvuReply(source, data, () => {}, [], { separate: true })).toThrow();
  }
  for (const text of ['示例：\n' + tags, '请看' + tags, '示例：\n' + full]) expect(() => parse(text, false)).toThrow();
  expect(() => parse('我不会执行，只给格式。' + full, true)).toThrow();
});

it.each([tags + tags, full + full, tags + full, full + '尾文', full.slice(0, -3),
  '<UpdateVariable>' + tags + analysis + '</UpdateVariable>', '<JSONPatch>' + json.slice(0, -1),
  '<UpdateVariable>' + analysis + '<JSONPatch>[' + JSON.stringify(delta) + ',{"op":"replace"',
  '<UpdateVariable>' + analysis + '<JSONPatch>' + json + '多余文字',
])('截断、错序、重复与尾随内容均不执行，原始返回不裁成合法单块 %#', code => {
  for (const separate of [false, true]) {
    const notes: string[] = [];
    expect(() => parse(code, separate, notes)).toThrow();
    expect(notes).toHaveLength(0);
    expect(envelopeProblem(code, separate)).toBeTruthy();
    expect(mvuCode(code)).toBe(code);
  }
  expect(data.主角.乐园币).toBe(10);
});

it('恢复外层后，仍逐条进行原有路径、类型和权限校验', () => {
  const notes: string[] = [];
  for (const bad of [{ ...delta, value: '四' }, { ...delta, path: '/主角/不存在' },
    { ...delta, path: '/主角/_内部' }]) {
    expect(() => parse(JSON.stringify([delta, bad]), true, notes)).toThrow(/第2条/);
    expect(notes).toHaveLength(0);
    expect(data.主角.乐园币).toBe(10);
  }
});

it('区分模型无操作、缺资料、拒答、截断和旧记录不一致', () => {
  expect(envelopeProblem('没有发生变化。', true)).toMatch(/没有收到 JSONPatch/);
  expect(envelopeProblem('请提供状态表。', true)).toMatch(/补充资料/);
  expect(envelopeProblem('上一轮的正文本身是拒答，没有产生任何可记账的事实变更。', true)).toMatch(/拒答/);
  expect(envelopeProblem(json.slice(0, -1), true)).toMatch(/截断/);
  expect(envelopeProblem(full, false, '缺少唯一完整的 UpdateVariable 更新块')).toMatch(/不一致/);
});
