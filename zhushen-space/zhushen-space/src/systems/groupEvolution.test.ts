import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTeam } from '../store/adventureTeamStore';
import { useCharacters } from '../store/characterStore';
import { useCosmos } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useTerritory } from '../store/territoryStore';
import * as api from './apiChat';
import { createGroupEvolution } from './groupEvolution';
import { useLedger } from './ledger/ledgerStore';
import { StateTransactionError } from './stateTransaction';

const endpoint = { ...useSettings.getState().api, baseUrl: 'https://local.test', apiKey: 'mock', modelId: 'test' };
const restore = [useSettings, useTeam, useTerritory, useMisc, useCosmos, useCharacters, useSubProfTree, useLedger].map(store => {
  const before = store.getState();
  return () => store.setState(before as never, true);
});
const response = (content: string) => ({ content, api: endpoint });
const block = (body: string) => '<upstore>\n' + body + '\n</upstore>';
const territory = JSON.stringify({ summary: '领地规划建议', form: '悬浮城', blueprints: [] });
const team = block('establishTeam({"name":"山鹰"})');
const cosmos = '{"entities":[{"name":"云海","status":"振兴"}],"eras":[],"digest":"云海复苏"}';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  useSettings.setState({ textUseSharedApi: true, api: endpoint, apiRoutes: {} });
  for (const store of [useTerritory, useTeam, useCosmos]) {
    store.getState().setSettings({ enabled: true, frequency: 2 });
    store.getState().setPresetEntries([{
      identifier: 'ctx', name: '正文', enabled: true, role: 'system', content: '${story_text}',
    }], '测试');
  }
  useCosmos.getState().seedEntities([{ name: '云海', id: 'cloud' }]);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  restore.forEach(reset => reset());
  localStorage.clear();
});

function fixture() {
  const signal = new AbortController().signal;
  const current = vi.fn(() => true);
  const ctx = {
    currentTurn: () => 3,
    evolutionTurn: vi.fn(() => ({ turn: 3, current, latest: current, signal })),
    setTeamPhaseLog: vi.fn(), setTerritoryPhaseLog: vi.fn(), setCosmosPhaseLog: vi.fn(),
  };
  const ask = vi.spyOn(api, 'apiChatFallback').mockResolvedValue(response('<upstore/>'));
  return { ...ctx, ...createGroupEvolution(ctx), ask, current, signal };
}

it('领地、冒险团和万族共用频率与手动重算规则，绑定本次取消信号并只读取正式回复', async () => {
  const f = fixture();
  await f.runTerritoryEvolutionPhase('建城');
  await f.runTeamEvolutionPhase('建团');
  await f.runCosmosEvolutionPhase('复苏');
  expect(f.ask).not.toHaveBeenCalled();
  f.ask.mockResolvedValueOnce(response('<territory_cot>' + block('unlockTerritory({"name":"草稿"})') + '</territory_cot>' + territory))
    .mockResolvedValueOnce(response(team)).mockResolvedValueOnce(response(cosmos));
  await f.runTerritoryEvolutionPhase('建城', true);
  await f.runTeamEvolutionPhase('建团', true);
  await f.runCosmosEvolutionPhase('复苏', true);
  expect(f.ask).toHaveBeenCalledTimes(3);
  for (const [, , options] of f.ask.mock.calls) expect(options).toMatchObject({ requireContent: true, signal: f.signal });
  expect(f.ask.mock.calls[0][1][0].content).toContain('建城');
  expect(useTerritory.getState()).toMatchObject({ unlocked: false, name: '', proposals: [{ summary: '领地规划建议', form: '悬浮城' }] });
  expect(useTeam.getState()).toMatchObject({ established: true, name: '山鹰' });
  expect(useCosmos.getState().news).toMatchObject([{ digest: '云海复苏', turn: 3 }]);
});

it('截断的第二块不能执行首块，万族 JSON 无效不能去重或显示成功', async () => {
  const f = fixture();
  f.ask.mockResolvedValueOnce(response(territory + '<state>'))
    .mockResolvedValueOnce(response(team + '<edit><edit/>')).mockResolvedValueOnce(response('{"digest":"草稿"}'));
  const dedupeEntities = vi.fn();
  useCosmos.setState({ dedupeEntities });
  await f.runTerritoryEvolutionPhase('建城', true);
  await f.runTeamEvolutionPhase('建团', true);
  await f.runCosmosEvolutionPhase('复苏', true);
  expect(useTerritory.getState().unlocked).toBe(false);
  expect(useTeam.getState().established).toBe(false);
  expect(dedupeEntities).not.toHaveBeenCalled();
  expect(useCosmos.getState().news).toEqual([]);
  for (const log of [f.setTerritoryPhaseLog, f.setTeamPhaseLog, f.setCosmosPhaseLog]) {
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('更新失败'));
  }
});

it('同回合失效的请求、定时清理、同名世界重新进入均不能污染新状态', async () => {
  const f = fixture();
  f.ask.mockResolvedValueOnce(response(territory)).mockResolvedValueOnce(response(team));
  const first = f.runTerritoryEvolutionPhase('建城', true);
  f.current.mockReturnValue(false);
  await first;
  await vi.advanceTimersByTimeAsync(8000);
  expect(useTerritory.getState().unlocked).toBe(false);
  expect(f.setTerritoryPhaseLog).toHaveBeenLastCalledWith('领地演化中…');
  f.current.mockReturnValue(true);
  const second = f.runTeamEvolutionPhase('建团', true);
  useMisc.setState({ lastWorldSettleAt: useMisc.getState().lastWorldSettleAt + 1 });
  await second;
  expect(useTeam.getState().established).toBe(false);
});

it('重建棋盘后丢弃旧万族演化结果', async () => {
  const f = fixture();
  f.ask.mockResolvedValue(response(cosmos));
  const pending = f.runCosmosEvolutionPhase('旧棋盘', true);
  useCosmos.getState().seedEntities([{ name: '雪山', id: 'snow' }]);
  const before = useCosmos.getState();
  await pending;
  expect(useCosmos.getState()).toBe(before);
  expect(useCosmos.getState().news).toEqual([]);
});

it('副职业跳过无关正文，不处理推演示例，正式指令按原增长率落地', async () => {
  const f = fixture();
  useCharacters.getState().addRecipe('B1', '制茶师', { id: 'R1', name: '雪茶', progress: 10 });
  await f.runSubProfEvolutionPhase('等候');
  expect(f.ask).not.toHaveBeenCalled();
  const recipe = block('bumpRecipe("B1",{"prof":"制茶师","name":"雪茶","delta":5})');
  f.ask.mockResolvedValue(response('<analysis>' + recipe + '</analysis>' + recipe));
  await f.runSubProfEvolutionPhase('泡雪茶');
  expect(f.evolutionTurn).toHaveBeenCalledWith(3, 'subprof');
  expect(useCharacters.getState().characters.B1.subProfessions?.[0].recipes[0].progress).toBe(15);
});

it('关闭万族演化后丢弃迟到的回复', async () => {
  const f = fixture();
  f.ask.mockResolvedValue(response(cosmos));
  const pending = f.runCosmosEvolutionPhase('云海复苏', true);
  useCosmos.getState().setSettings({ enabled: false });
  const before = useCosmos.getState();
  await pending;
  expect(useCosmos.getState()).toBe(before);
  expect(useCosmos.getState().news).toEqual([]);
});

it('冒险团提交中断后撤销建团并把失败传到回合管理器', async () => {
  const f = fixture();
  f.ask.mockResolvedValue(response(team + block('addTeamPerk({"name":"协作"})')));
  useTeam.setState({ upsertPerk: () => { throw Error('写入失败'); } });
  const before = useTeam.getState();
  await expect(f.runTeamEvolutionPhase('建团', true)).rejects.toThrow(StateTransactionError);
  expect(useTeam.getState()).toBe(before);
});
