import { describe, it, expect } from 'vitest';
import { computeVitalBreakdown, fullMaxHp, fullMaxEp, resolvedVitalLimits } from './derivedStats';
import type { PlayerAttrs } from '../store/playerStore';

const A: PlayerAttrs = { str: 5, agi: 5, con: 10, int: 10, cha: 5, luck: 5 };   // 默认 HP=体×20=200 / EP=智×15=150

describe('computeVitalBreakdown（HP/EP 上限构成明细）', () => {
  it('★合计严格等于 fullMaxHp（六维 + 平值 + 百分比）', () => {
    const skills = [{ name: '钢铁之躯', attrBonus: '生命上限+100' }];
    const traits = [{ name: '巨魔血脉', attrBonus: '最大生命+6%' }];
    const bd = computeVitalBreakdown('hp', A, [], skills, traits, 1);
    expect(bd.attrBase).toBe(200);
    expect(bd.flatItems).toEqual([{ name: '钢铁之躯', source: '技能', amount: 100 }]);
    expect(bd.pctItems).toEqual([{ name: '巨魔血脉', source: '天赋', pct: 6 }]);
    expect(bd.pctAdd).toBe(18);   // (200+100)×6% = 18
    expect(bd.total).toBe(318);
    expect(bd.total).toBe(fullMaxHp(A, [], skills, traits, 1));   // 与真实上限同口径
  });

  it('★装备平值上限加成逐件列出，合计=fullMaxHp', () => {
    const equipped = [{ name: '龙鳞甲', attrBonus: '生命上限+500' }, { name: '智慧法杖', attrBonus: '法力上限+300' }];
    const hp = computeVitalBreakdown('hp', A, equipped, [], [], 1);
    expect(hp.flatItems).toEqual([{ name: '龙鳞甲', source: '装备', amount: 500 }]);   // 只算 HP 类
    expect(hp.total).toBe(fullMaxHp(A, equipped as any, [], [], 1));
    const ep = computeVitalBreakdown('ep', A, equipped, [], [], 1);
    expect(ep.flatItems).toEqual([{ name: '智慧法杖', source: '装备', amount: 300 }]);   // EP 类
    expect(ep.total).toBe(fullMaxEp(A, equipped as any, [], [], 1));
  });

  it('★四阶真实倍率×5 计入六维换算', () => {
    const bd = computeVitalBreakdown('hp', A, [], [], [], 5);
    expect(bd.realMult).toBe(5);
    expect(bd.attrBase).toBe(1000);   // 200×5
    expect(bd.total).toBe(fullMaxHp(A, [], [], [], 5));
  });

  it('EP 百分比同理', () => {
    const traits = [{ name: '灵能觉醒', attrBonus: '最大法力+20%' }];
    const bd = computeVitalBreakdown('ep', A, [], [], traits, 1);
    expect(bd.attrBase).toBe(150);
    expect(bd.pctItems).toEqual([{ name: '灵能觉醒', source: '天赋', pct: 20 }]);
    expect(bd.pctAdd).toBe(30);   // 150×20%
    expect(bd.total).toBe(180);
    expect(bd.total).toBe(fullMaxEp(A, [], [], traits, 1));
  });

  it('无任何加成 → 只有六维换算，flat/pct/cross 皆空', () => {
    const bd = computeVitalBreakdown('hp', A, [], [], [], 1);
    expect(bd.flatItems).toEqual([]);
    expect(bd.pctItems).toEqual([]);
    expect(bd.crossItems).toEqual([]);
    expect(bd.total).toBe(bd.attrBase);
    expect(bd.total).toBe(fullMaxHp(A, [], [], [], 1));
  });

  it('★多来源混合（装备平值 + 技能平值 + 天赋百分比）合计始终=fullMaxHp', () => {
    const equipped = [{ name: '守护指环', attrBonus: '生命上限+250' }];
    const skills = [{ name: '生命强化', attrBonus: '生命上限+150' }];
    const traits = [{ name: '不朽之躯', attrBonus: '最大生命+10%' }];
    const bd = computeVitalBreakdown('hp', A, equipped, skills, traits, 1);
    expect(bd.flatTotal).toBe(400);   // 250+150
    expect(bd.pctTotal).toBe(10);
    expect(bd.total).toBe(fullMaxHp(A, equipped as any, skills, traits, 1));
  });

  it('装备的重复表述按资源和类型去重，独立宝石和不同装备照常叠加', () => {
    const gear = [{
      name: '镶嵌护甲', attrBonus: '最大生命+100',
      effect: '生命上限+100，法力值+30【镶嵌加成：生命+999】',
      affix: '最大生命+10%，法力上限+30',
      numeric: { statLines: ['HP+100', '生命上限+10%', '法力+30', '最大EP+20%'] },
      gems: [{ statText: '生命+100' }, { statText: '生命+100' }],
    }, { name: '护符', effect: '【镶嵌加成：生命+100；生命+100】' }];
    expect(resolvedVitalLimits(A, gear, [], [], 1)).toEqual({ maxHp: 770, maxEp: 216 });
    expect(computeVitalBreakdown('hp', A, gear).flatItems.map(x => x.amount)).toEqual([300, 200]);
    expect(fullMaxHp(A, [{ ...gear[0], gems: [] }])).toBe(330);
  });

  it('跨资源公式同一来源只算一次，双向均使用对方转换前的数值', () => {
    const traits = [
      { name: '灵影体质', attrBonus: '生命=最大法力的30%', effect: '生命值额外提升量=最大法力值的30%',
        desc: 'HP=最大MP的30%' },
      { name: '共鸣', sourceLabel: '套装', effect: '法力上限+50，法力=最大生命的20%' },
    ];
    expect(resolvedVitalLimits(A, [], [], traits, 1)).toEqual({ maxHp: 260, maxEp: 240 });
    const ep = computeVitalBreakdown('ep', A, [], [], traits);
    expect(ep.crossItems).toEqual([{ name: '共鸣', source: '套装', amount: 40 }]);
    expect(ep.total).toBe(fullMaxEp(A, [], [], traits));
  });

  it('减益作用于平值和百分比，明细标明状态、团队与佩戴称号，池上限最低为零', () => {
    const bonuses = [
      { name: '衰竭', sourceLabel: '状态', appliedStatus: true, effect: '生命上限－50，最大法力降低10%，持续2回合' },
      { name: '同袍', sourceLabel: '团队', effect: '法力上限+50' },
      { name: '守卫', sourceLabel: '称号', effect: '生命上限+10%' },
    ];
    const hp = computeVitalBreakdown('hp', A, [], [], bonuses);
    expect(hp).toMatchObject({ total: 165, flatItems: [{ source: '状态', amount: -50 }], pctItems: [{ source: '称号', pct: 10 }] });
    const ep = computeVitalBreakdown('ep', A, [], [], bonuses);
    expect(ep).toMatchObject({ total: 180, flatItems: [{ source: '团队', amount: 50 }], pctItems: [{ source: '状态', pct: -10 }] });
    expect(fullMaxHp(A, [{ effect: '最大HP-500' }])).toBe(0);
    expect(fullMaxEp(A, [{ effect: '法力上限减少120%' }])).toBe(0);
    const floor = computeVitalBreakdown('hp', A, [{ effect: '最大HP-500' }]);
    expect(floor.pctAdd).toBe(0);
    expect(floor.attrBase + floor.flatItems.reduce((s, it) => s + it.amount, 0)).toBe(floor.total);
  });

  it('保留同栏多条独立增益，兼容旧档百分比前置与全角符号', () => {
    const gear = [{ affix: '【甲】生命上限额外增加20【乙】最大HP＋20', numeric: { statLines: ['生命+20', '10％生命提升'] } }];
    expect(fullMaxHp(A, gear)).toBe(264);
    expect(fullMaxEp(A, [{ effect: 'TEMP+100，MP上限＋20，法力值提升10％' }])).toBe(187);
  });

  it('装备重洗后优先应用当前词缀，百分比只在最后取整', () => {
    const gear = [{ affix: '生命上限-150，最大HP+15%', numeric: { mvu: {}, attrBonus: '生命上限+80' } }];
    expect(computeVitalBreakdown('hp', A, gear)).toMatchObject({ flatTotal: -150, pctAdd: 8, total: 58 });
  });

  it('过滤待触发的上限加成、主动技能、治疗、消耗和基于生命上限的伤害', () => {
    const gear = [{ effect: '受击后最大生命+300，持续3回合。生命上限+40。', affix: '濒死时法力上限+20%' }];
    const skills = [{ skillType: '主动', attrBonus: '生命上限+200', effect: '最大法力+100' }];
    const traits = [{ effect: '回复10%生命上限，消耗5%最大法力，造成最大生命10%的伤害。恢复+20生命，消耗法力+30。' }];
    expect(resolvedVitalLimits(A, gear, skills, traits, 1)).toEqual({ maxHp: 240, maxEp: 150 });
  });
});
