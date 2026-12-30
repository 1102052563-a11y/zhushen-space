import { expect, it } from 'vitest';
import { mvuCode, parseMvuReply, stripMvuUpdates } from './protocol';
import { envelopeProblem, readMvuEnvelope } from './envelope';

const data = { 主角: { 乐园币: 10 }, 世界: {}, 杂项: { 契约者人数: 1 }, 新增NPC: [], 返场NPC: [] };
const delta = { op: 'delta', path: '/主角/乐园币', value: 4 };
const json = JSON.stringify([delta]);
const tags = '<JSONPatch>' + json + '</JSONPatch>';
const analysis = '<Analysis>Received payment.</Analysis>';
const full = '<UpdateVariable>' + analysis + tags + '</UpdateVariable>';
it('只还原操作层 value 的完整传输占位，不改原文、嵌套键、普通文本或严格模式，拒绝键冲突', () => {
  const key = 'value<|place_holder_mm_span_0442|>';
  const literal = { [key]: key };
  const row = { op: 'replace', path: '/世界/时间', [key]: '适应期 第1日 00:02' };
  const code = JSON.stringify([row, { ...row, [key]: literal }]);
  const parsed = readMvuEnvelope(code, 'separate');
  expect(parsed.note).toContain('2 个被传输占位符');
  expect(parsed.patch).toEqual([{ op: row.op, path: row.path, value: row[key] }, { op: row.op, path: row.path, value: literal }]);
  const source = full.replace(json, code);
  expect(readMvuEnvelope(source, 'strict').patch).toEqual([row, { ...row, [key]: literal }]);
  expect(readMvuEnvelope(source, 'joint').patch).toEqual(parsed.patch);
  expect(mvuCode(source)).toBe(source);
  for (const bad of [{ ...row, value: '篡改' }, { value: row[key], ...row }, { ...row, [key.replace('0442', '2222')]: '重复' }])
    expect(() => readMvuEnvelope(JSON.stringify([bad]), 'separate')).toThrow(/重复字段/);
  const extra = code.replaceAll('0442', 'xy');
  expect(readMvuEnvelope(extra, 'separate').patch).toEqual(JSON.parse(extra));
});
it('开局把零增量来源脚注放在完整更新之后，保留原文，只核对一次；拒绝夹带和真实增量',()=>{
  const footer='<世界之源>本回合获得：+0%｜当前世界之源：0%</世界之源>';
  const text='剧情。\n'+full+'\n\n'+footer;
  const notes:string[]=[];
  expect(parse(text,false,notes).主角).toEqual({乐园币:14});
  expect(notes.join('')).toContain('零增量');
  expect(parse(text.replace('+0%','+0%（无对应结算事件）'),false).主角).toEqual({乐园币:14});
  expect(parse(text.replace('+0%','+0%（无对应事件）'),false).主角).toEqual({乐园币:14});
  expect(()=>parse(text.replace('+0%','+0%（另扣款100）'),false)).toThrow();
  expect(mvuCode(text)).toContain(footer);
  expect(()=>readMvuEnvelope(text,'strict')).toThrow();
  for(const input of [text+full,text+footer,text+'以后再执行',text.replace('+0%','+5%'),text.replace('</JSONPatch>','')])
    expect(()=>parse(input,false)).toThrow();
});

it('长夜线的完整分项公示不挡住其他变量，原代码及公示可追溯，公示本身不生成补丁', () => {
  const footer = '<世界之源>本回合获得：主线任务·完成第一环=+15.0%｜当前世界之源：15.0%</世界之源>';
  const text = '找到车厢。\n' + full + '\n\n' + footer;
  const result = readMvuEnvelope(text, 'joint');
  expect(result.patch).toEqual([delta]);
  expect(result.note).toContain('单独核对实际入账');
  expect(stripMvuUpdates(text)).toContain(footer);
  expect(mvuCode(text)).toContain(footer);
  for (const input of [text + footer, footer + text, text + '其他', text + full,
    text.replace('=+15.0%', '=+16%'), text.replace('=+15.0%', '=+15%另扣钱'),
    text.replace('完成第一环', '<JSONPatch>'), text.replace('</JSONPatch>', '')]) {
    expect(() => readMvuEnvelope(input, 'joint')).toThrow();
  }
  expect(() => readMvuEnvelope(full + footer, 'strict')).toThrow();
  expect(() => readMvuEnvelope(full + footer, 'separate')).toThrow();
});

it('被困客车的公示有合计式，只有分项、等式和总额相符时才拆读，不能藏入第二条操作', () => {
  const text = full + '\n<世界之源>本回合获得：关键剧情推进（与第三节车厢取得联系，确认七名乘客与车班位置）=+3.0%｜当前世界之源：18.0%（= 上回合累计15% + 本回合3.0%）</世界之源>';
  expect(readMvuEnvelope(text, 'joint').patch).toEqual([delta]);
  for (const broken of [text.replace('18.0%', '28.0%'), text.replace('=+3.0%', '=+1%'), text.replace('15%', '1%'),
    text.replace('3.0%）', '3.0%另付100）'), text.replace('车班', '<state>')]) {
    expect(() => readMvuEnvelope(broken, 'joint')).toThrow();
  }
});

const fence = (body: string) => '```json\n' + body + '\n```';
const parse = (source: string, separate: boolean, notes: string[] = []) =>
  parseMvuReply(source, data, undefined, notes, { separate });

it('独立更新只漏 JSONPatch 结束标签时保留原始代码和数值，正文与严格模式仍拒绝', () => {
  const source = full.replace('</JSONPatch>', '\n');
  const notes: string[] = [];
  expect(parse(source, true, notes).主角).toEqual({ 乐园币: 14 });
  expect(notes[0]).toContain('JSONPatch 结束标签');
  expect(envelopeProblem(source, true)).toBeUndefined();
  expect(mvuCode(source)).toBe(source);
  expect(() => parse(source, false)).toThrow();
  expect(() => readMvuEnvelope(source, 'strict')).toThrow();
});

it('缺少内层结束标签时不接纳截断、重复、空块、尾逗号、示例以及额外内容', () => {
  const source = full.replace('</JSONPatch>', '');
  for (const bad of ['[]', '{}', json.slice(0, -1), json + json, json + '附注',
    json.slice(0, -1) + ',]', '[{"op":"delta","op":"remove"}]']) {
    expect(() => readMvuEnvelope(source.replace(json, bad), 'separate')).toThrow();
  }
  for (const bad of [source + source, source + '附注', source.replace(analysis, ''),
    source.replace('Received payment.', '示例'), source.replace('</UpdateVariable>', '</UpdateVariable></JSONPatch>')]) {
    expect(() => readMvuEnvelope(bad, 'separate')).toThrow();
  }
});

it.each(['joint', 'separate'] as const)('完整对象值后的操作边界可补一个右花括号，原文和序号不变 %s', mode => {
  const op = { op: 'insert', path: '/NPC/渡口守卫', value: { 姓名: '渡口守卫',
    技能: [{ 名称: '眺望' }, { 名称: '辨风' }], 附加信息: { 备注: '原文 }, {"op":"insert"} 及括号 [ ] 与斜杠 \\' } } };
  const next = { ...op, path: '/NPC/摆渡人', value: { 姓名: '摆渡人' } };
  const ops = [delta, op, next, delta];
  const broken = '[' + JSON.stringify(delta) + ',' + JSON.stringify(op).slice(0, -1) + ' ,\r\n' +
    JSON.stringify(next) + ',' + JSON.stringify(delta) + ']';
  const raw = full.replace(json, () => broken);
  const result = readMvuEnvelope(raw, mode);
  expect(result.patch).toEqual(ops);
  expect(result.note).toContain('第2条操作末尾缺少的右花括号');
  expect(mvuCode(raw)).toBe(raw);
  expect(readMvuEnvelope(full.replace(json, () => JSON.stringify(ops)), mode)).toEqual({ patch: ops });
  expect(() => readMvuEnvelope(raw, 'strict')).toThrow(/合法 JSON/);
  expect(() => parseMvuReply(raw, data, () => {}, [], { separate: true })).toThrow(/合法 JSON/);
  expect(() => readMvuEnvelope(raw.replace('{"姓名":', '{"\\u59d3名":1,"姓名":'), mode)).toThrow(/重复字段/);
});

it('不推断结尾截断、缺失值、嵌套边界或多处语法错误，保留权限与路径校验', () => {
  const row = '{"op":"insert","path":"/不存在/-","value":{"内容":"好"}';
  const last = JSON.stringify(delta);
  const missing = '[' + row + ',' + last + ']';
  expect(() => parseMvuReply(full.replace(json, missing), data)).toThrow(/父路径不存在/);
  for (const body of [
    '[' + row + ']', '[' + row + ',' + last, '[' + row + ',' + row + ',' + last + ']',
    '[' + row.slice(0, -1) + ',' + last + ']', '[' + row + ',{}]', '[' + row + ',' + last + ',]',
    '[[' + row + ',' + last + ']]', '[{"op":"insert","path":"/a/-","value":[' + row + ',' + last + ']}]',
    '[{"op":"insert","path":"/a/-","value":"文字",' + last + ']',
    '[{"op":"insert","path":"/a/-","value":,' + last + ']',
    '[' + row + ',"多余":1,' + last + ']', '[' + row + ',/*备注*/' + last + ']',
  ]) expect(() => readMvuEnvelope(full.replace(json, body), 'separate')).toThrow();
});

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

it('独立更新兼容无标签的时间结算单段和完整数组，不在正文或补录里猜测边界', () => {
  const header = '90 minutes elapsed. The player received payment. Updated time, wallet, and transactions.';
  for (const prefix of [header, '时间推进90分钟。已更新时间、余额和交易。']) {
    const source = prefix + '\r\n\r\n' + json;
    const notes: string[] = [];
    expect(parse(source, true, notes).主角).toEqual({ 乐园币: 14 });
    expect(notes.join('')).toContain('时间结算');
    expect(() => parse(source, false)).toThrow();
    expect(() => parseMvuReply(source, data, () => {}, [], { separate: true })).toThrow();
  }
  for (const bad of [
    '90 minutes elapsed. Example: Updated time.', '90 minutes elapsed. Updated time. Do not execute.',
    '90 minutes elapsed. Updated profile. ' + json, '时间推进90分钟。示例，已更新时间。',
    '90 minutes elapsed. Updated time.\nSecond paragraph.', 'Updated time, wallet.',
    '90 minutes elapsed.', '我捡到了四枚金币。', '时间推进10分钟。已更新模板。',
  ]) expect(() => parse(bad + '\n\n' + json, true)).toThrow();
  for (const bad of [json.slice(0, -1), json + '\n说明', json + json, json.replace('"value":4', '"value":4,"value":5')])
    expect(() => parse(header + '\n\n' + bad, true)).toThrow();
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
  expect(envelopeProblem('守卫说：“请提供通行证。”', false)).toMatch(/正文回复.*没有收到 JSONPatch.*重 Roll MVU/);
  expect(envelopeProblem('正文\n<UpdateVariable><Analysis>到达</Analysis>', false)).toMatch(/更新块不完整/);
  expect(envelopeProblem('没有发生变化。', true)).toMatch(/没有收到 JSONPatch/);
  expect(envelopeProblem('请提供状态表。', true)).toMatch(/补充资料/);
  expect(envelopeProblem('上一轮的正文本身是拒答，没有产生任何可记账的事实变更。', true)).toMatch(/拒答/);
  expect(envelopeProblem(json.slice(0, -1), true)).toMatch(/截断/);
  expect(envelopeProblem(full, false, '缺少唯一完整的 UpdateVariable 更新块')).toMatch(/不一致/);
});
