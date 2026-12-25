import { describe, expect, it } from 'vitest';
import type { Skill, Talent } from '../../store/characterStore';
import { parseCombatSpec } from '../combatTags';
import { computeAttrBreakdown } from '../attrBonus';
import { abilityBasis } from './loadoutNumbers';
import {
  getMvuNumbers, quantifyEquipment, quantifySkill, quantifyTalent, refreshEquipment, refreshSkill, refreshTalent,
} from './abilityNumbers';

function skill(effect: string, patch: Partial<Skill> = {}) {
  const s: Skill = { id: 'S_C1_01', name: '试招', level: 'Lv.1', skillType: '主动', effect, desc: '', addedAt: 1, ...patch };
  return quantifySkill(s);
}
function talent(effect: string, patch: Partial<Talent> = {}) {
  const t: Talent = { name: '心印', rarity: 'A', effect, desc: '', addedAt: 1, ...patch };
  return quantifyTalent(t);
}

describe('MVU 数值与实战共用一份规格', () => {
  it('逐段解析伤害，概率、回合与费用不能误当成倍率', () => {
    const s = skill('穿透15%，3段，命中后20%概率眩晕2回合。', {
      damage: '法术攻击110%，固定+10点', cost: '5 EP', cooldown: '2回合', target: '最多3名敌人',
    });
    expect(s.numeric).toMatchObject({ maxTargets: 3, combat: { cost: 5, channel: 'magic', target: 'allEnemy' } });
    expect(getMvuNumbers(s.numeric)).toMatchObject({ source: 'explicit', scope: 'combat' });
    expect(parseCombatSpec(s).effects).toMatchObject([
      { tag: 'deal', mult: 1.1, flat: 10, times: 3, pierce: .15 }, { tag: 'stun', chance: .2, turns: 2 },
    ]);
    expect(skill('斩击造成30点固定伤害。').damage).toBe('30固定');
  });

  it('分别处理直接治疗、持续回复、生命比例、格挡、减伤、增益与控制', () => {
    const first = (effect: string) => parseCombatSpec(skill(effect)).effects[0];
    const one = skill('持续恢复生命。', { target: '友方单体' });
    expect(one.numeric).toMatchObject({ targetMode: 'ally', maxTargets: 1, targetScope: 'single' });
    expect(one.numeric?.mvu?.metrics.map(m => m.label)).not.toContain('目标上限');
    expect(skill('治疗生命上限12%', { target: '最多4名友军' }).numeric)
      .toMatchObject({ targetMode: 'allAlly', maxTargets: 4, targetScope: 'area' });
    expect(first('治疗生命上限12%')).toMatchObject({ tag: 'heal', rate: .12 });
    expect(first('每回合恢复30点生命，持续3回合')).toMatchObject({ tag: 'regen', flat: 30, turns: 3 });
    expect(first('获得护盾30点')).toMatchObject({ tag: 'block', flat: 30 });
    expect(first('减伤10%持续2回合')).toMatchObject({ tag: 'defUp', mitigation: true, rate: .1, turns: 2 });
    expect(first('攻击力+10%持续2回合最多叠加3层')).toMatchObject({ tag: 'atkUp', rate: .1, maxStacks: 3, turns: 2 });
    expect(first('沉默2回合，成功率75%')).toMatchObject({ tag: 'silence', turns: 2, chance: .75 });
    expect(skill('为友军治疗伤势').damage).toBeUndefined();
  });

  it('永久属性、装备与触发条件独立计算，不把短期属性加进基础属性', () => {
    const a = talent('常驻力量+2。暴击率+5%。命中后20%概率攻击力+10%，持续2回合，冷却3回合。');
    expect(a.numeric).toMatchObject({ combat: { passive: { critChance: .05 }, triggers: [{
      on: 'onHit', chance: .2, cooldown: 3, effect: { tag: 'atkUp', turns: 2, rate: .1 },
    }] } });
    const b = talent('自身生命低于30%时触发护盾40点，每场战斗仅触发1次。');
    expect(b.numeric?.combat).toMatchObject({ triggers: [{
      on: 'turnStart', cond: 'selfLowHp', threshold: .3, once: true, effect: { tag: 'block', flat: 40 },
    }] });
    const c = skill('受击时提升力量+5，持续1回合', { skillType: '被动' });
    expect(c).toMatchObject({ cost: '0 EP', cooldown: '0回合' });
    const item = quantifyEquipment({ effect: '敏捷+2。暴击率+8%。【镶嵌加成：力量+1】', numeric: { grade: 2 } });
    expect(item.numeric).toMatchObject({ grade: 2, attrBonus: '敏捷+2', combat: { passive: { critChance: .08 } } });
    const attrs = computeAttrBreakdown(undefined, [c], [a, b], [item]);
    expect(attrs.str).toMatchObject({ skill: 0, talent: 2, equip: 1 });
    expect(attrs.agi.equip).toBe(2);
    expect(refreshEquipment(item, { effect: '暴击率+3%' }).numeric).toMatchObject({ combat: { passive: { critChance: .03 } } });
  });

  it('未填数字也必须有量化收益，场外能力不会变成攻击技', () => {
    for (const a of [skill('识别文字'), skill('借助掩体隐蔽'), talent('在山谷里寻找同伴'),
      talent('无法察觉远处危险', { rarity: '负面' })]) {
      expect(a.numeric?.mvu?.metrics.some(m => /\d/.test(m.value))).toBe(true);
      expect(a.numeric?.mvu?.scope).toBe('field');
      expect(a.numeric?.combat).toMatchObject({ effects: [] });
    }
    expect(skill('召唤2只继承30%攻击持续3回合').numeric?.mvu?.metrics.map(m => m.value)).toEqual(['2 个', '30%', '3 回合']);
    expect(skill('向前位移5米可用2次').numeric?.mvu?.metrics.map(m => m.value)).toEqual(['5 米', '2 次']);
  });

  it('缺数值时用同一预算，阶位、等级、费用、目标数量和段数都会影响推算', () => {
    const original = skill('斩击');
    const value = (s: Skill) => parseCombatSpec(s).effects[0].mult!;
    const wizard = abilityBasis({ realm: '五阶·Lv.42', profession: '法师' });
    expect(quantifySkill({ ...original, damage: undefined, effect: '造成伤害' }, wizard).damage).toMatch(/^法术攻击/);
    expect(value(skill('斩击', { target: '敌方群体' }))).toBeLessThan(value(original));
    expect(value(skill('斩击', { level: 'Lv.8', cost: '10 EP' }))).toBeGreaterThan(value(original));
    expect(value(skill('3段斩击'))).toBeCloseTo(value(original) / 3, 1);
    const huge = skill('穿透300%，30段，眩晕99回合', { damage: '物理攻击300000%', cooldown: '100回合' });
    expect(huge.cooldown).toBe('9回合');
    expect(huge.numeric?.combat).toMatchObject({ effects: [
      { mult: 1, times: 12, pierce: 1 }, { turns: 2 },
    ] });
  });

  it('升级重算本地值并保留自定义资源，明确指定的值与非 MVU 条目不被覆盖', () => {
    const a = skill('斩击', { numeric: { kind: 'skill', resCost: { id: 'rage', amount: 1 } } });
    const up = refreshSkill(a, { level: 'Lv.20', rarity: '史诗' });
    expect(up.damage).not.toBe(a.damage);
    expect(up.numeric).toMatchObject({ resCost: { id: 'rage', amount: 1 }, grade: 2 });
    const b = skill('斩击', { damage: '物理攻击180%' });
    expect(refreshSkill(b, { level: 'Lv.20' }).numeric?.combat).toMatchObject({ effects: [{ mult: 1.8 }] });
    expect(refreshSkill({ ...a, numeric: undefined }, { level: 'Lv.2' })).toEqual({ level: 'Lv.2' });
    const c = talent('体魄更强', { name: '坚韧' });
    expect(refreshTalent(c, { level: 'Lv.20' }).attrBonus).toBe('体质+3');
    expect(refreshTalent(c, { effect: '受击时减伤15%，持续2回合' })).toMatchObject({
      attrBonus: undefined, numeric: { combat: { triggers: [{ on: 'onHurt', effect: { mitigation: true, rate: .15 } }] } },
    });
  });
});
