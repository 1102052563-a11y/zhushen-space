import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { load } from 'js-yaml';
import { useItems } from '../../store/itemStore';
import { useNpc } from '../../store/npcStore';
import { useMisc } from '../../store/miscStore';
import { useSettings } from '../../store/settingsStore';
import { useMvuContextStats } from '../../store/mvuContextStats';
import * as api from '../apiChat';
import { buildMvuSnapshot } from './snapshot';
import { findMvuPrompt, insertMvuPrompt, prepareMvuSettlement, renderMvu } from './narrative';
import { formatMvuMacro } from './protocol';
import { requestMvuUpdate, splitMvuRequest } from './request';
import { captureContext, previewMvuContext, projectMvuContext } from './context';
import { readMvuContext } from './contextOptions';
import { object } from './contextRows';

const settings = useSettings.getState();
const ep = { ...settings.api, modelId: 'local-test' };
const add = useNpc.getState().upsertNpc;
const code = '<UpdateVariable><Analysis>No changes.</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
const action = '我走进了大厅。';
function prepared(separate = false) {
  return insertMvuPrompt([{ role: 'system', content: '正文' }, { role: 'user', content: action }], action, separate);
}
beforeEach(() => {
  useSettings.setState({ mvuContext: readMvuContext(), mvuSeparate: false });
  useMisc.setState({ turnCount: 101, worldName: '雪山' });
  useNpc.setState({ npcs: {} });
  add('C1', { name: '向导', onScene: true, hp: 80, maxHp: 100 });
  add('C8', { name: '晚秋|女', onScene: false, lastSeenTurn: 10, profession: '雪原医师', background: '不可泄露的往事',
    extra: { 化名: '霜叶' } });
  add('C80', { name: '冬雪', onScene: false, lastSeenTurn: 98 });
  add('C9', { name: '风笛', onScene: false, lastSeenTurn: 6, isBond: true });
  add('C5', { name: '远游者', onScene: false, archived: true });
  useItems.setState({ items: Array.from({ length: 60 }, (_, i) => ({
    id: 'I_B1_' + (100 + i), name: '雪药' + (100 + i), category: '消耗品' as const, quantity: i + 2,
    gradeDesc: '绿色', equipped: false, tags: [],
    effect: '药性' + i + '专属效果' + '恢复体力'.repeat(40), addedAt: i + 1,
  })) });
});
afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(settings, true);
  useNpc.setState(useNpc.getInitialState());
  useItems.setState(useItems.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useMvuContextStats.setState({ latest: undefined });
});


it('正文按需索引不改变独立更新快照、穿戴、人物、联合请求、开局与现有战斗投影', () => {
  settings.setMvuContext({ itemDetail: 60, maxChars: 100000 });
  const input='只回忆上次遇见向导时的事情，不行动。';
  const make=()=>insertMvuPrompt([{ role:'system', content:'正文' },{ role:'user',content:input }],input,true);
  const prepared=make();
  const full=splitMvuRequest(prepared,input,[ep]);
  const small=splitMvuRequest(prepared,input,[ep],'',true);
  expect(small.mvuUpdate).toEqual(full.mvuUpdate);
  expect(small.mvuOriginal).toEqual(full.mvuOriginal);
  expect(JSON.stringify(small.story)).toContain('雪药159');
  expect(JSON.stringify(full.story)).toContain('药性59专属效果');
  expect(JSON.stringify(small.story)).not.toContain('药性59专属效果');
  expect(JSON.stringify(small.story)).toContain('向导');
  expect(splitMvuRequest(prepared,input,[ep]).story).toEqual(full.story);
  const snapshot=buildMvuSnapshot(input);
  const policy=captureContext(snapshot.data);
  for(const phase of ['随正文','独立更新','重算'] as const) {
    expect(projectMvuContext(snapshot,input,'',phase,policy,{itemIndex:true}))
      .toEqual(projectMvuContext(snapshot,input,'',phase,policy));
  }
  const early={...policy,turn:72,budget:0,options:{...policy.options,fullTurns:100}};
  expect(projectMvuContext(snapshot,input,'','正文参考',early,{itemIndex:true}).prompt).not.toContain('药性59专属效果');
  expect(projectMvuContext(snapshot,input,'','独立更新',early,{itemIndex:true}).prompt).toContain('药性59专属效果');
  for(const protectedPolicy of [{...early,turn:1},{...early,options:{...early.options,mode:'full' as const}},
      {...early,options:{...early.options,enabled:false}},{...policy,participants:['C1']}]){
    expect(projectMvuContext(snapshot,input,'','正文参考',protectedPolicy,{itemIndex:true}))
      .toEqual(projectMvuContext(snapshot,input,'','正文参考',protectedPolicy));
  }
});

it('第5回合保留完整变量，预览按下一回合，第6回合开始缩减，完整模式、关闭和改阈值可逆', () => {
  // 隔离旧预算行为。主角空白字段筛选从第 1 回合起独立生效。
  settings.setMvuContext({ compactHeroFields: false });
  useMisc.setState({ turnCount: 5 });
  const full = buildMvuSnapshot(action);
  const exact = projectMvuContext(full, action, '', '随正文');
  expect(exact.data.背包).toEqual(full.data.背包);
  expect(exact.prompt).toContain('药性0专属效果');
  expect(exact.prompt).not.toContain('出售示例');
  expect(projectMvuContext(full, action, '卖给商人一瓶药。', '独立更新').prompt).toContain('出售示例');
  expect(exact.prompt).not.toMatch(/^(?:副职业|势力|_势力归档):/m);
  expect(exact.stats).toMatchObject({ full: true, budget: 0, turn: 5 });
  expect(previewMvuContext(action).stats).toMatchObject({ full: false, turn: 6, budget: 42000 });
  expect(useMisc.getState().turnCount).toBe(5);
  expect(useMvuContextStats.getState().latest).toBeUndefined();
  useMisc.setState({ turnCount: 6 });
  const base = buildMvuSnapshot(action);
  const saved = structuredClone(base.data);
  const view = projectMvuContext(base, action, '', '随正文');
  expect(view.stats.sent).toBeLessThan(view.stats.original);
  expect(formatMvuMacro(view.data, 'stat_data')).toBe('（见本轮变量表）');
  expect(formatMvuMacro(view.data, 'stat_data.背包.I_B1_100.效果')).toBe('');
  expect(formatMvuMacro(view.data, 'stat_data.背包.I_B1_100.数量')).toBe('2');
  expect(Object.values(view.stats.sections).reduce((a, b) => a + b, 0)).toBe(view.prompt.length);
  expect(view.stats.sections['物品']).toBeGreaterThan(0);
  expect(view.prompt).not.toContain('药性0专属效果');
  expect(load(view.prompt.split('<status_current_variable>\n')[1].split('</status_current_variable>')[0]))
    .toMatchObject({ 物品: { I_B1_100: { 名称: '雪药100', 数量: 2 } }, NPC: { C1: { 在场: true } } });
  expect(base.data).toEqual(saved);
  for (const v of [{ mode: 'full' }, { enabled: false }, { fullTurns: 100 }]) {
    useSettings.setState({ mvuContext: readMvuContext({ ...v, compactHeroFields: false }) });
    const guided = projectMvuContext(base, action, '', '随正文');
    expect(guided.data.背包).toEqual(base.data.背包);
    expect(guided.prompt).not.toContain('出售示例');
    settings.setMvuContext({ dynamicRules: false, tieredNpcs: false, compactNpcLoadout: false, compactNpcFields: false, compactProtocol: false });
    const restored = projectMvuContext(base, action, '', '随正文');
    expect(renderMvu(base).endsWith(restored.prompt)).toBe(true);
    expect(restored.data.背包).toEqual(base.data.背包);
  }
});

it('压缩时默认优先发送三人在场详情，点名者优先，旧偏好仍可增加人数', () => {
  for (const id of ['C2', 'C3', 'C4']) add(id, { name: '守卫' + id, onScene: true });
  const base = buildMvuSnapshot(action);
  settings.setMvuContext({ maxChars: 1000000 });
  const detailed = () => Object.entries(object(projectMvuContext(base, '与 C4 说话', '', '随正文').data.在场NPC))
    .filter(([, row]) => Object.hasOwn(object(row), '_记忆')).map(([id]) => id);
  expect(detailed()).toHaveLength(3);
  expect(detailed()).toContain('C4');
  settings.setMvuContext({ npcDetail: 8 });
  expect(detailed()).toHaveLength(4);
});

it('预算只差一份人物详情时保留两份，仍优先点名者，不删其他人物编号', () => {
  useItems.setState({ items: [] });
  for (const id of ['C2', 'C3']) add(id, { name: '守卫' + id, onScene: true, background: '常年巡守'.repeat(100) });
  const base = buildMvuSnapshot(action);
  const view = () => projectMvuContext(base, '与 C3 说话', '', '独立更新');
  settings.setMvuContext({ npcDetail: 2, maxChars: 1000000 });
  const budget = view().stats.sent;
  settings.setMvuContext({ npcDetail: 3, maxChars: 1000000 });
  expect(view().stats.sent).toBeGreaterThan(budget);
  settings.setMvuContext({ maxChars: budget });
  const actual = view();
  expect(actual.stats.sent).toBeLessThanOrEqual(budget);
  const people = object(actual.data.在场NPC);
  expect(Object.keys(people)).toEqual(Object.keys(object(base.data.在场NPC)));
  const detail = Object.keys(people).filter(id => Object.hasOwn(object(people[id]), '_记忆'));
  expect(detail).toHaveLength(2);
  expect(detail).toContain('C3');
});

it('休眠、羁绊保护、别名唤醒、编号边界、归档屏蔽均不修改角色或泄露离场资料', () => {
  const original = useNpc.getState().npcs;
  const base = buildMvuSnapshot(action);
  const view = projectMvuContext(base, action, 'C80说话了。远游者离开。', '独立更新');
  expect(view.data._离场NPC).toEqual({ C9: '风笛', C80: '冬雪' });
  expect(view.stats.sleeping).toBe(1);
  const wake = projectMvuContext(base, action, '霜叶走近。', '独立更新');
  expect(wake.data._离场NPC).toMatchObject({ C8: '晚秋' });
  expect(wake.stats.awakened).toBe(1);
  expect(wake.prompt).not.toMatch(/雪原医师|不可泄露的往事|霜叶|远游者/);
  expect(projectMvuContext(base, action, '', '随正文', captureContext(base.data, 'C8')).data._离场NPC)
    .toMatchObject({ C8: '晚秋' });
  const named = previewMvuContext('查阅霜叶的档案');
  expect(named.data.在场NPC).toMatchObject({ C8: { 姓名: '晚秋', 在场: false } });
  expect(useNpc.getState().npcs).toBe(original);
  expect(original.C8.onScene).toBe(false);
});

it('极低预算优先保留核心、在用装备、任务当前环、刚结算物品和点名技能，省略内容不能截断协议', () => {
  useSettings.setState({ mvuContext: readMvuContext({ maxChars: 1, itemDetail: 0, skillDetail: 0, sideQuests: 0 }) });
  const base = buildMvuSnapshot(action);
  Object.assign(base.data, {
    装备: { I_B1_700: { 名称: '白刃', 已装备: true, 效果: '随身特效', _强化等级: 4 } },
    技能: { S1: { 名称: '雪舞', 等级: 3, 效果: '寒霜' }, S2: { 名称: '月影', 等级: 2, 效果: '隐匿' } },
    任务: { T_1: { 名称: '调查', 类型: '支线', 当前环: 2, 分环: [{ 序号: 1, 总结: '已完成' }, { 序号: 2, 提示: '登山' }] } },
    _面板已结算: ['交易获得雪药100'],
  });
  const view = projectMvuContext(base, '使用雪舞', '', '随正文');
  expect(view.data).toMatchObject({
    主角: base.data.主角, 基础属性: base.data.基础属性, 装备: base.data.装备,
    _面板已结算: base.data._面板已结算, 技能: { S1: { 效果: '寒霜' }, S2: { 等级: 2 } },
    任务: { T_1: { 分环: [{ 序号: 1 }, { 序号: 2, 提示: '登山' }] } },
  });
  expect(object(object(view.data.技能).S2)).not.toHaveProperty('效果');
  expect(view.prompt).toContain('药性0专属效果');
  expect(view.prompt).toContain('</UpdateVariable>');
  expect(view.stats.sent).toBeGreaterThan(view.stats.budget);
  expect(view.prompt).not.toContain('  万族:\n    type:');
  expect(projectMvuContext(base, '查看万族棋盘', '', '随正文').prompt).not.toContain('  万族:\n    type:');
  expect(projectMvuContext(base, '查看副职业', '', '随正文').prompt).not.toContain('  副职业:\n    type:');
});

it('独立世界书只读宏与自定义变量宏不能重新填回整张精简表', () => {
  const world = '明细 {{format_message_variable::stat_data.背包}} 已知余额 {{format_message_variable::stat_data.背包.I_B1_100.数量}} 旧效果 {{format_message_variable::stat_data.背包.I_B1_100.效果}}';
  const messages = insertMvuPrompt([{ role: 'system', content: '剧情' }, { role: 'user', content: action }], action, true, world);
  expect(splitMvuRequest(messages, action, [ep]).mvuWorld).toBe('明细 （见本轮变量表） 已知余额 2 旧效果 ');
});

it.each([false, true])('随正文只替换发送副本，结算与中断重试仍核对完整档案（恢复 %s）', restored => {
  const messages = prepared();
  const original = findMvuPrompt(messages);
  const split = splitMvuRequest(restored ? JSON.parse(JSON.stringify(messages)) : messages, action);
  expect(findMvuPrompt(split.story)).not.toContain('药性0专属效果');
  expect(split.mvuOriginal?.prompt).toBe(original);
  expect(original).toContain('药性0专属效果');
  const ok = prepareMvuSettlement('你抵达大厅。' + code, split.mvuOriginal!, action);
  expect(ok.plan.pending).toBeUndefined();
  useItems.setState(s => ({ items: s.items.map((v, i) => i ? v : { ...v, effect: '场外改变' }) }));
  const stale = prepareMvuSettlement('你抵达大厅。' + code, split.mvuOriginal!, action);
  expect(stale.plan.pending).toContain('已改变');
});

it('独立更新按正文再次选择，重算用原行动前资料，不追加调用', async () => {
  settings.setMvuBreak({ strategy: 'off' });
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: code, api: ep });
  const messages = prepared(true), split = splitMvuRequest(messages, action, [ep]);
  const story = split.story.map(m => m.content).join('\n');
  expect(story).not.toMatch(/药性0专属效果|C8: 晚秋|<JSONPatch>/);
  expect(useMvuContextStats.getState().latest?.phase).toBe('正文参考');
  const signal = new AbortController().signal;
  const response = await requestMvuUpdate(split.mvuUpdate!, '晚秋出现，提到了雪药100。', signal);
  expect(send).toHaveBeenCalledTimes(1);
  const text = send.mock.calls[0][1].map(m => m.content).join('\n');
  expect(text).toContain('药性0专属效果');
  expect(text).toContain('C8: 晚秋');
  expect(text).not.toContain('药性1专属效果');
  expect(response.prompt).toBe(findMvuPrompt(messages));
  expect(useMvuContextStats.getState().latest).toMatchObject({ phase: '独立更新', awakened: 1 });
  useItems.setState({ items: [] });
  await requestMvuUpdate({ ...split.mvuUpdate!, reroll: true }, '使用雪药100。', signal);
  expect(send.mock.calls[1][1].map(m => m.content).join('\n')).toContain('药性0专属效果');
  expect(useMvuContextStats.getState().latest?.phase).toBe('重算');
});

it('主线重放保留空的后环总结入口，不公开历史记录或可选环隐藏信息', () => {
  const base = buildMvuSnapshot(action);
  base.data.任务 = { T_13: { 名称:'交接', 类型:'主线', 当前环:2, 分环:[
    { 序号:1, 状态:'done', 总结:'秘密档案' }, { 序号:2, 状态:'active', 总结:'本次' },
    { 序号:3, 状态:'planned', 总结:'', 奖励:'隐藏奖励' }, { 序号:4, 状态:'planned', 总结:'旧备注' },
    { 序号:5, 状态:'planned', 总结:'', 可选:true },
  ] } };
  const projected = projectMvuContext(base, '查看货物', '', '独立更新');
  const rows = object(object(projected.data.任务).T_13).分环 as Record<string,unknown>[];
  expect(rows.map(r=>r.总结)).toEqual([undefined, '本次', '', undefined, undefined]);
  expect(rows[2]).not.toHaveProperty('奖励');
});
