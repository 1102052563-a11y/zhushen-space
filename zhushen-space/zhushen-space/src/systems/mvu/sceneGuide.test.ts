import { afterEach, beforeEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useSettings } from '../../store/settingsStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useItems } from '../../store/itemStore';
import { captureContext, projectMvuContext } from './context';
import { readMvuContext } from './contextOptions';
import { object } from './contextRows';
import { compactRuleIndent } from './protocol';
import { questRules } from './quests';
import { quietQuestGuide, quietTurn } from './quietGuide';
import { buildMvuSnapshot } from './snapshot';
import { loadoutNumberCue } from './loadoutGuide';
import { presenceRule, partyRule } from './castScene';

const stores = [useSettings, useMisc, useNpc, useItems].map(store => {
  const saved = store.getState();
  return () => store.setState(saved as never, true);
});
const rest = '原地休息。';
const parsed = (text: string) => object(object(load(text.split(/^---\n/m)[2])).变量更新规则);
const body = (text: string) => text.split('<status_current_variable>\n')[1].split('</status_current_variable>')[0];
beforeEach(() => {
  useSettings.setState({ mvuContext: readMvuContext() });
  useMisc.setState({ worldName: '轮回乐园', turnCount: 3, tasks: [] });
  useNpc.setState({ npcs: {} });
  useNpc.getState().upsertNpc('C1', { name: '云禾', profession: '店员', onScene: true });
  useItems.setState({ panelEvents: [], items: Array.from({ length: 8 }, (_, n) => ({
    id: 'I_B1_' + n, name: '药草' + n, category: '材料' as const, quantity: 3, gradeDesc: '白色',
    effect: '药效' + n + '缓解疲劳'.repeat(75), equipped: false, tags: [], addedAt: n,
  })) });
});
afterEach(() => stores.forEach(reset => reset()));

function compare(input: string, story = '', recent = '', budget = 0, json = false) {
  const base = buildMvuSnapshot(input);
  const context = captureContext(base.data, recent);
  const phase = story || json ? '独立更新' : '随正文';
  const project = (sceneRules: boolean) => projectMvuContext(base, input, story, phase,
    { ...context, budget, options: { ...context.options, sceneRules } }, { json });
  const prev = project(false), next = project(true);
  expect(next.data).toEqual(prev.data);
  expect(body(next.prompt)).toBe(body(prev.prompt));
  expect(next.stats.original).toBe(prev.stats.original);
  expect(next.prompt.split(/^---\n/m)[3]).toBe(prev.prompt.split(/^---\n/m)[3]);
  expect(Object.values(next.stats.sections).reduce((a, b) => a + b, 0)).toBe(next.prompt.length);
  return { prev, next };
}

it.each([rest, '我安静地坐了一会儿。', '与云禾闲聊', '向C1问好'])('明确日常行动 %s 保留全部规则分组与关键约束', input => {
  const { prev, next } = compare(input);
  expect(next.stats.sceneMode).toBe('日常简写');
  expect(next.stats.sent).toBeLessThan(prev.stats.sent);
  const a = parsed(prev.prompt), b = parsed(next.prompt);
  expect(Object.keys(b)).toEqual(Object.keys(a));
  for (const k of ['限时状态', '主角', '主角档案', '世界', '通用限制', '宠物', '_离场NPC', '杂项', '天赋', '称号'])
    expect(b[k]).toEqual(a[k]);
  for (const cue of [loadoutNumberCue, 'insert /装备/-', 'insert /技能/-', 'insert /物品/-', '/交易事件/-',
    '非实物收入', '服务支出', '锁定', '任务名', '到账', '时长', '解除', '至少2件不同名的可穿戴装备', '_已初始化空栏',
    'insert /NPC/中文姓名', '3件装备', '3个技能', '2个天赋', presenceRule, partyRule]) expect(next.prompt).toContain(cue);
});

it.each([
  ['继续', '', '上一回合刚刚准备迎敌。'], ['好', '', ''], ['我只是看看', '', ''],
  [rest, '你休息时突然有人袭来。', ''], [rest, '门口的店员递来一份主线委托。', ''],
  ['原地休息，顺便调整一下装备', '', ''], ['询问云禾关于押金的事', '', ''],
  ['查看装备和技能', '', ''], ['举盾迎接箭雨', '', ''], ['向敌人释放火球术', '', ''],
  ['完成本环并交付任务', '', ''], ['我遇到一名陌生守卫，他自称沈禾。', '', ''],
  [rest, '', '任务倒计时即将到期。'], ['和陌生来客闲聊', '', ''],
])('含糊、混合、危险或临时转场保留原说明 %s %s', (input, story, recent) => {
  const { prev, next } = compare(input, story, recent);
  expect(next.prompt).toBe(prev.prompt);
  expect(next.stats.sceneMode).toBeUndefined();
});

it('现场人物、主角或面板存在未完操作时不用日常简写', () => {
  for (const data of [{ 在场NPC: { C1: { 战斗中: true } } }, { 宠物: { G1: { 战斗中: true } } },
    { 主角: { 状态: '濒死' } }, { _面板已结算: '刚刚完成操作' }]) expect(quietTurn(data, rest, '', '')).toBe(false);
  useNpc.getState().upsertNpc('C1', { inCombat: true });
  const { prev, next } = compare(rest);
  expect(next.prompt).toBe(prev.prompt);
});

it.each([true, false])('任务结构保护 %s 原文保留，任务在途、有主线要求或附加规则时不精简', guard => {
  const original = questRules(guard, false);
  const short = quietQuestGuide(original, { 任务: {} });
  expect(short.length).toBeLessThan(original.length);
  expect(short).toContain(original.split('\n')[4]);
  for (const word of ['任务名', '分环', '目标', '奖励', '截止', '开始', '跨世界', '已失败', '已放弃', '已完成', '后续达成'])
    expect(short).toContain(word);
  expect(quietQuestGuide(original, { 任务: { T_1: { 状态: '进行中' } } })).toBe(original);
  for (const rules of [questRules(guard, true), original + '\n      - 本世界额外限制', '旧版任务说明'])
    expect(quietQuestGuide(rules, { 任务: {} })).toBe(rules);
});

it.each([
  ['获得长剑并学会火球术', '', '装备示例 {', '技能示例 {'],
  ['我环顾四周。', '你获得长剑并学会火球术。', '装备示例 {', '技能示例 {'],
  ['用三块铁矿换取短刀', '', '装备示例 {', '出售示例 {'],
  ['把一瓶药剂借给云禾', '', '出售示例 {', '/交易事件/-'],
])('混合行动按需补回说明，软上限不挤掉变量 %s %s', (input, story, sample, existing) => {
  const threshold = compare(input, story).prev.stats.sent + 800;
  for (const budget of [0, 1, threshold]) {
    const { prev, next } = compare(input, story, '', budget, true);
    expect(next.stats.sceneMode).toBe('补充示例');
    expect(prev.prompt).not.toContain(sample);
    expect(next.prompt).toContain(sample);
    expect(next.prompt).toContain(existing);
    expect(next.prompt).not.toContain('UpdateVariable');
    expect(next.prompt).toContain('{"更新":[');
  }
});

it('自动纠错、固定规则和正文参考均绕过新选择，旧快照没有场景开关时仍可复现', () => {
  for (const input of [rest, '获得长剑并学会火球术']) {
    const base = buildMvuSnapshot(input), policy = captureContext(base.data);
    const old = { ...policy, options: { ...policy.options, sceneRules: false } };
    const restore = (context: typeof policy) => projectMvuContext(base, input, '', '重算', context, { restoreRules: true });
    expect(restore(policy).prompt).toBe(restore(old).prompt);
    expect(restore(policy).prompt).toContain('"path":"/NPC/林川"');
    expect(projectMvuContext(base, input, '', '正文参考', policy)).toEqual(projectMvuContext(base, input, '', '正文参考', old));
    const normal = (context: typeof policy) => projectMvuContext(base, input, '', '重算', context);
    const past = structuredClone(old);
    Reflect.deleteProperty(past.options, 'sceneRules');
    expect(normal(past)).toEqual(normal(old));
    policy.options.dynamicRules = old.options.dynamicRules = false;
    expect(normal(policy)).toEqual(normal(old));
  }
});

it('日常缩进保持 YAML 解析值，旧式块和自定义规则不改', () => {
  const raw = compare(rest).prev.prompt.split(/^---\n/m)[2].trimEnd();
  const compact = compactRuleIndent(raw);
  expect(compact.length).toBeLessThan(raw.length);
  expect(load(compact)).toEqual(load(raw));
  for (const part of ['    type: |-\n      多行样例','      - |-\n        内容','    自定义键:\n      check:\n        - 原样保留'])
    expect(compactRuleIndent(raw + '\n' + part)).toBe(raw + '\n' + part);
});
