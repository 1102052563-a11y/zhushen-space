import { expect, it } from 'vitest';
import { createDraft, creationBudget, nextCreationAttr, resolveCreation, setCreationAttr, type CreationTemplateData } from './characterCreation';

it('普通分满 40 点后改为绝望，能逐次减到 20 点再重新分配', () => {
  const attrs = [10, 10, 10, 10, 0, 0];
  const remaining = () => 20 - attrs.reduce((sum, n) => sum + n, 0);
  for (const index of [0, 1]) {
    for (let n = 9; n >= 0; n--) {
      attrs[index] = nextCreationAttr(attrs[index], attrs[index] - 1, remaining());
      expect(attrs[index]).toBe(n);
    }
  }
  expect(remaining()).toBe(0);
  expect(nextCreationAttr(0, 1, remaining())).toBe(0);
  attrs[2] = nextCreationAttr(10, 7, remaining());
  expect(nextCreationAttr(0, 3, remaining())).toBe(3);
  expect(nextCreationAttr(0, 4, remaining())).toBe(0);
});

it('超额时允许输入较小值或清零，仍禁止加点', () => {
  expect(nextCreationAttr(6, 4, -20)).toBe(4);
  expect(nextCreationAttr(6, 0, -20)).toBe(0);
  expect(nextCreationAttr(6, 7, -20)).toBe(6);
});

it('单项仍限制在 0 到 10 点之间', () => {
  expect(nextCreationAttr(0, -1, 40)).toBe(0);
  expect(nextCreationAttr(9, 20, 1)).toBe(10);
});

it('空白开局保留零属性和默认选项，每次新建草稿独立', () => {
  const draft = createDraft();
  expect(creationBudget(draft)).toEqual({ total: 40, used: 0, remaining: 40 });
  expect(resolveCreation(draft)).toMatchObject({
    difficulty: '普通', points: 40, paradise: '轮回乐园', name: '无名者', gender: '男', race: '人类',
    talentRarity: 'C', talentCategory: '特殊异能类', talentSource: '开局自带',
    startItems: [], companions: [], canonRoute: false,
  });
  const another = createDraft();
  expect(another.attrs).not.toBe(draft.attrs);
  expect(another.startItems).not.toBe(draft.startItems);
  expect(another.companions).not.toBe(draft.companions);
});

it('兼容缺项或格式不规范的旧模板，额外属性不计入六维', () => {
  const old = {
    difficulty: '已下架难度', age: 22, contractId: 713, startItems: {}, companions: null,
    attrs: { str: '8', agi: 3.9, con: 100, int: -1, cha: '未知', extra: 50 },
  } as unknown as CreationTemplateData;
  const draft = createDraft(old);
  expect(draft.attrs).toEqual({ str: 8, agi: 3, con: 10, int: 0, cha: 0, luck: 0 });
  expect(creationBudget(draft)).toEqual({ total: 40, used: 21, remaining: 19 });
  expect(resolveCreation(draft)).toMatchObject({
    difficulty: '普通', age: '22', contractId: '713', startItems: [], companions: [],
  });
  expect(setCreationAttr(draft, 'str', NaN)).toBe(draft);
});

it('导入超额模板保留原分配，调低分值不改动原模板或上一份草稿', () => {
  const template = {
    ...createDraft(), difficulty: '绝望',
    attrs: { str: 10, agi: 10, con: 10, int: 10, cha: 0, luck: 0 },
  };
  let draft = createDraft(template);
  expect(creationBudget(draft)).toEqual({ total: 20, used: 40, remaining: -20 });
  expect(setCreationAttr(draft, 'luck', 1)).toBe(draft);
  const before = draft;
  draft = setCreationAttr(draft, 'str', 9);
  expect(creationBudget(draft).remaining).toBe(-19);
  expect(before.attrs.str).toBe(10);
  expect(template.attrs.str).toBe(10);
  draft = setCreationAttr(setCreationAttr(draft, 'str', 0), 'agi', 0);
  expect(creationBudget(draft).remaining).toBe(0);
  expect(setCreationAttr(draft, 'luck', 1)).toBe(draft);
  draft = setCreationAttr({ ...draft, difficulty: '普通' }, 'luck', 5);
  expect(creationBudget(draft)).toEqual({ total: 40, used: 25, remaining: 15 });
});

it('完整模板保留表单原文，开局时才解析自定义值、物品和随从', () => {
  const template = {
    ...createDraft(), difficulty: '简单', paradise: '自定义', paradiseCustom: ' 新月庭 ',
    name: ' 远山 ', gender: '其他', genderCustom: ' 无性 ', race: '自定义', raceCustom: ' 星灵 ',
    talentName: ' 星轨 ', talentEffect: ' 导航 ', talentRarity: 'A', talentLevel: ' 1 ',
    talentCategory: '技巧类', talentSource: ' 旅途 ', talentAttrBonus: ' 敏捷+1 ', talentDesc: ' 观星 ',
    startItemsPrompt: ' 望远镜 ', startItems: [{ name: '望远镜' }],
    companionsPrompt: ' 星图师 ', companions: [{ name: '星图师' }], canonRoute: true,
  };
  const draft = createDraft(template);
  expect(draft).toEqual(template);
  const data = resolveCreation(draft);
  expect(data).toMatchObject({
    points: 50, paradise: '新月庭', name: '远山', gender: '无性', race: '星灵',
    talentName: '星轨', talentEffect: '导航', talentRarity: 'A', talentLevel: '1',
    talentCategory: '技巧类', talentSource: '旅途', talentAttrBonus: '敏捷+1', talentDesc: '观星',
    startItemsPrompt: '望远镜', startItems: template.startItems,
    companionsPrompt: '星图师', companions: template.companions, canonRoute: true,
  });
  expect(data).not.toHaveProperty('paradiseCustom');
  expect(data).not.toHaveProperty('genderCustom');
  expect(data).not.toHaveProperty('raceCustom');
  draft.startItems[0].name = '星盘';
  draft.companions[0].name = '领航员';
  expect(template.startItems[0].name).toBe('望远镜');
  expect(template.companions[0].name).toBe('星图师');
});

it('空白自定义选项沿用开局占位值，工坊名称可直接使用', () => {
  const draft = { ...createDraft(), name: ' ', paradise: '自定义', gender: '其他', race: '自定义' };
  expect(resolveCreation(draft)).toMatchObject({
    name: '无名者', paradise: '自定义乐园', gender: '其他', race: '自定义种族',
  });
  const workshop = createDraft({ ...draft, paradise: '天穹', race: '月族' });
  expect(resolveCreation(workshop)).toMatchObject({ paradise: '天穹', race: '月族' });
});
