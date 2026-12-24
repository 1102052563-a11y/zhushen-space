import { expect, it } from 'vitest';
import { readMvuEnvelope } from './envelope';
import { normalizeFillEnvelope } from './fillEnvelope';

const op = '{ "op": "insert", "path": "/在场NPC/C1/新增技能/-", "value": { "名称": "速射", "标签": ["弓", "箭"], "效果": "原句,]不动" } }';
const json = '[\r\n  ' + op + '\r\n]';
const parts = ['<UpdateVariable>', '<Analysis>', '</Analysis>', '<JSONPatch>', '</JSONPatch>', '</UpdateVariable>'];
const code = (body: string, reason = '核对人物信息') =>
  '<UpdateVariable><Analysis>' + reason + '</Analysis><JSONPatch>' + body + '</JSONPatch></UpdateVariable>';
const fence = (body: string) => '\x60\x60\x60json\n' + body + '\n\x60\x60\x60';
const expectRepaired = (text: string, manual = false, expected = json) => {
  const result = normalizeFillEnvelope(text, manual);
  expect(result.repairs.length).toBeGreaterThan(0);
  expect(result.code).toContain('<JSONPatch>' + expected + '</JSONPatch>');
  expect(readMvuEnvelope(result.code, 'strict').patch).toEqual(JSON.parse(expected));
  expect(normalizeFillEnvelope(result.code)).toEqual({ code: result.code, repairs: [] });
  return result;
};

it('严格协议保留整条回复的换行、空格与原始数组', () => {
  for (const text of [' \n' + code(json).replace('</Analysis>', '</Analysis>\n ') + '\r\n', code('[]')]) {
    for (const manual of [true, false]) expect(normalizeFillEnvelope(text, manual)).toEqual({ code: text, repairs: [] });
  }
});

it('标签缺失任意组合均以完整数组为界，保留有明确边界的分析', () => {
  for (let mask = 0; mask < 63; mask++) {
    const [start, a, b, p, q, end] = parts.map((tag, i) => mask & (1 << i) ? tag : '');
    const analysis = a || b ? '核对人物信息' : '';
    const result = expectRepaired(start + a + analysis + b + p + json + q + end);
    expect(result.code).toBe(code(json, analysis || 'Local format repair.'));
  }
});

it.each([
  code(json, ' \n '), fence(json), fence(code(json)), code(fence(json)),
  '<UpdateVariable>' + fence('<Analysis>核对</Analysis><JSONPatch>' + json + '</JSONPatch>') + '</UpdateVariable>',
  '< updateVARIABLE >< Analysis >依据< / Analysis ><Jsonpatch  >' + json + '< /JSONPatch ></UpdateVariable >',
  '<UpdateVariable><Analysis>核对技能</Analysis>' + fence(json) + '</UpdateVariable>',
])('自动修复完整数组的大小写、空白、围栏和空分析 %#', text => {
  expectRepaired(text);
});

it('带明确更新标签的空数组保留无变更语义，裸空数组不触发补全', () => {
  for (const text of ['<JSONPatch>[]</JSONPatch>', '<UpdateVariable>[]</UpdateVariable>']) {
    expectRepaired(text, false, '[]');
  }
  for (const text of ['[]', fence('[]'), '以下是本次补全的 JSONPatch：\n[]']) {
    expect(() => normalizeFillEnvelope(text, true)).toThrow();
  }
});

it('单个合法对象与标题、数组尾逗号仅允许手动修复，保留值内标点和原有顺序', () => {
  const title = '以下是本次补全的 JSONPatch：\n';
  const trailing = json.replace('\r\n]', ',\r\n]');
  for (const text of [op, title + fence(op), code(op), title + json, trailing, code(trailing)]) {
    expect(() => normalizeFillEnvelope(text)).toThrow();
  }
  expect(expectRepaired(op, true, '[' + op + ']').repairs.join()).toContain('方括号');
  expectRepaired(code(op), true, '[' + op + ']');
  expect(expectRepaired(title + fence(op), true, '[' + op + ']').repairs.join()).toContain('标题');
  expectRepaired(title + json, true);
  expect(expectRepaired(code(trailing), true).repairs.join()).toContain('尾逗号');
  const second = '{"op":"replace","path":"/在场NPC/C1/性格","value":"谨慎"}';
  expectRepaired('[' + second + ',' + op + ',]', true, '[' + second + ',' + op + ']');
});

it('分析可提及档案字段范例台词，示例、拒答仍须拦截', () => {
  const complete = code(json, '按本轮言行补全范例台词和动机。');
  expect(normalizeFillEnvelope(complete)).toEqual({ code: complete, repairs: [] });
  expectRepaired('分析：核对范例台词\n<JSONPatch>' + json, true);
  expectRepaired('<Analysis>补全范例台词</Analysis>JSONPatch：\n' + json, true);
  for (const reason of ['范例台词示例', '范例台词仅供参考', '拒绝补全，以下是范例', '抱歉，无法补全范例台词']) {
    expect(() => normalizeFillEnvelope(code(json, reason), true)).toThrow();
    expect(() => normalizeFillEnvelope('Analysis: ' + reason + '\n<JSONPatch>' + json, true)).toThrow();
  }
});

it('本地重试可为单条完整 add 恢复数组，原操作仍交给路径白名单验证', () => {
  const add = op.replace('"insert"', '"add"').replace('/在场NPC/C1/', '/NPC/沈姝/');
  for (const text of [add, code(add), fence(add), '<JSONPatch>' + add, '<UpdateVariable>' + add + '</UpdateVariable>']) {
    expect(() => normalizeFillEnvelope(text)).toThrow();
    expectRepaired(text, true, '[' + add + ']');
  }
  for (const bad of [add.replace('"path"', '"from"'), add.replace('"value"', '"values"'), add.slice(0, -1)]) {
    expect(() => normalizeFillEnvelope(bad, true)).toThrow();
  }
});

it.each(['JSONPatch', 'operations', 'jsonPatch'])('本地重试只取唯一单键数组 %s，保留内部换行与值', key => {
  const body = '{ "' + key + '" : \n' + json + '\n }';
  for (const raw of [body, code(body), fence(body), '<JSONPatch>' + body]) {
    expect(() => normalizeFillEnvelope(raw)).toThrow();
    expect(expectRepaired(raw, true).repairs.join()).toContain(key);
  }
});

it('只移除字符串外且紧随完整值的尾逗号，含转义的正文保持原样', () => {
  const value = JSON.stringify('字面量 ,] ,} { "类别": "测试" } \\');
  const inner = '{"op":"add","path":"/NPC/C1/技能/-","value":{"效果":' + value + ',"标签":["甲",],},}';
  const expected = '[{"op":"add","path":"/NPC/C1/技能/-","value":{"效果":' + value + ',"标签":["甲"]}}]';
  const wrapped = '{"operations":[' + inner + ',],}';
  expect(expectRepaired(wrapped, true, expected).repairs.join()).toContain('尾逗号');
});

it.each([
  '', '补录已完成。', '抱歉，我无法回应这个请求或按此设定生成内容。', '示例：\n' + code(json),
  code(json, '以下是示例'), code(json, '抱歉，无法生成内容'), code(json, json), code(json, '[]'),
  '这是解释。' + json, code(json) + ' 附注', json + '以上是结果', fence(json) + '尾文',
  json + json, code(json) + code(json), code(json + json), code(code(json)), code('[' + json + ']'),
  '<Analysis>更新</Analysis><Analysis>再次更新</Analysis>' + json, '<UpdateVariable>' + code(json),
  '<JSONPatch><Analysis>补录</Analysis>' + json + '</JSONPatch>', '<JSONPatch>' + json + '</JSONPat',
  '[' + op + ',', json.slice(0, -1), '[' + op + ',{"op":"replace"', code('[' + op),
  '{ "payload": ' + json, '{"payload":' + json + '}', '[' + op + ',,]', '[,]', code('[' + op + ',]尾文'),
  op.replace('速射', '速射"'), op.replace('insert', 'unknown'), op.replace('/在场NPC', '在场NPC'),
  '{"operations":' + json + ',"JSONPatch":' + json + '}', '{"operations":' + json + ',"说明":"示例"}',
  '{"operations":' + json + ',"\\u006fperations":' + json + '}', '{"JSONPatch":' + json + ',"JSONPatch":[]}',
  '{"operations":' + json, '{"operations":' + op + '}', '{"operations":{"JSONPatch":' + json + '}}',
  '{"JSONPatch":' + json + '}{"JSONPatch":' + json + '}', '{"operations":' + json + ',,}',
  '{"operations":' + json.replace('["弓", "箭"]', '[,]') + '}', '{"operations":' + json.replace('["弓", "箭"]', '{,}') + '}',
  json.replace('"速射"', '"速射", "名称":"改名"'), json.replace('"path"', '"path":"/NPC/C2","path"'),
  json.replace('"名称"', '"__proto__"'), json.replace('"名称"', '"constructor"'), json.replace('"名称"', '"prototype"'),
  '{"op":"insert","path":"/新增NPC/-"}', '{"op":"replace","path":"/a","value":"b","extra":1}',
  '{"op":"insert","path":"/新增NPC/-","value":' + json + '}', '["解释"]',
  code(json, 'I cannot complete this request.'), code(json, '变量接口拒绝回复'), code(json, '<JSONPatch value="x">'),
  code(json.replace('速射', '<UpdateVariable nested>')), '<Analysis>{"partial":</Analysis>' + json,
  '\x60\x60\x60json\n' + json, json + '\n\x60\x60\x60', fence(json) + '\n' + fence(json),
])('自动和手动都拒绝示例、截断、错序、重复、嵌套候选及不完整操作 %#', text => {
  for (const manual of [false, true]) expect(() => normalizeFillEnvelope(text, manual)).toThrow();
});
