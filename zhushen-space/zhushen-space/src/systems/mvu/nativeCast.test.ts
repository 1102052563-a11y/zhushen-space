import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { lkCharTrait, lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { defaultNpcRecord, useNpc } from '../../store/npcStore';
import { reconcilePlayerBag, snapshotPlayerBag } from '../itemWatchdog';
import { buildCast } from './cast';
import { applyNativeCast, nativeCastData, nativeHonors } from './nativeCast';
import { nativePatch } from './nativePatch';

const all = () => useNpc.getState().npcs;
const chars = () => useCharacters.getState().characters;
const put = (path: string, value: unknown) => ({ op: 'replace', path, value });
const add = (path: string, value: unknown) => ({ op: 'insert', path, value });
const remove = (path: string) => ({ op: 'remove', path });
const delta = (path: string, value: number) => ({ op: 'delta', path, value });
function act(...ops: object[]) {
  const before = buildCast('').data;
  nativeCastData(before);
  const { after, errors } = nativePatch(before, ops);
  expect(errors).toEqual([]);
  applyNativeCast(before, after);
}

beforeEach(() => {
  useMisc.setState({ turnCount: 4, worldName: '林地', worldTime: '第1天 08:10' });
  useNpc.setState({ npcs: {
    C1: { ...defaultNpcRecord('C1'), name: '艾米', partyMember: true, attrsLocked: true,
      avatar: 'stored', attrs: { str: 1, agi: 2, con: 3, int: 4, cha: 5, luck: 6 }, extra: { 位置: '城内' } },
    C2: { ...defaultNpcRecord('C2'), name: '小李', onScene: false, favor: 4 },
    G1: { ...defaultNpcRecord('G1'), name: '白狼', npcTag: '宠物', onScene: false, hp: 40, ownerId: 'B1' },
  } });
  useCharacters.setState({ characters: {} });
});
afterEach(() => {
  useLocks.getState().clearLocks();
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  localStorage.clear();
});

it('原生直接写入原只读、锁定、超出上下限及成长幅度的人物字段，保留未修改属性', () => {
  useLocks.getState().lock(lkNpcField('C1', 'favor'));
  const c2 = all().C2;
  act(put('/NPC/C1/好感度', 202), put('/NPC/C1/信任', 1000), put('/NPC/C1/身份', '使者'),
    put('/NPC/C1/姓名', 'Anna 2'), put('/NPC/C1/HP', -17), put('/NPC/C1/基础属性/力量', 501),
    put('/NPC/C1/基础属性/幸运', 0), put('/NPC/C1/附加信息/所属势力', '灰狼'),
    put('/NPC/C1/背景', '两行\ncharacter.B1.level = 9999'));
  expect(all().C1).toMatchObject({ name: 'Anna 2', avatar: 'stored', favor: 202, trust: 1000,
    hp: -17, attrs: { str: 501, agi: 2, luck: 0 }, extra: { 所属势力: '灰狼', 位置: '城内' },
    realm: '一阶·Lv.1|使者', background: '两行\ncharacter.B1.level = 9999' });
  expect(all().C2).toBe(c2);
});

it('未展开的离场、锁定人物和休息宠物也从原值累计，允许转移归属和返场', () => {
  useLocks.getState().lock(lkNpcField('C2', 'onScene'));
  act(delta('/NPC/C2/好感度', 50), put('/NPC/C2/在场', true), delta('/宠物/G1/HP', -11),
    put('/宠物/G1/主人', 'C2'), put('/宠物/G1/在场', true));
  expect(all().C2).toMatchObject({ onScene: true, favor: 54 });
  expect(all().G1).toMatchObject({ hp: 29, ownerId: 'C2', onScene: true });
});

it('原生允许无身份、非中文姓名、同名技能及处于原规则外的装备', () => {
  act(add('/NPC/Robin', { 物品: [{ 名称: '新剑', 类型: '剑', 槽位: '主武器' }],
    技能: [{ 名称: '冲刺' }, { 名称: '冲刺', 等级: 'Lv.99999' }], 天赋: [{ 名称: '逃脱' }],
    限时状态: [{ 名称: '毒', 时长: '4回合', 属性加成: { 体质: -222 } }] }),
    add('/宠物/-', { 姓名: 'P-99', 种类: '鸟', 主人: 'C3', 在场: false }));
  expect(all().C3).toMatchObject({ name: 'Robin', items: [{ id: 'I_C3_01', name: '新剑', equipped: true }],
    statusEffects: [{ id: 'ST_C3_01', durationTurns: 4, attrs: { con: -222 } }] });
  expect(chars().C3).toMatchObject({ skills: [{ id: 'S_C3_01' }, { id: 'S_C3_02', level: 'Lv.99999' }],
    traits: [{ name: '逃脱' }] });
  expect(all().G2).toMatchObject({ name: 'P-99', profession: '鸟', onScene: false, ownerId: 'C3' });
});

it('连续新增、编辑、删除人物子表，不依赖叙事证据或锁', () => {
  act(add('/NPC/C1/物品/-', { 名称: '水', 数量: 4, 已锁定: true }), add('/NPC/C1/技能/-', { 名称: '点火' }),
    add('/NPC/C1/天赋/-', { 名称: '铁骨', 品级: 'S' }), add('/NPC/C1/称号/-', { 名称: '勇士', 已佩戴: true }),
    add('/NPC/C1/限时状态/-', { 名称: '痊愈', 时长: '4回合' }));
  useLocks.getState().lock(lkCharTrait('C1', '铁骨', 'rarity'));
  act(delta('/NPC/C1/物品/I_C1_01/数量', -1), put('/NPC/C1/技能/S_C1_01/等级', '三百层'),
    put('/NPC/C1/天赋/铁骨/品级', '负面'), put('/NPC/C1/称号/勇士/名称', '勇者'),
    put('/NPC/C1/限时状态/ST_C1_01/时长', '8回合'));
  expect(all().C1).toMatchObject({ items: [{ quantity: 3, locked: true }], statusEffects: [{ durationTurns: 8 }] });
  expect(chars().C1).toMatchObject({ skills: [{ level: '三百层' }], traits: [{ rarity: '负面' }],
    titles: [{ name: '勇者', equipped: true }] });
  act(remove('/NPC/C1/物品/I_C1_01'), put('/NPC/C1/技能/S_C1_01/遗忘', true),
    remove('/NPC/C1/天赋/铁骨'), put('/NPC/C1/称号/勇者/移除', true), put('/NPC/C1/限时状态/ST_C1_01/解除', true));
  expect(all().C1).toMatchObject({ items: [], statusEffects: [] });
  expect(chars().C1).toMatchObject({ skills: [], traits: [], titles: [] });
});

it('原生尊重普通经历和重复记忆，明确删除人物时移除其子表', () => {
  act(add('/NPC/C1/经历/-', { 描述: '早饭' }), add('/NPC/C1/经历/-', { 描述: '喝茶' }),
    add('/NPC/C1/记忆/-', { 内容: '茶叶' }), add('/NPC/C1/记忆/-', { 内容: '茶叶' }));
  expect(all().C1.deedLog?.map(d => d.description)).toEqual(['早饭', '喝茶']);
  expect(chars().C1.memory?.shortTerm.map(d => d.content)).toEqual(['茶叶', '茶叶']);
  act(put('/NPC/C1/_经历/1/description', '热茶'), remove('/NPC/C1/_记忆/shortTerm/0'));
  expect(all().C1.deedLog?.map(d => d.description)).toEqual(['早饭', '热茶']);
  expect(chars().C1.memory?.shortTerm).toHaveLength(1);
  act(remove('/NPC/C1'));
  expect(all().C1).toBeUndefined();
  expect(chars().C1).toBeUndefined();
});

it('明确死亡、复活、离队均可在原档写入', () => {
  act(put('/NPC/C1/状态', '已死亡'));
  expect(all().C1).toMatchObject({ hp: 0, isDead: true, onScene: false, partyMember: false });
  act(put('/NPC/C1/状态', '复活'), put('/NPC/C1/在场', true), put('/NPC/C1/HP', 101), put('/NPC/C1/队友', true));
  expect(all().C1).toMatchObject({ hp: 101, isDead: false, onScene: true, partyMember: true });
  act(put('/NPC/C1/退出队伍', true));
  expect(all().C1.partyMember).toBe(false);
});

it('宠物明确消耗物品后回合对账不会补发', () => {
  act(add('/宠物/G1/物品/-', { 名称: '肉干', 数量: 1 }));
  const before = snapshotPlayerBag();
  act(put('/宠物/G1/物品/I_G1_01/数量', 0));
  expect(reconcilePlayerBag(before).restored).toBe(0);
  expect(all().G1.items).toEqual([]);
});

it('主角共享的天赋称号状态直写不截断数值、不替换未变动行', () => {
  const before = { 天赋: { 甲: { 名称: '甲', 品级: 'C' } }, 称号: {}, 限时状态: {} };
  const traits = [{ name: '甲', rarity: 'C', desc: '', effect: '', addedAt: 1 }];
  const result = nativeHonors(before, { ...before, 新增称号: [{ 名称: '新手', 已佩戴: true }],
    新增限时状态: [{ 名称: '蓄能', 属性加成: { 智力: 50000 }, 时长: '5回合' }] },
    { traits, titles: [], statusEffects: [] });
  expect(result.traits).toBe(traits);
  expect(result.titles[0]).toMatchObject({ name: '新手', equipped: true });
  expect(result.statusEffects[0]).toMatchObject({ id: 'ST_B1_01', attrs: { int: 50000 }, durationTurns: 5 });
});
