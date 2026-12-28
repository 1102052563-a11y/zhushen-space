import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTeam } from '../store/adventureTeamStore';
import { defaultNpcRecord } from '../store/npcStore';
import { useSettings, type ApiEndpoint } from '../store/settingsStore';
import * as api from './apiChat';
import { generateJoinedTeam } from './adventureTeamGen';
import { prepareAutomaticEvolution } from './automaticEvolution';
import { createGroupEvolution } from './groupEvolution';
import { planPostNarrativePhases, type EvolutionRunners } from './postNarrativePhases';
import { teamApiChain } from './teamApi';
import { TurnSettlement } from './turnSettlement';

const settings = useSettings.getState();
const team = useTeam.getState();
function endpoint(id: string): ApiEndpoint {
  return { ...settings.api, id, name: id, modelId: id, apiKey: 'mock', baseUrl: 'https://local.test/' + id, enabled: true };
}
const dedicated = endpoint('team-direct');
const output = '<upstore>establishTeam({"name":"潮汐"})</upstore><state>team.exp += 7</state>';
const narrative = '我在大厅正式建立永久冒险团「潮汐」。';
beforeEach(() => {
  vi.useFakeTimers();
  useSettings.setState({
    api: endpoint('global'), textApi: endpoint('text'), textUseSharedApi: false,
    mvuApi: endpoint('mvu'), apiLibrary: [endpoint('text'), endpoint('mvu')],
    apiRoutes: { text: ['text'], mvu: ['mvu'] },
  });
  team.setTeamUseSharedApi(false);
  team.setTeamApi(dedicated);
  team.setSettings({ enabled: true, frequency: 1 });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  useTeam.setState(team, true);
  useSettings.setState(settings, true);
  localStorage.clear();
});

function setup(turn = 6) {
  const book = new TurnSettlement(turn);
  const ask = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: dedicated, content: output });
  const notify = vi.fn();
  const { runTeamEvolutionPhase } = createGroupEvolution({
    currentTurn: () => turn, eventBook: () => book,
    evolutionTurn: () => ({ turn, latest: () => true, current: () => true }),
    setTeamPhaseLog: notify, setTerritoryPhaseLog: vi.fn(), setCosmosPhaseLog: vi.fn(), setCosmosTicker: vi.fn(),
  });
  function plan() {
    const runners = { team: runTeamEvolutionPhase } as EvolutionRunners;
    const { routing, runners: auto } = prepareAutomaticEvolution(book, narrative, runners, () => true, false, false);
    const { phases, skipped } = planPostNarrativePhases({
      ...routing, turn, narrative, book, buildRecentNarrative: text => text, onCombat: vi.fn(), hostExcludeRule: '',
    }, auto);
    return { phase: phases.find(p => p.key === 'team')!, skipped };
  }
  return { book, ask, plan, notify };
}

it.each(['standard', 'mvu'])('独立接口只接收团队任务，不使用正文或 MVU 路由 · %s', async mode => {
  const { book, ask, plan } = setup();
  if (mode === 'mvu') book.mvu = {};
  const { phase, skipped } = plan();
  expect(phase).toMatchObject({ enabled: true, barrier: true });
  expect(skipped).not.toContain('team');
  await phase.run();
  expect(ask).toHaveBeenCalledTimes(1);
  const [chain, messages, options] = ask.mock.calls[0];
  expect(chain.map(e => e.modelId)).toEqual(['team-direct']);
  expect(options).toMatchObject({ promptTask: 'team', requireContent: true });
  expect(messages[0].content).toContain(narrative);
  expect(messages[0].content).not.toContain('<status_current_variable>');
  expect(useTeam.getState()).toMatchObject({ name: '潮汐', teamExp: 7 });
  expect(book.teamReply).toBe(mode === 'mvu' ? output : undefined);
});

it('限定路由仅使用启用且完整的团队接口，按指定顺序调用，入团也是同一个选择', async () => {
  const { ask } = setup();
  useSettings.setState({ apiLibrary: [endpoint('a'), endpoint('b'), { ...endpoint('c'), enabled: false },
    { ...endpoint('d'), modelId: ' ' }], apiRoutes: { team: ['b', 'missing', 'd', 'c', 'a'] } });
  const chain = teamApiChain(useTeam.getState(), useSettings.getState());
  expect(chain.map(e => e.modelId)).toEqual(['b', 'a']);
  ask.mockResolvedValueOnce({ api: chain[0], content: '<冒险团>{"name":"逐风","rank":"C"}</冒险团>' });
  const result = await generateJoinedTeam({ ...defaultNpcRecord('C1'), name: '青', affiliatedTeam: '逐风' });
  expect(result.ok).toBe(true);
  expect(ask.mock.calls[0][0]).toEqual(chain);
  expect(ask.mock.calls[0][2]?.promptTask).toBe('teamJoin');
});

it('关闭路由或直填配置缺项时不请求其他接口，原团队资料保留', async () => {
  const { ask, plan, notify, book } = setup();
  book.mvu = {};
  team.establish({ name: '原团' });
  useSettings.setState({ apiLibrary: [{ ...endpoint('a'), enabled: false }], apiRoutes: { team: ['a'] } });
  await plan().phase.run();
  expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('失败'));
  useSettings.getState().setApiRoute('team', []);
  team.setTeamApi({ apiKey: ' ' });
  await plan().phase.run();
  expect(ask).not.toHaveBeenCalled();
  expect(useTeam.getState().name).toBe('原团');
  expect(book.teamReply).toBeUndefined();
});

it('MVU 不因旧档共用正文、重算、关停或未到间隔而额外调用，独立间隔取较长者', () => {
  const { book, plan } = setup();
  book.mvu = {};
  team.setTeamUseSharedApi(true);
  expect(plan().phase.enabled).toBe(false);
  team.setTeamUseSharedApi(false);
  team.setSettings({ enabled: false });
  expect(plan().phase.enabled).toBe(false);
  team.setSettings({ enabled: true, frequency: 2 });
  useSettings.getState().setPhaseSched('team', { every: 4 });
  expect(plan().phase.enabled).toBe(false);
  useSettings.getState().setPhaseSched('team', { every: 3 });
  expect(plan().phase.enabled).toBe(true);
  book.replayTeam = true;
  expect(plan().phase.enabled).toBe(false);
});

it('团队接口失败时不写档、不再尝试正文接口，允许正文继续结算', async () => {
  const { ask, plan, notify, book } = setup();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  book.mvu = {};
  ask.mockRejectedValueOnce(new Error('服务繁忙'));
  await plan().phase.run();
  expect(ask).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenLastCalledWith(expect.stringContaining('失败'));
  expect(useTeam.getState().established).toBe(false);
  expect(book.teamReply).toBeUndefined();
});
