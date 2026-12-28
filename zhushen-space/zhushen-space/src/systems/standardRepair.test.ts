import { beforeEach, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { completeEvolutionCommands as parse, parseEvolutionJson } from './evolutionRequest';
import { requestEvolutionCommands } from './requestEvolutionCommands';
import { parseAllCharCommands, parseAllItemCommands, parseAllStateUpdates } from './stateParser';
import { generationLog, generationScope, receivedGeneration } from './generationDiagnostics';
import { profileMessages } from './modelPrompts';
import { currentSettings } from './retiredConfig';
import { repairEvolutionText } from './standardRepair';

beforeEach(() => generationLog.clear());

it('中英文键、尾逗号、中文标点和多行函数只修复语法，保留引号中的原句', () => {
  const body = [
    '\x60\x60\x60javascript', '1. CreateItem（｛持有人：“B1”，物品：｛',
    '名称：‘乌木（短）弓’，分类：‘武器’，效果："命中：敌人，眩晕（1 秒），尾随 ,}",',
    '数量：2，｝｝）；', '\x60\x60\x60',
  ].join('\n');
  const report = vi.fn();
  const text = parse(body, '物品', false, report);
  expect(parseAllItemCommands(text).map(c => c.data)).toEqual([
    { owner: 'B1', item: { name: '乌木（短）弓', category: '武器', effect: '命中：敌人，眩晕（1 秒），尾随 ,}', quantity: 2 } },
  ]);
  expect(report).toHaveBeenCalledOnce();
  expect(parse(text, '物品', false, report)).toBe(text);
  expect(report).toHaveBeenCalledOnce();
});

it('长回复中两条主角记忆的对象末尾多出分号，原文留档、逐行报告，不追加纠错请求', async () => {
  const contents = ['教官说：“回收(半价)；寄售(抽税)。”门牌上的符号是 "; }，尾部保留；', '拒绝赊账；日后另行询价。'];
  const commands = contents.map(content => 'addMemory("B1",' + JSON.stringify({ time: '10:30', location: '训练厅', description: '', content }) + ')');
  const state = '<state>\ncharacter.B1.location = "训练厅"\ncharacter.B1.appearance = "外套齐整；手心泛红"\n</state>\n';
  const raw = state + '<upstore>\n' + commands.map((line, i) => line.slice(0, -2) + (i ? '；' : ';') + '})').join('\n') + '\n</upstore>';
  const endpoint = { ...useSettings.getState().api, modelId: 'test', apiKey: 'mock', baseUrl: 'https://local.test' };
  const traceId = receivedGeneration({ label: '主角演化', reply: raw, status: 200 });
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: endpoint, content: raw, traceId });
  const settings = vi.spyOn(useSettings, 'getState').mockReturnValue({
    ...useSettings.getState(), variableAutoRepair: true, variableJson: false,
  });
  try {
    const result = await requestEvolutionCommands('主角', [endpoint], '档案', '训练', { current: () => true }, generationScope());
    expect(send).toHaveBeenCalledOnce();
    expect(result?.corrected).toBe(false);
    expect(result?.cleanReply).toBe(state + '<upstore>\n' + commands.join('\n') + '\n</upstore>');
    expect(parseAllCharCommands(result!.cleanReply)).toMatchObject(contents.map(content => ({ type: 'addMemory', charId: 'B1', payload: { content } })));
    const event = generationLog.snapshot()[0];
    expect(event).toMatchObject({ reply: raw, problem: '' });
    expect(event.repairs?.filter(note => note.includes('分号'))).toHaveLength(2);
  } finally { send.mockRestore(); settings.mockRestore(); }
});

it('NPC 和物品只移除紧邻对象末尾的单个分号，字符串和完整指令不变', () => {
  const report = vi.fn();
  const npc = parse('<upstore>add("C1",{"4":"已包扎；留观"; })</upstore>', 'NPC 重点演化', false, report);
  expect(npc).toBe('<upstore>add("C1",{"4":"已包扎；留观"})</upstore>');
  const item = parse('createItem（｛owner：“B1”，item：｛name：“绷带”，effect：“缠两圈；压紧;｝”，quantity：2；｝｝）', '物品', false, report);
  expect(parseAllItemCommands(item)[0].data.item).toEqual({ name: '绷带', effect: '缠两圈；压紧;｝', quantity: 2 });
  expect(report.mock.calls.every(([notes]) => notes.join().includes('分号'))).toBe(true);
  expect(parse(item, '物品', false, report)).toBe(item);
  expect(report).toHaveBeenCalledTimes(2);
});

it.each([
  '{"name":"药";"quantity":2}', '{"name":"药";;}', '{"name":"药",;}', '{"name":"药","quantity":;}', '{;}',
  '{"name":"药","quantity":1,"quantity":2;}', '{"name":"药","tags":["恢复";]}', '{"name":"药";',
  '{"name":"药;}', '{"name":"药","effect":"de(1)";}', '{"name":"药";destroyItem({name:"药"})}',
])('尾分号修复不掩盖缺值、截断、冲突和嵌套指令 %s', value => {
  const report = vi.fn();
  expect(() => parse('<upstore>createItem(' + value + ')</upstore>', '物品', false, report)).toThrow();
  expect(report).not.toHaveBeenCalled();
});

it('裸 JSON、任务、正文和 MVU 不继承演化指令对象的分号兼容', () => {
  expect(parseEvolutionJson('{"kits":[];}')).toBeNull();
  expect(() => parse('add("T_1",{"进度":"完成";})', '任务')).toThrow();
  expect(() => repairEvolutionText('<upstore>add("C1",{"4":"已包扎";})</upstore>', '正文')).toThrow();
  const update = '<UpdateVariable><JSONPatch>[{"op":"remove","path":"/任务/T_1";}]</JSONPatch></UpdateVariable>';
  expect(repairEvolutionText(update, '主角')).toBe(update);
});

it('只为参数完整的单块补漏标签，兼容一行多条和错位的引号', () => {
  const reply = '<upstore>consumeItem({itemId:"I_B1_1",quantity:2}); createItem({name:"药瓶",quantity:1})';
  expect(parseAllItemCommands(parse(reply, '物品')).map(c => c.type)).toEqual(['consumeItem', 'createItem']);
  expect(parse('hp.B1 －＝ 4</state>', '主角')).toBe('<state>hp.B1 -= 4</state>');
  expect(parseAllStateUpdates(parse('scene.C1 ＝ “离场”', 'NPC 整体演化'))[0].value).toBe('exit');
  expect(parse('npc.C1 = {\nn:"甲|男"\n}', 'NPC')).toContain('{"n":"甲|男"}');
  expect(parse('＜upstore＞addSkill（"B1"，{name:"招架",level:2,}）＜／upstore＞', '主角')).toContain('addSkill("B1",');
});

it('任务与时间混在同一返回，行内证据不改字，天气块独立保留', () => {
  const output = parse('<upstore>\ntimeLocation.weather ＝ “小雨”\nSETTASK（｛编号：“T_1”，名称：“护送，出城”｝）\n</upstore><weatherfx>.snow{color:red}</weatherfx>', '杂项', true);
  expect(output).toContain('timeLocation.weather = "小雨"');
  expect(output).toContain('setTask({"编号":"T_1","名称":"护送，出城"})');
  expect(output).toContain('<weatherfx>.snow{color:red}</weatherfx>');
  expect(parse('add("T_1", {progress:"行至驿站"})', '杂项', true)).toContain('<upstore>');
});

it.each([
  '<state>hp.B1 -= 2</state><upstore>createItem({name:"短剑"})',
  '<upstore>consumeItem({itemId:"I_B1_1"})\ncreateItem({name:"短剑", quantity:})</upstore>',
  'createItem({item:{name:"碎片",quantity:2},quantity:3})',
  'createItem({name:"剑",quantity:-1})',
  'createItem({name:"剑",quantity:2,数量:1})',
  'createItem({name:"剑",quantity:2,quantity:1})',
  'createItem({name:"剑",__proto__:{}})',
  'createItem({name:"剑",数量:1',
  'createItem({name:"剑",effect:"de(1)"})',
  '<reasoning>createItem({name:"推演"})',
  '举例说明\ncreateItem({name:"示例"})',
  '<UpdateVariable>createItem({name:"跨模式"})</UpdateVariable>',
  'add("T_1", {progress:"到达"})',
  'createItem({name:"剑"})\n我无法确定接下来的消耗。',
])('对截断、冲突、非指令和跨模式内容拒绝自动执行 %s', raw => {
  expect(() => parse(raw, '物品')).toThrow();
});

it('转账保留付款人和币种，库存修改必须是总量', () => {
  const output = parse([
    "transferCurrency({转出:'B1',转入:'C1',币种:'灵魂钱币',金额:7})",
    'updateItemQuantity({物品ID:"I_B1_1",数量:8})',
    'consumeItem({名称:"药水","5":"3"})',
  ].join('\n'), '物品');
  expect(parseAllItemCommands(output).map(c => c.data)).toEqual([
    {from:'B1',to:'C1',type:'灵魂钱币',amount:7}, {itemId:'I_B1_1',newQuantity:8}, {name:'药水',quantity:3},
  ]);
  const thousands = parseAllItemCommands(parse('createItem({item:{"1":"灵魂钱币","5":"7,000"}})', '物品'));
  expect(thousands[0].data.item['5']).toBe('7000');
  expect(parse('cur.add 乐园币 30', '物品')).toContain('<edit>');
});

it.each([
  'transferCurrency({金额:7})',
  'transferCurrency({from:"B1", type:"未知", amount:7})',
  'destroyItem({名称:"药水",数量:1})',
  '以下只是示例，不要执行：\n＜upstore＞destroyItem（｛名称：“药水”｝）＜/upstore＞',
  '<upstore>无法确认结果</upstore>',
  '<upstore>createItem({name:"药水"})</upstore>\nconsumeItem({名称:"药水"})',
  '<UpdateVariable><upstore>destroyItem({"name":"药水"})</upstore></UpdateVariable>',
])('歧义和缺项不应执行一半 %s', raw => expect(() => parse(raw, '物品')).toThrow());

it('多段杂项按原顺序合在一个区块内', () => {
  const out = parse('<upstore>timeLocation.weather = "阴"</upstore><upstore>add("T_1",{progress:"抵达"})</upstore>', '杂项', true);
  expect(out.match(/<upstore>/g)).toHaveLength(1);
  expect(out).toContain('"阴"\nadd("T_1"');
});

it('独立 JSON 只提取完整且唯一的对象，不能从推演或断裂的列表打捞', () => {
  expect(parseEvolutionJson('<analysis>{示例:1}</analysis>｛kits：[{npcId：“C1”，equip:[],}],｝')).toEqual({ kits: [{ npcId: 'C1', equip: [] }] });
  for (const bad of ['{"kits":[{"npcId":"C1"}', '[{"kits":[]}', '{"kits":[]}{"kits":[]}', '<think>{"kits":[]}']) {
    expect(parseEvolutionJson(bad)).toBeNull();
  }
});

it('两个并行演化按 traceId 记录，后续事务失败仍保留修复措施与原始返回', () => {
  const scope = generationScope();
  const content = 'hp.B1 －＝ 4';
  const traceId = receivedGeneration({ label: '主角', reply: content });
  scope.watch({ content, traceId });
  receivedGeneration({ label: '物品', reply: '物品回复' });
  parse(content, '主角', false, scope.repairs);
  expect(generationLog.snapshot()[0].repairs).toBeUndefined();
  expect(generationLog.snapshot()[1].repairs).toContain('为独立指令补上 <state> 标签');
  scope.fail(Error('写入失败'));
  expect(generationLog.snapshot()[0]).toMatchObject({ id: traceId, problem: '写入失败', reply: content, repairs: expect.any(Array) });
});

it.each(['gemini', 'deepseek'] as const)('%s 的普通与合并总结预设都保留任务和输出约束', profile => {
  for (const task of ['worldEvolution', 'worldWithSummary', 'itemEvolution'] as const) {
    const text = profileMessages(task, profile, [{ role: 'user', content: '本轮' }]).map(m => m.content).join('\n');
    expect(text).toContain('<upstore>');
    if (task === 'itemEvolution') expect(text).toContain('JSON');
    else expect(text).toContain('任务');
    if (task === 'worldWithSummary') expect(text).toContain('<storySummary>');
    expect(text).not.toMatch(/综合对账|独立任务演化/);
  }
});

it('仅旧任务接口在用时转给杂项，已有杂项优先，旧独立预算、复核、对账不再生效', () => {
  expect(currentSettings({
    apiRoutes: { misc: ['keep'], quest: ['old'], audit: ['bad'], questReview: ['bad'] },
    apiRouteProfiles: [{ routes: { quest: ['old'], misc: [] } }],
    phaseSched: { quest: { every: 2 }, audit: {} },
  })).toMatchObject({ apiRoutes: { misc: ['keep'] }, apiRouteProfiles: [{ routes: { misc: ['old'] } }], phaseSched: { misc: { every: 2 } } });
  expect(currentSettings({ apiRoutes: { quest: ['old'], audit: ['bad'] } }).apiRoutes).toEqual({ misc: ['old'] });
});

it('纯正文不识别裸指令，MVU 不修正常规指令', () => {
  const raw = 'createItem({name:"示例"})';
  expect(repairEvolutionText(raw, '正文')).toBe(raw);
  const mvu = '<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
  expect(repairEvolutionText(mvu, '正文')).toBe(mvu);
});
