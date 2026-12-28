import { afterEach, beforeEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useSettings } from '../../store/settingsStore';
import { usePlayer } from '../../store/playerStore';
import { useItems } from '../../store/itemStore';
import { useCharacters } from '../../store/characterStore';
import { useNpc } from '../../store/npcStore';
import { useMisc } from '../../store/miscStore';
import { useLocks } from '../../store/lockStore';
import { captureContext, contextForMacros, projectMvuContext } from './context';
import { readMvuContext } from './contextOptions';
import { object } from './contextRows';
import { formatMvuMacro, formatMvuVariable } from './protocol';
import { profileReview } from './profileReview';
import { buildMvuSnapshot } from './snapshot';
import { insertMvuPrompt, prepareMvuSettlement, renderMvu } from './narrative';
import { splitMvuRequest } from './request';

const stores = [useSettings, usePlayer, useItems, useCharacters, useNpc, useMisc, useLocks].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
const input = '查看薄荷、长剑、夜视和白榆的技能。';
const yaml = (text: string) => text.split('<status_current_variable>\n')[1].split('\n</status_current_variable>')[0];
const format = (prompt: string) => object(object(load(prompt.split(/^---\n/m)[3])).变量输出格式);
beforeEach(() => {
  useSettings.setState({ mvuContext: readMvuContext() });
  useMisc.setState({ turnCount: 2, tasks: [] });
  usePlayer.getState().setProfile({ name: '冬青', profession: '', contractorId: '', personality: '冷静', personalityDetail: '冷静' });
  useLocks.getState().clearLocks();
  useItems.setState({ items: [
    { id: 'I_B1_1', name: '薄荷', category: '材料', gradeDesc: '白色', quantity: 3, effect: '清凉提神', intro: '清凉提神', equipped: false, tags: [], addedAt: 1 },
    { id: 'I_B1_2', name: '长剑', category: '武器', gradeDesc: '蓝色', quantity: 1, effect: '破甲', durability: '2/8',
      numeric: { grade: 1, statLines: ['攻击+1'] }, equipped: false, tags: [], addedAt: 1 },
    { id: 'I_B1_3', name: '陈醋', category: '材料', gradeDesc: '白色', quantity: 1, effect: '隐藏的效果', intro: '隐藏的效果', equipped: false, tags: [], addedAt: 1 },
  ] });
  useNpc.setState({ npcs: {} });
  useNpc.getState().upsertNpc('C1', { name: '白榆', profession: '守卫', onScene: true });
  useCharacters.setState({ characters: {} });
  useCharacters.getState().addSkill('B1', { id: 'S_B1_1', name: '夜视', level: 'Lv.1', effect: '看清暗处', desc: '看清暗处' });
  useCharacters.getState().addSkill('C1', { id: 'S_C1_1', name: '辨认', level: 'Lv.1', effect: '核对印章', desc: '核对印章' });
});
afterEach(() => stores.forEach(restore => restore()));

it.each([false, true])('主角和 NPC 字段同时省略，明确单字段宏仍能读取当轮可见值，预算开启 %s', limited => {
  useSettings.getState().setMvuContext({ fullTurns: limited ? 0 : 5, itemDetail: 0, skillDetail: 0 });
  const base = buildMvuSnapshot(input), saved = structuredClone(base.data);
  const policy = captureContext(base.data);
  const view = projectMvuContext(base, input, '', '随正文', policy);
  const legacy = projectMvuContext(base, input, '', '随正文',
    { ...policy, options: { ...policy.options, compactHeroFields: false } });
  expect(view.stats.sent).toBeLessThan(legacy.stats.sent);
  expect(view.stats.original).toBe(legacy.stats.original);
  expect(view.data.主角档案).not.toHaveProperty('职业');
  expect(view.data.主角档案).not.toHaveProperty('性格详情');
  expect(legacy.data.主角档案).toMatchObject({ 职业: '', 性格详情: '冷静' });
  expect(profileReview(view.data)).toBe(profileReview(legacy.data));
  expect(view.prompt).toContain(profileReview(view.data));
  const macros = contextForMacros(base, input);
  expect(formatMvuVariable(macros, 'stat_data')).toBe(yaml(view.prompt));
  expect(formatMvuMacro(macros, 'stat_data.主角档案.性格详情')).toBe('冷静');
  expect(formatMvuMacro(macros, 'stat_data.背包.I_B1_1.简介')).toBe('清凉提神');
  expect(formatMvuMacro(macros, 'stat_data.物品.I_B1_1.简介')).toBe('清凉提神');
  expect(formatMvuMacro(macros, 'stat_data.技能.S_B1_1.描述')).toBe('看清暗处');
  expect(formatMvuMacro(macros, 'stat_data.NPC.C1.技能.S_C1_1.描述')).toBe('核对印章');
  expect(formatMvuMacro(macros, 'stat_data.物品.I_B1_3.简介')).toBe(limited ? '' : '隐藏的效果');
  expect(formatMvuMacro(macros, 'stat_data.物品.I_B1_1')).not.toContain('简介');
  expect(yaml(view.prompt).match(/清凉提神|看清暗处|核对印章/g)).toHaveLength(3);
  expect(base.data).toEqual(saved);
});

it.each([false, true])('协议与变量独立，保留示例结构和关键约束，纠错恢复完整协议，JSON %s', json => {
  const base = buildMvuSnapshot(input);
  const policy = captureContext(base.data);
  for (const dynamicRules of [true, false]) {
    const project = (compactProtocol: boolean, restoreRules = false) => projectMvuContext(base, input, '', '独立更新',
      { ...policy, options: { ...policy.options, compactProtocol, dynamicRules } }, { json, restoreRules });
    const short = project(true), full = project(false);
    expect(yaml(short.prompt)).toBe(yaml(full.prompt));
    expect(short.prompt.split(/^---\n/m)[2]).toBe(full.prompt.split(/^---\n/m)[2]);
    expect(short.stats.sent).toBeLessThan(full.stats.sent);
    expect(format(short.prompt).format).toBe(format(full.prompt).format);
    const rules = String(format(short.prompt).rule);
    for (const key of ['JSON Pointer','~0','~1','op、path、value','op、from、to','锁定','下划线','/杂项/_世界阶位','只结算一次'])
      expect(rules).toContain(key);
    if (json) {
      expect(JSON.parse(String(format(short.prompt).format)).更新).toHaveLength(1);
      expect(short.prompt).not.toContain('UpdateVariable');
    } else expect(rules).toContain('不超过 80 个英文单词');
    const restored = project(true, true);
    expect(restored.prompt).toBe(project(false, true).prompt);
    expect(restored.prompt).toContain('创建和更新共用同一变量');
    expect(restored.prompt).toContain('"path":"/NPC/林川"');
  }
});

it.each([true, false])('实际结算仍使用完整基准，允许补写职业、修改简介与扣减数量，独立更新 %s', separate => {
  const messages = insertMvuPrompt([{ role: 'system', content: '剧情' }, { role: 'user', content: input }], input, separate);
  const sent = splitMvuRequest(messages, input, separate ? [useSettings.getState().api] : undefined);
  const original = sent.mvuOriginal!;
  expect(original.prompt).toBe(renderMvu({ ...buildMvuSnapshot(input), input }, separate));
  expect(original.actionData!.主角档案).toMatchObject({ 职业: '' });
  const story = '冬青正式获得了药师职业，她取出一份薄荷制药。';
  const patch = [
    { op: 'replace', path: '/主角档案/职业', value: '药师' },
    { op: 'replace', path: '/物品/I_B1_1/简介', value: '清凉的药材' },
    { op: 'delta', path: '/物品/I_B1_1/数量', value: -1 },
  ];
  const update = '<UpdateVariable><Analysis>Updated.</Analysis><JSONPatch>' + JSON.stringify(patch) + '</JSONPatch></UpdateVariable>';
  const result = prepareMvuSettlement(separate ? story : story + update, separate ? { ...original, update } : original, input);
  expect(result.plan.pending).toBeUndefined();
  result.apply!();
  expect(usePlayer.getState().profile.profession).toBe('药师');
  expect(useItems.getState().items[0]).toMatchObject({ quantity: 2, effect: '清凉提神', intro: '清凉的药材' });
});

it('重算采用行动前保存的开关与资料，关闭两个新开关后第五轮仍可复现', () => {
  const base = buildMvuSnapshot(input), policy = captureContext(base.data);
  const before = projectMvuContext(base, input, '', '重算', policy);
  useSettings.getState().setMvuContext({ compactProtocol: false, compactHeroFields: false });
  usePlayer.getState().setProfile({ profession: '后来职业' });
  const replay = projectMvuContext(base, input, '', '重算', structuredClone(policy));
  expect(replay.prompt).toBe(before.prompt);
  const fifth = projectMvuContext(base, input, '', '重算');
  expect(fifth.prompt).toContain('创建和更新共用同一变量');
  expect(fifth.data.主角档案).toHaveProperty('职业', '');
  expect(fifth.prompt).not.toContain('后来职业');
  expect(fifth.data.在场NPC).toEqual(before.data.在场NPC);
});
