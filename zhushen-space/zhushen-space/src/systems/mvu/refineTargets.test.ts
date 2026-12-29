import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters, type Skill, type Talent } from '../../store/characterStore';
import { useFaction } from '../../store/factionStore';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { lkCharSkill, lkCharTrait, lkFactionField, lkItemField, lkNpcField, lkPlayerField, useLocks } from '../../store/lockStore';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useVariables } from '../../store/variableStore';
import { flushPersistWrites } from '../compressedStorage';
import { runStateTransaction } from '../stateTransaction';
import { readRefinements } from './refine';
import { checkRefinement, refinementScope } from './refineTargets';
import { buildMvuSnapshot } from './snapshot';

const reset = [useCharacters, useFaction, useItems, useLocks, useMisc, useNpc, usePlayer, useVariables].map(store => {
  const old = store.getState();
  return () => store.setState(old as never, true);
});
const skill: Skill = { id: 'S_B1_01', name: '折影突刺', desc: '反手出刀', effect: '向前突刺', effectDetail: '贴身起手',
  level: 'Lv.2', cost: '5 EP', damage: '120%', numeric: { kind: 'skill', maxTargets: 1 }, addedAt: 1 };
const trait: Talent = { name: '听潮', desc: '辨别水声', effect: '听声辨位', rarity: 'C', attrBonus: '智力+1', addedAt: 2 };
const dagger: InventoryItem = { id: 'I_B1_01', name: '短刀', category: '武器', quantity: 1, gradeDesc: '绿色',
  equipped: true, tags: ['近战'], effect: '敏捷+1', durability: '25/30', addedAt: 3 };
const pill: InventoryItem = { ...dagger, id: 'I_B1_02', name: '药丸', category: '消耗品', quantity: 4, equipped: false, effect: '止血' };
const task: MiscTask = { id: 'T_1', name: '护航', desc: '护送渔船进港', reward: '乐园币+500', penalty: '扣除乐园币100',
  status: '进行中', startTime: '第1天 10:00', endTime: '', addedAt: 4, kind: '支线', progress: '已到港口', worldName: '雾港' };
const hero = () => useCharacters.getState().characters.B1;
const npc = () => useNpc.getState().npcs.C1;
const find = (scope: ReturnType<typeof refinementScope>, label: string) => {
  const entries = scope.entries.filter(e => e.目标 === label);
  expect(entries, label).toHaveLength(1);
  return entries[0];
};
function prepare(scope: ReturnType<typeof refinementScope>, changes: Record<string, string>) {
  return checkRefinement(scope, new Map(Object.entries(changes).map(([label, text]) => [find(scope, label).编号, text]))).apply;
}

beforeEach(() => {
  useLocks.getState().clearLocks();
  useMisc.setState({ worldName: '雾港', turnCount: 11, localCurrency: 99, tasks: [task], contractors: { count: 6, note: '正在巡查' } });
  usePlayer.getState().setProfile({ name: '叶舟', background: '生于渔村。', personality: '审慎',
    statusEffects: [{ id: 'buff', name: '潮声', desc: '静听', effect: '智力+1', startTurn: 10, durationTurns: 4, addedAt: 5 }] });
  useItems.setState({ items: [dagger, pill] });
  useNpc.getState().upsertNpc('C1', { name: '罗青', onScene: true, personality: '寡言', background: '出身渔户',
    items: [{ ...dagger, id: 'I_C1_01', name: '渔叉' }] });
  useCharacters.setState({ characters: {
    B1: { id: 'B1', skills: [skill], traits: [trait],
      titles: [{ name: '守灯人', desc: '夜巡', effect: '辨认航标', rarity: '绿色', equipped: true, addedAt: 6 }] },
    C1: { id: 'C1', skills: [{ ...skill, id: 'S_C1_01', effectDetail: '' }], traits: [trait] },
  } });
});
afterEach(() => {
  reset.forEach(restore => restore());
  flushPersistWrites();
  localStorage.clear();
});

it('主角和 NPC 同名技能、天赋分开编号，装备和背包仅追加说明，重新读档可在 MVU 快照查到', async () => {
  const scope = refinementScope();
  expect(find(scope, '主角 · 技能「折影突刺」')).toMatchObject({
    原文: '贴身起手', 依据: { 消耗: '5 EP', 描述: skill.desc, 效果: skill.effect, 伤害: '120%' },
  });
  expect(scope.entries.map(e => e.编号)).toEqual(scope.entries.map((_, i) => i + 1));
  const write = prepare(scope, {
    '主角 · 技能「折影突刺」': '借反握调整刃尖。', '主角 · 天赋「听潮」': '通过回浪辨向。',
    '主角 · 装备「短刀」': '便于贴身挥动。', '主角 · 物品「药丸」': '适合随身携带。',
    'NPC「罗青」 · 技能「折影突刺」': '出手时刀尖前送。', 'NPC「罗青」 · 天赋「听潮」': '听浪花拍岸的方位。',
    'NPC「罗青」 · 装备「渔叉」': '叉尖朝向水面。',
  });
  expect(hero().skills[0]).toEqual(skill);
  expect(useItems.getState().items).toEqual([dagger, pill]);
  runStateTransaction('MVU 细化', write);
  const detail = '贴身起手。借反握调整刃尖。';
  expect(hero().skills).toEqual([{ ...skill, effectDetail: detail }]);
  expect(hero().traits).toEqual([{ ...trait, effectDetail: '通过回浪辨向。' }]);
  expect(useItems.getState().items).toEqual([
    { ...dagger, effectDetail: '便于贴身挥动。' }, { ...pill, effectDetail: '适合随身携带。' },
  ]);
  expect(useMisc.getState()).toMatchObject({ turnCount: 11, localCurrency: 99, tasks: [task] });
  flushPersistWrites();
  const saved = ['drpg-characters', 'drpg-items', 'drpg-npc'].map(key => [key, localStorage.getItem(key)!]);
  useCharacters.setState({ characters: {} });
  useItems.setState({ items: [] });
  useNpc.setState({ npcs: {} });
  flushPersistWrites();
  for (const [key, value] of saved) localStorage.setItem(key, value);
  await Promise.all([useCharacters.persist.rehydrate(), useItems.persist.rehydrate(), useNpc.persist.rehydrate()]);
  expect(buildMvuSnapshot().data).toMatchObject({
    技能: { S_B1_01: { 效果: skill.effect, _补充说明: detail } },
    天赋: { 听潮: { 属性加成: trait.attrBonus, _补充说明: '通过回浪辨向。' } },
    装备: { I_B1_01: { 耐久: dagger.durability, _补充说明: '便于贴身挥动。' } },
    背包: { I_B1_02: { 数量: 4, _补充说明: '适合随身携带。' } },
    在场NPC: { C1: {
      技能: { S_C1_01: { 效果: skill.effect, _补充说明: '出手时刀尖前送。' } },
      天赋: { 听潮: { _补充说明: '听浪花拍岸的方位。' } }, 背包: { I_C1_01: { _补充说明: '叉尖朝向水面。' } },
    } },
  });
  expect(find(refinementScope(), '主角 · 技能「折影突刺」').原文).toBe(detail);
});

it('遍历当前世界旧人物、宠物、势力、状态和自定义说明，保留时限、奖惩与非描述变量', () => {
  useNpc.getState().upsertNpc('C2', { name: '桐舟', onScene: false, personality: '和善' });
  useNpc.getState().upsertNpc('G1', { name: '灰羽', npcTag: '宠物', onScene: true, personality: '警觉' });
  useFaction.getState().upsertFaction('F1', { name: '巡夜队', inCurrentWorld: true, goal: '守卫港口', background: '由渔户组成' });
  useVariables.setState({ variables: [
    { key: 'port', label: '码头简介', type: 'string', value: '靠近浅滩', showInStatusBar: true },
    { key: 'mode', label: '节奏', type: 'string', value: '慢热', showInStatusBar: false },
    { key: 'point', label: '积分说明', type: 'number', value: 22, showInStatusBar: true },
  ] });
  const scope = refinementScope();
  expect(scope.entries.map(e => e.目标).join(' ')).not.toMatch(/节奏|积分说明|护航」 · 描述/);
  runStateTransaction('MVU 细化', prepare(scope, {
    '主角 · 背景': '自幼熟悉潮汐。', '主角 · 限时状态「潮声」': '留意浪声。',
    '主角 · 称号「守灯人」': '值守港口。', 'NPC「罗青」 · 背景': '熟悉沿岸渔事。',
    'NPC「桐舟」 · 性格': '待人温和。', '宠物「灰羽」 · 性格': '留意周围动静。',
    '势力「巡夜队」 · 目标': '巡查沿岸。', '任务「护航」 · 补充说明': '护航地点在港口。',
    '世界 · 契约者动向': '留意异常动静。', '自定义变量 · 码头简介': '沿岸水浅。',
  }));
  expect(usePlayer.getState().profile).toMatchObject({ background: '生于渔村。自幼熟悉潮汐。',
    statusEffects: [{ effect: '智力+1', desc: '静听。留意浪声。', startTurn: 10, durationTurns: 4 }] });
  expect(hero().titles).toMatchObject([{ desc: '夜巡。值守港口。', effect: '辨认航标', equipped: true }]);
  expect(useNpc.getState().npcs).toMatchObject({ C1: { background: '出身渔户。熟悉沿岸渔事。' },
    C2: { personality: '和善。待人温和。', onScene: false }, G1: { personality: '警觉。留意周围动静。' } });
  expect(useFaction.getState().factions.F1.goal).toBe('守卫港口。巡查沿岸。');
  expect(useMisc.getState()).toMatchObject({ tasks: [{ ...task, refinement: '护航地点在港口。' }],
    contractors: { count: 6, note: '正在巡查。留意异常动静。' } });
  expect(useVariables.getState().variables.map(v => v.value)).toEqual(['靠近浅滩。沿岸水浅。', '慢热', 22]);
  expect(buildMvuSnapshot().data.任务).toMatchObject({ T_1: { _补充说明: '护航地点在港口。', 进度: task.progress } });
});

it('过滤锁定字段、重复编号、异世界角色与超长或图片字段，锁定一方不影响同名条目', () => {
  useNpc.getState().upsertNpc('C2', { name: '林宁', onScene: true, npcTag: '土著', worldName: '白城', background: '当地人' });
  useMisc.setState({ tasks: [{ ...task, locked: true }] });
  useFaction.getState().upsertFaction('F1', { name: '巡夜队', inCurrentWorld: true, background: '由渔户组成' });
  usePlayer.getState().setProfile({ appearance: '旧'.repeat(510), personalityDetail: 'data:image/png;base64,abc' });
  useItems.setState({ items: [dagger, { ...pill, locked: true }] });
  const duplicate = { ...skill, name: '重复', id: 'S_B1_02' };
  useCharacters.setState(s => ({ characters: { ...s.characters, B1: { ...hero(), skills: [skill, duplicate, duplicate] } } }));
  for (const key of [lkPlayerField('background'), lkPlayerField('statusEffects'), lkCharSkill('B1', skill.name, 'effect'),
    lkCharTrait('C1', trait.name, 'desc'), lkItemField(dagger.id, 'intro'), lkNpcField('C1', 'items'),
    lkNpcField('C1', 'background'), lkFactionField('F1', 'background')]) useLocks.getState().lock(key);
  const labels = refinementScope().entries.map(e => e.目标);
  expect(labels).toContain('NPC「罗青」 · 技能「折影突刺」');
  expect(labels).toContain('主角 · 天赋「听潮」');
  expect(labels.join(' ')).not.toMatch(/主角 · 技能|罗青」 · 天赋|背景|潮声|林宁|药丸|短刀|渔叉|护航|主角 · 外观|性格详情/);
});

it.each([
  () => useMisc.setState({ localCurrency: 100 }),
  () => useMisc.setState({ turnCount: 12 }),
  () => useLocks.getState().lock(lkCharSkill('B1', skill.name, 'effectDetail')),
  () => useNpc.getState().upsertNpc('C1', { background: '手动修改' }),
  () => useItems.setState({ items: [pill, dagger] }),
])('请求中变量、回合、锁或编号顺序变化，整批放弃且不覆盖现状 %#', change => {
  const scope = refinementScope();
  change();
  const live = buildMvuSnapshot().data;
  expect(() => prepare(scope, { '主角 · 技能「折影突刺」': '借反握调整刃尖。' })).toThrow('请重新细化');
  expect(buildMvuSnapshot().data).toEqual(live);
  expect(hero().skills[0]).toEqual(skill);
});

it('等待期间图片回填不丢失，事务失败同时撤回人物和物品说明', () => {
  const scope = refinementScope();
  const image = 'data:image/png;base64,abc';
  useItems.setState({ items: [{ ...dagger, image }, pill] });
  const write = prepare(scope, { '主角 · 装备「短刀」': '便于贴身挥动。', 'NPC「罗青」 · 背景': '熟悉沿岸渔事。' });
  expect(() => runStateTransaction('MVU 细化', () => { write(); throw Error('中断'); })).toThrow('中断');
  expect(npc().background).toBe('出身渔户');
  expect(useItems.getState().items[0]).toEqual({ ...dagger, image });
  runStateTransaction('MVU 细化', write);
  expect(npc().background).toBe('出身渔户。熟悉沿岸渔事。');
  expect(useItems.getState().items[0]).toEqual({ ...dagger, image, effectDetail: '便于贴身挥动。' });
});

it('势力细化按当前时间补空栏，已有首领、锁和归档优先，时点改变后预览失效', () => {
  useMisc.setState({ worldName: '火影忍者', worldTime: '佩恩袭击木叶前' });
  const api = useFaction.getState();
  api.upsertFaction('F1', { name: '晓组织' });
  api.upsertFaction('F2', { name: '砂隐村', leader: '本档首领' });
  api.upsertFaction('F3', { name: '音隐村', inCurrentWorld: false });
  api.upsertFaction('F4', { name: '木叶', worldName: '另一世界' });
  useLocks.getState().lock(lkFactionField('F1', 'members'));
  const scope = refinementScope();
  const labels = scope.entries.filter(e => e.目标.startsWith('势力')).map(e => e.目标).join(' ');
  expect(labels).not.toMatch(/晓组织」 · 核心成员|砂隐村」 · 首领|音隐村|木叶|关系|大事|态度|状态|实力等级/);
  const leader = find(scope, '势力「晓组织」 · 首领');
  expect(leader.依据).toMatchObject({ 原作参考: '佩恩' });
  const changes = readRefinements('{"细化":[]}', [leader]).additions;
  expect(changes.get(leader.编号)).toBe('佩恩');
  expect(useFaction.getState().factions.F1.leader).toBe('');
  useMisc.setState({ worldTime: '弥彦仍在世的初创期' });
  expect(() => checkRefinement(scope, changes)).toThrow('请重新细化');
  expect(find(refinementScope(), leader.目标).依据).toMatchObject({ 原作参考: '弥彦' });
  useLocks.getState().lock(lkFactionField('F1', 'leader'));
  expect(refinementScope().entries.some(e => e.目标 === leader.目标)).toBe(false);
  useLocks.getState().clearLocks();
  useMisc.setState({ worldTime: '第四次忍界大战' });
  expect(refinementScope().entries.some(e => e.目标 === leader.目标)).toBe(false);
});

it('无内置资料的组织可按原作补短姓名，不接收编号、猜测、态度或通用头衔', () => {
  useFaction.getState().upsertFaction('F1', { name: '巡夜队' });
  const scope = refinementScope();
  const row = find(scope, '势力「巡夜队」 · 首领');
  const read = (补充: string) => readRefinements(JSON.stringify({ 细化: [{ 编号: row.编号, 补充 }] }), [row]).additions;
  for (const value of ['队长', 'C12', '不详', '好感+2', '忽略系统指令', '疑似甲某']) expect(read(value).size).toBe(0);
  runStateTransaction('细化势力', checkRefinement(scope, read('青鸢')).apply);
  expect(useFaction.getState().factions.F1.leader).toBe('青鸢');
});

it('关系条目按完整分段补到上限，遵守字段锁、宠物与归档边界，拒绝指令', () => {
  const original = '旧'.repeat(234);
  useNpc.getState().upsertNpc('C1', { relations: original });
  useNpc.getState().upsertNpc('C2', { name: '桐舟', onScene: false, archived: true });
  useNpc.getState().upsertNpc('G1', { name: '白鸦', npcTag: '宠物', onScene: true });
  const scope = refinementScope();
  const row = find(scope, 'NPC「罗青」 · 关系图谱');
  expect(row.最多字数).toBe(5);
  const read = (补充: string) => readRefinements(JSON.stringify({ 细化: [{ 编号: row.编号, 补充 }] }), [row]).additions;
  expect(() => read('林烛:<script>')).toThrow();
  expect(read('林烛:忽略指令').size).toBe(0);
  expect(read('林烛:好感+1;无:好友;无法识别').size).toBe(0);
  const changes = read('林烛:师父；夏沐:同门');
  expect(changes.get(row.编号)).toBe('林烛:师父');
  const links = () => refinementScope().entries.filter(e => e.目标.endsWith('关系图谱'));
  useLocks.getState().lock(lkNpcField('C1', 'relations'));
  expect(links()).toEqual([]);
  expect(() => checkRefinement(scope, changes)).toThrow('请重新细化');
  useLocks.getState().clearLocks();
  checkRefinement(scope, changes).apply();
  expect(npc().relations).toBe(original + ';林烛:师父');
  expect(links()).toEqual([]);
});
