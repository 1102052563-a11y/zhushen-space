import { beforeEach, expect, it, vi } from 'vitest';
import * as apiChat from '../apiChat';
import { useCharacters } from '../../store/characterStore';
import { useLocks, lkNpcField } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { defaultNpcRecord, useNpc } from '../../store/npcStore';
import { useVariableMode } from '../../store/variableMode';
import { buildWorldSnapshot } from '../mpSnapshot';
import { pluginSnapshot } from '../../platform/pluginGame';
import { PRIVATE_COLS } from '../privateCols';
import { mergeArchiveRecords, ensurePrivateArchive, PRIVATE_ARCHIVE_FIELDS, archiveField, canUsePrivateArchive, mergePrivateArchive, privateArchiveRule, readPrivateArchive } from '../privateArchive';
import { applyMvuPatch, buildMvuPrompt } from './protocol';
import { buildCast, planCast } from './cast';
import { nativeCastData, applyNativeCast, validateNativeArchives } from './nativeCast';
import { nativePatch } from './nativePatch';
import { saveNativeFields } from './nativeFields';
import { buildMvuSnapshot } from './snapshot';
import { captureContext, projectMvuContext } from './context';
import preset from '../../data/litePrivatePreset.json';

const actor = () => ({ ...defaultNpcRecord('C1'), name: '林溪', gender: '女' as const, age: '26岁', mvuUid: 'char_031' });
const all = () => useNpc.getState().npcs;
const npc = () => all().C1;
const sample = (name: string) => name === '处女' ? '否' : /次数|人数/.test(name) ? 0 :
  /开发|百分比|羞耻度|情欲值/.test(name) ? 25 : '甲';
const complete = Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.map(k => [k, sample(k)]));
const change = (path: string, value: unknown, op = 'replace') => ({ op, path, value });
function act(ops: unknown[], native = false) {
  const before = buildCast('').data;
  if (!native) {
    const after = applyMvuPatch(ops, before);
    planCast(before, after, '林溪与我商议下一步。')();
    return;
  }
  nativeCastData(before);
  const { after, errors } = nativePatch(before, ops);
  if (errors.length) throw Error(errors[0]);
  validateNativeArchives(before, after);
  applyNativeCast(before, after);
  saveNativeFields(before, after);
}
beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useLocks.getState().clearLocks();
  useCharacters.setState({ characters: {} });
  useMisc.setState({ turnCount: 8, worldName: '滨海', nativeMvuFields: [] });
  useNpc.setState({ npcs: { C1: actor() } });
});

it('宽松模式识别过时整档，保留历史、零值和同轮已填内容，只补空项，不阻塞关系更新', () => {
  useNpc.getState().upsertNpc('C1', { onScene: true, privateArchive: {
    初吻: '旧记录', 处女: '否', 亲密次数: 5, 经验人数: 0, 喜好: '听雨',
  } });
  const before = buildCast('').data;
  const old = { ...complete, 初吻: '重写', 处女: '是', 亲密次数: 2, 经验人数: 4, 喜好: '旅行' };
  const ops = [change('/NPC/C1/信任', 9), change('/NPC/C1/私密档案/当前心事', '等信', 'insert'),
    change('/NPC/C1/私密档案', old)];
  const notes: string[] = [];
  const after = applyMvuPatch(ops, before, undefined, notes, { relaxed: true });
  expect(notes.join()).toContain('保留原值，仅补空栏');
  expect(notes.join()).not.toMatch(/听雨|等信|旧记录/);
  planCast(before, after, '林溪收到凭证，决定多信任我一些。')();
  expect(npc().trust).toBe(9);
  expect(npc().privateArchive).toMatchObject({ 初吻: '旧记录', 处女: '否', 亲密次数: 5, 经验人数: 0, 喜好: '听雨', 当前心事: '等信' });
  expect(Object.keys(npc().privateArchive!)).toHaveLength(PRIVATE_ARCHIVE_FIELDS.length);
  expect(() => applyMvuPatch([change('/NPC/C1/私密档案', { ...old, 亲密次数: -1 })],
    before, undefined, [], { relaxed: true })).toThrow();
});

it('逐一验证正名、零值、旧卡容器和 47 个别名', () => {
  expect(new Set(PRIVATE_ARCHIVE_FIELDS).size).toBe(96);
  expect(PRIVATE_COLS).toHaveLength(69);
  for (const col of PRIVATE_COLS) {
    expect(PRIVATE_ARCHIVE_FIELDS).toContain(archiveField(col.key));
    expect(archiveField(col.alias)).toBe(archiveField(col.key));
  }
  expect(new Set(preset.names).size).toBe(40);
  expect(Object.keys(preset.aliases)).toHaveLength(47);
  for (const [alias, name] of Object.entries(preset.aliases)) {
    expect(mergePrivateArchive(npc(), { [alias]: sample(name) })).toEqual({ [name]: sample(name) });
  }
  for (const key of preset.containers) {
    expect(readPrivateArchive({ ...npc(), [key]: complete })).toEqual(complete);
    expect(readPrivateArchive({ ...npc(), extra: { [key]: JSON.stringify(complete) } })).toEqual(complete);
  }
  for (const key of preset.top) expect(readPrivateArchive({ ...npc(), [key]: sample(key) })[key]).toEqual(sample(key));
  expect(readPrivateArchive(npc())).toEqual({});
});

it('两种预设注入全部原卡定义，高阶世界按关键词激活', () => {
  const definitions = preset.policy.find(s => s.includes('7. 私密档案'))!.split('{ ')[1].split(' }')[0];
  for (const mode of ['regular', 'mvu'] as const) {
    const prompt = privateArchiveRule(mode);
    expect(prompt).toContain(definitions);
    expect(prompt).not.toContain('已确认成年');
    expect(prompt).toContain('不限制年龄');
    expect(prompt).not.toContain(preset.high.text);
    expect(privateArchiveRule(mode, preset.high.keys[0])).toContain(preset.high.text);
    expect(prompt).not.toMatch(/38项|次要女角待/);
    for (const key of PRIVATE_ARCHIVE_FIELDS) expect(prompt).toContain(key);
  }
  const base = buildMvuSnapshot();
  expect(buildMvuPrompt(base.data, base.rules)).toContain(definitions);
  for (const phase of ['随正文', '独立更新', '重算'] as const) {
    const ctx = captureContext(base.data);
    ctx.budget = 3000;
    ctx.options.dynamicRules = ctx.options.tieredNpcs = true;
    const { prompt } = projectMvuContext(base, '去码头', '', phase, ctx);
    expect(prompt).toContain(definitions);
    expect(prompt).toContain('/NPC/C1/私密档案');
    expect(prompt).toContain('本轮必须逐项补齐 96 项');
    expect(prompt).toContain('私密档案: {}');
  }
});

it.each([false, true])('旧档按快照列出未填项，补齐后不再催填，保留有效零值，原生 %s', native => {
  useNpc.getState().upsertNpc('C1', { privateArchive: { ...complete, 当前心事: '未知', 喜好: '待定' } });
  const base = buildMvuSnapshot();
  const required = '/NPC/C1/私密档案 本轮必须逐项补齐 2 项（当前心事、喜好）';
  expect(buildMvuPrompt(base.data, base.rules)).toContain(required);
  useLocks.getState().lock(lkNpcField('C1', 'privateArchive'));
  const locked = buildMvuSnapshot();
  expect(buildMvuPrompt(locked.data, locked.rules)).not.toContain(required);
  useLocks.getState().clearLocks();
  act([change('/NPC/C1/私密档案', { 当前心事: '怕返航赶不上潮汐', 喜好: '退潮后去岸边收集贝壳', 亲密次数: '未知' })], native);
  expect(npc().privateArchive).toEqual({ ...complete, 当前心事: '怕返航赶不上潮汐', 喜好: '退潮后去岸边收集贝壳' });
  const next = buildMvuSnapshot();
  expect(buildMvuPrompt(next.data, next.rules)).not.toContain('本轮必须逐项补齐');
  expect(buildMvuPrompt(base.data, base.rules)).toContain(required);
});

it.each([false, true])('旧档只补回部分时不写入新占位，下一轮继续列出剩余缺项，原生 %s', native => {
  const archive = { ...complete, 喜好: '未知', 体态: '不详' };
  useNpc.getState().upsertNpc('C1', { privateArchive: archive });
  act([change('/NPC/C1/私密档案', { 喜好: '清早独自在礁石上看潮', 体态: '正常', 关系定位: '未知' })], native);
  expect(npc().privateArchive).toEqual({ ...archive, 喜好: '清早独自在礁石上看潮' });
  const next = buildMvuSnapshot();
  expect(buildMvuPrompt(next.data, next.rules)).toContain('/NPC/C1/私密档案 本轮必须逐项补齐 1 项（体态）');
});

it.each([false, true])('完整新建、原卡编号、局部绝对值和时间轴合并，原生 %s', native => {
  const row = { 姓名: '颜青', 年龄: 25, 性别: '女', 身份: '向导', 私密档案: complete };
  act([change('/NPC/颜青', row, 'insert')], native);
  expect(all().C2.privateArchive).toEqual(complete);
  act([change('/NPC/C1/私密档案', { 关系定位: '同伴', 私密记录: '在码头相遇', 亲密次数: 0 })], native);
  act([change('/人物档案库/char_031/私密档案/交合次数', 1)], native);
  act([change('/NPC/C1/私密档案', { 私密记录: '在码头相遇\n一起返航' })], native);
  act([change('/NPC/C1/私密档案', { 私密记录: '一起返航' })], native);
  expect(npc().privateArchive).not.toHaveProperty('身高');
  expect(JSON.stringify(npc().privateArchive)).not.toContain('待补录');
  expect(npc().privateArchive).toMatchObject({ 关系定位: '同伴', 私密记录: '在码头相遇\n一起返航', 亲密次数: 1 });
  expect(npc().extra).toMatchObject({ 性爱次数: '1' });
  expect(JSON.stringify(useMisc.getState().nativeMvuFields)).not.toContain('私密');
  expect(readPrivateArchive(JSON.parse(JSON.stringify(npc())))).toEqual(npc().privateArchive);
});

it.each([false, true])('拒绝旁路、锁定、改写首次及无效对象，原生 %s', native => {
  act([change('/NPC/C1/私密档案', { 初体验: '历史甲', 亲密次数: 2 })], native);
  const original = structuredClone(npc());
  for (const value of [{ 初体验: '历史乙' }, { 未知键: 3 }, { 亲密次数: 1 }, { 情欲值: 101 }, { 身高: '<state>' }, null]) {
    expect(() => act([change('/NPC/C1/私密档案', value)], native)).toThrow();
  }
  expect(() => act([change('/NPC/C1/附加信息/私密档案', '测试', 'insert')], native)).toThrow();
  expect(() => act([{ op: 'move', from: '/NPC/C1/私密档案/初体验', to: '/NPC/C1/附加信息/标记' }], native)).toThrow();
  useLocks.getState().lock(lkNpcField('C1', 'privateArchive'));
  expect(() => act([change('/NPC/C1/私密档案', { 亲密次数: 4 })], native)).toThrow();
  expect(npc()).toEqual(original);
});

it('旧列不会被覆盖，插件快照没有档案', () => {
  useNpc.getState().upsertNpc('C1', { extra: { '8': '保留', '22': '0', 性爱次数: '3' } });
  expect(readPrivateArchive(npc())).toMatchObject({ 亲密次数: '3', 情欲值: '0' });
  act([change('/NPC/C1/私密档案', { 私密心声: '不可公开的测试值' })]);
  expect(npc().extra).toEqual({ '8': '保留', '22': '0', 性爱次数: '3' });
  expect(JSON.stringify(buildCast('').data)).toContain('不可公开的测试值');
  const exported = pluginSnapshot([]).variables.stat_data;
  expect(exported).toBeDefined();
  const world = buildWorldSnapshot();
  expect(world?.npcs.C1.name).toBe('林溪');
  expect(JSON.stringify(world?.npcs)).not.toMatch(/privateArchive|不可公开的测试值|性爱次数/);
  expect(JSON.stringify(exported)).not.toMatch(/私密档案|不可公开的测试值/);
});

it('女性人形 NPC 不限制年龄；男性、宠物和非人形不开放档案', () => {
  for (const age of ['17岁', '未知', '未满18岁', '17-19岁', '幼年', '']) {
    expect(canUsePrivateArchive({ ...npc(), age })).toBe(true);
  }
  expect(canUsePrivateArchive({ ...npc(), age: '18岁' })).toBe(true);
  expect(canUsePrivateArchive({ ...npc(), gender: '男' })).toBe(false);
  expect(canUsePrivateArchive({ ...npc(), npcTag: '宠物' })).toBe(false);
  expect(canUsePrivateArchive({ ...npc(), npcTag: '召唤物' })).toBe(false);
  expect(canUsePrivateArchive({ ...npc(), bodyType: '兽形' })).toBe(false);
  expect(canUsePrivateArchive({ ...npc(), bodyType: '非人形' })).toBe(false);
});

it.each([false, true])('同轮写入不会丢字段，女性全称也能正常建档，原生 %s', native => {
  act([change('/NPC/颜青', { 姓名: '颜青', 性别: '女性', 年龄: '26岁', 身份: '向导', 私密档案: complete }, 'insert')], native);
  expect(all().C2.gender).toBe('女');
  expect(all().C2.privateArchive).toEqual(complete);
  act([change('/NPC/C1/私密档案', { 关系定位: '同伴' }), change('/NPC/C1/私密档案', { 亲密次数: 0 })], native);
  expect(npc().privateArchive).toMatchObject({ 关系定位: '同伴', 亲密次数: 0 });
});

it('同名去重保留确定值、既往记录及旧列原文', () => {
  const a = ensurePrivateArchive({ ...actor(), extra: { 贞操状态: '完璧之身' }, privateArchive: { 私密记录: '初遇', 亲密次数: 0 } });
  const b = ensurePrivateArchive({ ...actor(), privateArchive: { 私密记录: '初遇\n出海', 关系定位: '同伴', 亲密次数: 2 } });
  const result = mergeArchiveRecords(a, b);
  expect(result.privateArchive).toMatchObject({ 处女: '是', 私密记录: '初遇\n出海', 关系定位: '同伴', 亲密次数: 2 });
  expect(result.extra).toMatchObject({ 贞操状态: '完璧之身', 性爱次数: '2' });
});

it('可选外观字段不合法时，只跳过出错项，保留新人物及完整档案', () => {
  const before = buildCast('').data;
  const after = applyMvuPatch([change('/NPC/颜青', {
    姓名: '颜青', 性别: '女', 年龄: 25, 身份: '向导', 外观: '字'.repeat(3000), 私密档案: complete,
  }, 'insert')], before);
  const skipped: string[] = [];
  planCast(before, after, '颜青来到码头。', false, undefined, undefined, undefined, skipped)();
  expect(skipped.join('')).toContain('外观');
  expect(all().C2.privateArchive).toEqual(complete);
});

it.each([false, true])('完整档案来自首次回复，不额外调用模型，旧档仅写剧情变化，原生 %s', native => {
  const chat = vi.spyOn(apiChat, 'apiChatFallback');
  try {
    act([change('/NPC/颜青', { 姓名: '颜青', 性别: '女', 年龄: '26岁', 身份: '水手', 私密档案: complete }, 'insert'),
      change('/NPC/C1/私密档案', { 关系定位: '同伴', 亲密次数: 0 })], native);
    expect(all().C2.privateArchive).toEqual(complete);
    expect(npc().privateArchive).toEqual({ 关系定位: '同伴', 亲密次数: 0 });
    expect(chat).not.toHaveBeenCalled();
  } finally { chat.mockRestore(); }
});

it('仅将明确未设定的安全词记为尚未约定，保留已有约定，未知或缺项不补写', () => {
  const actor = {...npc(),privateArchive:{},extra:{}};
  expect(mergePrivateArchive(actor,{安全词:'未设定。',喜好:'未设定。'})).toEqual({安全词:'尚未约定安全词'});
  expect(mergePrivateArchive(actor,{安全词:'未知'})).toEqual({});
  expect(mergePrivateArchive({...actor,privateArchive:{安全词:'停'}},{安全词:'未设定'})).toEqual({安全词:'停'});
});
