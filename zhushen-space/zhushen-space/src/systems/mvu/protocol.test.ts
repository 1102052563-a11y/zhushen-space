import { describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { buildCast, planCast } from './cast';
import { buildMvuPrompt, parseMvuReply, stripMvuUpdates } from './protocol';

const block = (json: string) =>
  `<UpdateVariable>\n<Analysis>Received a potion.</Analysis>\n<JSONPatch>\n${json}\n</JSONPatch>\n</UpdateVariable>`;
const update = (ops: unknown[]) => block(JSON.stringify(ops));
const original = {
  主角: { 生命值: 10, 标签: '新手', 'A/B~C': 2, '~1': true },
  背包: [{ 名称: '药剂' }, { 名称: '短剑' }],
  其他: { _等级: 1, 备注: '保持原样' },
};

describe('MVU 变量提示词', () => {
  it('按变量列表、更新规则、输出格式三段渲染，保留 YAML 字符串和多行值', () => {
    const data = { ...original, 日期: '2026-01-01', 描述: 'A: B\n# 备注', 可用: 'true' };
    const prompt = buildMvuPrompt(data, '---\n变量更新规则:\n  主角:\n    check:\n      - 战斗受伤时减少生命值');
    const [start, current, rules, format] = prompt.split(/^---\n/m);
    expect(start).toBe('');
    const { 背包, ...visible } = data;
    expect(load(current.match(/^<status_current_variable>\n([\s\S]+)\n<\/status_current_variable>/)![1])).toEqual({ ...visible, 物品: 背包 });
    expect(load(rules)).toEqual({ 变量更新规则: { 主角: { check: ['战斗受伤时减少生命值'] } } });
    const output = (load(format) as { 变量输出格式: { rule: string[]; format: string } }).变量输出格式;
    expect(output.rule.every(entry => typeof entry === 'string')).toBe(true);
    expect(output.format).toMatch(/^<UpdateVariable>\s*<Analysis>[\s\S]+<\/Analysis>\s*<JSONPatch>/);
    expect(output.format).toMatch(/<\/JSONPatch>\s*<\/UpdateVariable>$/);
    const example = JSON.parse(output.format.split('<JSONPatch>')[1].split('</JSONPatch>')[0]);
    expect(example).toContainEqual(expect.objectContaining({ op: 'move', from: expect.any(String), to: expect.any(String) }));
  });
});

describe('MVU JSONPatch', () => {
  it('按顺序修改数值、对象和数组，使用转义过的 JSON Pointer，原始数据不变', () => {
    const saved = structuredClone(original);
    const result = parseMvuReply('捡到药剂。\n' + update([
      { op: 'replace', path: '/主角/生命值', value: 12 },
      { op: 'delta', path: '/主角/生命值', value: -1.5 },
      { op: 'delta', path: '/主角/A~1B~0C', value: 1 },
      { op: 'replace', path: '/主角/~01', value: false },
      { op: 'insert', path: '/主角/记录', value: { 数量: 1 } },
      { op: 'move', from: '/主角/记录', to: '/背包/-' },
      { op: 'insert', path: '/背包/1', value: { 名称: '绷带' } },
      { op: 'remove', path: '/背包/2' },
      { op: 'remove', path: '/主角/标签' },
      { op: 'replace', path: '/背包/1/名称', value: '白绷带' },
    ]) + '\n', original);
    expect(result).toEqual({
      主角: { 生命值: 10.5, 'A/B~C': 3, '~1': false },
      背包: [{ 名称: '药剂' }, { 名称: '白绷带' }, { 数量: 1 }],
      其他: original.其他,
    });
    expect(original).toEqual(saved);
    expect(result.其他).not.toBe(original.其他);
  });

  it('移到同一数组的新位置时以删除后的索引为准，允许追加和空更新', () => {
    const data = { list: [1, 2, 3] };
    expect(parseMvuReply(update([
      { op: 'move', from: '/list/0', to: '/list/2' },
      { op: 'insert', path: '/list/3', value: null },
      { op: 'delta', path: '/list/0', value: 2 },
    ]), data)).toEqual({ list: [4, 3, 1, null] });
    const copy = parseMvuReply(update([]), data);
    expect(copy).toEqual(data);
    expect(copy.list).not.toBe(data.list);
  });

  it('无更新块、重复、截断、错序、尾随正文及非法 JSON 均报错', () => {
    const ok = update([]);
    for (const text of [
      '', '无变化', ok + ok, ok.slice(0, -4), ok + '尾随正文',
      ok.replace(/<Analysis>[\s\S]*?<\/Analysis>/, ''),
      ok.replace('Received a potion.', ' '), ok.replace('[]', '<JSONPatch>[]</JSONPatch>'),
      '<UpdateVariable><JSONPatch>[]</JSONPatch><Analysis>OK</Analysis></UpdateVariable>',
      block('[{}'), block('{ "op": "remove" }'), block('[1,]'),
    ]) expect(() => parseMvuReply(text, original)).toThrow(/MVU/);
  });

  it('拒绝不存在的路径、非规范数组索引及不合规操作，不保留同一批次的前置写入', () => {
    const invalid = [
      null, {}, { op: 'unknown', path: '/主角' },
      { op: 'replace', path: '/主角/生命值' },
      { op: 'replace', path: '主角/生命值', value: 2 },
      { op: 'delta', path: '/主角/标签', value: 1 },
      { op: 'delta', path: '/主角/生命值', value: '1' },
      { op: 'remove', path: '/主角', value: null },
      { op: 'remove', path: '/主角/缺失' },
      { op: 'insert', path: '/主角/生命值', value: 2 },
      { op: 'insert', path: '/缺失/下一级', value: 2 },
      { op: 'insert', path: '/主角/生命值/下一级', value: 2 },
      { op: 'insert', path: '/主角/~2', value: 2 },
      { op: 'insert', path: '/背包/3', value: null },
      { op: 'move', from: '/主角', to: '/主角/名称' },
      { op: 'move', from: '/主角/生命值', to: '/背包/4' },
      { op: 'move', from: '/主角/标签', path: '/主角/备注' },
      ...['-', '00', '01', '-1', '1.5', 'length', '2'].map(key => ({ op: 'remove', path: '/背包/' + key })),
    ];
    const data = structuredClone(original);
    for (const bad of invalid) {
      const reply = update([{ op: 'delta', path: '/主角/生命值', value: 1 }, bad]);
      expect(() => parseMvuReply(reply, data)).toThrow(/MVU/);
      expect(data).toEqual(original);
    }
    expect(() => parseMvuReply(block('[{"op":"insert","path":"/new","value":1e999}]'), data)).toThrow(/数值/);
    expect(() => parseMvuReply(update([{ op: 'delta', path: '/n', value: 1e308 }]), { n: 1e308 })).toThrow(/delta/);
  });

  it('拒绝保留键、原型链和间接修改只读字段', () => {
    for (const item of [
      { op: 'remove', path: '/toString' },
      { op: 'insert', path: '/constructor/prototype/x', value: 1 },
      { op: 'move', from: '/主角', to: '/__proto__' },
      { op: 'move', from: '/其他/_等级', to: '/主角/等级' },
      { op: 'replace', path: '/其他', value: {} },
      { op: 'remove', path: '/其他' },
      { op: 'insert', path: '/主角/新增', value: [{ ['__proto__']: { x: 1 } }] },
      { op: 'insert', path: '/主角/新增', value: { _等级: 99 } },
    ]) expect(() => parseMvuReply(update([item]), original)).toThrow(/MVU/);
    expect(Reflect.get({}, 'x')).toBeUndefined();
  });
});

describe('隐藏 MVU 更新', () => {
  it('正常正文保留原有换行，去除中间和末尾的多个块', () => {
    const text = '  正文\n<状态>\n<UpdateVariable-Guide>\n  ';
    expect(stripMvuUpdates(text)).toBe(text);
    expect(stripMvuUpdates(`上${update([])}下\n${update([])}`)).toBe('上下');
  });

  it('从开标签起隐藏流式中途的任何片段', () => {
    const tail = update([{ op: 'delta', path: '/主角/生命值', value: 1 }]);
    for (let i = 2; i <= tail.length; i++) {
      expect(stripMvuUpdates(`正文\n${tail.slice(0, i)}`)).toBe('正文');
    }
  });
});

const snapshot = () => ({
  主角: { 生命值: 10 },
  世界: { 名称: '轮回乐园', 时间: '第1天 10:00' },
  杂项: { _世界阶位: '一阶', 轮回历: '第1天 10:00', 契约者人数: 12 },
  新增NPC: [], 返场NPC: [],
});
const readonlyTier = { op: 'replace', path: '/杂项/_世界阶位', value: '二阶' };
const misplaced = {
  op: 'insert', path: '/新增NPC/-', value: { 姓名: '林川', 身份: '巡逻员', 阶位: '一阶·Lv.2|枪手' },
  新增技能: [{ 名称: '拦截', 类型: '主动', 等级: 'Lv.2', 效果: '封锁去路' }],
};

describe('完整回合的字段层级及修正说明', () => {
  it('首次单条具名记忆可以追加，不能整表改写、覆盖已有记忆或移植到其他人', () => {
    const empty = { shortTerm: [], longTerm: [], core: [] };
    const actor = { 姓名: '韩奎', 在场: true, 新增记忆: [], _记忆: empty };
    const data = { ...snapshot(), 在场NPC: { C1: actor } };
    const row = { 时间: '第一日 12:05', 地点: '栈内', 内容: '收下两份清册' };
    const op = { op: 'replace', path: '/NPC/C1/记忆', value: [row] };
    expect(parseMvuReply(update([op]), data)).toMatchObject({ 在场NPC: { C1: { 新增记忆: [row], _记忆: empty } } });
    for (const value of [[], [row, row], [{ ...row, _编号: 'C2' }], [{ 内容: '旧记忆' }]]) {
      expect(() => parseMvuReply(update([{ ...op, value }]), data)).toThrow();
    }
    for (const path of ['/NPC/韩奎/记忆', '/NPC/C1/_记忆', '/NPC/C2/记忆']) {
      expect(() => parseMvuReply(update([{ ...op, path }]), data)).toThrow();
    }
    for (const k of Object.keys(empty)) {
      const saved = { ...actor, _记忆: { ...empty, [k]: [row] } };
      expect(() => parseMvuReply(update([op]), { ...data, 在场NPC: { C1: saved } })).toThrow();
    }
  });

  it('公开 NPC 路径的清册和短期记忆可同批提交，其他受保护字段仍拒绝', () => {
    const data = { ...snapshot(), 在场NPC: { C1: { 姓名: '韩奎', 新增记忆: [], 新增物品: [] } } };
    const memory = { op: 'insert', path: '/NPC/C1/记忆/shortTerm/-', value: { time: '12:05', location: '栈内', content: '收下清册' } };
    const add = { op: 'insert', path: '/NPC/C1/物品/-', value: { 名称: '清册', _已收纳: false, 已锁定: false, _镶嵌孔: 0 } };
    const notes: string[] = [];
    expect(parseMvuReply(update([memory, add]), data, undefined, notes)).toMatchObject({
      在场NPC: { C1: { 新增记忆: [{ 时间: '12:05', 地点: '栈内', 内容: '收下清册' }], 新增物品: [{ 名称: '清册' }] } },
    });
    expect(notes.join('')).toMatch(/第2条.*_已收纳/);
    for (const changes of [{ _已收纳: true }, { _镶嵌孔: '0' }, { _锁定: false }, { 数值: { _已收纳: false } }])
      expect(() => parseMvuReply(update([{ ...add, value: { ...add.value, ...changes } }]), data)).toThrow(/保留字段/);
    const placeholder = { ...memory, value: { ...memory.value, addedAt: 0 } };
    const actor = parseMvuReply(update([placeholder]), data, undefined, notes).在场NPC as typeof data.在场NPC;
    expect(actor.C1.新增记忆).toEqual([{ 时间: '12:05', 地点: '栈内', 内容: '收下清册' }]);
    expect(notes.join('')).toContain('addedAt');
    const timestamp = { ...memory, value: { ...memory.value, addedAt: 1798285500000 } };
    const stamped = parseMvuReply(update([timestamp]), data, undefined, notes).在场NPC as typeof data.在场NPC;
    expect(stamped.C1.新增记忆).toEqual(actor.C1.新增记忆);
    const source = { ...snapshot(), 在场NPC: { C1: { _记忆: { shortTerm: [timestamp.value] } } } };
    const prompt = buildMvuPrompt(source, '');
    expect(prompt).toContain('收下清册');
    expect(prompt).not.toContain('1798285500000');
    expect(source.在场NPC.C1._记忆.shortTerm[0].addedAt).toBe(1798285500000);
    for (const addedAt of [1, '0', false, null, -1, 1798285500000.5])
      expect(() => parseMvuReply(update([{ ...memory, value: { ...memory.value, addedAt } }]), data)).toThrow();
    for (const invalid of [{ ...memory, path: '/NPC/C1/记忆/core/-' }, { ...memory, op: 'replace' },
      { ...memory, value: { ...memory.value, 内容: '冲突' } }, { ...memory, value: { ...memory.value, id: 1 } }])
      expect(() => parseMvuReply(update([invalid]), data)).toThrow();
    expect(data.在场NPC.C1.新增记忆).toEqual([]);
  });

  it('只把原编号的短期记忆追加映射到新增队列，原记忆列表与读写锁不变', () => {
    const data = { ...snapshot(), 在场NPC: { C1: { 姓名: '韩奎', 新增记忆: [], _记忆: { shortTerm: [{ content: '旧记录' }] } } } };
    const entry = { op: 'insert', path: '/NPC/C1/_记忆/shortTerm/-', value: { content: '说明催交办法' } };
    const notes: string[] = [];
    const next = parseMvuReply(update([entry]), data, undefined, notes);
    expect(next.在场NPC).toMatchObject({ C1: { 新增记忆: [{ 内容: '说明催交办法' }], _记忆: data.在场NPC.C1._记忆 } });
    expect(notes.join('')).toContain('shortTerm');
    expect(data.在场NPC.C1.新增记忆).toEqual([]);
    for (const path of ['/NPC/C1/_记忆/core/-', '/NPC/C1/_记忆/longTerm/-', '/NPC/C1/_记忆/shortTerm/0',
      '/NPC/C9/_记忆/shortTerm/-', '/自定义变量/_记忆/shortTerm/-'])
      expect(() => parseMvuReply(update([{ ...entry, path }]), data)).toThrow();
    for (const op of ['replace', 'remove', 'delta'])
      expect(() => parseMvuReply(update([{ ...entry, op }]), data)).toThrow();
    expect(() => parseMvuReply(update([entry]), data, () => {})).toThrow();
    expect(() => parseMvuReply(update([{ ...entry, value: { content: '正文', _id: 'C1' } }]), data)).toThrow();
  });

  it('已被本轮输入提及的场外 NPC 需核对返场，不据此自动召回', () => {
    const prompt = (在场: boolean) => buildMvuPrompt({ ...snapshot(), 在场NPC: { C1: { 在场 } } }, '', { compactProtocol: true });
    expect(prompt(false)).toContain('只改外观、状态或记忆不会返场');
    expect(prompt(true)).not.toContain('只改外观、状态或记忆不会返场');
    for (const json of [true, false]) for (const 在场 of [true, false]) {
      const example = buildMvuPrompt({ ...snapshot(), 在场NPC: { C1: { 在场 } } }, '', { json, brief: true });
      expect(example).toContain(JSON.stringify({ op: 'replace', path: '/NPC/原编号/在场', value: !在场 }));
    }
  });

  it('库存核对只注入有主角物品的完整更新，兼容两种输出格式', () => {
    const bag = { 背包: { I_B1_01: { 名称: '棉布', 数量: 1 } } };
    for (const json of [true, false]) {
      const options = { json, compactProtocol: json };
      expect(buildMvuPrompt({ ...snapshot(), ...bag }, '', options)).toContain('非交易用尽时');
      expect(buildMvuPrompt(bag, '', options)).not.toContain('非交易用尽时');
      const full = buildMvuPrompt({ ...snapshot(), ...bag, 交易事件: [], 任务: {} }, '', options);
      expect(full).toContain('实际归还或转交用转移');
      expect(full).toContain('亲见、转述和猜测');
    }
  });

  it('正式模板为仅含一个完整人物对象的插入操作，原生校验无需修正', () => {
    const before = buildCast('').data;
    const data = { ...snapshot(), ...before };
    const format = load(buildMvuPrompt(data, '').split(/^---\n/m)[3]) as { 变量输出格式: { rule: string[]; format: string } };
    const output = format.变量输出格式;
    expect(output.rule.every(r => typeof r === 'string')).toBe(true);
    const notes: string[] = [];
    const result = parseMvuReply(output.format, data, undefined, notes);
    expect(notes).toEqual([]);
    expect(result.新增NPC).toMatchObject([{ 姓名: '林川', 身份: '巡逻员', 阶位: '一阶·Lv.2|巡逻员',
      新增技能: expect.any(Array), 新增物品: expect.any(Array), 新增天赋: expect.any(Array) }]);
    expect(() => planCast(before, { ...before, 新增NPC: result.新增NPC }, '巡逻员林川持枪走到你面前，伸手核验证件。')).not.toThrow();
    const partial = buildMvuPrompt({ 在场NPC: { C1: { 新增技能: [] } } }, '只允许追加技能');
    expect(partial).not.toMatch(/林川|\/新增NPC|\/返场NPC|主角档案|世界时间/);
  });

  it('空操作无报告，受限补录和子表不放宽，完整快照才在原卡入口之后纠正', () => {
    const data = snapshot(), before = structuredClone(data), notes: string[] = ['原回执'];
    const code = update([readonlyTier, misplaced, { op: 'replace', path: '/杂项/契约者人数', value: '10' }]);
    const next = parseMvuReply(code, data, undefined, notes);
    expect(next.新增NPC).toEqual([{ ...misplaced.value, 阶位: '一阶·Lv.2|巡逻员', 新增技能: misplaced.新增技能 }]);
    expect(next.杂项).toMatchObject({ _世界阶位: '一阶', 契约者人数: 10 });
    expect(data).toEqual(before);
    expect(notes).toHaveLength(5);
    expect(notes[0]).toBe('原回执');
    expect(notes.slice(1).map(s => s.slice(0, 3))).toEqual(['第1条', '第2条', '第2条', '第3条']);
    parseMvuReply(update([]), data, undefined, notes);
    expect(() => parseMvuReply(code, data, () => {}, notes)).toThrow(/第2条.*多余字段 技能/);
    expect(() => parseMvuReply(code, { ...data, 世界: undefined }, undefined, notes)).toThrow(/第1条.*_世界阶位.*只读/);
    expect(() => parseMvuReply(update([misplaced]), { ...data, 世界: undefined })).toThrow(/第1条.*多余字段 技能/);
    expect(() => parseMvuReply(update([readonlyTier]), data, () => {}, notes)).toThrow(/只读/);
    expect(notes).toHaveLength(5);

    const oldCard = update([{ ...misplaced, op: 'add', path: '/人物档案库/char_01' }]);
    const converted = parseMvuReply(oldCard, data);
    expect(converted.新增NPC).toMatchObject([{ UID: 'char_01', 新增技能: misplaced.新增技能 }]);
    expect(() => parseMvuReply(oldCard, data, () => {})).toThrow(/第1条.*op/);
  });

  it('修正后遇到结构或路径错误仍按原序号定位，整批无写入、无成功回执', () => {
    const data = snapshot(), notes: string[] = [];
    const run = (bad: unknown) => parseMvuReply(update([readonlyTier, misplaced, bad]), data, undefined, notes);
    expect(() => run({ ...misplaced, 新增技能: '非法文本' })).toThrow(/第3条.*\/NPC\/-.*多余字段.*技能.*value/);
    expect(() => run({ op: 'delta', path: '/主角/生命值', value: '三点' })).toThrow(/第3条.*\/主角\/生命值.*value.*数字/);
    expect(() => run({ op: 'replace', path: '/世界/天气', value: '雨' })).toThrow(/第3条.*\/世界\/天气.*目标路径不存在/);
    expect(() => run({ op: 'move', from: '/主角/生命值', to: '/新增NPC/9' })).toThrow(/第3条.*from.*\/主角\/生命值.*to.*\/NPC\/9.*越界/);
    expect(() => run({ op: 'replace', path: '/主角/生命值' })).toThrow(/第3条.*生命值.*缺少 value/);
    expect(notes).toEqual([]);
    expect(data).toEqual(snapshot());
  });

  it('错误只暴露有长度限制的路径名和字段名，不包含原始值或任意操作名', () => {
    const secret = 'sk-never-print-this';
    for (const op of [
      { op: secret, path: '/主角/生命值', value: secret },
      { op: 'delta', path: '/主角/' + secret, value: secret },
      { op: 'replace', path: '/主角/生命值', value: 9, [secret]: secret },
      { op: 'replace', path: '/主角/\n<invalid>' + secret, value: secret },
    ]) {
      let message = '';
      try { parseMvuReply(update([op]), snapshot()); }
      catch (e) { message = String(e); }
      expect(message).toContain('第1条');
      expect(message).not.toContain(secret);
      expect(message).not.toMatch(/[<>\n]/);
    }
  });
});
