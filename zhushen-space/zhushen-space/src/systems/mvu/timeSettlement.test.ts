import { afterEach, beforeEach, expect, it } from 'vitest';
import { useMisc } from '../../store/miscStore';
import { useLocks, lkPlayerField, lkNpcField } from '../../store/lockStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useTurnInsight } from '../../store/turnInsightStore';
import { useWorldRecord } from '../../store/worldRecordStore';
import { compareWorldTimes } from '../evoGuard';
import { datedMinutes, statusClockMinutes } from '../gameClock';
import { applyMiscCommands } from '../miscParser';
import { questDeadline } from './questTime';
import { runStateTransaction } from '../stateTransaction';
import { clearTurnChanges } from '../turnChanges';
import { TurnSettlement } from '../turnSettlement';
import { isEventDue } from '../worldEvent';
import { settleWorldEvolution } from '../worldEvolutionSettlement';
import { checkTime } from './game';
import { prepareMvuSettlement } from './narrative';
import { buildMvuSnapshot } from './snapshot';

const now = () => useMisc.getState();
const start = '第1天 23:50', end = '第2天 00:10';
const input = '休息20分钟', story = '你休息了20分钟。';
const clock = (value: string, path = '/世界/时间') => ({ op: 'replace', path, value });
const code = (ops: object[]) => '<UpdateVariable><Analysis>Clock.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const ordinary = (value: string, extra = '') => applyMiscCommands('<upstore>\ntimeLocation.worldTime = "' +
  value + '"\n' + extra + '\n</upstore>', { domain: 'world' });
const status = () => usePlayer.getState().profile.statusEffects;
function timer() {
  const from = statusClockMinutes(now().worldTime)!;
  usePlayer.getState().setStatusEffects([{ id: 'ST_B1_01', name: '药效', startTurn: 3,
    durationDesc: '20分钟', startGameMin: from, expireAtMin: from + 20, addedAt: 1 }]);
}
function apply(plan: ReturnType<typeof prepareMvuSettlement>) {
  expect(plan.plan.pending).toBeUndefined();
  expect(plan.apply).toBeDefined();
  new TurnSettlement(4).apply(story, 'narrative', { mvu: plan });
}

beforeEach(() => {
  useMisc.setState({ worldName: '雪山', worldTime: start, paradiseTime: '10:00', turnCount: 4, worldRevision: 1 });
});
afterEach(() => {
  clearTurnChanges();
  for (const store of [useMisc, usePlayer, useNpc, useTurnInsight, useWorldRecord, useLocks])
    store.setState(store.getInitialState() as never, true);
});

it.each([['10:00', '09:30'], ['第1天 10:00', '第1天 09:30'], ['第1天 10:00', '09:30']])(
  'T1 常规与 MVU 拒绝同世界倒退 %s → %s', (old, next) => {
    useMisc.setState({ worldTime: old });
    expect(compareWorldTimes(old, next)).toBe('backward');
    ordinary(next);
    expect(now().worldTime).toBe(old);
    const result = prepareMvuSettlement('在路边等候。', { update: code([clock(next)]) });
    expect(result.repairs?.join()).toContain('倒退');
    apply(result);
    expect(now().worldTime).toBe(old);
  });

it.each([false, true])('T2 已确认的休息用行动前时刻计算，预检、回退和重试不重复，独立=%s', separate => {
  timer();
  const actionData = buildMvuSnapshot(input).data;
  const reply = code([clock(end)]);
  const prepare = () => prepareMvuSettlement(story + (separate ? '' : reply),
    { actionData, ...(separate ? { update: reply } : {}) }, input);
  const plan = prepare();
  expect(now().worldTime).toBe(start);
  expect(status()).toHaveLength(1);
  expect(plan.repairs?.join()).toContain('20分钟');
  expect(() => runStateTransaction('中止测试', () => { apply(plan); throw Error('中止'); })).toThrow('中止');
  expect(now().worldTime).toBe(start);
  expect(status()).toHaveLength(1);
  apply(prepare());
  expect(now()).toMatchObject({ worldTime: end, paradiseTime: '10:00' });
  expect(status()).toEqual([]);
  expect(prepare().apply).toBeUndefined();
  expect(now().worldTime).toBe(end);
});

it('T2 已锁定的主角和 NPC 状态不被到期清理覆盖', () => {
  timer();
  const effects = status();
  useNpc.getState().upsertNpc('C1', { name: '守卫', statusEffects: effects });
  useLocks.getState().lock(lkPlayerField('statusEffects'), effects);
  useLocks.getState().lock(lkNpcField('C1', 'statusEffects'), effects);
  apply(prepareMvuSettlement(story, { actionData: buildMvuSnapshot(input).data, update: code([]) }, input));
  expect(now().worldTime).toBe(end);
  expect(status()).toEqual(effects);
  expect(useNpc.getState().npcs.C1.statusEffects).toEqual(effects);
});

it('T2 跨日只转移旧计时器，同轮新状态以确认终点起算', () => {
  timer();
  const update = code([{ op: 'insert', path: '/新增限时状态/-', value: { 名称: '休息充足', 时长: '30分钟' } }]);
  apply(prepareMvuSettlement(story, { actionData: buildMvuSnapshot(input).data, update }, input));
  expect(now().worldTime).toBe(end);
  const at = statusClockMinutes(end)!;
  expect(status()).toMatchObject([{ name: '休息充足', startGameMin: at, expireAtMin: at + 30 }]);
});

it('T2 常规正式事务在跨日后立即结算到期，同一请求重放无效', () => {
  timer();
  const book = new TurnSettlement(4);
  const applyStory = () => book.apply(story, 'narrative', { storyAction: true, playerAction: input });
  expect(() => runStateTransaction('临时取消', () => { applyStory(); throw Error('正常撤回'); })).toThrow('正常撤回');
  expect(now().worldTime).toBe(start);
  expect(status()).toHaveLength(1);
  expect(book.actionClock).toBeUndefined();
  applyStory();
  expect(now().worldTime).toBe(end);
  expect(status()).toEqual([]);
  applyStory();
  expect(now().worldTime).toBe(end);
  const request = { guard: { turn: 4, current: () => true }, worldName: '雪山', playerTier: '一阶',
    round: 2, actionClock: book.actionClock, narrative: story };
  const text = '<upstore>\ntimeLocation.worldTime = "第2天 00:30"\n</upstore>';
  settleWorldEvolution(request, text);
  expect(now().worldTime).toBe(end);
  expect(status()).toEqual([]);
  expect(settleWorldEvolution(request, text)).toBeUndefined();
  expect(now().worldTime).toBe(end);
});

it.each([false, true])('T2 确认时长可独立推进，冲突时采信一致的行动与正文 %#', conflict => {
  const ops = conflict ? [clock('第2天 00:30')] : [];
  const plan = prepareMvuSettlement(story, { actionData: buildMvuSnapshot(input).data, update: code(ops) }, input);
  apply(plan);
  expect(now().worldTime).toBe(end);
  expect(plan.repairs?.join()).toContain('20分钟');
  if (ops.length) expect(plan.repairs?.join()).toContain('冲突');
});

it('T2 宽松重试空补丁和旧回复不能在已变化的时钟上重复推进', () => {
  const source = { actionData: buildMvuSnapshot(input).data, update: code([]) };
  const prepare = () => prepareMvuSettlement(story, source, input, [], { lenient: true });
  apply(prepare());
  expect(now().worldTime).toBe(end);
  const duplicate = prepare();
  if (duplicate.apply) apply(duplicate);
  expect(now().worldTime).toBe(end);
  const next = prepareMvuSettlement(story, { actionData: buildMvuSnapshot(input).data, update: code([]) }, input);
  apply(next);
  expect(now().worldTime).toBe('第2天 00:30');
});

it('T3 补回原日期，纯对话、未执行、引述、回忆不靠提及的时长推进', () => {
  useMisc.setState({ worldTime: '第3日 10:00' });
  ordinary('１１：３０');
  expect(now().worldTime).toBe('第3日 11:30');
  for (const narrative of ['明天再来。', '你准备休息20分钟。', '你并没有休息20分钟。', '队友休息了20分钟。',
    '“你休息了20分钟。”他念出了日记。', '昨天你休息了20分钟。']) {
    apply(prepareMvuSettlement(narrative, { actionData: buildMvuSnapshot(input).data, update: code([]) }, input));
    expect(now().worldTime).toBe('第3日 11:30');
  }
});

it('T3 仅有明日约定时保留当前时刻，不把未来对话误当成已跨日', () => {
  const story = '守卫说：“明天再来。”';
  const result = prepareMvuSettlement(story, { update: code([clock('第2天 09:00')]) }, '和守卫聊天。');
  if (result.apply) apply(result);
  expect(now().worldTime).toBe(start);
});

it('T3 明天的约定不阻止同日其他行动的合法时间', () => {
  const result = prepareMvuSettlement('守卫说：“明天再来。”你又赶了一小段路。', { update: code([clock('23:55')]) });
  apply(result);
  expect(now().worldTime).toBe('第1天 23:55');
});

it('T3 未知月名不自行跨月，已有文字日期在仅收到时分时仍保留', () => {
  useMisc.setState({ worldTime: '雪山·霜羽月31日 23:50' });
  apply(prepareMvuSettlement(story, { actionData: buildMvuSnapshot(input).data, update: code([]) }, input));
  expect(now().worldTime).toBe('雪山·霜羽月31日 23:50');
  apply(prepareMvuSettlement('片刻后。', { update: code([clock('23:55')]) }));
  expect(now().worldTime).toBe('雪山·霜羽月31日 23:55');
});

it.each(['24:99', '2026-13-35 11:00', '2026-02-29 11:00', '2026年4月31日 11:00', '12:30:70', '12点80分'])(
  'T4 非法时间 %s 在直接校验和完整解析时均不能先夹取再写入', bad => {
    expect(() => checkTime('', bad)).toThrow(/格式/);
    useMisc.setState({ worldTime: '10:00' });
    ordinary(bad);
    expect(now().worldTime).toBe('10:00');
    for (const lenient of [false, true]) {
      const plan = prepareMvuSettlement('走了一段路。', { update: code([clock(bad)]) }, '', [], { lenient });
      if (plan.apply) apply(plan);
      expect(now().worldTime).toBe('10:00');
      expect([plan.plan.pending, ...plan.repairs ?? [], ...plan.issues?.map(i => i.reason) ?? []].join()).toMatch(/格式|无效|非法/);
    }
  });

it.each([['2024-02-28', '2024-02-29'], ['雪山·2026年02月28日', '雪山·2026年03月01日'],
  ['2026-12-31', '2027-01-01']])('T4 休息跨过 %s 月末，任务和事件按实际日期比较', (from, to) => {
  const before = from + ' 23:50', after = to + ' 00:10';
  const event = { id: 'W_1', time: before, location: '营地', desc: '换班', due: after };
  useMisc.setState({ worldTime: before });
  timer();
  const deadline = questDeadline(before, '20分钟', '换班任务');
  expect(deadline).toBe(after);
  expect(datedMinutes(before, deadline)).toBe(20);
  expect(isEventDue(event, before)).toBe(false);
  apply(prepareMvuSettlement(story, { actionData: buildMvuSnapshot(input).data, update: code([]) }, input));
  expect(now().worldTime).toBe(after);
  expect(isEventDue(event, now().worldTime)).toBe(true);
  expect(datedMinutes(now().worldTime, deadline)).toBe(0);
  expect(status()).toEqual([]);
});

it('T4 未标明年份，1 月 31 日晚不提前触发 2 月 1 日的事件', () => {
  const event = { id: 'W_1', time: '', location: '营地', desc: '换班', due: '2月1日 00:10' };
  expect(isEventDue(event, '1月31日 23:50')).toBe(false);
  expect(isEventDue(event, '2月1日 00:10')).toBe(true);
});

it.each(['12:00', '10:00'])('T5 乐园两侧明确申报冲突，包含显式写回原值 %s', other => {
  useMisc.setState({ worldName: '轮回乐园', worldTime: '10:00' });
  ordinary('11:00', 'timeLocation.paradiseTime = "' + other + '"');
  expect(now()).toMatchObject({ worldTime: '10:00', paradiseTime: '10:00' });
  const ops = [clock('11:00'), clock(other, '/杂项/轮回历')];
  const plan = prepareMvuSettlement('你在乐园。', { update: code(ops) });
  if (plan.apply) apply(plan);
  expect([plan.plan.pending, ...plan.repairs ?? []].join()).toMatch(/冲突|不一致/);
  expect(now()).toMatchObject({ worldTime: '10:00', paradiseTime: '10:00' });
  expect(prepareMvuSettlement('你在乐园。', { update: code(ops) }, '', [], { strict: true }).apply).toBeUndefined();
});

it.each(['/杂项/轮回历', '/世界/时间'])('T5 乐园单侧更新 %s 与另一侧同步', path => {
  useMisc.setState({ worldName: '轮回乐园', worldTime: '10:00' });
  ordinary('11:00');
  expect(now()).toMatchObject({ worldTime: '11:00', paradiseTime: '11:00' });
  apply(prepareMvuSettlement('你在乐园。', { update: code([clock('12:00', path)]) }));
  expect(now()).toMatchObject({ worldTime: '12:00', paradiseTime: '12:00' });
});

it('T6 切换世界后重建本地时间，读档恢复时旧计划不能覆盖新时钟', () => {
  const oldPlan = prepareMvuSettlement(story, { update: code([clock(end)]) });
  ordinary('第1天 08:00', 'timeLocation.worldName = "白城"');
  expect(now()).toMatchObject({ worldTime: '第1天 08:00', paradiseTime: '10:00', worldName: '白城' });
  const checkpoint = now();
  apply(prepareMvuSettlement('一天过去了。', { update: code([clock('第2天 08:00')]) }));
  expect(now()).toMatchObject({ worldTime: '第2天 08:00', paradiseTime: '10:00' });
  useMisc.setState(checkpoint, true);
  expect(() => runStateTransaction('迟到回复', oldPlan.apply!)).toThrow();
  expect(now()).toMatchObject({ worldTime: '第1天 08:00', paradiseTime: '10:00', worldName: '白城' });
});

it('T6 预检后玩家单独校准本地时刻，迟到的乐园时间不能覆盖最新值', () => {
  useMisc.setState({ worldName: '轮回乐园', worldTime: '10:00' });
  const plan = prepareMvuSettlement('等候。', { update: code([clock('11:00', '/杂项/轮回历')]) });
  now().setTime({ worldTime: '13:00' });
  expect(() => runStateTransaction('迟到回复', plan.apply!)).toThrow();
  expect(now()).toMatchObject({ worldTime: '13:00', paradiseTime: '10:00' });
});

it.each([false, true])('T6 跨世界时旧状态沿用剩余分钟，MVU=%s', mvu => {
  useMisc.setState({ worldName: '轮回乐园', worldTime: '10:00' });
  timer();
  const arrival = '雪山·第10日 08:00';
  if (mvu) {
    apply(prepareMvuSettlement('你已进入雪山世界。', { update: code([
      clock('雪山', '/世界/名称'), clock(arrival), clock('雪山·城门', '/世界/地点'),
    ]) }, '进入雪山'));
  } else {
    settleWorldEvolution({ guard: { turn: 4, current: () => true }, worldName: '轮回乐园', playerTier: '一阶', round: 2 },
      '<upstore>\ntimeLocation.worldName = "雪山"\ntimeLocation.worldTime = "' + arrival + '"\n</upstore>');
  }
  expect(now()).toMatchObject({ worldTime: arrival, paradiseTime: '10:00', worldName: '雪山' });
  expect(status()?.[0]?.expireAtMin).toBe(statusClockMinutes(arrival)! + 20);
});
