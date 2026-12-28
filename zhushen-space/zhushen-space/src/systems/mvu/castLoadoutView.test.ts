import { describe, expect, it } from 'vitest';
import { combatScene, selectCastLoadout } from './castLoadoutView';
import { object, type Row } from './contextRows';
import { formatMvuVariable } from './protocol';

function actor(name: string, id: string) {
  return {
    姓名: name, 在场: true, 战斗中: false, 身份: '旅人', 背景: '不恢复的旧背景',
    _记忆: { core: ['过往记忆'] }, _副职业: [{ name: '制茶' }], _锁定: ['身份'], 新增技能: [], 新增物品: [],
    背包: {
      [id]: { 名称: '霜刃', 数量: 1, 类型: '武器', 品级: '白色', 已装备: true, 槽位: 'weapon:main', 耐久: '8/10',
        已锁定: false, 锁定字段: '耐久', 词缀: '碎冰', 效果: '对敌人减速', 攻防: '攻击力+10', 数值: { grade: 1 } },
      I2: { 名称: '水莲药剂', 类型: '消耗品', 数量: 3, 已装备: false, 已锁定: true, 效果: '回复10点生命' },
    },
    技能: {
      S1: { 名称: '星火', 类型: '主动', 等级: 'Lv.3', 品级: '精良', 消耗: '5 EP', 冷却: '3回合', 遗忘: false,
        效果: '照亮前方', 锁定字段: '等级', 数值: { maxTargets: 2 }, _数值: {
          mvu: { metrics: [{ label: '范围', value: '30米' }], basis: { hidden: '内部依据' } },
          combat: { effects: [{ tag: 'deal', mult: 2 }] }, resCost: { id: 'rage', amount: 2 },
        } },
      S10: { 名称: '冰墙', 等级: 'Lv.1', 效果: '抵挡30点伤害' },
    },
    天赋: { 灵视: { 名称: '灵视', 等级: '觉醒·Lv.1', 品级: 'D', _锁定: ['品级'], 移除: false, 效果: '看清黑暗' } },
    称号: { 巡夜人: { 名称: '巡夜人', 品级: '绿色', 已佩戴: true, 移除: false, 效果: '夜里提速' } },
  };
}

function fixture() {
  const C1 = { ...actor('林川', 'I_C1_1'), 附加信息: { 化名: '白枫' } };
  const C10 = actor('罗青', 'I_C10_1'), G1 = actor('小白', 'I_G1_1');
  const base = {
    主角: { 姓名: '闻风' }, 装备: { I1: { 名称: '长剑', 效果: '主角装备' } }, 技能: { S7: { 名称: '拔刀', 效果: '主角技能' } },
    在场NPC: { C1, C10, C99: actor('隐者', 'I9') }, 宠物: { G1, G2: { ...actor('夜鸦', 'I_G2_1'), 在场: false } },
    _离场NPC: { C3: '远客' },
  };
  const slim = (row: ReturnType<typeof actor>) => {
    const index = (group: Row) => Object.fromEntries(Object.keys(group).map(id => [id, { 名称: object(group[id]).名称 }]));
    return { 在场: true, 姓名: row.姓名, 背包: index(row.背包), 技能: index(row.技能), 天赋: index(row.天赋), 称号: index(row.称号) };
  };
  const view = { ...base, 在场NPC: { C1: slim(C1), C10: slim(C10) }, 宠物: { G1: slim(G1), G2: base.宠物.G2 } };
  return { base, view, send: (input: string, story = '', recent = '') => selectCastLoadout(base, view, input, story, recent) };
}
const person = (data: Row, id = 'C1') => object(object(data[id.startsWith('G') ? '宠物' : '在场NPC'])[id]);
const item = (row: Row, key: string, id: string) => object(object(row[key])[id]);

describe('战斗与当前行动', () => {
  it.each(['开火！', '向厨房开火', '晚灶开火时守卫朝门外开火', '厨房开火做饭，敌人突然袭击', '即将进入战斗', '准备迎战', '和罗青切磋', '拔剑冲向敌人', '敌人拔出长刀', '眼看一触即发', '发生敌袭', '敌方扑了过来，林川还击。', 'BATTLE_RECORD'])(
    '%s 属于本轮战斗', text => {
      expect(combatScene(text, '', '')).toBe(true);
      expect(combatScene('', text, '')).toBe(true);
    });
  it.each(['得等申时末晚灶开火。', '厨房刚开火', '他开火熬汤。', '来聊聊天', '没有发生战斗', '拒绝切磋', '回忆上次的战斗', '查看战斗力和攻击力', '检查格挡技能', '查看林川的拔刀技能说明', '聊聊林川的战斗经历', '小白扑向林川撒娇', '战斗结束后去休息'])(
    '%s 不沿用过去的战斗', text => {
      expect(combatScene(text, '', '正在战斗。')).toBe(false);
    });
  it('续接最近战斗，识别战斗终止', () => {
    expect(combatScene('继续', '', '敌人包围了营地。')).toBe(true);
    expect(combatScene('继续', '', '敌人包围了营地。战斗已经结束。')).toBe(false);
    expect(combatScene('继续', '', '敌人袭击了营地。' + '过去了。'.repeat(100))).toBe(false);
  });
});

describe('人物物品与技能按需恢复', () => {
  it('点名闲聊也只给带键摘要，保留库存、穿戴、耐久、品级、等级和原锁，不动主角及原档', () => {
    const { base } = fixture(), before = structuredClone(base);
    const sent = selectCastLoadout(base, base, '我向林川问候，摸摸小白。', '', '上轮查看林川的霜刃和星火。');
    const row = person(sent);
    expect(row).toMatchObject({ _锁定: ['身份'], 新增物品: [], 新增技能: [],
      背包: { I_C1_1: { 名称: '霜刃', 已装备: true, 槽位: 'weapon:main', 耐久: '8/10', 锁定字段: '耐久' }, I2: { 数量: 3, 已锁定: true } },
      技能: { S1: { 名称: '星火', 等级: 'Lv.3', 品级: '精良', 锁定字段: '等级' } },
      天赋: { 灵视: { 品级: 'D', _锁定: ['品级'] } }, 称号: { 巡夜人: { 已佩戴: true } },
    });
    for (const id of ['C1', 'C10', 'G1']) expect(JSON.stringify(person(sent, id))).not.toMatch(/效果|词缀|攻防|数值|combat/);
    expect(sent.装备).toEqual(base.装备);
    expect(sent.技能).toEqual(base.技能);
    expect(sent._离场NPC).toEqual(base._离场NPC);
    expect(base).toEqual(before);
  });
  it('极低预算下按原键恢复战斗中四张子表，保留数值但不补回删掉的档案或未召唤宠物', () => {
    const { base, view, send } = fixture(), before = structuredClone(view);
    const sent = send('观察', '敌袭！迎战！');
    expect(person(sent).技能).toEqual(base.在场NPC.C1.技能);
    expect(person(sent, 'G1').背包).toEqual(base.宠物.G1.背包);
    expect(person(sent, 'C10').天赋).toEqual(base.在场NPC.C10.天赋);
    expect(person(sent).称号).toEqual(base.在场NPC.C1.称号);
    expect(person(sent, 'G2')).toEqual({ 姓名: '夜鸦', 在场: false });
    expect(sent.在场NPC).not.toHaveProperty('C99');
    const text = formatMvuVariable(sent, 'stat_data');
    expect(text).toContain('范围 30米');
    expect(text).toContain('rage');
    expect(text).not.toMatch(/内部依据|combat:|mult:|过往记忆|旧背景|制茶|隐者/);
    expect(view).toEqual(before);
  });
  it('独立战斗标记只展开该人', () => {
    const { base, send } = fixture();
    base.在场NPC.C1.战斗中 = true;
    const sent = send('喝茶');
    expect(person(sent).技能).toEqual(base.在场NPC.C1.技能);
    expect(item(person(sent, 'C10'), '技能', 'S1')).not.toHaveProperty('效果');
  });
  it('按姓名、化名、原编号或指代只恢复被查阅的人的目标组', () => {
    const { base, send } = fixture();
    for (const sent of [send('查看林川的技能'), send('查询白枫有哪些技能'), send('查看 C1 的技能'), send('看看他的技能', '', '林川走了过来。')]) {
      expect(person(sent).技能).toEqual(base.在场NPC.C1.技能);
      expect(item(person(sent), '背包', 'I_C1_1')).not.toHaveProperty('效果');
      expect(item(person(sent, 'C10'), '技能', 'S1')).not.toHaveProperty('效果');
      expect(item(person(sent, 'G1'), '技能', 'S1')).not.toHaveProperty('效果');
    }
    expect(person(send('查看林川的面板')).称号).toEqual(base.在场NPC.C1.称号);
    expect(person(send('查看小白的天赋'), 'G1').天赋).toEqual(base.宠物.G1.天赋);
    expect(item(person(send('查看林川的装备')), '背包', 'I2')).not.toHaveProperty('效果');
    expect(item(person(send('林川打开大门')), '技能', 'S1')).not.toHaveProperty('效果');
  });
  it.each(['修复林川的霜刃', '从林川手里买下霜刃', '让林川转交霜刃', '查看 I_C1_1'])('%s 只恢复对应物品', text => {
    const { base, send } = fixture();
    const sent = send(text);
    expect(item(person(sent), '背包', 'I_C1_1')).toEqual(base.在场NPC.C1.背包.I_C1_1);
    expect(item(person(sent), '背包', 'I2')).not.toHaveProperty('效果');
    expect(item(person(sent, 'C10'), '背包', 'I_C10_1')).not.toHaveProperty('效果');
  });
  it('技能只恢复单项，使用药剂按人物区分，同一角色未列出的键不补回', () => {
    const { base, view, send } = fixture();
    expect(item(person(send('让林川使用星火')), '技能', 'S1')).toEqual(base.在场NPC.C1.技能.S1);
    expect(item(person(send('查看 C1 的 S10')), '技能', 'S1')).not.toHaveProperty('效果');
    expect(item(person(send('离开', '小白喝下水莲药剂。'), 'G1'), '背包', 'I2')).toHaveProperty('效果');
    expect(item(person(send('我喝下水莲药剂')), '背包', 'I2')).not.toHaveProperty('效果');
    delete view.在场NPC.C1.技能.S1;
    expect(person(send('准备战斗')).技能).not.toHaveProperty('S1');
  });
});
