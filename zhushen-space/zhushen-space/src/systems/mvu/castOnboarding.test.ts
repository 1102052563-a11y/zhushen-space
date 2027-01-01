import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { runStateTransaction } from '../stateTransaction';
import { captureTurnValues } from '../turnChanges';
import { buildCast } from './cast';
import { itemCategoryAlias } from './npcItemTypes';
import { prepareMvuSettlement, renderMvu } from './narrative';
import { mvuReceipt } from './receipt';
import { buildMvuSnapshot } from './snapshot';

const story = '巡逻员林川站在城门口，举起短枪拦住你。';
const block = (ops: object[]) => '<UpdateVariable><Analysis>New patrol.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const person = {
  UID: 'char_008', 名称: '林川', 身份: '巡逻员', 人物类型: 'NPC', 性别: '男性', 位阶: '一阶', 等级: 2,
  所属势力: '城卫队', 位置: '西门', 状态: '警戒', HP_Cur: 250, HP_Max: 500, EP_Cur: 100, EP_Max: 100,
  外观与性格: '外观：褐发；性格：沉稳', 人物介绍与能力: '负责检查路引', 是否已离场: '否', 人物移除倒计时: 10,
  技能: { 拦截: { 类型: '主动', 等级: 2, 消耗: '5 EP', 层级: '入门', 标签: '枪术、拦截', 效果: { 控制: '封路' } }, 识伪: '辨别印记' },
  装备: { 主武器: { 名称: '短枪', 品质: '绿色', 攻击力: 5, 特效: '刺击' }, 头部: '铜盔' },
  天赋: { 夜视: { 品级: 'D', 描述: '看清暗处' } },
  特性Buff: { 专注: { 持续时间: '3回合', 效果: '观察入城行人' }, 警觉: { 效果: '留心异常' } },
  物品栏: { item_001: { UID: 'item_001', 持有者: 'char_008', 名称: '夜巡灯', 标签: '光源', 数量: 2, 类型: '工具', 描述: '照亮证件' } },
};
const oldCard = { op: 'add', path: '/人物档案库/char_008', value: person };
const npc = () => useNpc.getState().npcs.C1;
const config = useSettings.getState().allowAutoEquipNpc;
beforeEach(() => {
  useMisc.setState({ worldName: '边城', turnCount: 6 });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useSettings.setState({ allowAutoEquipNpc: true });
});
afterEach(() => {
  useSettings.setState({ allowAutoEquipNpc: config });
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  localStorage.clear();
});

it.each([true, false])('原卡整条新增与本机同一结算链相接，独立模式 %s', separate => {
  const before = captureTurnValues();
  const snap = buildMvuSnapshot(), prompt = renderMvu(snap, separate);
  const code = block([oldCard]);
  const m = prepareMvuSettlement(story + (separate ? '' : code), { prompt, update: separate ? code : undefined });
  expect(m.plan.pending).toBeUndefined();
  runStateTransaction('原卡建档', m.apply!);
  const n = npc(), after = captureTurnValues();
  expect(n).toMatchObject({ name: '林川', personality: '沉稳', onScene: true, kitDone: true, mvuUid: 'char_008' });
  expect(n.statusEffects?.[0]).toMatchObject({ name: '专注', durationTurns: 3 });
  expect(n.extra?.['特性·警觉']).toContain('留心异常');
  expect(after.characters.C1.skills[0].tags).toEqual(['枪术', '拦截']);
  expect(n.hp).toBe(Math.round(n.maxHp! / 2));
  expect(n.mp).toBe(n.maxMp);
  expect(n.items).toHaveLength(3);
  expect(n.items.filter(it => it.equipped).map(it => it.equipSlot)).toEqual(['weapon:main', 'armor:head']);
  expect(n.items.find(it => it.name === '夜巡灯')?.quantity).toBe(2);
  expect(after.characters.C1.skills.map(sk => sk.name)).toEqual(['拦截', '识伪']);
  expect(after.characters.C1.traits[0].name).toBe('夜视');
  expect(after.characters.B1).toBe(before.characters.B1);
  expect(useItems.getState().items).toEqual(before.items);
  expect(after.currency).toEqual(before.currency);
  const r = mvuReceipt(before, after, snap.data, story);
  expect(r?.changes.join('')).toContain('技能 2 · 天赋 1 · 装备 2（穿戴 2） · 其他物品 1');
  expect(r?.gaps.join('')).not.toContain('未记录');
  expect(r?.gaps.join('')).toContain('技能缺1、天赋缺1、装备缺1');
  expect(r?.gaps.join('')).not.toContain('补全档案');
  expect(buildCast('').data.在场NPC).toMatchObject({ C1: { _原卡编号: 'char_008', 技能: { S_C1_01: { 名称: '拦截' } },
    背包: { I_C1_01: { 槽位: 'weapon:main' } } } });
});

it('简版返回保留真实资料并提示缺项，避免自动追加虚构能力', () => {
  const before = captureTurnValues();
  const m = prepareMvuSettlement(story + block([{ op: 'insert', path: '/新增NPC/-', value: { 姓名: '林川', 身份: '巡逻员' } }]), {});
  expect(m.plan.pending).toBeUndefined();
  runStateTransaction('缺项', m.apply!);
  const r = mvuReceipt(before, captureTurnValues(), m.before!.data, story);
  expect(r?.gaps.join('')).toContain('未记录技能、天赋、装备');
  expect(npc().items).toEqual([]);
  expect(npc().kitDone).toBeFalsy();
});

it('原卡编号冲突、伪造只读属性、越权路径和持有者不符均不能留下部分数据', () => {
  for (const invalid of [
    { ...oldCard, path: '/人物档案库/char_002' },
    { ...oldCard, path: '/人物档案库/char_008/技能' },
    { ...oldCard, op: 'remove' },
    { ...oldCard, value: { ...person, 物品栏: { 灯: { 持有者: 'B1' } } } },
    { ...oldCard, value: { ...person, 体力比例: 1 } },
  ]) {
    const plan = prepareMvuSettlement(story + block([invalid]), {});
    expect(plan.plan.pending).toBeTruthy();
    expect(plan.apply).toBeUndefined();
    expect(npc()).toBeUndefined();
  }
});

it('常规 MVU 建档逐行隔离错误，整轮重 Roll 仍需整份通过', () => {
  const bad = { ...oldCard, value: { ...person,
    技能: { 拦截: { 效果: '挡路', 等级: -1 }, 追踪: '循足迹寻找目标', 闪避: { 等级: '未知', 效果: '退开' } },
    装备: { ...person.装备, 副武器: ['短弓', { 名称: '木盔', 类型: '防具' }, '袖箭', { 名称: '铁针', 数量: '未知' }] },
    新增物品: [{ 名称: '空瓶', 类型: '工具', 效果: '盛水' }],
  } };
  const code = story + block([bad]);
  const roll = prepareMvuSettlement(code, {}, '', [], { strict: true });
  expect(roll.plan.pending).toBeTruthy();
  expect(roll.apply).toBeUndefined();
  const result = prepareMvuSettlement(code, {});
  expect(result.plan.pending).toBeUndefined();
  expect(npc()).toBeUndefined();
  const notes = JSON.stringify(result.issues);
  expect(notes).toMatch(/林川.*跳过技能第3项/);
  expect(notes).toContain('跳过装备第6项');
  expect(notes).toContain('跳过物品第1项');
  expect(result.repairs?.join('')).toContain('技能等级 -1 → 1');
  expect(result.repairs?.join('')).toContain('木盔无可用槽位，已放入背包');
  runStateTransaction('部分有效的初次档案', result.apply!);
  expect(useCharacters.getState().characters.C1.skills).toMatchObject([{ name: '拦截', level: 'Lv.1' }, { name: '追踪' }]);
  expect(npc().items.map(it => it.name)).toEqual(['短枪', '铜盔', '短弓', '木盔', '袖箭', '夜巡灯']);
  expect(npc().items.map(it => it.equipSlot)).toEqual(['weapon:main', 'armor:head', 'weapon:off1', undefined, 'weapon:off2', undefined]);
});

it('新人物与宠物的同名类别、数量与技能等级按字段纠正，其他独立项保留', () => {
  const rows = {
    新增物品: [
      { 名称: '古镜', 类型: '未知奇物', 品级: '白色', 数量: '1', 效果: '反光' },
      { 名称: '短枪', 类型: '战矛', 品级: '白色', 数量: '2把', 效果: '突刺' },
      { 名称: '冬牙', 类型: '兽骨', 品级: '蓝色', 数量: '2', 效果: '制作材料' },
    ],
    新增技能: [{ 名称: '察觉', 类型: '被动', 等级: 2, 效果: '听辨脚步声' }, { 名称: '无效术', 等级: -2 }],
    新增天赋: [{ 名称: '灵敏', 品级: 'ss', 效果: '看清远处动向' }],
  };
  const result = prepareMvuSettlement(story + '猎犬雪团跟着你走进城门。' + block([
    { op: 'insert', path: '/NPC/林川', value: { 身份: '巡逻员', ...rows } },
    { op: 'insert', path: '/新增宠物/-', value: { 姓名: '雪团', 主人: 'B1', 种类: '猎犬', ...rows } },
  ]), {});
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues).toHaveLength(4);
  runStateTransaction('保留独立项目', result.apply!);
  for (const id of ['C1', 'G1']) {
    expect(useNpc.getState().npcs[id].items).toMatchObject([
      { name: '古镜', category: '凡物', subType: '未知奇物', equipped: false, quantity: 1 },
      { name: '冬牙', category: '材料', subType: '兽骨', quantity: 2 },
    ]);
    expect(useCharacters.getState().characters[id]).toMatchObject({
      skills: [{ name: '察觉', level: 'Lv.2' }], traits: [{ name: '灵敏', rarity: 'SS' }],
    });
  }
});

it('新人物的普通天赋按 D 建档，技能维持普通并独立拒绝未知品级', () => {
  const result = prepareMvuSettlement(story + block([
    { op: 'insert', path: '/新增NPC/-', value: { 姓名: '林川', 身份: '巡逻员',
      技能: [{ 名称: '守闸', 类型: '被动', 品级: '普通', 等级: 'Lv.2', 效果: '识别倒转征兆' }],
      天赋: [
        { 名称: '风塔守闸人', 品级: '普通', 移除: false, 效果: '熟悉风轮' },
        { 名称: '老练修塔师', 品级: '普通', 效果: '熟悉机括' },
        { 名称: '未识别', 品级: '任意', 效果: '来历不明' },
      ] } },
  ]), {}, '', [], { relaxed: true });
  expect(result.issues, JSON.stringify(result.issues)).toHaveLength(1);
  runStateTransaction('新人物基础品级', result.apply!);
  expect(useCharacters.getState().characters.C1).toMatchObject({
    skills: [{ name: '守闸', rarity: '普通' }],
    traits: [{ name: '风塔守闸人', rarity: 'D' }, { name: '老练修塔师', rarity: 'D' }],
  });
});

it('已有角色仅追加坏行时报错，混合有效条目时不影响其余条目', () => {
  useNpc.getState().upsertNpc('C1', { name: '林川', onScene: true });
  const invalid = { op: 'insert', path: '/NPC/C1/新增技能/-', value: { 名称: '坏行', 类型: '主动' } };
  const valid = { ...invalid, value: { 名称: '拦截', 类型: '主动', 等级: 'Lv.1', 效果: '挡路' } };
  const empty = prepareMvuSettlement(story + block([invalid]), {});
  expect(empty.plan.pending).toContain('缺少字段');
  expect(empty.apply).toBeUndefined();
  const good = prepareMvuSettlement(story + block([invalid, valid]), {});
  expect(good.plan.pending).toBeUndefined();
  expect(good.issues).toHaveLength(1);
  runStateTransaction('追加技能', good.apply!);
  expect(useCharacters.getState().characters.C1.skills.map(s => s.name)).toEqual(['拦截']);
});

it('首次建档缺维不阻断其余资料，不能把旧物品消耗与失败的新物品拆开写入', () => {
  const raw = {
    身份: '巡逻员', 性别: '男性', 好感度: '7', 基础属性: { 力量: '6' },
    新增物品: [{ 名称: '短枪', 分类: '战矛', 品质: '白', 数量: '1', 评分: 22, 效果: '突刺' }],
    新增技能: [{ 名称: '阻拦', 类型: '主动', 等级: '2级', 效果: '拦路' }],
  };
  const result = prepareMvuSettlement(story + block([{ op: 'insert', path: '/NPC/林川', value: raw }]), {});
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues ?? []).toEqual([]);
  runStateTransaction('缺维资料', result.apply!);
  expect(npc()).toMatchObject({ gender: '男', favor: 7, attrs: { str: 6, agi: 5, con: 5, int: 5, cha: 5 },
    items: [{ category: '武器', subType: '战矛', gradeDesc: '白色', score: '22' }] });
  expect(useCharacters.getState().characters.C1.skills[0].level).toBe('Lv.2');
  const mixed = prepareMvuSettlement(story + block([
    { op: 'replace', path: '/NPC/C1/背包/I_C1_01/数量', value: 0 },
    { op: 'insert', path: '/NPC/C1/新增物品/-', value: { 名称: '无效条目' } },
  ]), {});
  expect(mixed.apply).toBeUndefined();
  expect(npc().items[0].name).toBe('短枪');
});

it('严格按独立类别识别物品，不依据含糊名称或控制字符映射类型', () => {
  for (const [category, examples] of Object.entries({
    武器: ['单手剑', '长刀', '战矛'], 防具: ['战甲', '胸铠', '护甲'], 饰品: ['戒指', '吊坠', '手镯'],
    消耗品: ['药剂', '恢复液', '丹药'], 材料: ['矿石', '兽骨', '晶核'], 凡物: ['未知奇物', '奇物'],
  })) for (const word of examples) expect(itemCategoryAlias(word)).toBe(category);
  for (const word of ['可能是剑', '灵药\n', '药剂配方', '项链组成材料', '王者之剑']) expect(itemCategoryAlias(word)).toBeUndefined();
});
