import { beforeEach, expect, it, vi } from 'vitest';
import type { ApiConfig } from '../../store/settingsStore';
import * as apiChat from '../apiChat';
import { completePrivateArchives } from './privateCompletion';
import { readMvuEnvelope } from './envelope';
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
    expect(prompt).toContain('私密档案: {}');
  }
});

it.each([false, true])('完整新建、原卡编号、局部绝对值和时间轴合并，原生 %s', native => {
  const row = { 姓名: '颜青', 年龄: 25, 性别: '女', 身份: '向导', 私密档案: complete };
  act([change('/NPC/颜青', row, 'insert')], native);
  expect(all().C2.privateArchive).toEqual(complete);
  act([change('/NPC/C1/私密档案', { 关系定位: '同伴', 私密记录: '在码头相遇', 亲密次数: 0 })], native);
  act([change('/人物档案库/char_031/私密档案/交合次数', 1)], native);
  act([change('/NPC/C1/私密档案', { 私密记录: '在码头相遇\n一起返航' })], native);
  act([change('/NPC/C1/私密档案', { 私密记录: '一起返航' })], native);
  expect(Object.keys(npc().privateArchive!)).toHaveLength(96);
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

it('资格不明、年龄偏小或宠物不开放档案', () => {
  for (const age of ['17岁', '未知', '未满18岁', '17-19岁', '幼年', '']) {
    expect(canUsePrivateArchive({ ...npc(), age })).toBe(false);
  }
  expect(canUsePrivateArchive({ ...npc(), gender: '男' })).toBe(false);
  expect(canUsePrivateArchive({ ...npc(), npcTag: '宠物' })).toBe(false);
  expect(canUsePrivateArchive({ ...npc(), age: '18岁' })).toBe(true);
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

it.each([false, true])('精简快照到实际写入，首建与在场旧档一次补齐，下一轮不再请求，原生 %s', async native => {
  const snapshot = buildMvuSnapshot();
  const ctx = captureContext(snapshot.data);
  ctx.options.dynamicRules = ctx.options.tieredNpcs = true;
  ctx.budget = 3000;
  const sent = projectMvuContext(snapshot, '出海', '林溪与颜青前来送行。', '独立更新', ctx).data;
  const chat = vi.spyOn(apiChat, 'apiChatFallback').mockResolvedValue({
    content: JSON.stringify({ 1: complete, 2: complete }),
  } as Awaited<ReturnType<typeof apiChat.apiChatFallback>>);
  const api = {} as ApiConfig;
  const signal = new AbortController().signal;
  try {
    const ops = [change('/NPC/颜青', { 性别: '女', 年龄: '26岁', 身份: '水手', 私密档案: { 关系定位: '初识' } }, 'insert'),
      change('/NPC/C1/私密档案', { 关系定位: '同伴', 亲密次数: 0 })];
    const code = await completePrivateArchives(JSON.stringify(ops), true, api, signal, sent, undefined, native);
    expect(chat).toHaveBeenCalledTimes(1);
    act(readMvuEnvelope(code, 'separate').patch as unknown[], native);
    expect(all().C2.privateArchive).toEqual({ ...complete, 关系定位: '初识' });
    expect(npc().privateArchive).toEqual({ ...complete, 关系定位: '同伴' });
    const next = JSON.stringify([change('/NPC/C1/私密档案', { 当前心事: '返航' })]);
    await completePrivateArchives(next, true, api, signal, buildCast('').data, undefined, native);
    expect(chat).toHaveBeenCalledTimes(1);
  } finally { chat.mockRestore(); }
});
