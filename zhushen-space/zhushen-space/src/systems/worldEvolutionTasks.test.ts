import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { migrateMiscApi, migrateMiscSettings, useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { useVariableMode } from '../store/variableMode';
import { useTurnChanges } from '../store/turnChangesStore';
import { useLedger } from './ledger/ledgerStore';
import * as api from './apiChat';
import { drainArbitration } from './npcGrowthGuard';
import { createWorldEvolution } from './worldEvolution';
import { StateTransactionError } from './stateTransaction';

const defaults = useMisc.getState();
const saved = [useSettings, useMisc, useVariableMode, useTurnChanges, useLedger].map(store => {
  const value = store.getState();
  return () => store.setState(value as never, true);
});
const endpoint = { ...defaults.miscApi, baseUrl: 'https://local.test', apiKey: 'mock', modelId: 'test' };
const story = '你在雪峰岗哨出示了通关文书，队长已验明真伪。';
const main = { id: 'T_1', 名称: '北境调查', 描述: '出示通关文书', 类型: '主线',
  分环: [{ 目标: '出示通关文书' }, { 目标: '抵达山顶' }, { 目标: '取回古卷' }] };
const weather = 'timeLocation.weather = "雪"';
const set = 'set(' + JSON.stringify(main, null, 2) + ');';
const packet = (text: string) => '<upstore>\n' + text + '\n</upstore>';
const guard = { turn: 3, current: () => true, latest: () => true, signal: new AbortController().signal };

function setup(content: string) {
  const chat = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: endpoint, content });
  const log = vi.fn();
  const { runMiscEvolutionPhase: run } = createWorldEvolution({ currentTurn: () => 3,
    evolutionTurn: () => guard, setMiscPhaseLog: log, rows: () => [], updateFloor: vi.fn(),
    prevWorldNameRef: { current: '轮回乐园' }, worldLoreTaskInjection: () => '雪峰资料' });
  return { run, chat, log };
}

beforeEach(() => {
  useMisc.setState({ settings: { ...defaults.settings, enabled: true }, miscUseSharedApi: false, miscApi: endpoint,
    tasks: [], archivedTasks: [], frozenTasks: [], worldName: '雪峰', turnCount: 3, weather: '晴', lastWorldSettleAt: 3 });
  useSettings.setState({ apiRoutes: {} });
  useVariableMode.setState({ mode: 'standard' });
  drainArbitration();
});
afterEach(() => {
  vi.restoreAllMocks();
  saved.forEach(restore => restore());
  drainArbitration();
});

it.each([false, true])('同一次杂项请求写入世界与任务，保留原编号和分环，手动=%s', async manual => {
  if (manual) defaults.setSettings({ enabled: false });
  const { run, chat } = setup('<analysis>' + packet('de("T_1")') + '</analysis>' + packet(weather + '\n' + set));
  await run(story, 6, undefined, manual);
  expect(chat).toHaveBeenCalledOnce();
  const [chain, messages, options] = chat.mock.calls[0];
  expect(chain).toEqual([endpoint]);
  expect(options).toMatchObject({ promptTask: 'worldEvolution', signal: guard.signal });
  expect(messages[0].content).toContain('雪峰资料');
  expect(messages[0].content).toContain('T_1');
  expect(messages[0].content).not.toMatch(/任务指令一条都不许有|任务已拆分|禁止输出任何任务指令|任务不归本阶段|任务演化」阶段/);
  expect(useMisc.getState()).toMatchObject({ weather: '雪', tasks: [{ id: 'T_1', name: '北境调查', kind: '主线',
    worldName: '雪峰', currentRing: 1, rings: [{ status: 'active' }, { status: 'planned' }, { status: 'planned' }] }] });
  const sources = useLedger.getState().eventsOfTurn(3).map(e => e.source);
  expect(sources).toContain('misc-phase');
  expect(sources).toContain('quest-phase');
});

it('同一轮重算不会多推一环，不再为推进请求裁判', async () => {
  const { run, chat } = setup(packet(set));
  await run(story);
  const advance = 'ringAdvance("T_1", {"总结":"已核对文书","证据":"雪峰岗哨出示了通关文书"})';
  chat.mockResolvedValue({ api: endpoint, content: packet(advance) });
  await run(story);
  await run(story, 6, undefined, true);
  expect(chat).toHaveBeenCalledTimes(3);
  expect(useMisc.getState().tasks[0]).toMatchObject({ currentRing: 2, rings: [
    { status: 'done' }, { status: 'active' }, { status: 'planned' },
  ] });
});

it('完整 add 新建，重复名称与另一条超配额请求均不再建档', async () => {
  const { run } = setup(packet([
    'add("T_1",{"name":"雪山","description":"抵达山顶"})',
    'setTask({"id":"T_2","name":"雪山","description":"抵达山顶"})',
    'addTask({"id":"T_3","name":"旧城","description":"调查封印"})',
  ].join('\n')));
  await run(story);
  await run(story);
  expect(useMisc.getState().tasks.map(t => t.name)).toEqual(['雪山']);
  expect(drainArbitration().join()).toMatch(/同名任务/);
});

it('世界名与新任务同块时先建立本轮入场边界，登记任务归属', async () => {
  useMisc.setState({ worldName: '轮回乐园' });
  const { run } = setup(packet(set + '\ntimeLocation.worldName = "雪峰"'));
  await run('你已进入雪峰，收到北境调查主线。');
  const M = useMisc.getState();
  expect(M.tasks[0]).toMatchObject({ name: '北境调查', worldName: '雪峰' });
  expect(M.tasks[0].addedAt).toBeGreaterThan(M.lastWorldSettleAt);
});

it.each([[true, false], [false, true]])('仅提交启用的分项：世界=%s，任务=%s', async (worldEnabled, questEnabled) => {
  defaults.setSettings({ worldEnabled, questEnabled });
  const { run, chat } = setup(packet(weather + '\n' + set));
  await run(story);
  expect(chat).toHaveBeenCalledOnce();
  expect(useMisc.getState().weather).toBe(worldEnabled ? '雪' : '晴');
  expect(useMisc.getState().tasks).toHaveLength(questEnabled ? 1 : 0);
});

it('MVU 模式手动和自动杂项都不发请求', async () => {
  useVariableMode.setState({ mode: 'mvu' });
  const { run, chat } = setup(packet(set));
  await run(story);
  await run(story, 6, undefined, true);
  expect(chat).not.toHaveBeenCalled();
});

it('任务写入失败回滚同批世界变更和日志', async () => {
  useMisc.setState({ upsertTask() { throw Error('任务写入失败'); } });
  const before = useMisc.getState(), ledger = useLedger.getState();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { run } = setup(packet(weather + '\n' + set));
  await expect(run(story)).rejects.toThrow(StateTransactionError);
  expect(useMisc.getState()).toBe(before);
  expect(useLedger.getState()).toBe(ledger);
});

it('过期或截断的回复不提交任一分项', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { run, chat, log } = setup(packet(weather + '\n' + set) + '<upstore>');
  await run(story);
  expect(log).toHaveBeenLastCalledWith(expect.stringContaining('杂项更新失败'));
  chat.mockImplementation(async () => {
    useMisc.setState({ tasks: [] });
    return { api: endpoint, content: packet(weather + '\n' + set) };
  });
  await run(story);
  expect(useMisc.getState()).toMatchObject({ weather: '晴', tasks: [] });
});

it('旧设置只迁移一次，保留两个分项和原有接口优先级', () => {
  const extra = { identifier: 'custom', enabled: true, content: '自定义' };
  expect(migrateMiscSettings({ entries: [{ identifier: 'misc-scope-v2', enabled: false, content: '禁止输出任何任务指令' }, extra] }))
    .toMatchObject({ entries: [{ enabled: false, content: expect.stringContaining('登记') }, extra] });
  const onlyTask = { enabled: false, questEnabled: true, questAdvanceReview: true };
  expect(migrateMiscSettings(onlyTask)).toEqual({ enabled: true, worldEnabled: false, questEnabled: true });
  expect(migrateMiscSettings({ enabled: true, questEnabled: false })).toEqual({ enabled: true, worldEnabled: true, questEnabled: false });
  expect(migrateMiscSettings({ enabled: true })).toMatchObject({ enabled: true, worldEnabled: true, questEnabled: true });
  const off = { enabled: false, worldEnabled: true, questEnabled: true };
  expect(migrateMiscSettings(off)).toEqual(off);
  const old = { questApi: endpoint, questUseSharedApi: false };
  expect(migrateMiscApi(old, false)).toEqual({ miscApi: endpoint, miscUseSharedApi: false });
  expect(migrateMiscApi(old, true)).toEqual({});
  expect(migrateMiscApi({ ...old, miscApi: endpoint }, false)).toEqual({});
  expect(migrateMiscApi({ ...old, questUseSharedApi: true }, false)).toEqual({});
});
