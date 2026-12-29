import { describe, expect, it } from 'vitest';
import { useNextGameVariableMode, useVariableMode } from '../store/variableMode';
import { createDraft, resolveCreation } from './characterCreation';
import { buildOpening } from './creationOpening';
import { prepareCreation } from './creationSession';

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
    expect(opening).toContain('> 主角背景：未知 · 普通人（沉着）\n> 性格：先观察再行动');
    expect(opening).toContain('> 初始天赋：' + talent + '\n> 契约者编号：K-8');
    expect(opening).toContain('契约者编号：K-8 已写入。');
  });

  it('缺少天赋和编号时各自使用模板和默认开场约定的文案', () => {
    const empty = resolveCreation(createDraft());
    expect(buildOpening(empty, '${talentFull} ${contractId}')).toBe('（无） 随机分配中');
    expect(buildOpening(empty)).toContain('> 初始天赋：（未觉醒）\n> 契约者编号：随机分配中');
  });

  it('MVU 内置开场在入园当轮分配初始天赋，沿用未命名的天赋设定', () => {
    const draft = { ...createDraft(), prevProfession: '木匠', talentEffect: '辨别木材的纹理', talentRarity: 'B' };
    const opening = buildOpening(resolveCreation(draft), '  ', true);
    expect(opening).toContain('由乐园根据你的来历、性格和六维属性，在本次入园时分配一项');
    expect(opening).toContain('木匠');
    expect(opening).toContain('品级：B');
    expect(opening).toContain('辨别木材的纹理');
    expect(opening).toContain('印记显示乐园刚刚分配的契约者编号');
    expect(opening).toContain('名称、品级、类型、等级、来源、效果、属性加成、描述和备注');
    expect(opening).not.toMatch(/未觉醒|等待在试炼中显现|随机分配中|待你在后续描写中确立/);
  });

  it('MVU 保留自选天赋和编号，只展示完整档案，不要求再分配或发动天赋', () => {
    const opening = buildOpening(hero, undefined, true);
    expect(opening).toContain(talent);
    expect(opening).toContain('「夜视」已登记');
    expect(opening).toContain('契约者编号：K-8 已写入');
    expect(opening).toContain('查看档案不会发动天赋');
    expect(opening).not.toContain('分配一项');
    expect(buildOpening({ ...hero, talentEffect: '', talentDesc: '' }, undefined, true))
      .not.toContain('等待在试炼中显现');
  });

  it('MVU 自定义开场仍仅替换原有占位符', () => {
    const template = '${主角名} 的天赋尚未觉醒。${天赋全文}';
    const data = { ...hero, talentName: '' };
    expect(buildOpening(data, template, true)).toBe('林$& 的天赋尚未觉醒。（无）');
  });

  it('准备开局遵循下一局的变量模式，不消费选择，也不受旧档影响', () => {
    const empty = resolveCreation(createDraft());
    const previous = useVariableMode.getState();
    const next = useNextGameVariableMode.getState();
    try {
      previous.setMode('standard');
      next.setMode('mvu');
      expect(prepareCreation(empty).opening).toContain('乐园已为你分配一项初始天赋');
      expect(useNextGameVariableMode.getState().mode).toBe('mvu');
      previous.setMode('mvu');
      next.setMode('standard');
      expect(prepareCreation(empty).opening).toBe(buildOpening(empty));
    } finally {
      previous.setMode(previous.mode);
      next.setMode(next.mode);
    }
  });
});
