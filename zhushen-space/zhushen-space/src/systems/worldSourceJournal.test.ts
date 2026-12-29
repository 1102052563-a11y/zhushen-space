import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useMisc, type MiscTask } from '../store/miscStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { usePlayer } from '../store/playerStore';
import { useVariableMode } from '../store/variableMode';
import { useLocks, lkPlayerField } from '../store/lockStore';
import { useNpc } from '../store/npcStore';
import { useItems } from '../store/itemStore';
import { settleNpcEntry, settleNpcReply } from './npcSettlement';
import { prepareMvuSettlement } from './mvu/narrative';
import { buildMvuSnapshot } from './mvu/snapshot';
import { currentSourceJournal, settleWorldSource } from './worldSource';
import { captureTurnValues } from './turnChanges';
import { TurnSettlement } from './turnSettlement';
import { runStateTransaction } from './stateTransaction';
import { reconcileHomeWorld } from './playerVitals';
import { prepareQuestEvolution, settleQuestEvolution } from './questSettlement';

const initial = [usePlayer, useMisc, useWorldRecord, useVariableMode, useLocks, useNpc, useItems].map(store => {
  const value = store.getState();
  return () => store.setState(value as never, true);
});
const worldName = '雾岸';
const source = () => usePlayer.getState().profile.worldSource;
function quest(n: number, count = 0): MiscTask {
  return {
    name: n === 1 ? '重启灯塔' : n === 2 ? '救出商贩' : '遗迹旧约',
    id: 'T_' + n, kind: n === 1 ? '主线' : '支线', hiddenQuest: n === 3, worldName,
    status: '进行中', addedAt: 11, desc: '抵达码头', reward: '', penalty: '', startTime: '', endTime: '',
    ...(count ? { currentRing: 1, mvuChain: count > 1, rings: Array.from({ length: count }, (_, i) => ({
      idx: i + 1, goal: '验收灯塔' + (i + 1), status: i === 0 ? 'active' as const : 'planned' as const,
    })) } : {}),
  };
}
const replace = (path: string, value: unknown) => ({ op: 'replace', path, value });
const ring = replace('/任务/T_1/完成本环', true);
const finish = (n: number) => replace('/任务/T_' + n + '/状态', '已完成');
const total = (v: number) => replace('/主角/世界之源', v);
function commit(turn: number, ops: object[], mode = '严格', story = '你点亮灯塔，通过本环验收。') {
  const update = '<UpdateVariable><Analysis>Record checked changes.</Analysis><JSONPatch>' +
    JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement(story, { update }, '完成交接', [], {
    separate: true, native: mode === '原生', relaxed: mode === '宽松', strict: mode === '严格',
  });
  expect(mvu.plan.pending).toBeUndefined();
  new TurnSettlement(turn).apply(story, 'narrative', { mvu, storyAction: true });
  return mvu;
}

beforeEach(() => {
  useMisc.setState({ worldName, turnCount: 2, worldTier: '一阶', worldTime: '第1日 12:00', lastWorldSettleAt: 10,
    tasks: [quest(1, 5)], archivedTasks: [], truths: [], worldEvents: [] });
  useWorldRecord.setState({ records: [], activeId: undefined });
  usePlayer.getState().setProfile({ name: '林远', location: '岸边', worldSource: 0, sourceJournal: undefined });
  useLocks.getState().clearLocks();
  useNpc.setState({ npcs: {} });
  useVariableMode.setState({ mode: 'mvu' });
});
afterEach(() => initial.forEach(reset => reset()));

for (const mode of ['严格', '宽松', '原生']) describe(mode, () => {
  it('实际任务变更为准，主线、支线、隐藏同楼达成不叠加模型总量，不泄露流水', () => {
    useMisc.setState({ tasks: [quest(1, 5), quest(2), quest(3)] });
    usePlayer.getState().setProfile({ worldSource: 93.6 });
    commit(2, [ring, finish(2), finish(3), total(155)], mode, '你完成首环。救出商贩和遗迹旧约均已完成。');
    expect(currentSourceJournal().map(e => e.kind).sort()).toEqual(['期初', '支线', '隐藏', '主线'].sort());
    expect(source()).toBe(122.3);
    expect(JSON.stringify(buildMvuSnapshot('', mode === '原生').data)).not.toMatch(/sourceJournal|ring:T_1|quest:T_2/);
    commit(3, [total(122.3), replace('/任务/T_1/进度', '下一环尚未验收')], mode);
    expect(source()).toBe(122.3);
    expect(currentSourceJournal()).toHaveLength(4);
    commit(4, [total(0)], mode);
    expect(source()).toBe(122.3);
  });
  it('旧档只验收首环并等待下环时保留既有余额，不提前给通关奖', () => {
    useMisc.setState({ tasks: [quest(1, 1)] });
    usePlayer.getState().setProfile({ worldSource: 34 });
    commit(2, [ring, replace('/任务/T_1/进度', '等待下一环')], mode);
    expect(source()).toBe(48);
    expect(currentSourceJournal().map(e => e.kind)).toEqual(['期初', '主线']);
    commit(3, [replace('/任务/T_1/下一环', { 目标: '提交检验清单' })], mode);
    expect(source()).toBe(48);
  });
  it('预告、未验收、读数冲突不能涨，字段锁禁止发放', () => {
    commit(2, [total(81)], mode, '预计完成会获得世界之源81%。');
    expect(source()).toBe(0);
    useLocks.getState().lock(lkPlayerField('worldSource'), 0);
    commit(3, [ring], mode);
    expect(source()).toBe(0);
    expect(currentSourceJournal()).toEqual([]);
  });
});

it.each([3, 5, 8, 12])('%s 个必选环分配总额不变，终局单列一次，回执不重领', n => {
  useMisc.setState({ tasks: [quest(1, n)] });
  for (let i = 0; i < n; i++) commit(2 + i, [ring]);
  const rows = currentSourceJournal();
  expect(rows.filter(e => e.kind === '主线').reduce((sum, e) => sum + Math.round(e.amount * 10), 0)).toBe(700);
  expect(rows[n - 1].amount).toBeGreaterThan(rows[0].amount);
  expect(rows.filter(e => e.kind === '终局')).toHaveLength(1);
  expect(source()).toBe(90);
  commit(2 + n, [finish(1)]);
  expect(currentSourceJournal()).toEqual(rows);
});

it('回滚同时恢复任务、余额、流水，重新结算后重复回调不加第二次', () => {
  const before = captureTurnValues();
  expect(() => runStateTransaction('模拟后续失败', () => {
    commit(2, [ring]);
    expect(source()).toBeGreaterThan(0);
    throw Error('取消本回合');
  })).toThrow('取消本回合');
  expect(source()).toBe(0);
  expect(currentSourceJournal()).toEqual([]);
  expect(useMisc.getState().tasks).toBe(before.tasks);
  commit(2, [ring]);
  const paid = source();
  settleWorldSource(before, 2, '重复回调', 'mvu');
  expect(currentSourceJournal()).toHaveLength(1);
  expect(source()).toBe(paid);
});

it('同名世界重入不带旧流水，乐园回归清空记录与余额', () => {
  const worlds = useWorldRecord.getState();
  worlds.activateWorld({ name: worldName, turn: 1 });
  commit(2, [ring]);
  expect(currentSourceJournal()).toHaveLength(1);
  worlds.leaveActive({ turn: 3 });
  worlds.activateWorld({ name: worldName, turn: 4 });
  expect(currentSourceJournal()).toEqual([]);
  settleWorldSource(captureTurnValues(), 4, '进入雾岸', 'story');
  expect(source()).toBe(0);
  commit(5, [ring]);
  expect(currentSourceJournal()).toHaveLength(1);
  useMisc.setState({ worldName: '轮回乐园' });
  reconcileHomeWorld();
  expect(source()).toBe(0);
  expect(usePlayer.getState().profile.sourceJournal).toBeUndefined();
});

it('只按玩家实际击杀、新入档真相和新区域结算，排除计划、同伴、单纯路过、复述，普通敌人每轮封顶', () => {
  const npc = useNpc.getState();
  const names = ['雾狼', '精英卫兵', '首领黑礁', '走私客', '逃兵'];
  names.forEach((name, i) => npc.upsertNpc('C' + (i + 1), { name, worldName, enemyCount: i ? 1 : 10 }));
  const before = captureTurnValues();
  names.forEach((_, i) => npc.upsertNpc('C' + (i + 1), { isDead: true }));
  const story = '你击杀了雾狼。你击毙精英卫兵。你斩杀首领黑礁。你计划击杀走私客。同行者击杀逃兵。你查明北岸灯塔齿轮被替换。你首次进入古码头。';
  useMisc.getState().setTruths(['北岸灯塔齿轮被替换']);
  usePlayer.getState().setProfile({ location: '雾岸·古码头' });
  settleWorldSource(before, 3, story, 'mvu');
  expect(currentSourceJournal().map(e => e.amount)).toEqual([2, 2, 8, 3, 5]);
  const next = captureTurnValues();
  usePlayer.getState().setProfile({ location: '雾岸·水站' });
  settleWorldSource(next, 4, story, 'mvu');
  expect(source()).toBe(20);
});

it('常规演化先写旧版累计再提交任务时，最终按本轮真实达成点数发放', () => {
  useVariableMode.setState({ mode: 'standard' });
  useMisc.setState({ tasks: [quest(2)] });
  const narrative = '灯塔守卫确认救出商贩，委托完成。';
  const book = new TurnSettlement(2);
  book.apply(narrative, 'narrative', { storyAction: true });
  book.apply('<state>character.B1.worldSource = 52</state>', 'player-phase', { narrative });
  const request = prepareQuestEvolution({ turn: 2, current: () => true }, { current: worldName });
  settleQuestEvolution(request, 'add("T_2", {"5":"已完成", "evidence":"灯塔守卫确认救出商贩，委托完成"})', narrative);
  expect(source()).toBe(5);
  expect(currentSourceJournal()).toHaveLength(1);
});

it('旧档逐环揭晓，确有首环流水才结清池', () => {
  useMisc.setState({ tasks: [quest(1, 1)] });
  commit(2, [ring, replace('/任务/T_1/下一环', { 目标: '清点灯具' })]);
  expect(source()).toBe(14);
  commit(3, [ring, replace('/任务/T_1/下一环', { 目标: '提交清单' })]);
  expect(source()).toBe(28);
  commit(4, [ring, finish(1)]);
  expect(source()).toBe(90);
});

it('前两环达成后单发终局，接受和完成贪婪环分开核算', () => {
  const task = quest(1, 3);
  task.rings![2].optional = true;
  useMisc.setState({ tasks: [task] });
  commit(2, [ring]);
  commit(3, [ring]);
  expect(source()).toBe(90);
  commit(4, [replace('/任务/T_1/接取可选环', true)]);
  expect(source()).toBe(90);
  commit(5, [ring, finish(1)]);
  expect(source()).toBe(110);
  expect(currentSourceJournal().map(row => row.kind)).toEqual(['主线', '主线', '终局', '贪婪']);
});

it('本次未入账的旧环、他界任务、封存任务和未结案委托不补发', () => {
  const old = quest(1, 3);
  old.rings![0].status = old.rings![1].status = 'done';
  old.rings![2].status = 'active';
  old.currentRing = 3;
  const side = quest(2, 2);
  const saved = [old, side, { ...quest(3), worldName: '异界' }, { ...quest(4), frozenAt: 1 }];
  useMisc.setState({ tasks: saved });
  const before = captureTurnValues();
  useMisc.setState({ tasks: saved.map(t => ({
    ...t, status: t === side ? t.status : '已完成',
    rings: t.rings?.map(r => r.status === 'active' ? { ...r, status: 'done' } : r),
  })) });
  settleWorldSource(before, 2, '完成', 'quest');
  expect(currentSourceJournal().map(row => row.kind)).toEqual(['主线', '终局']);
  expect(source()).toBeLessThan(50);
});

it('常规 NPC 独立事务与同楼回放只计新增死亡，一句疑问、目睹或隐藏指令不算击杀', () => {
  useVariableMode.setState({ mode: 'standard' });
  const npc = useNpc.getState();
  const enemies = ['雾狼', '精英卫兵', '逃兵', '渔夫', '灰鼠'];
  enemies.forEach((name, i) => npc.upsertNpc('C' + (i + 1), { name, worldName }));
  const growth = { narrative: '你击杀雾狼。你击毙精英卫兵。你击杀了逃兵？你目睹渔民击杀渔夫。<世界之源>你击杀了灰鼠。</世界之源>' };
  const before = captureTurnValues();
  settleNpcEntry({ entries: [], exits: [], deedsUpdates: {} }, 3, growth, () => {
    npc.upsertNpc('C1', { isDead: true });
  });
  expect(source()).toBe(0.3);
  const run = () => settleNpcReply({
    kind: 'all', turn: 3, growth, reply: '', inScope: () => true, refresh: () => {},
    shortCommands() {
      enemies.forEach((_, i) => npc.upsertNpc('C' + (i + 1), { isDead: true }));
      return enemies.length;
    },
  });
  run();
  run();
  settleWorldSource(before, 3, growth.narrative, 'mvu');
  expect(source()).toBe(2.3);
  expect(currentSourceJournal().map(e => e.key)).toEqual(['kill:C1', 'kill:C2']);
});

it('单独物品演化成功入档后才计关键道具，重试和后续真相记录不再入账', () => {
  useVariableMode.setState({ mode: 'standard' });
  useItems.setState({ items: [] });
  const book = new TurnSettlement(2);
  const narrative = '你取得关键剧情道具潮汐密钥。';
  book.apply(narrative, 'narrative', { storyAction: true });
  expect(source()).toBe(0);
  const command = '<upstore>createItem({"name":"潮汐密钥","category":"材料","grade":"白色","quantity":1})</upstore>';
  book.apply(command, 'item-phase');
  book.apply(command, 'item-phase-retry');
  const before = captureTurnValues();
  useMisc.getState().setTruths(['取得关键剧情道具潮汐密钥']);
  settleWorldSource(before, 2, narrative, 'world');
  expect(source()).toBe(3);
  expect(currentSourceJournal()).toHaveLength(1);
});

it('旧版允许同楼连续验收多个必选环时，各环只结算一次，重述无新增', () => {
  useMisc.setState({ tasks: [{ ...quest(1, 3), mvuChain: false, locked: true }] });
  commit(2, [ring, replace('/任务/T_1/后续达成', [{ 序号: 2, 总结: '灯具清点完毕' }, { 序号: 2 }])]);
  expect(currentSourceJournal().map(row => row.ring)).toEqual([1, 2]);
  commit(3, [ring, finish(1)]);
  expect(source()).toBe(90);
  expect(currentSourceJournal().map(row => row.kind)).toEqual(['主线', '主线', '主线', '终局']);
});

it('保存后读取旧结构、切换同世界内地点均不扣减累计，重入同名世界时隔离兜底流水', () => {
  useMisc.setState({ tasks: [{ ...quest(1, 3), worldName: undefined }] });
  commit(2, [ring]);
  const first = source();
  expect(first).toBeGreaterThan(0);
  usePlayer.getState().setProfile(JSON.parse(JSON.stringify(usePlayer.getState().profile)));
  const before = captureTurnValues();
  useMisc.setState({ worldName: '雾岸·北港', lastWorldSettleAt: 15 });
  settleWorldSource(before, 3, '前往北港', 'world');
  expect(source()).toBe(first);
  expect(currentSourceJournal()).toHaveLength(1);
  useWorldRecord.getState().activateWorld({ name: worldName, turn: 7 });
  expect(currentSourceJournal()).toHaveLength(0);
  settleWorldSource(captureTurnValues(), 7, '重新进入', 'story');
  expect(source()).toBe(0);
});
