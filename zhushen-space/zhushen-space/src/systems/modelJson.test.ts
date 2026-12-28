import { describe, expect, it } from 'vitest';
import { parseLastObjectReply, parseSingleObjectReply } from './modelJson';

describe('技能树与副职业回复', () => {
  it('描述中的花括号不会截断外层对象', () => {
    const data = { description: 'x{y', nodes: [{ name: 'A' }] };
    expect(parseLastObjectReply(JSON.stringify(data))).toEqual(data);
  });

  it('识别单双引号，正确处理转义引号及末尾反斜杠', () => {
    const data = { label: 'A " } B', description: "owner's {", nodes: [{ name: 'C\\' }] };
    expect(parseLastObjectReply('示例 {"name":"X"} 结果 ' + JSON.stringify(data) + '。')).toEqual(data);
    expect(parseLastObjectReply("{name:'x{y',}")).toEqual({ name: 'x{y' });
  });

  it('按最后一个含对象的代码块取值，跳过其他代码块和尾注', () => {
    const reply = '```json\n{"v":1}\n```\n```JSON\n{"v":2} {"v":3}\n```\n```text\nend\n``` {"v":4}';
    expect(parseLastObjectReply(reply)).toEqual({ v: 3 });
  });

  it('前文零碎的括号和引号不影响最后的完整对象', () => {
    expect(parseLastObjectReply('示例 " { … {"name":"A"} 最终 {name:"B",}')).toEqual({ name: 'B' });
  });
});

describe('成就与称号回复', () => {
  it('单个对象沿用宽松语法，保留完整层级', () => {
    expect(parseSingleObjectReply("结果：```json\n{name:'甲',extra:{value:2,},}\n```。"))
      .toEqual({ name: '甲', extra: { value: 2 } });
  });

  it('多个候选不擅自挑选最后一个', () => {
    expect(parseSingleObjectReply('{"name":"甲"} {"name":"乙"}')).toBeUndefined();
  });
});

it('空回复与截断对象交给原调用点处理失败', () => {
  for (const parse of [parseSingleObjectReply, parseLastObjectReply]) {
    for (const text of ['', '无结果', '{"name":"未闭合"']) expect(parse(text)).toBeUndefined();
  }
});
