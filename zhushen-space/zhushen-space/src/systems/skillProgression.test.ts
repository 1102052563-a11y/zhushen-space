import { expect, it } from 'vitest';
import type { Skill, Trait } from '../store/characterStore';
import { upgradeEffects } from './skillProgression';

const sword: Skill = {
  id: 'S_B1_01', name: '剑气斩', level: '入门·Lv.1', rarity: '精良', skillType: '主动', target: '单体',
  effect: '凝气于刃，造成 120% 物理伤害', attrBonus: '力量+2', desc: '', addedAt: 0,
};

it('旧档剑气斩 Lv.2 实际回复仅采用倍率，保留力量，不追加破甲或施放限制', () => {
  const reply = {
    effect: '凝气于刃，剑锋所及凝成一线锐利剑气，对单体目标造成 132% 物理伤害；剑气凝练程度较前一等级更锋锐、出手更迅疾，命中时附带轻微破甲感。',
    attrBonus: '', combat: { breakArmor: '命中时对目标护甲造成轻微削减', epCost: 15 },
    desc: '剑气伤害由 120% 上调至 132%。', cost: '15 点EP', cooldown: '3.5秒', damage: '132% 物理伤害',
    tags: ['物理', '斩击'], numeric: {}, duelRules: [],
  };
  const patch = upgradeEffects(sword, reply, false);
  expect(patch).toEqual({ effect: '凝气于刃，造成 132% 物理伤害' });
  expect({ ...sword, ...patch }).toMatchObject({ attrBonus: '力量+2', target: '单体' });
});

it('提升多段既有数值并缩短原冷却，不能降属性或新增层数', () => {
  const old = { ...sword, effect: '第1层造成100%伤害，持续2秒', cooldown: '5秒', cost: '3 EP' };
  const patch = upgradeEffects(old, { effect: '第2层造成120%伤害，持续3秒',
    cooldown: '4秒', cost: '5 EP', attrBonus: '力量+1', layers: '3' }, false);
  expect(patch).toEqual({ effect: '第1层造成120%伤害，持续3秒', cooldown: '4秒' });
});

it('保留纯叙事强化，拒绝普通升级偷加机制、无效强化或无关倍率', () => {
  const insight = { name: '领悟', level: 'Lv.1', effect: '对剑道略有所悟', desc: '', rarity: 'A' } as Trait;
  expect(upgradeEffects(insight, { effect: '对剑道的理解臻于通明' }, false)).toEqual({ effect: '对剑道的理解臻于通明' });
  for (const effect of ['对剑道略有所悟', '对剑道略有所悟，附带眩晕', '']) {
    expect(() => upgradeEffects(insight, { effect }, false)).toThrow('未扣费');
  }
  expect(() => upgradeEffects(sword, { effect: '持续130秒' }, false)).toThrow('未扣费');
});

it('普通升级可以增强听觉描述，保留同句限制，不能增加消耗或冷却', () => {
  expect(upgradeEffects({ ...sword, cost:'消耗3点能量' },{cost:'消耗2点能量'},false)).toEqual({cost:'消耗2点能量'});
  const end = '嘈杂时失效，每次专注需消耗2点能量。';
  const trait = { name:'听潮', level:'Lv.1', effect:'能听辨水声。' + end, rarity:'C+' } as Trait;
  const effect = '能更清晰地听辨水声。' + end;
  expect(upgradeEffects(trait,{effect},false)).toEqual({effect});
  for (const bad of [effect.replace('2点','3点'), effect.replace('嘈杂时失效，',''),
    effect.replace('听辨水声','听辨水声并眩晕敌人'), effect.replace('。','。另可定位。'), '能听辨水声。每次专注需消耗4点能量。']) {
    expect(() => upgradeEffects(trait,{effect:bad},false)).toThrow('未扣费');
  }
  const old = { ...sword, effect:'造成30点伤害，冷却4秒，消耗3点能量' };
  expect(upgradeEffects(old,{effect:'造成35点伤害，冷却5秒，消耗4点能量'},false)).toEqual({effect:'造成35点伤害，冷却4秒，消耗3点能量'});
});

it('质变后的普通升级逐段校验，标记等级不算属性，回复漏掉的老节点保留', () => {
  const old = { ...sword, effect:'听辨潮声。\n【Lv.10】辨识3米内的暗流。' };
  const next = upgradeEffects(old, {effect:'更清晰地听辨潮声。\n【Lv.10】辨识4米内的暗流。'}, false);
  expect(next.effect).toBe('更清晰地听辨潮声。\n【Lv.10】辨识4米内的暗流。');
  expect(upgradeEffects(old, {effect:'更清晰地听辨潮声。'}, false).effect)
    .toBe('更清晰地听辨潮声。\n【Lv.10】辨识3米内的暗流。');
  expect(() => upgradeEffects(old, {effect:'听辨潮声。\n【Lv.20】吸血20%。'}, false)).toThrow('未扣费');
});

it('跨十级或黄金质变可追加机制，保留原属性、玩家绑定与演练规则', () => {
  const raw = { effect: '造成150%物理伤害并破甲', attrBonus: '力量+3、敏捷+1',
    combat: { breakArmor: '破甲' }, tags: ['破甲'], numeric: {}, duelRules: [] };
  const patch = upgradeEffects(sword, raw, true);
  expect(patch).toEqual({ effect: raw.effect, attrBonus: raw.attrBonus, combat: raw.combat, tags: raw.tags });
  for (const attrBonus of ['', null, '力量+1', '敏捷+1']) {
    expect(upgradeEffects(sword, { ...raw, attrBonus }, true)).not.toHaveProperty('attrBonus');
  }
});
