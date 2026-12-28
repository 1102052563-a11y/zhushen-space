import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { migrateMiscApi, migrateMiscSettings, useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { useVariableMode } from '../store/variableMode';
import { useTurnChanges } from '../store/turnChangesStore';
import { useWorldRecord } from '../store/worldRecordStore';
import type { ChatMessage } from './chatMessage';
import { settlementTasks } from './presetSettlement';
import { useLedger } from './ledger/ledgerStore';
import * as api from './apiChat';
import { drainArbitration } from './npcGrowthGuard';
import { createWorldEvolution } from './worldEvolution';
import { StateTransactionError } from './stateTransaction';

const defaults = useMisc.getState();
const saved = [useSettings, useMisc, useVariableMode, useTurnChanges, useLedger, useWorldRecord].map(store => {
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

function setup(content: string, rows: ChatMessage[] = []) {
  const chat = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: endpoint, content });
  const log = vi.fn();
  const { runMiscEvolutionPhase: run } = createWorldEvolution({ currentTurn: () => 3,
    evolutionTurn: () => guard, setMiscPhaseLog: log, rows: () => rows, updateFloor: vi.fn(),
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
  const written = await run(story, 6, undefined, manual);
  expect(written).toBe(manual ? true : undefined);
  expect(chat).toHaveBeenCalledOnce();
  const [chain, messages, options] = chat.mock.calls[0];
  expect(chain).toEqual([endpoint]);
  expect(options).toMatchObject({ promptTask: 'worldEvolution', signal: guard.signal,
    label: '世界与杂项演化', firstByteTimeoutMs: 300000, timeoutMs: 120000 });
  expect(messages[0].content).toContain('雪峰资料');
  expect(messages[0].content).toContain('T_1');
  expect(messages[0].content).not.toMatch(/任务指令一条都不许有|任务已拆分|禁止输出任何任务指令|任务不归本阶段|任务演化」阶段/);
  expect(useMisc.getState()).toMatchObject({ weather: '雪', tasks: [{ id: 'T_1', name: '北境调查', kind: '主线',
    worldName: '雪峰', currentRing: 1, rings: [{ status: 'active' }, { status: 'planned' }, { status: 'planned' }] }] });
  const sources = useLedger.getState().eventsOfTurn(3).map(e => e.source);
  expect(sources).toContain('misc-phase');
  expect(sources).toContain('quest-phase');
});

it('只取正式天气指令的代码，同天气沿用，换天气再转回不会复活旧效果', async () => {
  const css = '.wfx-ai{background:#18243a}\n.wfx-ai>span:nth-child(1){background:linear-gradient(#234,#678)}';
  const fake = '<weatherfx>.wfx-ai{background:red}</weatherfx>';
  const { run, chat } = setup('<analysis>' + fake + '</analysis>' + packet(weather)
    + '<weatherfx>' + css + '</weatherfx><storySummary>' + fake + '</storySummary>');
  await run(story);
  const sent = chat.mock.calls[0][1];
  expect(sent[0].content).toContain('.wfx-ai>span:nth-child(1)');
  expect(sent[1].content).toContain('<weatherfx>');
  expect(useMisc.getState()).toMatchObject({ weather: '雪', weatherFxKey: '雪', weatherFxCss: css });
  for (const content of [packet(weather), packet('') + fake]) {
    chat.mockResolvedValue({ api: endpoint, content });
    await run(story);
    expect(useMisc.getState().weatherFxCss).toBe(css);
  }
  for (const value of ['流星雨', '雪']) {
    chat.mockResolvedValue({ api: endpoint, content: packet('timeLocation.weather = "' + value + '"') });
    await run(story);
    expect(useMisc.getState()).toMatchObject({ weather: value, weatherFxKey: '', weatherFxCss: '' });
  }
});

it.each([
  '<weatherfx>.wfx-ai{background:url(https://example.org)}</weatherfx>',
  '<weatherfx>.wfx-ai{background:red}',
  '<weatherfx>.wfx-ai{background:red}</weatherfx><weatherfx>.wfx-ai{background:blue}</weatherfx>',
  '<weatherfx>.wfx-ai{background:red}' + '.wfx-ai{opacity:.8}'.repeat(50) + '</weatherfx>',
])('不可用的天气附件不阻断关键词更新 %#', async attachment => {
  const { run } = setup(packet(weather) + attachment);
  await run(story);
  expect(useMisc.getState()).toMatchObject({ weather: '雪', weatherFxKey: '', weatherFxCss: '' });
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
  expect(useWorldRecord.getState().getActive()).toBeUndefined();
});

const landing = '> 离场人物：梁铎｜位置：轮回乐园·一阶基础适应训练厅接待台｜状态：留守柜台\n' +
  '> 进入世界：浣熊市（生化危机衍生世界）｜世界难度：Lv.3（一阶试炼）\n' +
  '> 本地时间与降落点：1998年09月28日 19:30｜浣熊市下城区·榆树街14号废弃汽修库二楼夹层';
const localTime = '1998年09月28日 19:35';
const clock = 'timeLocation.worldName = "浣熊市"\ntimeLocation.worldTime = "' + localTime + '"';
const mission = 'set({"id":"T_1","名称":"逃离浣熊市","描述":"抵达撤离点","类型":"主线"})';

it.each([landing, '你已经进入浣熊市，接到了逃离城市的主线。'])('从乐园入场与主线一起建档，不重置结算边界或重复建档 %s', async narrative => {
  useMisc.setState({ worldName: '轮回乐园', worldTime: '轮回历 12:01' });
  const { run, chat } = setup(packet(clock + '\n' + mission));
  await run(narrative, 6);
  const at = useMisc.getState(), visit = useWorldRecord.getState().getActive();
  expect(visit).toMatchObject({ name: '浣熊市', instanceId: 1, status: 'active', entryTimestamp: at.lastWorldSettleAt,
    enteredAt: { turn: 3, worldTime: localTime } });
  expect(at.tasks[0].addedAt).toBeGreaterThan(at.lastWorldSettleAt);
  expect(settlementTasks({ ...at, tasks: [{ ...at.tasks[0], status: '已完成' }] })?.done[0].name).toBe('逃离浣熊市');
  chat.mockResolvedValue({ api: endpoint, content: packet(clock) });
  await run(narrative, 6, undefined, true);
  expect(useWorldRecord.getState().records).toEqual([visit]);
  expect(useMisc.getState().lastWorldSettleAt).toBe(at.lastWorldSettleAt);
});

it.each(['下一站预告，预计传送至浣熊市。', '世界预览\n' + landing, landing + '\n传送失败。', '“你已经进入浣熊市。”', '你已进入旧城，听说了浣熊市。'])(
  '即使变量给出了世界、时间及主线，正文没有确认落地也不补世界志 %s', async narrative => {
    useMisc.setState({ worldName: '轮回乐园' });
    await setup(packet(clock + '\n' + mission)).run(narrative, 6);
    expect(useWorldRecord.getState().records).toEqual([]);
  });

it.each(['无主线', '仅有支线', '已有手动入场', '旧行程已离场', '任务世界之间改名'])('不补记其他情形 %s', async scenario => {
  useMisc.setState({ worldName: scenario === '任务世界之间改名' ? '雪峰' : '轮回乐园' });
  if (scenario === '已有手动入场' || scenario === '旧行程已离场') {
    useWorldRecord.getState().activateWorld({ name: '浣熊市', turn: 1 });
    if (scenario === '旧行程已离场') useWorldRecord.getState().leaveActive({ turn: 2 });
  }
  const records = useWorldRecord.getState();
  const task = scenario === '无主线' ? '' : scenario === '仅有支线' ? mission.replace('主线', '支线') : mission;
  await setup(packet(clock + '\n' + task)).run(landing, 6);
  expect(useWorldRecord.getState()).toBe(records);
});

it.each(['上一楼完整入场', '缺正文', '缺乐园来源', '上楼仅预告', '主线建于更早楼层', '手动选卡', '入场时间未确定'])(
  '修复上一楼漏记，仅认可同世界主线与原入场证据 %s', async scenario => {
    useMisc.setState({ worldName: '浣熊市', worldTime: scenario === '入场时间未确定' ? '' : localTime, worldTier: '一阶',
      lastWorldSettleAt: 100, localCurrency: 17, tasks: [
        { id: 'T_1', name: '逃离浣熊市', desc: '抵达撤离点', kind: '主线', status: '进行中', startTime: '', endTime: '',
          addedAt: 101, miscCreatedTurn: scenario === '主线建于更早楼层' ? 1 : 2, reward: '', penalty: '', worldName: '浣熊市' }] });
    const rows: ChatMessage[] = [
      { id: 3, role: 'user', content: scenario === '手动选卡' ? '【进入世界：浣熊市】' : '接受传送' },
      { id: 4, role: 'assistant', content: scenario === '缺乐园来源' ? landing.replace('轮回乐园', '旧城')
        : scenario === '上楼仅预告' ? '轮回乐园预告将进入浣熊市' : landing },
      { id: 5, role: 'user', content: '出门' }, { id: 6, role: 'assistant', content: '走出汽修库。' },
    ];
    const next = '1998年09月28日 19:43';
    await setup(packet('timeLocation.worldTime = "' + next + '"'), scenario === '缺正文' ? [] : rows).run('走出汽修库。', 6);
    expect(useMisc.getState()).toMatchObject({ lastWorldSettleAt: 100, localCurrency: 17, worldTime: next });
    const rec = useWorldRecord.getState().getActive();
    if (scenario !== '上一楼完整入场') expect(rec).toBeUndefined();
    else expect(rec).toMatchObject({ name: '浣熊市', status: 'active', tier: '一阶', entryTimestamp: 100,
      enteredAt: { turn: 2, worldTime: localTime } });
  });

it('行程补记写入失败时回滚本次世界、时间和新主线', async () => {
  useMisc.setState({ worldName: '轮回乐园' });
  useWorldRecord.setState({ updateRecord() { throw Error('世界志写入失败'); } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const before = useMisc.getState(), records = useWorldRecord.getState();
  await expect(setup(packet(clock + '\n' + mission)).run(landing, 6)).rejects.toThrow(StateTransactionError);
  expect(useMisc.getState()).toBe(before);
  expect(useWorldRecord.getState()).toBe(records);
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
