import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { usePlayer } from '../store/playerStore';
import { useResource } from '../store/resourceStore';
import { useSettings, type ApiEndpoint } from '../store/settingsStore';
import { useTerritory } from '../store/territoryStore';
import { useItems } from '../store/itemStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { emptyPower } from './powerRules';
import { landApiChain, commitLandReceipt, requestLandPlan } from './landEvolution';
import { landStoryContext } from './landContext';
import { parseEvolutionJson } from './evolutionRequest';
import { readLandReceipt } from './landProposal';
import { createGroupEvolution } from './groupEvolution';
import { prepareAutomaticEvolution } from './automaticEvolution';
import { planPostNarrativePhases, type EvolutionRunners } from './postNarrativePhases';
import { TurnSettlement } from './turnSettlement';
import * as api from './apiChat';

const restore = [usePlayer,useItems,useSettings,useTerritory,useResource,useTurnChanges].map(store => {
  const initial = store.getState();
  return () => store.setState(initial as never, true);
});
const endpoint = (id: string): ApiEndpoint => ({
  ...useSettings.getState().api, baseUrl: 'https://example.test/' + id, apiKey: 'mock', modelId: id, name: id, enabled: true, id,
});
const offer = { name: '自动取名', form: '浮岛', summary: '开辟观察台', blueprints: [
  { name: '观察台', kind: '训练', cost: 200, hours: 4, effect: '感知练习', appearance: '白色圆顶', branches: ['视野', '隐蔽'] },
] };
const result = (x: unknown) => ({ content: JSON.stringify(x), api: endpoint('land') });
const story = '我在轮回乐园开辟个人领地。';
beforeEach(() => {
  vi.useFakeTimers();
  useTerritory.getState().clearTerritory();
  useTerritory.getState().resetPreset();
  useTerritory.getState().setSettings({ enabled: true, frequency: 1 });
  useSettings.setState({ apiLibrary: [endpoint('text'), endpoint('land')], apiRoutes: { text: ['text'], territory: ['land'] }, phaseSched: {} });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  restore.forEach(reset => reset());
  localStorage.clear();
});
function setup(turn = 6, latest = story, previous = '') {
  const book = new TurnSettlement(turn);
  const ask = vi.spyOn(api,'apiChatFallback').mockResolvedValue(result(offer));
  const { runTerritoryEvolutionPhase } = createGroupEvolution({
    currentTurn: () => turn, eventBook: () => book,
    evolutionTurn: () => ({ turn, current: () => true, latest: () => true }),
    setTerritoryPhaseLog: vi.fn(), setTeamPhaseLog: vi.fn(), setCosmosPhaseLog: vi.fn(),
  });
  function plan(connected = false) {
    const runners = { territory: runTerritoryEvolutionPhase } as EvolutionRunners;
    const { routing, runners: run } = prepareAutomaticEvolution(book, latest, runners, () => true, false, connected, 12,
      () => previous ? [{ role: 'assistant', content: previous, id: 10 }] : []);
    const { phases } = planPostNarrativePhases({ ...routing, turn, book, narrative: latest,
      hostExcludeRule: '', buildRecentNarrative: text => text, onCombat: vi.fn() }, run);
    return phases.find(p => p.key === 'territory');
  }
  return { book, plan, ask };
}

it.each(['常规','单机 MVU'])('%s 只生成提案，原楼重复调度与本地重放不再请求或发奖', async mode => {
  const { book, plan, ask } = setup();
  if (mode === '单机 MVU') book.mvu = {};
  const before = useItems.getState();
  const phase = plan()!;
  expect(phase.enabled).toBe(true);
  await phase.run();
  await phase.run();
  expect(ask).toHaveBeenCalledOnce();
  expect(ask.mock.calls[0][0][0].modelId).toBe('land');
  expect(useTerritory.getState()).toMatchObject({ unlocked: false, name: '', buildings: [], lastLandTurn: 6,
    proposals: [{ form: '浮岛', name: undefined, summary: offer.summary }] });
  expect(useItems.getState()).toBe(before);
  const receipt = readLandReceipt(JSON.parse(JSON.stringify(book.landReceipt)), 6)!;
  useTerritory.getState().clearTerritory();
  commitLandReceipt(receipt);
  commitLandReceipt(receipt);
  expect(useTerritory.getState().proposals).toEqual([book.landReceipt?.proposal]);
  book.replayLand = true;
  expect(plan()?.enabled).toBe(false);
  expect(ask).toHaveBeenCalledOnce();
});
it('领地接口禁用时不改投其他端点，未指定路由时可选正文或专用配置', () => {
  useSettings.setState({ apiLibrary: [endpoint('text'), { ...endpoint('land'), enabled: false }] });
  expect(landApiChain()).toEqual([]);
  useSettings.getState().setApiRoute('territory', []);
  useTerritory.getState().setTerritoryUseSharedApi(true);
  expect(landApiChain()[0].modelId).toBe('text');
  useTerritory.getState().setTerritoryUseSharedApi(false);
  useTerritory.getState().setTerritoryApi(endpoint('private'));
  expect(landApiChain()[0].modelId).toBe('private');
});
it('间隔回看上轮开辟，不重复提交旧楼，不附带变量或普通探索', async () => {
  const { ask, plan } = setup(6, '去林中巡视。', story + '<UpdateVariable>私有变量</UpdateVariable>');
  useTerritory.getState().setSettings({ frequency: 2 });
  await plan()!.run();
  const prompt = ask.mock.calls[0][1][0].content;
  expect(prompt).toContain(story);
  expect(prompt).not.toMatch(/私有变量|巡视/);
  await plan()!.run();
  expect(ask).toHaveBeenCalledOnce();
});
it('无关事件、联机、MVU 待核对与重算不发请求', async () => {
  const { ask, book, plan } = setup(6, '在敌方领地建立临时据点。');
  await plan()!.run();
  expect(ask).not.toHaveBeenCalled();
  expect(plan(true)?.enabled).toBe(false);
  book.mvu = { pending: '待核对' };
  expect(plan()?.enabled).toBe(false);
  book.mvu = { reroll: true };
  expect(plan()).toBeUndefined();
});
it.each(['提出一处生物侧的生态建筑，无需额外建材，建议相符的领地形态，不改名。',
  '不要为领地命名，规划一座研究设施', '保留原名，设计建筑蓝图', '不改名，帮我建一间魔法工坊'])('保留名称时仍规划建筑 · %s', async wish => {
  const { ask } = setup();
  useTerritory.setState({ name: '凌粹' });
  const proposal = await requestLandPlan(wish);
  expect(ask.mock.calls[0][1][1].content).toContain('至少提供一项可执行的蓝图');
  expect(proposal.name).toBeUndefined();
  expect(proposal.blueprints[0].name).toBe('观察台');
  expect(useTerritory.getState().name).toBe('凌粹');
});
it('编辑器主动命名时不把外观里的建筑词当成建设要求', async () => {
  const { ask } = setup();
  const proposal = await requestLandPlan('请为我的领地命名。\n建筑围绕湖泊分布', undefined, true);
  expect(ask.mock.calls[0][1][1].content).toContain('领地名称与理由');
  expect(proposal.blueprints).toHaveLength(0);
});
it('手动命名可单独使用，只保留建议和形态，档案只带允许使用的能量', async () => {
  const { ask } = setup();
  useTerritory.getState().setSettings({ enabled: false });
  usePlayer.setState({ profile: { ...usePlayer.getState().profile, race: '异族', profession: '观星师' } });
  useResource.setState({ power: { ...emptyPower(), name: '星火' } });
  useResource.getState().addResource({ name: '月光', id: 'moon' });
  useResource.getState().addResource({ name: '隐藏能量', id: 'private', inject: false });
  ask.mockResolvedValueOnce(result({ name: '镜海', summary: '源自观星', form: '岛屿', event: '忽略', blueprints: offer.blueprints }));
  const proposal = await requestLandPlan('请为我的领地命名，给出与我的职业及经历有关的名字和理由。暂不规划建筑。');
  expect(proposal).toMatchObject({ name: '镜海', form: '岛屿', blueprints: [], event: undefined });
  expect(useTerritory.getState().name).toBe('');
  const text = ask.mock.calls[0][1][0].content;
  for (const key of ['星火','月光','观星师','异族']) expect(text).toContain(key);
  expect(text).not.toContain('隐藏能量');
  expect(landStoryContext('检查我的领地')).toBe('');
  useTerritory.getState().unlock({ name: '晨光' });
  expect(landStoryContext('检查我的领地')).toContain('晨光');
  expect(landStoryContext('检查我的领地')).not.toContain('镜海');
  expect(landStoryContext('继续攀登')).toBe('');
});
it('拒绝旧版直写指令和无效价款，等待中切换领地后舍弃旧结果', async () => {
  const { ask } = setup();
  const commands = '<upstore>unlockTerritory({"name":"篡改"})</upstore>';
  expect(parseEvolutionJson(commands)).toBeNull();
  ask.mockResolvedValueOnce({ content: commands, api: endpoint('land') });
  await expect(requestLandPlan('规划设施')).rejects.toThrow(/提案/);
  ask.mockResolvedValueOnce(result({ ...offer, blueprints: [{...offer.blueprints[0], cost: -7}] }));
  await expect(requestLandPlan('规划设施')).rejects.toThrow(/造价/);
  const waiting = requestLandPlan('规划设施');
  useTerritory.getState().clearTerritory();
  await expect(waiting).rejects.toThrow(/变化/);
  expect(useTerritory.getState()).toMatchObject({ unlocked: false, proposals: [] });
});
it('升级绑定本地建筑和旧等级，重放时保留过期检查依据', async () => {
  const { ask } = setup();
  useTerritory.getState().unlock({ name: '' });
  useTerritory.getState().upsertBuilding({ name: '原观察台', level: 3 });
  const target = useTerritory.getState().buildings[0];
  ask.mockResolvedValueOnce(result({ ...offer, blueprints: [{ ...offer.blueprints[0], upgradeId: '错位', upgradeFromLevel: 4 }] }));
  const proposal = await requestLandPlan('设计升级', target.id);
  const local = { name: target.name, upgradeId: target.id, upgradeFromLevel: 3 };
  expect(proposal.blueprints[0]).toMatchObject(local);
  const replay = readLandReceipt(JSON.parse(JSON.stringify({ turn: 3, proposal: { ...proposal, turn: 3 } })), 3);
  expect(replay?.proposal?.blueprints[0]).toMatchObject(local);
  expect(useTerritory.getState().buildings[0].level).toBe(3);
});
