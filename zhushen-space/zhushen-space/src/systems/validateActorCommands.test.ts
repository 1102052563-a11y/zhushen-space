import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { buildPlayerSystemPrompt, extractPlayerPresetFromJson, usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import { useCharacters } from '../store/characterStore';
import { completeEvolutionCommands as parse, evolutionSampling } from './evolutionRequest';
import { settlePlayerReply } from './evolutionSettlement';
import { TurnSettlement } from './turnSettlement';
import { clearTurnChanges } from './turnChanges';
import { repairEvolutionText } from './standardRepair';
import { parseAllItemCommands } from './stateParser';

const player = usePlayer.getState();
const characters = useCharacters.getState();
const settings = useSettings.getState();
afterEach(() => {
  usePlayer.setState(player, true);
  useCharacters.setState(characters, true);
  useSettings.setState(settings, true);
  clearTurnChanges();
});

it('主角和物品使用变量温度，保留正文的输出长度，采样不跟正文变化', () => {
  const preset = { ...settings.textPresets[0], id: 'test', temperature: 1.4, top_p: 0.88, max_tokens: 18500 };
  useSettings.setState({ variableTemperature: 0, textPresets: [preset], activeTextPresetId: 'test' });
  expect(evolutionSampling()).toEqual({ temperature: 0, max_tokens: 18500 });
});

it('只适配旧版内置规则，保留用户加入的内容和禁用状态', () => {
  const current = extractPlayerPresetFromJson(readFileSync('public/presets/player.json', 'utf8'))!;
  expect(current.version).toBe(146);
  const rule = current.entries.find(e => e.identifier === 'player-output')!;
  const old = { ...rule, content: [
    '# 输出格式', '<state>', '// cr/hp/mp/ca/pr 或 character(s).* 逐行赋值；无则留空',
    '</state>', '', '<upstore>', '// add/addSkill/addTrait/de... 等 legacy 函数；无则留空',
    '</upstore>', '', '无变化则输出空标签：<state></state><upstore></upstore>', '',
  ].join('\n') };
  expect(buildPlayerSystemPrompt([old])).toBe(rule.content);
  const custom = { ...old, content: old.content + '自定义规则' };
  expect(buildPlayerSystemPrompt([custom, { ...rule, enabled: false }])).toBe(custom.content);
  const prompt = buildPlayerSystemPrompt(current.entries);
  expect(prompt).toContain('character.B1.location = "驿站外的石桥"');
  expect(prompt).not.toMatch(/唯一任务是在 <upstore>|可以据此对既有物品输出 equipItem/);
  expect(prompt).not.toMatch(/必须回写第2列|同步更新第2列|阶位·Lv.X\|准确世界身份/);
});

it('真实演化回包同时保存身份、位置、外观、状态、成就、经历和短期记忆', () => {
  const input = [
    '<state>',
    'character.B1.location = "轮回乐园·14089号专属房间"',
    'character.B1.identity.contractorId = "NO.14089"',
    'character.B1.baseAppearance = "青年"',
    '</state>', '<upstore>',
    'add("B1", {"2":"一阶·Lv.1|轮回乐园契约者","16":"坐下｜粗麻衬衫｜轮回乐园·14089号专属房间｜身高178｜黑色短发","19":"1boy, black hair"})',
    'addStatus("B1",{"name":"契约者适应期","duration":"2小时15分钟"})',
    'addAchievement("B1",{"id":"ACH_0001","name":"初入轮回","desc":"绑定烙印"})',
    'addDeed("B1",{"time":"轮回乐园适应期 00:45","location":"轮回乐园·交易广场","description":"识破契约"})',
    'addMemory("B1",{"time":"00:45","location":"交易广场","content":"药剂价格"})',
    '</upstore>',
  ].join('\n');
  const result = parse(input, '主角');
  expect(result.match(/14089号专属房间/g)).toHaveLength(1);
  expect(parse(result, '主角')).toBe(result);
  settlePlayerReply(new TurnSettlement(8), result, '抵达轮回乐园', '抵达轮回乐园');
  const { profile, achievements } = usePlayer.getState();
  expect(profile).toMatchObject({
    location: '轮回乐园·14089号专属房间', contractorId: 'NO.14089', identity: '轮回乐园契约者',
    baseAppearance: '青年', appearance: '粗麻衬衫；身高178；黑色短发', imageTags: '1boy, black hair',
  });
  expect(profile.statusEffects.some(s => s.name === '契约者适应期')).toBe(true);
  expect(achievements.some(a => a.id === 'ACH_0001')).toBe(true);
  expect(profile.deedLog.at(-1)).toMatchObject({ description: '识破契约', location: '轮回乐园·交易广场' });
  expect(useCharacters.getState().characters.B1.memory?.shortTerm.at(-1)).toMatchObject({ content: '药剂价格', time: '00:45' });
});

it('旧列只提取身份，不会按展示值升级、加点或覆盖不同地点', () => {
  const add = '<upstore>add("B1",{"2":"九阶·Lv.90｜向导"})</upstore>';
  const result = parse(add, '主角');
  expect(result).not.toMatch(/Lv|\.level|\.tier/);
  settlePlayerReply(new TurnSettlement(9), result, '担任向导', '担任向导');
  expect(usePlayer.getState().profile).toMatchObject({
    identity: '向导', level: player.profile.level, tier: player.profile.tier, attrPoints: player.profile.attrPoints,
  });
  expect(() => parse(add + '<state>character.B1.identity.role = "商人"</state>', '主角')).toThrow('冲突');
  expect(() => parse('<state>当前位置：村口</state><upstore>add("B1",{"16":"站立｜长衫｜石桥｜身高178｜黑发"})</upstore>', '主角')).toThrow('冲突');
  expect(() => parse('<upstore>add("B1",{"2":"一阶|向导","999":"归属"})</upstore>', '主角')).toThrow('旧列「999」');
  expect(() => parse('<upstore>addDeed("B1",{"time":"今天"})</upstore>', '主角')).toThrow('description');
  expect(() => parse('<upstore>addMemory("B1",{"time":"今天"})</upstore>', '主角')).toThrow('content');
});

it.each([
  ['add("B1", {"31":true})', ''],
  ['add("B1", {"31":false,"16":"外套"})', 'character.B1.battleState = true'],
  ['', 'character.B1.inCombat = false'],
])('主角回复中多余的布尔战斗开关不丢失同批身份、位置和记忆 %s%s', (legacy, field) => {
  const report = vi.fn();
  const reply = '<state>\ncharacter.B1.location = "大厅"\ncharacter.B1.identity.role = "抢修队员"\n' + field +
    '\n</state>\n<upstore>\ndeStatus("B1","钝击震荡")\n' + legacy + '\naddMemory("B1",{"content":"交还借用工具"})\n</upstore>';
  const valid = parse(reply, '主角', false, report);
  expect(valid).not.toMatch(/"31"|battleState|inCombat/);
  if (legacy.includes('外套')) expect(valid).toContain('"16":"外套"');
  expect(valid).toContain('抢修队员');
  expect(valid).toContain('deStatus("B1","钝击震荡")');
  expect(valid).toContain('交还借用工具');
  expect(report).toHaveBeenCalled();
  expect(parse(valid, '主角')).toBe(valid);
  settlePlayerReply(new TurnSettlement(9), valid, '警局大厅', '警局大厅');
  expect(usePlayer.getState().profile.location).toBe('大厅');
});

it('不把未知列、其他角色、非布尔战斗字段与同行指令视为可忽略的战斗开关', () => {
  for (const command of ['<upstore>add("B1",{"31":true,"98":"晋级"})</upstore>', '<upstore>add("B1",{"31":"true"})</upstore>',
    '<upstore>add("C2",{"31":false})</upstore>', '<state>character.B1.battleState = true hp.B1 += 60</state>',
    '<state>character.B1.inCombat = "疗伤"</state>']) {
    expect(() => parse('<state>character.B1.location = "大厅"</state>' + command, '主角')).toThrow();
  }
});

it('带标签的明确位置与外观可本地规范，写入 B1 并保留正文中的标点', () => {
  const report = vi.fn();
  const result = parse('＜state＞当前位置：四方世界·边境林道（灰石村东北）\n当前外观＝“短发，深色斗篷”；＜／state＞', '主角', false, report);
  expect(report).toHaveBeenCalledOnce();
  expect(parse(result, '主角', false, report)).toBe(result);
  expect(report).toHaveBeenCalledOnce();
  settlePlayerReply(new TurnSettlement(3), result, '走到边境林道', '走到边境林道');
  expect(usePlayer.getState().profile).toMatchObject({ location: '四方世界·边境林道（灰石村东北）', appearance: '短发，深色斗篷' });
  const valid = '<state>character.B1.location = "山谷"</state>';
  expect(parse(valid, '主角')).toBe(valid);
  expect(parse('EP.b1 －＝ 4', '主角')).toBe('<state>mp.B1 -= 4</state>');
});

it('仅含合法旧列、限时状态或声誉的独立指令块也能结算', () => {
  const result = parse('<upstore>add("B1",{"16":"站立|蓝衫|石桥|高挑|黑发"})</upstore>' +
    '<upstore>addStatus（“B1”，{name:“轻伤”,duration:“1小时”}）</upstore>', '主角');
  const changes = settlePlayerReply(new TurnSettlement(4), result, '受伤后抵达石桥', '受伤后抵达石桥');
  expect(changes.attributes).toBe(2);
  expect(usePlayer.getState().profile.location).toBe('石桥');
  expect(usePlayer.getState().profile.statusEffects.some(s => s.name === '轻伤')).toBe(true);
  expect(parse('deStatus("B1","轻伤")', '主角')).toContain('<upstore>');
  expect(parse('repute("民间","+1","众人目睹")', '主角')).toContain('<upstore>');
});

it.each([
  '<state>时间结算：+170分钟\n当前位置：四方世界·西部边境领\n体力状态：轻度消耗\n世界之源：0%（本回合+0%）</state>',
  '<state>当前位置：灰石村</state><upstore>【获得】\n- 深褐色连帽斗篷</upstore>',
  '<state>hp.B1 -= 2\n【情报】\n巡路民兵求助</state>',
  '<state>character.B1.location = "村口"\ncharacter.B1.unknown = 1</state>',
  '<state>当前位置：村口｜天气：雨</state>',
  '<state>当前位置：无变化</state>',
  '当前位置：村口',
  '<state>character.B1.location = "村口</state>',
  '<state>character.B1.worldSource += 1.2.4</state>',
  '<state>hp.B1 -= 4\nhp -= 5</state>',
  '<state>当前位置：河口</state><upstore>add("B1",{"16":"站立|蓝衫|村口|高挑|黑发"})</upstore>',
  '<state>character.B1.location = "character.B1.level = 3"</state>',
  '<state>HP.B1 -= 5</state><upstore>addStatus("C1",{"name":"轻伤"})</upstore>',
  '<upstore>add("B1",{"16":"外套","9":{"skills":[]}})</upstore>',
  '<upstore>addStatus("B1",{"name":"轻伤","effect":"character.B1.level = 25"})</upstore>',
  '<upstore>addSkill("C1",{"name":"轻功"})</upstore>',
  '<upstore>addSkill("B1",{"name":"轻功"})\n【获得】短刀</upstore>',
  '<edit>skill.add B1 {name:"格挡"}\nitem.use 药水 x3</edit>',
  '<state>乐园币 += 200</state>',
  '<state>eq.B1 = weapon:right:I_B1_01</state>',
  '<state>hp.C1 -= 4</state>',
  '<state></state>【获得】道具',
])('主角阶段拒绝说明、含糊赋值、重复及越权，不能部分通过 %s', raw => {
  expect(() => parse(raw, '主角')).toThrow();
});

it('物品阶段使用独立的钱包扫描，并逐行拒绝越权字段', () => {
  const wallet = '<state>currency.魂币 -= 2</state>';
  expect(parse(wallet, '物品')).toBe(wallet);
  expect(() => parse('<state>乐园币 += 2\ncharacter.B1.level = 3</state>', '物品')).toThrow();
  expect(() => parse('<state>乐园币 += 不确定</state>', '物品')).toThrow();
});

it('完整独立的 Markdown 复制文本仅清理行边界，保留字段里的实体、斜线和字符串转义', () => {
  const report = vi.fn();
  const reply = [
    '\\<state>\\', '&#x20;&#x20;character.B1.location = "石桥&#x20;东侧"\\', '\\</state>\\',
    '\\', '\\<upstore>\\', '  &#x20;deStatus("B1","轻伤")\\', '\\</upstore>\\',
  ].join('\r\n');
  const text = parse(reply, '主角', false, report);
  expect(text).toContain('character.B1.location = "石桥&#x20;东侧"');
  expect(text).toContain('deStatus("B1","轻伤")');
  expect(report).toHaveBeenCalledWith(expect.arrayContaining(['还原复制时转义的标签、换行或缩进']));
  expect(parse(text, '主角')).toBe(text);
  const narrative = '以下是抄录的片段\n' + reply.replaceAll('\r\n', '\n');
  expect(repairEvolutionText(narrative, '正文')).toBe(narrative);
  const effect = '路径 C:\\旅店\\、字面量 &#x20; 和行内换行\n结束';
  const copy = ['\\<upstore>\\', '&#x20;createItem(' + JSON.stringify({ name: '路引', effect }) + ')\\', '\\</upstore>'].join('\n');
  expect(parseAllItemCommands(parse(copy, '物品'))[0].data.effect).toBe(effect);
});

it.each([
  '以下只是示例\n\\<state>\\\nhp.B1 -= 9\\\n\\</state>',
  '\\<state>\\\nhp.B1 -= 9\\\n\\</state>\n额外说明',
  '\\<state>\\\n// 示例如下\nhp.B1 -= 9\\\n\\</state>',
  '\\<state>\\\nhp.B1 -= 9\\\n\\</upstore>',
  '\\<upstore>\\\ndeStatus("B1","轻伤")',
  '\\<state>\\\n当前位置：石桥\\\n时间结算：+170分钟\\\n\\</state>',
])('复制转义不能使示例、尾文或残缺指令通过 %s', raw => {
  expect(() => parse(raw, '主角')).toThrow();
});
