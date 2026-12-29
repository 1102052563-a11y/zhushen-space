import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc, type MiscTask } from '../../store/miscStore';
import { defaultNpcRecord, useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { useVariableMode } from '../../store/variableMode';
import { captureTurnValues } from '../turnChanges';
import { autoCompleteMvuProfiles } from './autoProfiles';
import { buildCast, planCast } from './cast';
import { npcTier, taskInvolvement } from './npcTier';
import { buildQuests } from './quests';
import { mvuReceipt } from './receipt';

const npc = () => useNpc.getState().npcs.C1;
const actor = () => useCharacters.getState().characters.C1;
const state = useSettings.getState().mvuContext;
const run = (before = captureTurnValues()) => autoCompleteMvuProfiles(before, '周桐与你交谈。');
const role = { 姓名: '周桐', 身份: '药店店员' };
const item = { id: 'I_C1_01', name: '围裙', category: '防具', quantity: 1,
  gradeDesc: '白色', effect: '防止油污', equipped: false, addedAt: 0 };
const skill = { id: 'S_C1_01', name: '配药', level: 'Lv.1', effect: '鉴别常见草药', desc: '' };
const trait = { name: '细心', rarity: 'D', effect: '耐心地核对药方', desc: '' };
function add(row = role) {
  const before = buildCast('').data;
  planCast(before, { ...before, 新增NPC: [row] })();
}
function task(t: Partial<MiscTask>): MiscTask {
  return { id: 'T_1', name: '寻找线索', worldName: '边城', desc: '', reward: '', penalty: '',
    status: '进行中', startTime: '', endTime: '', addedAt: 0, ...t };
}
beforeEach(() => {
  useVariableMode.getState().setMode('mvu');
  useSettings.getState().setMvuContext({ tieredNpcs: true });
  useMisc.setState({ worldName: '边城', tasks: [], turnCount: 9 });
});
afterEach(() => {
  useVariableMode.setState(useVariableMode.getInitialState());
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useLocks.setState({ locks: {} });
  useMisc.setState(useMisc.getInitialState());
  useSettings.setState({ mvuContext: state });
});

it.each([
  ['店铺掌柜', 'service'], ['药店店员', 'service'], ['商贩', 'service'], ['农夫', 'ordinary'],
  ['普通学生', 'ordinary'], ['居民', 'ordinary'], ['猎人', 'major'], ['身份不明', 'major'],
  ['商队护卫', 'major'], ['店员兼刺客', 'major'], ['主线关键人物', 'major'],
])('中文动作前快照和 NpcRecord 一致识别 %s', (profession, tier) => {
  const n = { ...defaultNpcRecord('C1'), name: '周桐', realm: '一阶·Lv.1|' + profession };
  expect(npcTier(n)).toBe(tier);
  expect(npcTier({ 姓名: n.name, 身份: profession })).toBe(tier);
});

it('身份标记优先于日常职业，普通交谈或名字含战斗关键词不升级', () => {
  expect(npcTier({ ...role, 姓名: '卫兵', 背景: '曾为剑士包扎' })).toBe('service');
  for (const flag of ['isBond', '_羁绊', 'isFriend', '_好友', 'partyMember', 'keepForever', '_长期保留', '_助战'])
    expect(npcTier({ ...role, [flag]: true })).toBe('core');
  expect(npcTier({ ...role, 类别: '随从' })).toBe('core');
  expect(npcTier({ ...role, 战斗中: true })).toBe('major');
  expect(npcTier({ ...role, 单位类型: '武者战士' })).toBe('major');
  expect(npcTier(role, true)).toBe('major');
});

it.each([['轮回乐园', '契约者'], ['边城', '土著'], ['', '土著']])('世界“%s”中显式日常身份不受默认类别影响', (world, tag) => {
  useMisc.setState({ worldName: world });
  const before = captureTurnValues(), snapshot = buildCast('').data;
  planCast(snapshot, { ...snapshot, 新增NPC: [{ 姓名: '吴明', 身份: '普通居民' }, { 姓名: '周桐', 身份: '村民' }] })();
  expect(run(before).changes).toHaveLength(2);
  expect(run()).toEqual({ changes: [], checks: [] });
  const cast = buildCast('').data.在场NPC as Record<string, Record<string, unknown>>;
  for (const n of Object.values(useNpc.getState().npcs)) {
    expect(n.npcTag).toBe(tag);
    expect(npcTier(n)).toBe('ordinary');
    expect(npcTier(cast[n.id])).toBe('ordinary');
    expect(n.items).toHaveLength(2);
  }
  expect(npcTier({ 姓名: '周桐', 身份: '村民', 契约者编号: '001' })).toBe('major');
  expect(npcTier({ 姓名: '周桐', 身份: '武装商人' })).toBe('major');
});

it('仅匹配本世界当前任务和当前分环，兼容中文快照、旧档跨世界任务及完整编号', () => {
  const tasks = [
    task({ desc: '寻访 C10 和周桐', rings: [
      { idx: 1, status: 'done', goal: '询问林川' },
      { idx: 2, status: 'active', goal: '寻找方榆' },
      { idx: 3, status: 'planned', goal: '找到晚秋' },
    ], reward: '小何的信物' }),
    task({ id: 'T_2', name: '陈晨', worldName: '异域' }), task({ id: 'T_3', name: '韩青', status: '已完成' }),
    task({ id: 'T_4', name: '赵四', frozenAt: 0 }), task({ id: 'T_5', desc: '拜访王蔷', worldName: '' }),
  ];
  useMisc.setState({ tasks });
  for (const source of [tasks, buildQuests('').data.任务]) {
    const involved = taskInvolvement(source);
    expect(involved('C1', '')).toBe(false);
    expect(involved('C10', '')).toBe(true);
    for (const name of ['周桐', '方榆', '王蔷']) expect(involved('', name)).toBe(true);
    for (const name of ['林川', '晚秋', '小何', '陈晨', '韩青', '赵四']) expect(involved('', name)).toBe(false);
  }
});

it('具名日常与服务人物各补两件装备，保留原技能和工具，不追加技能和天赋', () => {
  const before = captureTurnValues(), raw = buildCast('').data;
  planCast(raw, { ...raw, 新增NPC: [
    { ...role, 性格: '沉稳', 新增技能: [{ 名称: '配药', 等级: 'Lv.1', 类型: '主动', 效果: '调制药剂。' }] },
    { 姓名: '方榆', 身份: '农夫', 新增物品: [{ 名称: '锄头', 类型: '工具', 品级: '白色', 效果: '耕地' }] },
  ] })();
  expect(run(before).changes).toHaveLength(2);
  const existing = captureTurnValues();
  expect(run()).toEqual({ changes: [], checks: [] });
  expect(npc()).toMatchObject({ name: '周桐', personality: '沉稳', kitDone: true });
  expect(npc().items).toHaveLength(2);
  expect(npc().items.every(it => it.equipped && it.combatStat && it.durability && it.score)).toBe(true);
  expect(actor().skills.map(s => s.name)).toEqual(['配药']);
  expect(actor().traits).toHaveLength(0);
  const farmer = useNpc.getState().npcs.C2;
  expect(farmer.items[0]).toMatchObject({ name: '锄头', equipped: false });
  expect(farmer.items.filter(it => it.equipped)).toHaveLength(2);
  expect(useCharacters.getState().characters.C2).toBeUndefined();
  expect(captureTurnValues().npcs).toBe(existing.npcs);
  const receipt = mvuReceipt(before, captureTurnValues(), raw, '周桐和方榆与你交谈。');
  expect(receipt?.changes.join('')).toContain('周桐');
  expect(receipt?.gaps.join('')).not.toMatch(/周桐|方榆|补全档案/);
});

it.each(['战斗', '任务', '队友', '关闭开关'])('轻量人物转为%s时只补一次，保留已有资料', reason => {
  add();
  useCharacters.getState().addSkill('C1', skill);
  useNpc.getState().addNpcItem('C1', item);
  const saved = captureTurnValues();
  expect(run().changes).toEqual([]);
  if (reason === '任务') useMisc.setState({ tasks: [task({ name: '保护周桐' })] });
  if (reason === '战斗') useNpc.getState().upsertNpc('C1', { inCombat: true });
  if (reason === '队友') useNpc.getState().upsertNpc('C1', { partyMember: true });
  if (reason === '关闭开关') useSettings.getState().setMvuContext({ tieredNpcs: false });
  expect(run(saved).checks).toEqual([]);
  expect(npc().items).toHaveLength(3);
  expect(npc().items[0]).toMatchObject(item);
  expect(actor().skills).toHaveLength(3);
  expect(actor().skills[0]).toMatchObject(skill);
  expect(actor().traits).toHaveLength(2);
  expect(run()).toEqual({ changes: [], checks: [] });
});

it.each(['移除', '清空', '消耗'])('手动%s装备、删除技能天赋后升档不会重新发放，未动过的组仍可补齐', action => {
  add();
  useCharacters.getState().addSkill('C1', skill);
  useCharacters.getState().addTrait('C1', trait);
  useNpc.getState().addNpcItem('C1', item);
  run();
  if (action === '移除') useNpc.getState().removeNpcItem('C1', item.id);
  if (action === '清空') useNpc.getState().clearNpcBag('C1');
  if (action === '消耗') useNpc.getState().consumeNpcItem('C1', item.id, 1);
  useCharacters.getState().removeSkill('C1', skill.id);
  if (action !== '移除') useCharacters.getState().removeTrait('C1', trait.name);
  useNpc.getState().upsertNpc('C1', { isBond: true });
  run();
  expect(npc().items).toHaveLength(0);
  expect(actor().skills).toHaveLength(0);
  expect(actor().traits).toHaveLength(action === '移除' ? 2 : 0);
});

it('轻量人物升档仍遵守字段锁和此前明确清空的组，解锁后只补剩余组', () => {
  add();
  const key = lkNpcField('C1', 'skills');
  useLocks.getState().lock(key);
  useNpc.getState().upsertNpc('C1', { mvuLoadoutReady: { traits: true }, inCombat: true });
  expect(run().checks.join('')).toContain('已锁定');
  expect(actor()).toBeUndefined();
  useLocks.getState().unlock(key);
  run();
  expect(actor().traits).toHaveLength(0);
  expect(actor().skills).toHaveLength(3);
});

it('没有删除、物品不是装备、非 MVU 或标记已锁定时不写丢失标记', () => {
  add();
  useCharacters.getState().removeSkill('C1', '不存在的技能');
  useNpc.getState().addNpcItem('C1', { ...item, category: '消耗品' });
  useNpc.getState().removeNpcItem('C1', item.id);
  expect(npc().mvuLoadoutReady).toBeUndefined();
  useVariableMode.getState().setMode('standard');
  useCharacters.getState().addTrait('C1', trait);
  useCharacters.getState().removeTrait('C1', trait.name);
  expect(npc().mvuLoadoutReady).toBeUndefined();
  useVariableMode.getState().setMode('mvu');
  useLocks.getState().lock(lkNpcField('C1', 'mvuLoadoutReady'));
  useCharacters.getState().addSkill('C1', skill);
  useCharacters.getState().removeSkill('C1', skill.id);
  expect(npc().mvuLoadoutReady).toBeUndefined();
});

it('离场同轮已经遗忘的技能，返场成为任务人物后也不补发', () => {
  add();
  useCharacters.getState().addSkill('C1', skill);
  const before = captureTurnValues();
  useNpc.getState().upsertNpc('C1', { onScene: false });
  useCharacters.setState({ characters: {} });
  expect(run(before)).toEqual({ changes: [], checks: [] });
  expect(npc().mvuLoadoutReady).toEqual({ skills: true });
  useMisc.setState({ tasks: [task({ desc: '拜访周桐' })] });
  useNpc.getState().upsertNpc('C1', { onScene: true });
  run();
  expect(actor().skills).toHaveLength(0);
  expect(actor().traits).toHaveLength(2);
});
