import { afterEach, beforeEach, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import StatusEffectChips from '../../components/StatusEffectChips';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useWorldRecord } from '../../store/worldRecordStore';
import { expireStatuses } from '../statusCommands';
import { parseDurationMinutes, statusClockMinutes } from '../gameClock';
import { TurnSettlement } from '../turnSettlement';
import { clearTurnChanges } from '../turnChanges';
import { prepareMvuSettlement } from './narrative';

const sample = { 名称: '新人适应期', 时长: '2小时25分钟', 类型: '系统', 表情: '⏳',
  效果: '身处轮回乐园安全区，适应期内不会接到任务', 描述: '当前已过去35分钟', 来源: '轮回乐园',
  倾向: 'neutral', 标签: ['系统', '倒计时'], 属性加成: {} };
const insert = (value = sample) => ({ op: 'insert', path: '/限时状态/-', value });
const clock = (value: string, path = '/世界/时间') => ({ op: 'replace', path, value });
const effects = () => usePlayer.getState().profile.statusEffects ?? [];
function settle(...ops: object[]) {
  const update = '<UpdateVariable><Analysis>Clock.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement('你在安全区等待。', { update });
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.issues).toBeUndefined();
  new TurnSettlement(useMisc.getState().turnCount).apply('你在安全区等待。', 'narrative', { mvu });
  return mvu;
}
// SSR 读取 Zustand 的初始时钟，用本轮状态渲染真实的限时状态胶囊。
function chips() {
  const initial = useMisc.getInitialState();
  const { worldTime, paradiseTime, turnCount } = initial;
  const live = useMisc.getState();
  try {
    Object.assign(initial, { worldTime: live.worldTime, paradiseTime: live.paradiseTime, turnCount: live.turnCount });
    return renderToStaticMarkup(createElement(StatusEffectChips, { effects: effects() }));
  } finally {
    Object.assign(initial, { worldTime, paradiseTime, turnCount });
  }
}
beforeEach(() => {
  useMisc.setState({ worldName: '轮回乐园', turnCount: 1, worldTime: '', paradiseTime: '' });
  usePlayer.getState().setStatusEffects([]);
  useNpc.setState({ npcs: {} });
});
afterEach(() => {
  clearTurnChanges();
  useMisc.setState(useMisc.getInitialState(), true);
  usePlayer.setState(usePlayer.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  useWorldRecord.setState(useWorldRecord.getInitialState(), true);
});

it.each(['/世界/时间', '/杂项/轮回历'])('正式结算以本轮最终 %s 为起点，组合时长 145 分钟实时倒数', path => {
  useMisc.setState({ worldTime: '00:10', paradiseTime: '00:10' });
  settle(insert(), clock('00:35', path));
  expect(parseDurationMinutes(sample.时长)).toBe(145);
  expect(effects()[0]).toMatchObject({ durationDesc: '2小时25分钟', startGameMin: 35, expireAtMin: 180 });
  expect(effects()[0].durationTurns).toBeUndefined();
  expect(chips()).toContain('剩2小时25分钟');
  useMisc.setState({ turnCount: 2 });
  settle(clock('01:12'));
  expect(chips()).toContain('剩1小时48分钟');
  useMisc.setState({ turnCount: 3 });
  settle(clock('03:00'));
  expect(effects()).toEqual([]);
});

it('初始时钟缺失时不按回合误删，轮回历首次可用时开始倒计时，主角和 NPC 一致', () => {
  useNpc.getState().upsertNpc('C1', { name: '小林', onScene: true });
  settle(insert(), { ...insert(), path: '/NPC/C1/限时状态/-' });
  expect(effects()[0]).toMatchObject({ durationDesc: '2小时25分钟', startGameMin: null, expireAtMin: null });
  expect(chips()).toContain('2小时25分钟');
  expect(chips()).not.toContain('剩1回合');
  expireStatuses(12);
  expect(effects()).toHaveLength(1);
  useMisc.setState({ turnCount: 13, worldTime: '尚未初始化', paradiseTime: '轮回乐园 00:35' });
  expireStatuses(13);
  expect(effects()[0]).toMatchObject({ startGameMin: 35, expireAtMin: 180 });
  expect(useNpc.getState().npcs.C1.statusEffects?.[0]).toMatchObject({ startGameMin: 35, expireAtMin: 180 });
  useMisc.setState({ paradiseTime: '轮回乐园 03:00' });
  expireStatuses(14);
  expect(effects()).toEqual([]);
  expect(useNpc.getState().npcs.C1.statusEffects).toEqual([]);
});

it('单单位时长、中文跨日时间和回合制分别按原单位扣减', () => {
  useMisc.setState({ worldName: '四方世界', worldTime: '第一日 23:40' });
  settle(insert({ ...sample, 时长: '30分钟' }), insert({ ...sample, 名称: '护盾', 时长: '3回合' }));
  expect(statusClockMinutes('第二日 00:05')).toBe(statusClockMinutes('第2天 00:05'));
  useMisc.setState({ turnCount: 2, worldTime: '第二日 00:05' });
  expireStatuses(2);
  expect(chips()).toContain('剩5分钟');
  expect(chips()).toContain('剩2回合');
  useMisc.setState({ worldTime: '第二日 00:10' });
  expireStatuses(2);
  expect(effects().map(e => e.name)).toEqual(['护盾']);
  expireStatuses(4);
  expect(effects()).toEqual([]);
});

it('同档连续四轮保留进度，倒退只保护时钟，裸时分沿用原日期并正常到期', () => {
  const day = '四方世界·边境深秋 第二日 ';
  useMisc.setState({ worldName: '四方世界', worldTime: day + '07:10' });
  settle(insert({ ...sample, 名称: '药膏', 时长: '12小时' }));
  useMisc.setState({ turnCount: 2 });
  settle(clock(day + '09:10'));
  useMisc.setState({ turnCount: 3 });
  const blocked = settle(clock('四方世界·边境深秋 第一日 09:15'), clock('大雾', '/世界/天气'));
  expect(blocked.repairs?.join()).toContain('世界时间倒退');
  expect(useMisc.getState()).toMatchObject({ worldTime: day + '09:10', weather: '大雾' });
  expect(chips()).toContain('剩10小时');
  useMisc.setState({ turnCount: 4 });
  expect(settle(clock('19:30')).repairs?.join()).toContain('补回原日期');
  expect(useMisc.getState().worldTime).toBe(day + '19:30');
  expect(effects()).toEqual([]);
});

it.each([
  ['2026-01-11', '2026-01-12'],
  ['轮回历0001年01月31日', '轮回历0001年02月01日'],
  ['2026年2月28日', '2026年3月1日'],
  ['2024年2月29日', '2024年3月1日'],
  ['纪元·2026/12/31', '纪元·2027/01/01'],
  ['12月31日', '1月1日'],
  ['雪原·霜羽月12日', '雪原·霜羽月13日'],
])('从 %s 到 %s 按实际分钟数结算，旧档主角和 NPC 同步，新状态按新时钟开始', (before, after) => {
  useMisc.setState({ worldName: '雪原', worldTime: before + ' 23:40' });
  useNpc.getState().upsertNpc('C1', { name: '守卫', onScene: true });
  const old = insert({ ...sample, 时长: '30分钟' });
  settle(old, { ...old, path: '/NPC/C1/限时状态/-' });
  useMisc.setState({ turnCount: 2 });
  settle(clock(after + ' 00:05'), insert({ ...sample, 名称: '新药效', 时长: '10分钟' }));
  expect(chips()).toContain('剩5分钟');
  expect(chips()).toContain('剩10分钟');
  expect(effects()[0].startGameMin).toBeGreaterThanOrEqual(0);
  expect(useNpc.getState().npcs.C1.statusEffects?.[0].expireAtMin).toBe(effects()[0].expireAtMin);
  useMisc.setState({ turnCount: 3 });
  settle(clock(after + ' 00:10'));
  expect(effects().map(e => e.name)).toEqual(['新药效']);
  expect(chips()).toContain('剩5分钟');
  expect(useNpc.getState().npcs.C1.statusEffects).toEqual([]);
});

it('跨月补发轮回历时保留旧档剩余时长，倒退或日期丢失不覆盖原值', () => {
  const old = '2026年1月31日 23:40', next = '2026年2月1日 00:05';
  useMisc.setState({ worldTime: old, paradiseTime: old, turnCount: 8 });
  const start = (((2026 * 365 + 30 + 31) * 24) + 23) * 60 + 35;
  usePlayer.getState().setStatusEffects([{ id: 'ST_B1_01', name: '旧药效', startTurn: 7,
    durationDesc: '35分钟', startGameMin: start, expireAtMin: start + 35, addedAt: 1 }]);
  settle(clock(next, '/杂项/轮回历'));
  expect(chips()).toContain('剩5分钟');
  useMisc.setState({ turnCount: 9 });
  expect(settle(clock('00:01', '/杂项/轮回历')).repairs?.join()).toContain('轮回历倒退');
  expect(useMisc.getState()).toMatchObject({ worldTime: next, paradiseTime: next });
  expect(chips()).toContain('剩5分钟');
});

it('明确进入任务世界可更换历法和重置时刻，原轮回历不回拨', () => {
  const old = '轮回历0001年1月1日 23:30';
  useMisc.setState({ worldTime: old, paradiseTime: old });
  settle(clock('雪原·第1日 08:00'), clock('雪原·城门', '/世界/地点'),
    { op: 'insert', path: '/任务/巡逻', value: { 名称: '巡逻', 描述: '巡逻城门' } });
  expect(useMisc.getState()).toMatchObject({ worldName: '雪原', worldTime: '雪原·第1日 08:00', paradiseTime: old });
});

it('同日漏掉时分不能把日期重置到零点，严格校验不静默接受时间回退', () => {
  const now = '雪原·第2日 11:30';
  useMisc.setState({ worldName: '雪原', worldTime: now });
  expect(settle(clock('雪原·第2日')).repairs?.join()).toContain('缺少原时分');
  const update = '<UpdateVariable><Analysis>Clock.</Analysis><JSONPatch>' +
    JSON.stringify([clock('雪原·第2日 11:25')]) + '</JSONPatch></UpdateVariable>';
  const result = prepareMvuSettlement('等待。', { update }, '', [], { strict: true });
  expect(result.plan.pending).toContain('倒退');
  expect(result.apply).toBeUndefined();
  expect(useMisc.getState().worldTime).toBe(now);
});

it('跨午夜更新已有状态时长只从新时刻起算，已经到期的旧状态不续期', () => {
  useMisc.setState({ worldName: '雪原', worldTime: '2026-02-28 23:40' });
  settle(insert({ ...sample, 时长: '30分钟' }), insert({ ...sample, 名称: '护盾', 时长: '20分钟' }));
  useMisc.setState({ turnCount: 2 });
  settle(clock('2026-03-01 00:05'), clock('1小时', '/限时状态/' + effects()[0].id + '/时长'));
  expect(effects().map(e => e.name)).toEqual([sample.名称]);
  expect(chips()).toContain('剩1小时');
});
