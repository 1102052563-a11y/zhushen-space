import { expect, it } from 'vitest';
import { computeAttrBreakdown } from '../attrBonus';
import { inferEffectsFromSkill } from '../combatTags';
import { parseCombatStat } from '../derivedStats';
import { skillAdd, skillPatch } from './gear';
import { itemNumeric } from './inventory';
import { talentNumeric } from './honors';
import { withNpcLoadoutNumbers as fill } from './loadoutNumbers';

const gear = { 名称: '灰木法杖', 类型: '武器', 品级: '绿色', 效果: '引导冰霜法术' };
const skill = { 名称: '火球术', 类型: '主动', 品级: '精良', 等级: 'Lv.2', 效果: '向一名敌人扔出火球' };
const talent = { 名称: '坚韧', 品级: 'A', 效果: '长途跋涉不易疲劳' };

it('装备按品级写入本体攻防、评分和耐久，不增发属性或自动穿戴', () => {
  const result = fill('新增物品', gear);
  expect(itemNumeric.safeParse(result.数值).success).toBe(true);
  expect(result).toMatchObject({ 数值: { grade: 2 }, 耐久: '20/20', 评分: '20' });
  expect(parseCombatStat(String(result.攻防))).toEqual({ patk: 0, matk: 16, pdef: 0, mdef: 0 });
  expect(result.槽位).toBeUndefined();
  expect(result.属性加成).toBeUndefined();
  for (const 类型 of ['材料', '消耗品']) {
    const other = { ...gear, 类型 };
    expect(fill('新增物品', other)).toBe(other);
  }
  expect(fill('新增称号', gear)).toBe(gear);
});

it('装备引用描述中的攻防与已有耐久，忽略条件触发和百分比加成', () => {
  const original = { ...gear, 效果: '法术攻击力+12-16。命中时攻击力+25。攻击力+10%。耐久度：3/20。评分 17。' };
  expect(fill('新增物品', original)).toMatchObject({ 攻防: '法术攻击力+12-16', 耐久: '3/20', 评分: '17' });
  const written = { ...original, 攻防: '物理攻击力+3', 耐久: '2/17', 评分: '13', 数值: { grade: 2, statLines: ['力量+1'] } };
  expect(fill('新增物品', written)).toEqual(written);
});

it('主动技能公式经过原生技能校验并能在战斗中解析，已有数字优先', () => {
  const row = fill('新增技能', skill);
  const parsed = skillAdd.parse(row);
  expect(parsed).toMatchObject({ 目标: '敌方单体', 消耗: '8 EP', 冷却: '1回合', 伤害: '法术攻击120%' });
  expect(inferEffectsFromSkill(skillPatch(parsed))).toContainEqual(expect.objectContaining({ tag: 'deal', mult: 1.2 }));
  const known = { ...skill, 效果: '消耗7点法力，冷却3回合，对最多3名敌人造成法术攻击力的145%伤害。' };
  expect(fill('新增技能', known)).toMatchObject({
    消耗: '7 EP', 冷却: '3回合', 目标: '敌方群体', 伤害: '法术攻击力的145%', 数值: { maxTargets: 3 },
  });
  const original = { ...known, 消耗: '2 EP', 冷却: '0回合', 目标: '敌方单体', 伤害: '+7固定', 数值: { grade: 3, element: 'fire' } };
  const result = fill('新增技能', Object.freeze(original));
  expect(result).toMatchObject(original);
  expect(fill('新增技能', result)).toEqual(result);
  expect(result.属性加成).toBeUndefined();
  expect(fill('新增技能', { ...skill, 效果: '法力消耗4，造成155%法术伤害，冷却时间2轮。' }))
    .toMatchObject({ 消耗: '4 EP', 冷却: '2回合', 伤害: '法术攻击155%' });
  expect(fill('新增技能', { ...skill, 效果: '造成11点固定伤害。' }).伤害).toBe('+11固定');
  expect(fill('新增技能', { ...skill, 品级: undefined, 等级: '史诗·Lv.2' }))
    .toMatchObject({ 消耗: '14 EP', 数值: { grade: 2 } });
});

it('被动、治疗、护盾、功用与攻击分开处理，不为功用添加伤害', () => {
  for (const [名称, 效果, activeProfile] of [
    ['辨路', '从山坡寻找道路', 'utility'], ['针疗', '治疗友方目标', 'heal'],
    ['盾墙', '撑开护盾', 'guard'], ['净化', '清除诅咒，不造成伤害', 'support'],
  ]) {
    const result = fill('新增技能', { ...skill, 名称, 效果 });
    expect(result.伤害).toBeUndefined();
    expect(result.属性加成).toBeUndefined();
    expect(result.数值).toMatchObject({ activeProfile });
  }
  const passive = { ...skill, 类型: '被动', 名称: '迅捷', 效果: '行动轻快。' };
  expect(fill('新增技能', passive)).toMatchObject({ 消耗: '0 EP', 冷却: '0回合', 目标: '自身', 属性加成: '敏捷+1' });
  expect(fill('新增技能', { ...passive, 品级: '普通' }).属性加成).toBeUndefined();
});

it('天赋按阶位和品级取保守值，明确加成只结算一次，条件天赋或负面不擅自增强', () => {
  expect(fill('新增天赋', talent, { realm: '一阶·Lv.1' }).属性加成).toBe('体质+1');
  expect(fill('新增天赋', talent, { realm: '六阶·Lv.59' }).属性加成).toBe('体质+2');
  const result = fill('新增天赋', { ...talent, 效果: '体质+3，智力+1。' });
  expect(talentNumeric(result.数值)).toMatchObject({ kind: 'talent', rarity: 'a' });
  expect(result.属性加成).toBe('体质+3、智力+1');
  const totals = computeAttrBreakdown(undefined, [], [{ effect: String(result.效果), attrBonus: String(result.属性加成) }]);
  expect(totals.con.talent).toBe(3);
  expect(totals.int.talent).toBe(1);
  expect(fill('新增天赋', { ...talent, 效果: '触发后体质+1，持续3回合。' }).属性加成).toBeUndefined();
  expect(fill('新增天赋', { ...talent, 品级: '负面' }).属性加成).toBeUndefined();
  expect(fill('新增天赋', { ...talent, 效果: '体质+10 %。' }).属性加成).toBeUndefined();
});
