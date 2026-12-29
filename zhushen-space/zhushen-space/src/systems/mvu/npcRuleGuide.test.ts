import { load } from 'js-yaml';
import { expect, it } from 'vitest';
import { buildCast, castRules } from './cast';
import { needsNpcGuide, npcGuide } from './npcRuleGuide';

const cast = {
  主角: { 姓名: '苏明' },
  在场NPC: { C1: { 姓名: '林川', 在场: true, 附加信息: { 化名: '小林、白鸥' } } },
  _离场NPC: { C8: '晚秋' },
  宠物: { G1: { 姓名: '青羽', 在场: false } },
};

it.each([
  '我去招募一名新随从。', '为林川补全档案。', '我想追问小林的身世。', '给这名 NPC 补档。',
  '请那位姑娘自我介绍。', '询问眼前陌生人的名字。', '收服白狐作为宠物。', '召唤一只霜狼。',
  '在酒馆结识新朋友。', '我想找一位向导。', '我去迎接新 NPC。', '请补齐林川的技能和天赋。',
])('联合生成提前提供首建或补档说明 %s', input => {
  expect(needsNpcGuide(cast, input, '', '')).toBe(true);
});

it.each([
  '就在这时，门口一名年轻女子拦住了你。', '守卫自称沈岚。', '林川带来一名陌生人。', '白芷推门而入。',
  '门被推开。来人说：“我叫陆行舟。”', '白狐认主，成为你的战宠。', '你孵化出了一只幼龙。',
  '晚秋回到屋里，身后走来一位陌生的猎人。', '一个新人物登场了。',
  '守卫方榆走近了。', '守卫方榆走了过来。',
])('独立结算读取本轮正文中的意外登场 %s', story => {
  expect(needsNpcGuide(cast, '稍作休息。', story, '')).toBe(true);
});

it.each([
  '原地休息。', '我走进城门。', '众人推门而入。', '我与林川闲聊。', '白鸥推门而入。',
  '晚秋推门而入。', '召唤青羽。', '召唤宠物青羽。', '林川说：“我是林川。”', '林川和我聊起往事。',
  '有人提到一名陌生的守卫。', '我梦见一位女子。', '门口没有出现陌生人。', '问林川叫什么名字。',
  '整理装备，补齐我的资料。', '我在商店买下名为星光的药剂。', '整理物品和技能。', '听说新角色即将登场。',
  '获得一把名为晨曦的匕首。', '习得名为烈焰术的技能。', '我是不是该回去。', '守卫晚秋走近了。',
])('普通互动、原档返场与非现场信息不反复发送首建模板 %s', input => {
  expect(needsNpcGuide(cast, input, '', '一位陌生人敲门。')).toBe(false);
});

it('日常台账、时间标题、地名和叫醒动作不等于首次介绍', () => {
  const ordinary = [
    '新人适应期结束，已进入一阶新人试炼世界。',
    '新人三小时适应期已经走过两小时。',
    '想问问这笔抵账货是谁经手的。',
    '三号货栈就在下坡主街北段两百步外。',
    '寅时末我叫起大刘和老栈工阿水去巡查。',
  ].join('\n');
  expect(needsNpcGuide(cast, '查看账簿', ordinary, '')).toBe(false);
  expect(needsNpcGuide(cast, '追问那人', '', ordinary)).toBe(false);
  for (const arrival of ['我叫沈岚。', '来客说：“在下陆行舟。”', '在下雪莉。', '新人物登场。', '问门口的是谁。', '林川领来一名年轻守卫。']) {
    expect(needsNpcGuide(cast, '', ordinary + '\n' + arrival + '\n' + ordinary.repeat(60), '')).toBe(true);
  }
  expect(needsNpcGuide(cast, '走近那人。', '', '林川带来一名年轻卫兵。')).toBe(true);
  expect(needsNpcGuide(cast, '', '林川领来一位名叫晚秋的守卫。', '')).toBe(false);
});

it('回忆转回现场时识别突发登场，保留假设和转述的边界', () => {
  expect(needsNpcGuide(cast, '', '我刚想起这件事，这时一名陌生守卫推门而入。', '')).toBe(true);
  for (const text of ['我回忆起一名陌生守卫。', '听说他想起故乡，突然一名守卫现身。', '如果我想起他，这时一名陌生人会出现。'])
    expect(needsNpcGuide(cast, '', text, '')).toBe(false);
});

it('仅在续接上轮陌生来客时使用近期文本，不因已有编号和姓名触发', () => {
  expect(needsNpcGuide(cast, '我走近那位客人。', '', '一位陌生人敲门。')).toBe(true);
  expect(needsNpcGuide(cast, '我走近那位客人。', '', '一位名叫晚秋的姑娘敲门。')).toBe(false);
  expect(needsNpcGuide({ NPC: cast.在场NPC }, '', '林川推门而入。', '')).toBe(false);
});

it.each([true, false])('自动穿戴 %s 时各档 NPC 提示都要求两件装备，宠物与召唤物按实填写', wear => {
  const [npc, , pet] = castRules(wear).split(/\n(?=  [^\s:]+:)/u);
  for (const prompt of [npcGuide(npc, true, true), npcGuide(npc, false, true), npcGuide(npc, false, true, true)]) {
    expect(prompt).toContain('每名新 NPC 至少2件不同名的可穿戴装备');
    expect(prompt).toContain('逐件写入本人「物品」数组');
    expect(prompt).toContain('按职业和世界设定');
    expect(prompt).toContain(wear ? '外衣 armor:upper、鞋子 armor:feet' : '只入储存空间，省略槽位');
  }
  for (const prompt of [pet, npcGuide(pet, false, true)]) {
    expect(prompt).not.toContain('至少2件');
    expect(prompt).toContain('召唤物');
  }
});

it('精简段与详版均为合法规则，保留现场、归属、锁、数量、数值与原回合装备限制', () => {
  const { data, rules } = buildCast('');
  expect(data).toHaveProperty('在场NPC');
  const [npc, index, pet] = rules.split(/\n(?=  [^\s:]+:)/u);
  const compact = npcGuide(npc, false);
  const smallPet = npcGuide(pet, false);
  expect(npcGuide(npc, true)).toBe(npc);
  expect(npcGuide(pet, true)).toBe(pet);
  expect(npcGuide(index, false)).toBe(index);
  for (const rules of [npc, compact, npcGuide(npc, false, true, true)]) {
    expect(rules).toContain('「外观」「性格」「当前动机」');
    expect(rules).toContain('未知不猜');
    for (const field of ['当前动机', '所属势力', '胸牌', '不写「编号」']) expect(rules).toContain(field);
  }
  expect(compact.length).toBeLessThan(npc.length * 0.55);
  expect(smallPet.length).toBeLessThan(pet.length);
  expect(compact).not.toContain('末尾示例');
  for (const label of ['锁定', '_已初始化空栏', '在场', '退队', '主人', '收支', '3件装备', '3个技能', '2个天赋',
    '消耗', '冷却', '耐久', '/NPC/中文姓名', 'value']) expect(compact).toContain(label);
  for (const label of ['主人', '种类', '/宠物/G1/在场', '/宠物/-', '投喂']) expect(smallPet).toContain(label);
  const parsed = load('规则:\n' + [compact, index, smallPet].join('\n'));
  expect(parsed).toMatchObject({ 规则: { NPC: { type: 'object' }, 宠物: { type: 'object' } } });
  for (const wear of [true, false]) {
    const switched = castRules(wear).split('\n  _离场NPC:')[0];
    const brief = npcGuide(switched, false);
    expect(brief).not.toBe(switched);
    expect(brief).toContain(wear ? '允许 NPC 和宠物穿戴' : '已关闭 NPC 自动装备');
  }
  for (const old of [npc + '\n      - 本回合禁止更换装备。', npc + '额外限制。', pet + '额外限制。'])
    expect(npcGuide(old, false)).toBe(old);
});
