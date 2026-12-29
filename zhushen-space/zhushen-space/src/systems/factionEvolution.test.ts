import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useFaction } from '../store/factionStore';
import { useFactionEvo } from '../store/factionEvoStore';
import { useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { useVariableMode } from '../store/variableMode';
import * as api from './apiChat';
import { createFactionEvolution } from './factionEvolution';
import { factionLoreRule } from './mvu/factionLore';
import { StateTransactionError } from './stateTransaction';

const settings = useSettings.getState();
const endpoint = { ...settings.api, baseUrl: 'https://local.test', apiKey: 'mock', modelId: 'test' };
const reset = [useSettings, useFaction, useFactionEvo, useMisc, useVariableMode].map(store => {
  const before = store.getState();
  return () => store.setState(before as never, true);
});
const response = (content: string) => ({ content, api: endpoint });
const empty = response('{"entries":[],"exits":[]}');
const favor = 'faction.F1.favorToPlayer += 4';

beforeEach(() => {
  vi.useFakeTimers();
  useSettings.setState({ textUseSharedApi: true, api: endpoint, apiRoutes: {} });
  const evo = useFactionEvo.getState();
  evo.setSettings({ enabled: true, strategy: 'B', frequency: 2 });
  evo.setScheduling({ concurrency: 1, offWorldQuota: 0, requestTimeout: 5 });
  evo.setPresetEntries([{ identifier: 'base', name: '势力', enabled: true, role: 'system', content: '判断势力变动' }], '测试');
  useFaction.getState().upsertFaction('F1', { name: '城卫队', inCurrentWorld: true });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  reset.forEach(restore => restore());
  localStorage.clear();
});

function fixture() {
  const current = vi.fn(() => true);
  const setFactionPhaseLog = vi.fn();
  const evolutionTurn = vi.fn(() => ({ turn: 3, current, latest: current }));
  const run = createFactionEvolution({ currentTurn: () => 3, evolutionTurn, setFactionPhaseLog });
  const ask = vi.spyOn(api, 'apiChatFallback').mockResolvedValue(response('<upstore/>'));
  return { ask, run, current, setFactionPhaseLog, evolutionTurn };
}

it.each(['A', 'B'] as const)('MVU 下不执行策略 %s，手动重算与模式切换前的回复均不二次落库', async strategy => {
  useFactionEvo.getState().setSettings({ strategy });
  const { run, ask } = fixture();
  useVariableMode.getState().setMode('mvu');
  await run('城卫队开门');
  await run('城卫队开门', true);
  expect(ask).not.toHaveBeenCalled();
  useVariableMode.getState().setMode('standard');
  ask.mockImplementationOnce(async () => {
    useVariableMode.getState().setMode('mvu');
    return response(strategy === 'A' ? favor : '{"exits":[{"id":"F1"}]}');
  });
  await run('城卫队开门', true);
  expect(ask).toHaveBeenCalledOnce();
  expect(useFaction.getState().factions.F1).toMatchObject({ inCurrentWorld: true, favorToPlayer: 0 });
});

it('阶段 A 尊重更新频率，手动重算只执行正式的旧版短指令', async () => {
  useFactionEvo.getState().setSettings({ strategy: 'A' });
  const { run, ask, evolutionTurn } = fixture();
  await run('城门洞开');
  expect(ask).not.toHaveBeenCalled();
  ask.mockResolvedValue(response('<faction_cot>' + favor + '</faction_cot>\n' + favor));
  await run('城门洞开', true);
  expect(evolutionTurn).toHaveBeenCalledWith(3, 'faction');
  expect(ask).toHaveBeenCalledOnce();
  expect(ask.mock.calls[0][0][0]).toEqual(endpoint);
  expect(ask.mock.calls[0][2]).toMatchObject({ timeoutMs: 30000, requireContent: true });
  expect(useFaction.getState().factions.F1.favorToPlayer).toBe(4);
});

it('阶段 B 先剔除推演里的退出示例，再处理正式空指令', async () => {
  const { run, ask } = fixture();
  ask.mockResolvedValueOnce(response('<thinking>{"exits":[{"id":"F1"}]}</thinking>' + empty.content))
    .mockResolvedValueOnce(response('<analysis>' + favor + '</analysis><upstore></upstore>'));
  await run('城门洞开');
  expect(ask).toHaveBeenCalledTimes(2);
  expect(useFaction.getState().factions.F1).toMatchObject({ favorToPlayer: 0, inCurrentWorld: true, lastEvolvedTurn: 3 });
});

it.each(['A', 'B'] as const)('策略 %s 在场者没有报出首领时按作品与时间补旧档，不把其他世界的姓名当参考', async strategy => {
  useFactionEvo.getState().setSettings({ strategy });
  useMisc.setState({ worldName: '咒术回战', worldTime: '2018年9月' });
  useFaction.getState().upsertFaction('F1', { name: '东京咒术高专', worldName: '咒术回战', goal: '既有约定' });
  useFaction.getState().upsertFaction('F2', { name: '异界学院', leader: '异界校长', worldName: '他界', inCurrentWorld: false });
  const { run, ask } = fixture();
  if (strategy === 'B') ask.mockResolvedValueOnce(empty);
  ask.mockResolvedValueOnce(response('<upstore>addFaction("F1",{"leader":"夜蛾正道","members":"五条悟（教师）","background":"培养咒术师"})</upstore>'));
  await run('东京咒术高专的教师带你参观教室。', true);
  expect(ask).toHaveBeenCalledTimes(strategy === 'B' ? 2 : 1);
  for (const [, messages] of ask.mock.calls) {
    const prompt = messages.map(row => row.content).join('\n');
    expect(prompt).toContain(factionLoreRule);
    expect(prompt).toContain('夜蛾正道');
    expect(prompt).not.toMatch(/异界学院|异界校长|乐岩寺嘉伸/);
  }
  const last = ask.mock.calls.at(-1)![1].map(row => row.content).join('\n');
  expect(last).toContain('资料补录用 <upstore>');
  expect(useFaction.getState().factions.F1).toMatchObject({
    name: '东京咒术高专', leader: '夜蛾正道', members: '五条悟（教师）', background: '培养咒术师', goal: '既有约定',
  });
});

it('重点演化识别正式缩写。异界后台档不收到当前世界的剧情与资料', async () => {
  useFactionEvo.getState().setScheduling({ offWorldQuota: 1 });
  useMisc.setState({ worldName: '生化危机游戏版', worldTime: '1998年7月' });
  useFaction.getState().upsertFaction('F1', { name: 'S.T.A.R.S.', worldName: '生化危机游戏版' });
  useFaction.getState().upsertFaction('F2', { name: '云塔', worldName: '他界', inCurrentWorld: false });
  const { run, ask } = fixture();
  ask.mockResolvedValueOnce(empty).mockResolvedValue(response('<upstore></upstore>'));
  await run('洋馆大门前出现新脚印。');
  expect(ask).toHaveBeenCalledTimes(3);
  const [, active, away] = ask.mock.calls.map(([, messages]) => messages.map(row => row.content).join('\n'));
  expect(active).toContain('威斯克');
  expect(active).toContain('保留正式名称和通用英文缩写');
  expect(active).not.toContain('必须在本次演化中把它改成贴切的中文名');
  expect(away).not.toMatch(/威斯克|洋馆大门|1998年7月|S\.T\.A\.R\.S\./);
  expect(useFaction.getState().factions.F1.name).toBe('S.T.A.R.S.');
});

it.each(['<think>' + favor, '<faction_cot>' + favor + '</faction_cot>', '<state>' + favor])(
  '仅推演或未完成的重点回复不写入、不标成功 %s', async raw => {
    const { run, ask, setFactionPhaseLog } = fixture();
    ask.mockResolvedValueOnce(empty).mockResolvedValueOnce(response(raw));
    await run('城门洞开');
    expect(useFaction.getState().factions.F1.lastEvolvedTurn).toBeUndefined();
    expect(useFaction.getState().factions.F1.favorToPlayer).toBe(0);
    expect(setFactionPhaseLog).toHaveBeenLastCalledWith(expect.stringContaining('更新失败'));
  });

it('世界判断只有推演时不执行示例，也不启动下一轮请求', async () => {
  const { run, ask, setFactionPhaseLog } = fixture();
  ask.mockResolvedValueOnce(response('<think>{"exits":[{"id":"F1"}]}'));
  await run('城门洞开');
  expect(ask).toHaveBeenCalledOnce();
  expect(useFaction.getState().factions.F1.inCurrentWorld).toBe(true);
  expect(setFactionPhaseLog).toHaveBeenLastCalledWith(expect.stringContaining('更新失败'));
});

it('兼容空数组判断，仍须先核对当前档案，不能为新档案继续旧演化', async () => {
  const { run, ask, setFactionPhaseLog } = fixture();
  ask.mockImplementationOnce(async () => {
    useFaction.getState().upsertFaction('F1', { name: '铁匠协会' });
    return response('[]');
  });
  await run('城门洞开');
  expect(ask).toHaveBeenCalledOnce();
  expect(setFactionPhaseLog).toHaveBeenLastCalledWith(expect.stringContaining('档案已变化'));
});

it('停止后返回的重点回复不能落盘、发起下一批或清除新任务进度', async () => {
  useFaction.getState().upsertFaction('F2', { name: '巡防队', inCurrentWorld: true });
  const { run, ask, current, setFactionPhaseLog } = fixture();
  ask.mockResolvedValueOnce(empty).mockImplementationOnce(async () => {
    current.mockReturnValue(false);
    return response(favor);
  });
  await run('两支队伍集合');
  await vi.advanceTimersByTimeAsync(8000);
  expect(ask).toHaveBeenCalledTimes(2);
  expect(useFaction.getState().factions.F1.favorToPlayer).toBe(0);
  expect(setFactionPhaseLog).toHaveBeenLastCalledWith('势力演化中…');
});

it('排队的势力被同编号新档案替换后不再发起旧请求', async () => {
  useFaction.getState().upsertFaction('F2', { name: '巡防队', inCurrentWorld: true });
  const { run, ask } = fixture();
  ask.mockResolvedValueOnce(empty).mockImplementationOnce(async () => {
    useFaction.getState().upsertFaction('F2', { name: '铁匠协会' });
    return response(favor);
  });
  await run('两支队伍集合');
  expect(ask).toHaveBeenCalledTimes(2);
  expect(useFaction.getState().factions.F1.favorToPlayer).toBe(4);
  expect(useFaction.getState().factions.F2.lastEvolvedTurn).toBeUndefined();
});

it.each(['A', 'B'] as const)('势力档案已替换，策略 %s 忽略全局旧回复', async strategy => {
  useFactionEvo.getState().setSettings({ strategy });
  const { run, ask, setFactionPhaseLog } = fixture();
  ask.mockImplementationOnce(async () => {
    useFaction.getState().upsertFaction('F1', { name: '铁匠协会' });
    return response(strategy === 'A' ? favor : '{"exits":[{"id":"F1"}]}');
  });
  await run('城门洞开', true);
  expect(useFaction.getState().factions.F1).toMatchObject({ name: '铁匠协会', favorToPlayer: 0, inCurrentWorld: true });
  expect(setFactionPhaseLog).toHaveBeenLastCalledWith(expect.stringContaining('档案已变化'));
  expect(ask).toHaveBeenCalledOnce();
});

it('同名世界切换后迟到的势力出入场判断失效，不启动重点请求', async () => {
  const { run, ask } = fixture();
  ask.mockResolvedValueOnce(response('{"exits":[{"id":"F1"}]}'));
  const pending = run('离开城门');
  useMisc.setState({ lastWorldSettleAt: useMisc.getState().lastWorldSettleAt + 1 });
  await pending;
  expect(ask).toHaveBeenCalledOnce();
  expect(useFaction.getState().factions.F1.inCurrentWorld).toBe(true);
});

it.each(['{}', '{"entries":"错误"}'])('势力出入场缺失或格式错误时不继续请求 %s', async raw => {
  const { run, ask, setFactionPhaseLog } = fixture();
  ask.mockResolvedValueOnce(response(raw));
  await run('进入城中');
  expect(ask).toHaveBeenCalledOnce();
  expect(setFactionPhaseLog).toHaveBeenLastCalledWith(expect.stringContaining('更新失败'));
});

it('提交阶段出错时回滚本批写入并把事务错误传递到回合管理器', async () => {
  const { run, ask } = fixture();
  ask.mockResolvedValueOnce(empty).mockResolvedValueOnce(response(favor));
  useFaction.setState({ markEvolved: () => { throw Error('存储失败'); } });
  await expect(run('进入城中')).rejects.toThrow(StateTransactionError);
  expect(useFaction.getState().factions.F1.favorToPlayer).toBe(0);
});
