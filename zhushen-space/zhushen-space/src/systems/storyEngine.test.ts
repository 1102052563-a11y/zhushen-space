import { describe, expect, it, vi } from 'vitest';
import { DIFFICULTIES } from './diceEngine';
import { previewStory, resolveStory } from './storyEngine';
import type { StoryActor, StoryIntent } from './storyTypes';

const actor: StoryActor = {
  attrs: { str: 10, agi: 10, con: 10, int: 10, cha: 10, luck: 10 },
  features: [], tier: '二阶',
};
const check: StoryIntent = {
  action: '和商人砍价', kind: 'check', attr: 'cha', difficulty: '普通', skill: '谈判',
  reason: '商人手中还有议价空间', good: '对方让价', bad: '对方坚持原价',
};
const cost = '对方让价，但需预付定金';
const physical: StoryIntent = {
  ...check, action: '角力', attr: 'str', skill: '蛮力', physical: true, targetTier: '一阶',
};
const rollAt = (n: number) => ({ roll: () => n });

describe('行动是否需要投骰', () => {
  it('预览、日常、明确不可行与独立系统均不消耗随机数', () => {
    const roll = vi.fn(() => 5);
    expect(previewStory(check, actor, { roll })).toMatchObject({ outcome: 'pending', dice: [], chance: 40 });
    for (const [kind, outcome] of [
      ['pass', '直接成功'], ['blocked', '无法完成'], ['external', '交由专属系统'],
    ] as const) {
      const intent = { ...check, kind };
      const result = resolveStory(intent, actor, { roll });
      expect(result).toEqual(previewStory(intent, actor, { roll }));
      expect(result).toMatchObject({ outcome, dice: [] });
    }
    expect(roll).not.toHaveBeenCalled();
  });
  it('纯力量对抗读阶位，一、二阶差改变修正，三阶差免骰', () => {
    expect(previewStory(physical, actor).modifier).toBe(2);
    expect(previewStory({ ...physical, targetTier: '四阶·Lv.38' }, actor).modifier).toBe(-4);
    expect(previewStory({ ...physical, targetTier: '未知' }, actor).modifier).toBe(0);
    const roll = vi.fn(() => 20);
    expect(resolveStory({ ...physical, targetTier: '五阶' }, actor, { roll }))
      .toMatchObject({ outcome: '无法完成', chance: 0, dice: [] });
    expect(resolveStory({ ...physical, targetTier: '普通人' }, { ...actor, tier: '三阶' }, { roll }))
      .toMatchObject({ outcome: '直接成功', chance: 100, dice: [] });
    expect(roll).not.toHaveBeenCalled();
  });
  it('社交不随战力阶差改判，指明对手也保留所选骰制', () => {
    const intent = { ...check, targetTier: '巅峰至强', physical: true };
    expect(resolveStory(intent, actor, rollAt(13))).toMatchObject({ outcome: '成功', dc: 13, mode: 'd20' });
    expect(resolveStory(intent, actor, { ...rollAt(65), mode: 'd100' }))
      .toMatchObject({ outcome: '成功', dc: 65, mode: 'd100' });
  });
  it('算术已决定结果就免骰，仍能带价过关时保留机会', () => {
    const roll = vi.fn(() => 20);
    const override = (dc: number) => ({ roll, diffOverride: { 普通: { dc, rate: 65 } } });
    expect(resolveStory(check, actor, override(1)).outcome).toBe('直接成功');
    expect(resolveStory({ ...check, cost }, actor, override(24)).outcome).toBe('无法完成');
    expect(roll).not.toHaveBeenCalled();
    expect(resolveStory({ ...check, cost }, actor, override(23))).toMatchObject({
      outcome: '有代价的成功', chance: 5, cleanChance: 0, dice: [20],
    });
  });
});

describe('相关能力与修正', () => {
  it('无关技能不参与，多项相关技能仅取最强一项，支持 Lv. 等级和中文段位', () => {
    const hero: StoryActor = { ...actor, features: [
      { type: 'skill', name: '长刀专精', level: '极道' },
      { type: 'talent', name: '不屈意志', rarity: 'SSS' },
      { type: 'equipment', name: '金色长刀' },
      { type: 'skill', name: '集市议价', level: 'Lv.2' },
    ] };
    expect(previewStory(check, hero).modifier).toBe(2);
    hero.features.push({ type: 'skill', name: '商业谈判', level: '大师' });
    expect(previewStory(check, hero)).toMatchObject({ modifier: 3, chance: 55 });
    expect(previewStory({ ...check, skill: '' }, hero).modifier).toBe(0);
  });
  it('对口天赋和装备呈现来源，负面天赋有惩罚', () => {
    const hero: StoryActor = { ...actor, features: [
      { type: 'equipment', name: '商会徽记', effect: '议价更容易' },
      { type: 'talent', name: '谈判恐惧', rarity: '负面' },
    ] };
    expect(previewStory(check, hero)).toMatchObject({
      modifier: -1, breakdown: [{ label: '魅力', value: 0 }, { label: '商会徽记', value: 1 },
        { label: '谈判恐惧', value: -2 }],
    });
  });
  it('识破潜行不提供隐匿加成，重甲负面效果不会转成正收益', () => {
    const stealth: StoryIntent = { ...check, attr: 'agi', skill: '潜行' };
    const hero: StoryActor = { ...actor, features: [
      { type: 'skill', name: '识破潜行', level: '极道', effect: '发现敌人的潜行姿态' },
      { type: 'equipment', name: '重甲', effect: '潜行检定 -1' },
    ] };
    expect(previewStory(stealth, hero).modifier).toBe(-1);
    expect(previewStory({ ...stealth, disadvantage: '重甲' }, hero)).toMatchObject({ modifier: 0, edge: 'dis' });
  });
  it('同一件物品已经提供优势时不再计算专长加值', () => {
    const lock: StoryIntent = { ...check, attr: 'agi', skill: '开锁', advantage: '专业开锁器' };
    const hero: StoryActor = { ...actor, features: [{ type: 'equipment', name: '开锁器' }] };
    expect(previewStory(lock, hero)).toMatchObject({ modifier: 0, edge: 'adv' });
  });
  it('幸运只在纯幸运行动起效，属性修正有界', () => {
    const lucky = { ...actor, attrs: { ...actor.attrs, luck: 8000 } };
    expect(previewStory(check, lucky).chance).toBe(previewStory(check, actor).chance);
    expect(previewStory({ ...check, attr: 'luck', skill: '' }, lucky).modifier).toBe(5);
    const extreme = { ...actor, attrs: { ...actor.attrs, cha: 8000 } };
    expect(previewStory(check, extreme).modifier).toBe(5);
    expect(previewStory(physical, { ...extreme, tier: '一阶' }).modifier).toBe(-4);
  });
});

describe('目标值、差值和预览概率', () => {
  it('保留五档难度和自定义设置', () => {
    expect(DIFFICULTIES.map(difficulty => previewStory({ ...check, difficulty }, actor).dc))
      .toEqual([10, 13, 16, 20, 25]);
    const diffOverride = { 普通: { dc: 12, rate: 59 } };
    expect(previewStory(check, actor, { diffOverride })).toMatchObject({ dc: 12, chance: 45 });
    expect(previewStory(check, actor, { diffOverride, mode: 'd100' })).toMatchObject({ dc: 59, chance: 59 });
  });
  it('差值达到正负 10 才有大成功或大失败，自然 1 和 20 不强制特殊结局', () => {
    const easy: StoryIntent = { ...check, difficulty: '简单' };
    expect(resolveStory(easy, actor, rollAt(1)).outcome).toBe('失败');
    expect(resolveStory(easy, actor, rollAt(20)).outcome).toBe('大成功');
    expect(resolveStory(check, actor, rollAt(20)).outcome).toBe('成功');
    expect(resolveStory(check, actor, rollAt(3)).outcome).toBe('大失败');
    expect(resolveStory(check, actor, rollAt(4)).outcome).toBe('失败');
  });
  it('仅有代价条款且非严格模式才允许差一至三点带价成功', () => {
    const optional = { ...check, cost };
    for (const n of [10, 11, 12]) {
      expect(resolveStory(optional, actor, rollAt(n))).toMatchObject({
        outcome: '有代价的成功', success: true, chance: 55, cleanChance: 40, consequence: '对方让价，但需预付定金',
      });
    }
    expect(resolveStory(optional, actor, rollAt(9)).outcome).toBe('失败');
    expect(resolveStory(optional, actor, rollAt(13)).outcome).toBe('成功');
    expect(resolveStory(optional, actor, { ...rollAt(12), strict: true })).toMatchObject({ outcome: '失败', chance: 40 });
    expect(resolveStory({ ...check, cost: ' ' }, actor, rollAt(12)).outcome).toBe('失败');
  });
  it('D100 低点有利，修正与结果区间按五倍折算', () => {
    const hero: StoryActor = { ...actor, features: [{ type: 'skill', name: '交涉', level: 'Lv.2' }] };
    const run = (n: number) => resolveStory({ ...check, cost }, hero, { mode: 'd100', ...rollAt(n) });
    expect(run(75)).toMatchObject({ outcome: '成功', modifier: 10, dc: 75, chance: 90, cleanChance: 75 });
    expect(run(90).outcome).toBe('有代价的成功');
    expect(run(91).outcome).toBe('失败');
    expect(run(25).outcome).toBe('大成功');
    expect(resolveStory({ ...check, difficulty: '困难' }, actor, { mode: 'd100', ...rollAt(95) }).outcome)
      .toBe('大失败');
  });
  it('优势与劣势抵消，两种骰制均只掷一次', () => {
    const neutral = { ...check, advantage: '熟客', disadvantage: '货源紧缺' };
    for (const mode of ['d20', 'd100'] as const) {
      const roll = vi.fn(() => 14);
      expect(resolveStory(neutral, actor, { roll, mode })).toMatchObject({ dice: [14], edge: 'norm' });
      expect(roll).toHaveBeenCalledTimes(1);
    }
  });
  it('逐一枚举两种骰制的双骰组合，核对预览中的完整成功率及含代价成功率', () => {
    for (const mode of ['d20', 'd100'] as const) {
      const sides = mode === 'd20' ? 20 : 100;
      for (const edge of ['advantage', 'disadvantage']) {
        const intent = { ...check, cost, [edge]: '有明确情境依据' };
        const preview = previewStory(intent, actor, { mode });
        let clean = 0, all = 0;
        for (let a = 1; a <= sides; a++) {
          for (let b = 1; b <= sides; b++) {
            let i = 0;
            const result = resolveStory(intent, actor, { mode, roll: () => i++ ? b : a });
            if (result.success) {
              all++;
              if (result.outcome !== '有代价的成功') clean++;
            }
          }
        }
        expect(preview.cleanChance).toBe(clean * 100 / (sides * sides));
        expect(preview.chance).toBe(all * 100 / (sides * sides));
      }
    }
  });
});
