import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { buildCast, planCast } from './cast';
import { parseMvuReply } from './protocol';

const person = { 姓名: '叶青', 身份: '驿站信使' };
const leave = '叶青向你道别，离开了酒馆。';
const npcs = () => useNpc.getState().npcs;
const characters = () => useCharacters.getState().characters;

function plan(value: unknown, prose: string, path = '/新增NPC/-') {
  const before = buildCast('').data;
  const reply = '<UpdateVariable><Analysis>场景确认</Analysis><JSONPatch>' +
    JSON.stringify([{ op: 'insert', path, value }]) + '</JSONPatch></UpdateVariable>';
  return planCast(before, parseMvuReply(reply, before), prose);
}

beforeEach(() => {
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useLocks.getState().clearLocks();
  useMisc.setState({ turnCount: 4, worldName: '山城' });
  useSettings.setState({ allowAutoEquipNpc: true });
});

afterEach(() => {
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useSettings.setState(useSettings.getInitialState());
});

it('初次登场允许显式在场', () => {
  plan({ ...person, 在场: true }, '叶青推门而入。')();
  expect(npcs().C1).toMatchObject({ name: '叶青', onScene: true, lastSeenTurn: 4 });
});

it('新人本轮离开仍保留完整档案与子表，下一回合用原编号返场且不重复发放', () => {
  const apply = plan({
    ...person, 在场: false, 背景: '自幼在驿站长大', 性格: '谨慎', 当前动机: '送信',
    基础属性: { 力量: 7, 敏捷: 9, 体质: 7, 智力: 5, 魅力: 7 },
    新增物品: [{ 名称: '青铜短刃', 类型: '武器', 品级: '白色', 效果: '锋利', 槽位: 'weapon:main' }],
    新增技能: [{ 名称: '疾风步', 类型: '主动', 等级: 'Lv.1', 效果: '迅速移动' }],
    新增天赋: [{ 名称: '感知', 品级: 'D', 类型: '技巧类', 效果: '听力增强' }],
  }, '叶青走进酒馆，递来一封信。' + leave);
  expect(npcs()).toEqual({});
  apply();
  const saved = {
    name: '叶青', profession: '驿站信使', background: '自幼在驿站长大', personality: '谨慎',
    motiveNow: '送信', attrs: { agi: 9 }, kitDone: true, items: [{ name: '青铜短刃', equipped: true }],
  };
  const sheet = { skills: [{ name: '疾风步' }], traits: [{ name: '感知' }] };
  expect(npcs().C1).toMatchObject({ ...saved, onScene: false, lastSeenTurn: 4 });
  expect(characters().C1).toMatchObject(sheet);
  useMisc.setState({ turnCount: 5 });
  expect(buildCast('').data).toMatchObject({ 在场NPC: {}, _离场NPC: { C1: '叶青' } });
  plan('C1', '叶青回到酒馆。', '/返场NPC/-')();
  expect(Object.keys(npcs())).toEqual(['C1']);
  expect(npcs().C1).toMatchObject({ ...saved, onScene: true, lastSeenTurn: 5 });
  expect(characters().C1).toMatchObject(sheet);
});

it.each(['旁人提到叶青已经离开。', '叶青在电话里说要离开。', '叶青目送林川走出酒馆。',
  '叶青并未离开。'])('不能凭此将新人标成离场：%s', prose => {
  expect(() => plan({ ...person, 在场: false }, prose)).toThrow();
  expect(npcs()).toEqual({});
});

it.each(['叶青递来信件。', '林川离开酒馆。', ''])('没有明确矛盾时采用本轮结束标记，省略则默认在场 %s', prose => {
  plan({ ...person, 在场: false }, prose)();
  plan({ ...person, 姓名: '秋雨' }, prose)();
  expect(npcs().C1).toMatchObject({ name: '叶青', onScene: false, lastSeenTurn: 4 });
  expect(npcs().C2).toMatchObject({ name: '秋雨', onScene: true });
});

it('原卡布尔文本与在场标记统一，冲突时不写档', () => {
  expect(() => plan({ ...person, 在场: 'false', 是否已离场: '否' }, leave)).toThrow('冲突');
  expect(npcs()).toEqual({});
  plan({ ...person, 在场: 'false' }, leave)();
  expect(npcs().C1).toMatchObject({ name: '叶青', onScene: false });
});

it.each([{ 在场: 0 }, { 在场: null }, { 附加信息: { 在场: false } },
  { 在场: false, 退出队伍: true }, { 在场: false, 已死亡: true }, { 在场: false, 编号: 'C9' }])(
  '仍拒绝伪造状态、嵌套字段与受保护字段 %j', fields => {
    expect(() => plan({ ...person, ...fields }, leave)).toThrow();
    expect(npcs()).toEqual({});
  });

it.each([true, false])('新增宠物按在场字段保存，不能绕过主人检查 %s', value => {
  const pet = { 姓名: '雪团', 主人: 'B1', 种类: '白狐', 在场: value };
  const story = value ? '雪团走进酒馆。' : '雪团离开酒馆。';
  expect(() => plan({ ...pet, 主人: 'C9' }, story, '/新增宠物/-')).toThrow('冒领');
  plan(pet, story, '/新增宠物/-')();
  expect(npcs().G1).toMatchObject({ name: '雪团', onScene: value, ownerId: 'B1', profession: '白狐' });
});

it('离场的旧人不能通过同名新增和离开动作冒领返场', () => {
  useNpc.getState().upsertNpc('C9', { name: '叶青', onScene: false, background: '原档案' });
  const before = npcs();
  plan({ ...person, 在场: false, 背景: '改写' }, leave)();
  expect(npcs()).toBe(before);
});
