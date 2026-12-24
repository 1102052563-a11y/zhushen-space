import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { load } from 'js-yaml';
import { useItems } from '../../store/itemStore';
import { useNpc } from '../../store/npcStore';
import { useMisc } from '../../store/miscStore';
import { useSettings } from '../../store/settingsStore';
import { useMvuContextStats } from '../../store/mvuContextStats';
import * as api from '../apiChat';
import { buildMvuSnapshot } from './snapshot';
import { findMvuPrompt, insertMvuPrompt, prepareMvuSettlement } from './narrative';
import { buildMvuPrompt, formatMvuMacro } from './protocol';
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

it('第100回合逐字全量，预览按下一回合，101开始缩减，完整模式、关闭和改阈值可逆', () => {
  useMisc.setState({ turnCount: 100 });
  const full = buildMvuSnapshot(action);
  const exact = projectMvuContext(full, action, '', '随正文');
  expect(exact.prompt).toBe(buildMvuPrompt(full.data, full.rules));
  expect(exact.stats).toMatchObject({ full: true, budget: 0, turn: 100 });
  expect(previewMvuContext(action).stats).toMatchObject({ full: false, turn: 101, budget: 42000 });
  expect(useMisc.getState().turnCount).toBe(100);
  expect(useMvuContextStats.getState().latest).toBeUndefined();
  useMisc.setState({ turnCount: 101 });
  const base = buildMvuSnapshot(action);
  const saved = structuredClone(base.data);
  const view = projectMvuContext(base, action, '', '随正文');
  expect(view.stats.sent).toBeLessThan(view.stats.original);
  expect(formatMvuMacro(view.data, 'stat_data')).toBe('（见本轮变量表）');
  expect(formatMvuMacro(view.data, 'stat_data.背包.I_B1_100.效果')).toBe('');
  expect(formatMvuMacro(view.data, 'stat_data.背包.I_B1_100.数量')).toBe('2');
  expect(Object.values(view.stats.sections).reduce((a, b) => a + b, 0)).toBe(view.prompt.length);
  expect(view.stats.sections['背包']).toBeGreaterThan(0);
  expect(view.prompt).not.toContain('药性0专属效果');
  expect(load(view.prompt.split('<status_current_variable>\n')[1].split('</status_current_variable>')[0]))
    .toMatchObject({ 背包: { I_B1_100: { 名称: '雪药100', 数量: 2 } }, NPC: { C1: { 在场: true } } });
  expect(base.data).toEqual(saved);
  for (const v of [{ mode: 'full' }, { enabled: false }, { fullTurns: 150 }]) {
    useSettings.setState({ mvuContext: readMvuContext(v) });
    expect(projectMvuContext(base, action, '', '随正文').data).toBe(base.data);
  }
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
  expect(projectMvuContext(base, '查看万族棋盘', '', '随正文').prompt).toContain('  万族:\n    type:');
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
