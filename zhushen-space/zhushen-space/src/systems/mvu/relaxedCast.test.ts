import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { lkCharSkill, lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { buildCast, planCast } from './cast';
import { prepareMvuSettlement } from './narrative';
import { applyMvuPatch } from './protocol';
import { withRelaxedMvu } from './relaxed';

const put = useNpc.getState().upsertNpc;
const all = () => useNpc.getState().npcs;
const replace = (path: string, value: unknown) => ({ op: 'replace', path, value });
const add = (path: string, value: unknown) => ({ op: 'insert', path, value });

function plan(relaxed: boolean, ops: object[], story = '', input = '') {
  return withRelaxedMvu(relaxed, () => {
    const before = buildCast(input).data;
    const apply = planCast(before, applyMvuPatch(ops, before), story);
    return () => withRelaxedMvu(relaxed, apply);
  });
}

beforeEach(() => {
  useMisc.setState({ turnCount: 8, worldName: '雪山' });
  usePlayer.getState().setProfile({ name: '林远' });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  put('C1', { name: '向导', onScene: true, partyMember: true, hp: 80, maxHp: 100,
    trust: 10, attrs: { str: 5, agi: 6, con: 6, int: 5, cha: 7, luck: 5 }, realm: '一阶·Lv.1|猎人' });
  put('C8', { name: '晚秋', onScene: false, lastSeenTurn: 2, favor: 10, background: '药师', extra: { 别名: '霜叶' } });
  put('G1', { name: '雪团', onScene: true, ownerId: 'B1', npcTag: '宠物', profession: '白狐', hp: 12, maxHp: 20 });
});
afterEach(() => {
  useLocks.getState().clearLocks();
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  localStorage.clear();
});

it('任务世界本地人物的详略标签不能当成类别，也不能由此认领队员或随从', () => {
  const card = { 姓名: '贺山', 身份: '退役护路队长', 类别: '主要人物', 在场: true };
  const op = add('/NPC/贺山', card);
  expect(() => plan(false, [op])).toThrow('类别');
  for (const extra of [{ 主人: 'B1' }, { 身份: '契约者' }, { 类别: '关键队员' }]) {
    expect(() => plan(true, [add('/NPC/贺山', { ...card, ...extra })])).toThrow();
  }
  useMisc.setState({ worldName: '轮回乐园' });
  expect(() => plan(true, [op])).toThrow('类别');
  useMisc.setState({ worldName: '长夜线' });
  plan(true, [op])();
  expect(all().C2).toMatchObject({ name: '贺山', profession: '退役护路队长', npcTag: '土著', worldName: '长夜线', onScene: true });
  expect(all().C2.ownerId).toBeFalsy();
  expect(all().C2.partyMember).toBeFalsy();
});

it.each(['', '寻找晚秋'])('按显式指令返场，离场索引和已展开档案均保留原编号 %s', input => {
  const ops = [replace('/NPC/C8/在场', true)];
  const story = '传闻晚秋已经回到大厅。';
  expect(() => plan(false, ops, story, input)).toThrow('返场');
  const apply = plan(true, ops, story, input);
  expect(all().C8.onScene).toBe(false);
  apply();
  expect(all().C8).toMatchObject({ name: '晚秋', onScene: true, background: '药师', favor: 10, lastSeenTurn: 8 });
});

it.each([true, false])('未给返场指令时，宽松模式即使当面接待也只更新指定内容 %s', relaxed => {
  const edits = [replace('/NPC/C8/状态', '已当面接待林远'), replace('/NPC/C8/外观', '站立|长袍|门口|高挑|黑发')];
  const update = '<UpdateVariable><Analysis>Arrival.</Analysis><JSONPatch>' + JSON.stringify(edits) + '</JSONPatch></UpdateVariable>';
  const result = prepareMvuSettlement('晚秋站在林远面前。', { update }, '寻找晚秋', [], { relaxed, lenient: relaxed });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues ?? []).toEqual([]);
  expect((result.repairs ?? []).some(note => note.includes('补记返场'))).toBe(!relaxed);
  result.apply!();
  expect(all().C8).toMatchObject({ onScene: !relaxed, status: '已当面接待林远', lastSeenTurn: relaxed ? 2 : 8 });
});

it('宽松模式按原指令分别执行临时离场、退队和新人物建档', () => {
  const story = '你回忆向导退出队伍、离开客栈的那一夜。叶青并未离开。';
  const leave = replace('/NPC/C1/在场', false);
  const quit = replace('/NPC/C1/退出队伍', true);
  const newcomer = add('/NPC/叶青', { 身份: '医师', 在场: false });
  for (const op of [leave, quit, newcomer]) expect(() => plan(false, [op], story)).toThrow();
  plan(true, [leave, newcomer], story)();
  expect(all().C1).toMatchObject({ partyMember: true, onScene: false });
  expect(all().C2).toMatchObject({ name: '叶青', profession: '医师', onScene: false });
  plan(true, [quit], story, '向导')();
  expect(all().C1).toMatchObject({ partyMember: false, onScene: false });
});

it.each([['NPC/C1', '向导', 'C1'], ['宠物/G1', '雪团', 'G1']])('宽松模式执行明确死亡，仍尊重 HP 锁和生死字段 %s', (path, name, id) => {
  const ops = [replace('/' + path + '/状态', '已死亡')];
  const story = name + '濒临死亡。';
  expect(() => plan(false, ops, story)).toThrow('死亡');
  useLocks.getState().lock(lkNpcField(id, 'hp'));
  expect(() => plan(true, ops, story)).toThrow('锁定');
  useLocks.getState().clearLocks();
  plan(true, ops, story)();
  expect(all()[id]).toMatchObject({ name, hp: 0, isDead: true, onScene: false });
  if (id === 'C1') expect(all()[id].partyMember).toBe(false);
  else expect(all()[id].ownerId).toBe('B1');
});

it.each([['NPC/C1', 'C1'], ['宠物/G1', 'G1']])('无正文也能显式移除能力，不能越锁、同轮改写或删掉其他条目 %s', (path, id) => {
  const base = '/' + path + '/';
  const key = base + '技能/S_' + id + '_01/';
  const skill = { 名称: '疾步', 类型: '主动', 效果: '加速', 等级: 1 };
  plan(false, [add(base + '技能/-', skill), add(base + '技能/-', { ...skill, 名称: '急停' }),
    add(base + '天赋/-', { 名称: '灵敏', 品级: 'D', 效果: '提高听力' }),
    add(base + '称号/-', { 名称: '行者', 品级: '白色' })])();
  const remove = [replace(key + '遗忘', true), replace(base + '天赋/灵敏/移除', true), replace(base + '称号/行者/移除', true)];
  expect(() => plan(false, remove)).toThrow('永久移除');
  expect(() => plan(true, [...remove, replace(key + '备注', '改写')])).toThrow('冲突');
  const pending = plan(true, remove);
  useLocks.getState().lock(lkCharSkill(id, '疾步', 'effect'));
  expect(pending).toThrow('锁定');
  expect(() => plan(true, remove)).toThrow('锁定');
  useLocks.getState().clearLocks();
  plan(true, remove)();
  expect(useCharacters.getState().characters[id]).toMatchObject({ skills: [{ name: '急停' }], traits: [], titles: [] });
});

it('宽松模式只按唯一编号或姓名定位，歧义、伪造归属和非法类型仍拦截', () => {
  put('C2', { name: '青禾', extra: { 别名: '霜叶' }, onScene: true });
  const original = all();
  useLocks.getState().lock(lkNpcField('C8', 'onScene'));
  for (const patch of [add('/新增NPC/-', { 姓名: '霜叶', 身份: '冒领' }), replace('/NPC/C1/在场', 42),
    replace('/宠物/G1/主人', 'C2'), replace('/NPC/C8/在场', true), replace('/NPC/C99/在场', true)]) {
    expect(() => plan(true, [patch])).toThrow();
  }
  useLocks.getState().clearLocks();
  expect(all()).toBe(original);
  plan(true, [replace('/NPC/C8/在场', true)], '霜叶走进门。')();
  expect(all().C8.onScene).toBe(true);
  expect(all().C2.name).toBe('青禾');
});

it('普通模式依旧限制无强事件时的单轮成长', () => {
  plan(false, [replace('/NPC/C1/信任', 30), replace('/NPC/C1/基础属性/力量', 9)])();
  expect(all().C1).toMatchObject({ trust: 18, attrs: { str: 7 } });
});

it.each(['', '向导舍命相救，在战斗中突破。'])('宽松模式同一份成长指令不受正文词汇影响 %s', story => {
  plan(true, [replace('/NPC/C1/信任', 30), replace('/NPC/C1/基础属性/力量', 9)], story)();
  expect(all().C1).toMatchObject({ trust: 30, attrs: { str: 9 } });
});
