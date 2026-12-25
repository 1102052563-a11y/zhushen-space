import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Skill, Talent } from '../store/characterStore';
import type { CombatStatBlock } from '../store/combatStore';
import { getMvuNumbers, quantifySkill, quantifyTalent, quantifyEquipment, type MvuNumbers } from '../systems/mvu/abilityNumbers';
import { AbilityNumbers, GearNumbers } from './AbilityNumbers';
import { SkillNumbers, TalentNumbers } from './SkillNumbers';
import { ItemStats } from './itemEffects/ItemDossier';

const data: MvuNumbers = {
  profile: '法术伤害', source: 'mixed', scope: 'combat', basis: { tier: 2, affinity: 'magic' }, auto: [],
  metrics: [{ label: '每段倍率', value: '120%' }, { label: '连击', value: '2 段' }],
};
const skill: Skill = {
  id: 'S_C1_1', name: '双星', level: '传说·Lv.8', effect: '双段冲击', desc: '', addedAt: 0,
  cost: '8 EP', cooldown: '3 回合', target: '敌方单体',
  numeric: { kind: 'skill', mvu: data, combat: {
    channel: 'magic', target: 'enemy', cost: 8, effects: [{ tag: 'deal', mult: 1.2, flat: 2, times: 2 }],
  } },
};
const owner: CombatStatBlock = {
  name: '预览', attrs: { str: 1, agi: 1, con: 1, int: 1, cha: 1, luck: 1 }, side: 'player', level: 1,
  tier: '一阶', bioStrength: '', patk: 10, matk: 50, pdef: 30, mdef: 40, maxHp: 200, maxEp: 100,
  passive: { cdr: 1 },
};

it('技能列表展示已存倍率、目标和实战消耗，展开后按角色法攻、多段和实战公式估算', () => {
  const list = render(createElement(SkillNumbers, { data, skill, owner, expanded: false }));
  for (const text of ['法术伤害', '部分本地补齐', '120%', '2 段', '16 EP', '2 回合', '敌方单体']) expect(list).toContain(text);
  expect(list).not.toContain('命中总伤害');
  const card = render(createElement(SkillNumbers, { data, skill, owner, expanded: true }));
  expect(card).toContain('≈ 248');
  expect(card).toContain('未计敌方防御');
  const preview = render(createElement(SkillNumbers, { data, skill, expanded: true }));
  expect(preview).not.toContain('命中总伤害');
  expect(preview).toContain('8 EP');
  expect(skill.cost).toBe('8 EP');
});

it('治疗和再生参考施法通道，护盾参考目标物防，百分比按当前面板的生命上限预估', () => {
  const support: Skill = { ...skill, numeric: { kind: 'skill', mvu: data, combat: {
    channel: 'magic', target: 'self', effects: [
      { tag: 'heal', mult: 1.1, flat: 5, rate: .1 }, { tag: 'regen', flat: 10, rate: .02, turns: 2 },
      { tag: 'block', mult: .8, flat: 3, rate: .05 },
    ],
  } } };
  const card = render(createElement(SkillNumbers, { data, skill: support, owner, expanded: true }));
  for (const text of ['治疗', '≈ 80', '每回合治疗', '≈ 14', '护盾', '≈ 37']) expect(card).toContain(text);
});

it('天赋和装备显示真实触发条件与加成，场外能力不混入战斗估值，普通条目不产生推算', () => {
  const talentData: MvuNumbers = { ...data, source: 'explicit', profile: '逆袭', metrics: [
    { label: '触发条件', value: '生命低于 30%' }, { label: '内置冷却', value: '3 回合' }, { label: '敏捷', value: '+3' },
  ] };
  const trait: Talent = { name: '逆袭', rarity: 'S', level: '觉醒·Lv.2', addedAt: 0, desc: '', effect: '', attrBonus: '敏捷+3' };
  const talent = render(createElement(TalentNumbers, { data: talentData, trait }));
  expect(talent).toContain('生命低于 30%');
  expect(talent).toContain('内置冷却');
  expect(talent.match(/敏捷/g)).toHaveLength(1);
  const gear = render(createElement(ItemStats, { item: { combatStat: '法术攻击力+25', numeric: { mvu: talentData } } }));
  for (const text of ['法术攻击力', '+25', '原始数值', '生命低于 30%']) expect(gear).toContain(text);
  const field = render(createElement(AbilityNumbers, { data: { ...data, scope: 'field', profile: '召唤', source: 'local', metrics: [
    { label: '属性继承', value: '50%' },
  ] }, preview: [{ label: '伤害', value: '100' }] }));
  for (const text of ['场外', '属性继承', '50%', '本地计算']) expect(field).toContain(text);
  expect(field).not.toContain('伤害');
  expect(render(createElement(GearNumbers, { numeric: { grade: 5 } }))).toBe('');
});

it('量化后的实际档案直接驱动界面，组合六维不重复显示', () => {
  const attack: Skill = quantifySkill({
    id: 'S_C1_2', name: '霜箭', level: '稀有·Lv.3', rarity: '稀有', skillType: '主动', desc: '', addedAt: 0,
    effect: '对敌方单体造成法术攻击120%的伤害，穿透15%。',
  });
  const attackCard = render(createElement(SkillNumbers,
    { skill: attack, data: getMvuNumbers(attack.numeric)!, owner, expanded: true }));
  for (const text of ['120%', '穿透', '15%', '命中总伤害', '≈ 120']) expect(attackCard).toContain(text);
  const ability: Talent = quantifyTalent({ name: '破阵', rarity: 'A', desc: '', addedAt: 0,
    effect: '力量+2、敏捷+3。命中时有25%概率回复5 EP，冷却2回合。' });
  const talent = render(createElement(TalentNumbers, { trait: ability, data: getMvuNumbers(ability.numeric)! }));
  for (const text of ['力量', '敏捷', '25%', '5 EP', '间隔 2 回合']) expect(talent.split(text)).toHaveLength(2);
  const equipment = quantifyEquipment({ effect: '暴击率+7%', combatStat: '物理攻击力+10' });
  const gear = render(createElement(ItemStats, { item: equipment }));
  for (const text of ['物理攻击力', '暴击率', '+7%']) expect(gear).toContain(text);
});
