import { describe, expect, it } from 'vitest';
import { createDraft, resolveCreation } from './characterCreation';
import { buildOpening } from './creationOpening';

const hero = resolveCreation({
  ...createDraft(), name: '林$&', personality: '沉着', personalityDetail: '先观察再行动',
  attrs: { str: 5, agi: 6, con: 7, int: 8, cha: 9, luck: 5 },
  talentName: '夜视', talentRarity: 'B', talentCategory: '属性类', talentLevel: '一阶',
  talentEffect: '看清暗处', talentDesc: '夜间生效', talentAttrBonus: '敏捷+1', contractId: 'K-8',
});
const talent = '「夜视」·B级·属性类·一阶 — 来源:开局自带；夜间生效；效果:看清暗处；属性加成:敏捷+1';

describe('创角开场白', () => {
  it('自定义模板兼容中英文占位符，保留未知字段与玩家输入中的特殊字符', () => {
    const template = ' ${ 主角名 }/${name} ${属性} ${agi} ${魅} ${编号} ${天赋全文} ${拼错} ';
    expect(buildOpening(hero, template)).toBe(
      '林$&/林$& 力5 敏6 体7 智8 魅9 幸5 6 9 K-8 ' + talent + ' ${拼错}',
    );
  });

  it('空白模板沿用内置开场，优先描述详细性格并保留天赋固定格式', () => {
    const opening = buildOpening(hero, '  \n ');
    expect(opening).toBe(buildOpening(hero));
    expect(opening).toContain('> 主角背景：未知岁 · 普通人（沉着）\n> 性格：先观察再行动');
    expect(opening).toContain('> 初始天赋：' + talent + '\n> 契约者编号：K-8');
    expect(opening).toContain('契约者编号：K-8 已写入。');
  });

  it('缺少天赋和编号时各自使用模板和默认开场约定的文案', () => {
    const empty = resolveCreation(createDraft());
    expect(buildOpening(empty, '${talentFull} ${contractId}')).toBe('（无） 随机分配中');
    expect(buildOpening(empty)).toContain('> 初始天赋：（未觉醒）\n> 契约者编号：随机分配中');
  });
});
