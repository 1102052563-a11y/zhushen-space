import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEvolutionBudget } from './evolutionSchedule';
import { reconcileScenePresence } from './narrativeVitals';
import { resolveNpcPresence } from './npcPresence';
import { npcBatchBlocks, npcFocusJobs } from './npcBatch';
import { useCharacters } from '../store/characterStore';
import { defaultNpcRecord, useNpc, type NpcRecord } from '../store/npcStore';
import { extractNpcPresetFromJson, useNpcEvo } from '../store/npcEvoStore';
import { usePetEvo } from '../store/petEvoStore';
import { useSettings } from '../store/settingsStore';
import { createNpcEvolution } from './npcEvolution';
import * as helpers from './npcEvolutionHelpers';
import { computeFocusList, gateFocusIds, maybeAskCleanup, maybePurgeDead } from './npcEvolutionRoster';
import { createNpcShortCommands } from './npcShortCommands';
import { requestObservation } from './useNpcActions';
import * as gate from './rosterGate';
import * as audit from './evoGuard';

import { generationLog } from './generationDiagnostics';
import { migrateOldStory } from './oldStory';
import { currentSettings, currentPrompts } from './retiredConfig';
import { extractItemPresetFromJson } from '../store/itemStore';

const settings = useSettings.getState(), pets = usePetEvo.getState(), phase = useNpcEvo.getState();
const npc = (id: string, extra: Partial<NpcRecord> = {}) =>
  ({ ...defaultNpcRecord(id), name: '守卫' + id, onScene: false, status: '正常', ...extra });
const live = () => useNpc.getState().npcs;
function schedule(values: Partial<typeof phase.settings.scheduling>) {
  const current = useNpcEvo.getState().settings;
  useNpcEvo.setState({ settings: { ...current, scheduling: { ...current.scheduling, ...values } } });
}
const reply = '<upstore>add("C1",{"4":"疲倦"})</upstore>';

function runtime() {
  let turn = 7, sequence = 0;
  const currentTurn = () => turn;
  const guard = (at = turn, key?: string) => {
    const token = key ? ++sequence : sequence;
    const latest = () => token === sequence;
    return { turn: at, current: () => latest() && turn === at, latest };
  };
  const setNpcPhaseLog = vi.fn();
  return {
    ...createNpcEvolution({ ...createNpcShortCommands(currentTurn), currentTurn, evolutionTurn: guard,
      setNpcPhaseLog, setNpcPhaseRunning: vi.fn(), setCleanupNpcs: vi.fn() }),
    guard, setNpcPhaseLog, advance: () => { turn++; },
  };
}

beforeEach(() => {
  useSettings.setState({ apiRoutes: {}, textUseSharedApi: true, api: { ...settings.api, baseUrl: 'https://local.test', apiKey: 'mock' } });
  usePetEvo.setState({ settings: { ...pets.settings, enabled: true } });
  useNpcEvo.setState({ npcUseSharedApi: true, settings: { ...phase.settings, enabled: true, strategy: 'A',
    entries: [{ identifier: 'demo', enabled: true, role: 'system', name: '测试', content: '核对人物' }], frequency: 1 } });
  useCharacters.setState({ characters: {} });
  useNpc.setState({ npcs: { C1: npc('C1', { onScene: true, kitDone: true }) } });
  vi.spyOn(helpers, 'npcChatCompletion').mockResolvedValue(reply);
});
afterEach(() => {
  vi.restoreAllMocks();
  generationLog.clear();
  useNpcEvo.setState(phase);
  usePetEvo.setState(pets);
  useSettings.setState(settings);
});

it('已归档好友、冻结对象和独立演化的宠物不占用名额，宠物演化关闭后仍可由 NPC 调度', () => {
  useNpc.setState({ npcs: {
    C1: npc('C1', { archived: true, isFriend: true }),
    C2: npc('C2', { frozenAt: 0, isFriend: true }),
    C3: npc('C3', { npcTag: '宠物', isFriend: true }),
    C4: npc('C4', { isFriend: true, lastEvolvedTurn: 2 }),
  } });
  schedule({ friendsPerTurn: 1, offSceneQuota: 0 });
  expect(computeFocusList(new Set(), 7, '')).toEqual(['C4']);
  schedule({ targetMode: 'manual', manualFocusIds: ['C1', 'C2', 'C3', 'C4'] });
  expect(computeFocusList(new Set(['C2']), 7, '')).toEqual(['C4']);
  usePetEvo.setState({ settings: { ...pets.settings, enabled: false } });
  expect(computeFocusList(new Set(), 7, '')).toEqual(['C3', 'C4']);
});

it('自动清理不会删除冻结和已归档的记录，也不建议清理已离开的世界', () => {
  useNpc.setState({ npcs: {
    C1: npc('C1', { archived: true, isDead: true, deadTurn: 1 }),
    C2: npc('C2', { frozenAt: 1, isDead: true, deadTurn: 1 }),
    C3: npc('C3', { frozenAt: 0, lastSeenTurn: 1 }),
  } });
  schedule({ autoPurgeDead: true, deadPurgeDelay: 2, cleanupEnabled: true, cleanupCycle: 2 });
  const ask = vi.fn();
  maybePurgeDead(10);
  maybeAskCleanup(10, ask);
  expect(Object.keys(live())).toEqual(['C1', 'C2', 'C3']);
  expect(ask).not.toHaveBeenCalled();
});

it.each([{ archived: true }, { frozenAt: 0 }, { name: '另一名守卫' }, { isDead: true }])(
  '等待单个 NPC 回复期间角色变更 %o，原回复不得更新', async patch => {
    const pending = runtime().runNpcEvolutionForTarget('C1', '守卫赶路。', new Set());
    useNpc.getState().upsertNpc('C1', patch);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(live().C1.status).toBe('正常');
  });

it('逐人演化忽略思考示例，只有推演或截断时不登记演化回合', async () => {
  const run = () => runtime().runNpcEvolutionForTarget('C1', '守卫赶路。', new Set());
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<npc_cot>' + reply);
  await expect(run()).rejects.toThrow(/未收到完整/);
  expect(live().C1.lastEvolvedTurn).not.toBe(7);
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<think>' + reply + '</think><state/>');
  await run();
  expect(live().C1.status).toBe('正常');
  expect(live().C1.lastEvolvedTurn).toBe(7);
});

it('合并演化期间同编号角色被替换，旧回复不写入新人档案', async () => {
  const pending = runtime().runNpcEvolutionPhase('守卫赶路。');
  useNpc.setState({ npcs: { C1: npc('C1', { name: '新角色' }) } });
  await pending;
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C1.status).toBe('正常');
});

it('已停止的预筛结果不生成审计提示或后续演化', async () => {
  schedule({ evoGateMode: 'ai', evoGateForceFullEvery: 0 });
  vi.spyOn(gate, 'runRosterGate').mockResolvedValue({ ok: false, selected: new Set(), rawNames: [], raw: '', error: '超时' });
  const report = vi.spyOn(audit, 'reportConsistency');
  const ctx = runtime();
  const pending = gateFocusIds(['C1'], '守卫赶路。', new Set(), 7, ctx.guard().current);
  ctx.advance();
  expect(await pending).toEqual([]);
  expect(report).not.toHaveBeenCalled();
});

it('离开回合后返回的即时观测不得写到本轮面板', async () => {
  const ctx = runtime();
  vi.mocked(helpers.npcChatCompletion).mockResolvedValue('夜色降临，我点起灯。');
  const pending = requestObservation('C1', ctx.guard());
  ctx.advance();
  expect(await pending).toBeUndefined();
});

const gathering = '青衣点了点头。白露应了一声。';
const people = 'C1:stay,C2:stay';
const packed = '<npc id="C1">' + reply + '</npc>\n<npc id="C2"><state/></npc>';
function smartB(narrative = gathering, presence = people, limit = 0) {
  useNpcEvo.getState().setSettings({ strategy: 'B' });
  schedule({ targetMode: 'auto', friendsPerTurn: 0, offSceneQuota: 0, defaultFreqInterval: 1, evoGateMode: 'ai' });
  useNpc.setState({ npcs: {
    C1: npc('C1', { name: '青衣', onScene: true }), C2: npc('C2', { name: '白露', onScene: true }),
    C3: npc('C3', { name: '远方朋友', onScene: false, background: '隐藏哨标' }),
  } });
  const { controls, report } = createEvolutionBudget(7, limit, vi.fn(), () => true);
  const context = { ...controls, latest: narrative, raw: narrative, presence, smart: true };
  const rt = runtime();
  return { report, context, rt, run: () => rt.runNpcEvolutionPhase(narrative, false, context) };
}

it('已知两名角色同场只请求一次，逐段结算，不向模型发送其他档案或追加家当请求', async () => {
  const { run, report } = smartB();
  const prefilter = vi.spyOn(gate, 'runRosterGate');
  useNpcEvo.getState().updatePresetEntry('demo', { content: '${all_character_ids} ${offscreen_biographies}' });
  const all = useNpcEvo.getState().settings;
  useNpcEvo.setState({ settings: { ...all, entries: [...all.entries, {
    ...all.entries[0], name: 'Standalone NPC Target Scope', content: '强制单人规则',
  }] } });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(packed.replace('<state/>',
    '<state>character.C1.status = "越权"</state>'));
  await run();
  expect(prefilter).not.toHaveBeenCalled();
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(vi.mocked(helpers.npcChatCompletion).mock.calls[0].join(' ')).not.toMatch(/远方朋友|隐藏哨标|强制单人规则/);
  expect(live().C1.status).toBe('疲倦');
  expect(live().C1.lastEvolvedTurn).toBe(7);
  expect(live().C2.lastEvolvedTurn).toBe(7);
  expect(live().C3.lastEvolvedTurn).not.toBe(7);
  expect(report.calls.npc).toBe(1);
  expect(report.lastAppliedTurn.npc).toBe(7);
});

it('回忆与通话不会拉回离场人物，安静回合也不需要额外判断或初始装备', async () => {
  for (const [text, hint] of [['我想起远方朋友。', 'C3:mention'], ['电话那头的远方朋友回应我。', 'C3:remote'], ['我在岸边等天亮。', '无']]) {
    const { run } = smartB(text, hint);
    reconcileScenePresence(text, 7, hint);
    await run();
    expect(live().C3.onScene).toBe(false);
    expect(live().C3.lastSeenTurn).not.toBe(7);
    expect(helpers.npcChatCompletion).not.toHaveBeenCalled();
  }
});

it('明确的离场与重入沿用已知编号，未参与的人不创建装备', async () => {
  const text = '青衣离开了。远方朋友推门进来。', hint = 'C1:exit,C3:enter';
  const { run } = smartB(text, hint);
  reconcileScenePresence(text, 7, hint);
  await run();
  expect(live().C1.onScene).toBe(false);
  expect(live().C3.onScene).toBe(true);
  expect(live().C3.lastSeenTurn).toBe(7);
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C2.kitDone).toBeFalsy();
});

it('名册不可信时首个演化任务兼管进出，有限额度不额外消耗，未执行目标不推进', async () => {
  const { run, report } = smartB(gathering, 'C1:enter,C2:exit', 1);
  const extra = vi.spyOn(gate, 'runRosterGate');
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<state>scene.C3 = enter\nscene.C2 = exit</state>' + reply);
  await run();
  expect(vi.mocked(helpers.npcChatCompletion).mock.calls[0][2]).toBe('npc');
  expect(extra).not.toHaveBeenCalled();
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C1.status).toBe('疲倦');
  expect(live().C3.onScene).toBe(true);
  expect(live().C2.onScene).toBe(false);
  expect(report.blocked).toContain('npc');
  expect(report.lastAppliedTurn.npc).toBeUndefined();
  expect(live().C1.lastEvolvedTurn).toBe(7);
  expect(live().C2.lastEvolvedTurn).not.toBe(7);
});

it('手动执行只让首个演化任务核对场景，保留逐人路径，不占自动调度配额', async () => {
  const { rt, context, report } = smartB();
  schedule({ evoGateMode: 'off' });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(reply).mockResolvedValueOnce('<state/>')
    .mockResolvedValueOnce('{"kits":[{"npcId":"C1","storage":[{"name":"水壶"}]}]}');
  await rt.runNpcEvolutionPhase(gathering, true, context);
  const calls = vi.mocked(helpers.npcChatCompletion).mock.calls;
  expect(calls.map(c => c[2])).toEqual(['npc', 'npc', 'gear']);
  expect(calls[0][0]).toContain('本次 NPC 演化同时核对场景');
  expect(calls[1][0]).not.toContain('本次 NPC 演化同时核对场景');
  expect(report.used).toBe(0);
});

it.each(['A', 'B'] as const)('策略 %s 空名单可用同一条回复完成建档与档案更新', async strategy => {
  const { run, report } = smartB('林榆疲倦地赶到了。', '待判', 1);
  useNpcEvo.getState().setSettings({ strategy });
  useNpc.setState({ npcs: {} });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>npc.C1 = {n:"林榆|女",r:"一阶·Lv.3|斥候",ty:"斥候",bs:"T0",tag:"土著"}</state>' + reply);
  await run();
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C1).toMatchObject({ name: '林榆', onScene: true, status: '疲倦', lastEvolvedTurn: 7 });
  expect(report.lastAppliedTurn.npc).toBe(7);
});

it('矛盾的进退场与截断回复显示原文和原因，不能部分结算', async () => {
  const { run, report } = smartB('青衣赶到。', '待判', 1);
  const raw = '<state>scene.C2 = enter\nscene.C2 = exit</state>' + reply;
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(raw);
  await run();
  expect(live().C1.status).toBe('正常');
  expect(live().C1.lastEvolvedTurn).not.toBe(7);
  expect(report.lastAppliedTurn.npc).toBeUndefined();
  expect(generationLog.snapshot()[0]).toMatchObject({ reply: raw, problem: expect.stringContaining('矛盾') });
  const cut = reply + '<state>scene.C1 = exit';
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(cut);
  await expect(runtime().runNpcEvolutionForTarget('C1', gathering, new Set())).rejects.toThrow('不完整');
  expect(generationLog.snapshot()[0]).toMatchObject({ reply: cut, problem: expect.stringContaining('不完整') });
});

it('旧档仅清除废弃配置，保留 NPC 接口、人物和既有玩家规则', () => {
  const key = 'drpg-entry-judge';
  expect(migrateOldStory({ [key]: '{}', 'drpg-npc': '原档' })).toEqual({ 'drpg-npc': '原档' });
  const apiRoutes = { npcEntry: ['旧'], npc: ['新'], npcGate: ['筛选'] };
  const routes = { npc: ['新'], npcGate: ['筛选'] };
  expect(currentSettings({ apiRoutes, apiRouteProfiles: [{ routes: apiRoutes }] })).toMatchObject({
    apiRoutes: routes, apiRouteProfiles: [{ routes }],
  });
  expect(currentPrompts({ overrides: { ENTRY_COT_RULE: '旧', NPC_COT_RULE: '保留' } }).overrides).toEqual({ NPC_COT_RULE: '保留' });
  const entrySharedRules = [{ id: 'entry-output', content: 'deedsUpdates' }];
  const custom = { id: 'custom', content: '自定义' };
  const legacy = JSON.stringify({ entrySharedRules, prompts: { npc: { rules: [custom] } } });
  expect(extractNpcPresetFromJson(legacy)?.entries.map(e => e.identifier)).toEqual(['custom']);
  expect(extractItemPresetFromJson(legacy)?.entries.map(e => e.identifier)).toEqual(['custom']);
  expect(extractNpcPresetFromJson(JSON.stringify({ entrySharedRules: [custom] }))?.entries[0].content).toBe('自定义');
});

it('只有建档资格的任务不能重写旧档，已归档同名人物不会被重新拉回', async () => {
  const { run } = smartB('陌生人来访。', '待判', 1);
  schedule({ targetMode: 'manual', manualFocusIds: [] });
  useNpc.getState().upsertNpc('C3', { archived: true });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>scene.C3 = enter\nnpc.C4 = {n:"远方朋友|男"}\nnpc.C5 = {\n"n": "旅人|女",\n"r": "一阶·Lv.1|商人"\n}</state>' + reply);
  await run();
  expect(live().C1.status).toBe('正常');
  expect(live().C3.onScene).toBe(false);
  expect(live().C4).toBeUndefined();
  expect(live().C5.name).toBe('旅人');
});

it('无效指令与物资错误分别关联自己的回复', async () => {
  const raw = '<upstore>add("C1",{"4":})</upstore>';
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(raw);
  await expect(runtime().runNpcEvolutionForTarget('C1', gathering, new Set())).rejects.toThrow('没有可解析');
  expect(generationLog.snapshot()[0]).toMatchObject({ reply: raw, label: 'NPC C1 重点演化' });
  expect(live().C1.lastEvolvedTurn).not.toBe(7);
  useNpc.getState().upsertNpc('C1', { kitDone: false });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(reply).mockResolvedValueOnce('{"items":[]}');
  await runtime().runNpcEvolutionPhase(gathering);
  expect(generationLog.snapshot()[0]).toMatchObject({ label: 'NPC 初始装备', problem: expect.stringContaining('kits'), reply: '{"items":[]}' });
  expect(live().C1.kitDone).toBe(false);
});

it('批量目标归档、末尾截断或换回合均不提交前半批或登记回合', async () => {
  for (const mode of ['archive', 'truncated', 'stop']) {
    const { run, rt, report } = smartB();
    vi.mocked(helpers.npcChatCompletion).mockImplementationOnce(async () => {
      if (mode === 'archive') useNpc.getState().upsertNpc('C2', { archived: true });
      if (mode === 'stop') rt.advance();
      return mode === 'truncated' ? packed.slice(0, -3) : packed;
    });
    await run();
    expect(live().C1.status).toBe('正常');
    expect(live().C1.lastEvolvedTurn).not.toBe(7);
    expect(report.lastAppliedTurn.npc).toBeUndefined();
  }
});

it('缺段、重复、未知或内层缺口拒绝整批，个人长文不被合并，未到频率的目标不重复更新', async () => {
  const { run } = smartB();
  for (const invalid of [packed.replace('C2', 'C1'), packed.replace('C2', 'C3'), packed.replace('<state/>', '<state>'), packed + '末段']) {
    expect(() => npcBatchBlocks(invalid, ['C1','C2'])).toThrow();
  }
  const presence = resolveNpcPresence(people, gathering, live());
  expect(npcFocusJobs(['C1', 'C2'], live(), presence).size).toBe(1);
  useNpc.getState().upsertNpc('C2', { background: '白露的来历', lastEvolvedTurn: 6, freqInterval: 3 });
  expect(npcFocusJobs(['C1', 'C2'], live(), presence).size).toBe(2);
  await run();
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C2.lastEvolvedTurn).toBe(6);
});

it('已归档、同名、重号、预测、远程误报和遗漏名单不允许走快速判断', () => {
  smartB();
  for (const hint of ['待判', '无', 'C1:stay', 'C1:stay,C1:stay,C2:stay', 'C1:exit,C2:stay', 'C2:remote,C1:stay']) {
    expect(resolveNpcPresence(hint, gathering, live())).toBeUndefined();
  }
  expect(resolveNpcPresence('C1:enter', '如果青衣推门进来。', live())).toBeUndefined();
  expect(resolveNpcPresence('C1:stay', '我在电话里听见青衣。', live())).toBeUndefined();
  useNpc.getState().upsertNpc('C2', { archived: true });
  expect(resolveNpcPresence(people, gathering, live())).toBeUndefined();
  const duplicate = { ...live(), C2: npc('C2', { name: '青衣' }) };
  expect(resolveNpcPresence('C1:stay', '青衣点头。', duplicate)).toBeUndefined();
});

it('独立宠物的名单不会触发额外的 NPC 登场、建档或装备请求', async () => {
  const { run } = smartB('白露低头。', 'C2:stay');
  useNpc.getState().upsertNpc('C2', { npcTag: '宠物' });
  await run();
  expect(helpers.npcChatCompletion).not.toHaveBeenCalled();
  expect(live().C2.lastEvolvedTurn).not.toBe(7);
});

it('策略 A 由统一调度判定频率，预算不足不会推进时间，自动登记只在成功后产生', async () => {
  useNpcEvo.getState().setSettings({ frequency: 3 });
  const rt = runtime();
  const { controls, report } = createEvolutionBudget(7, 1, vi.fn(), () => true);
  const context = { ...controls, latest: gathering, raw: gathering, smart: true };
  await rt.runNpcEvolutionPhase(gathering);
  expect(helpers.npcChatCompletion).not.toHaveBeenCalled();
  await rt.runNpcEvolutionPhase(gathering, false, context);
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(report.lastAppliedTurn.npc).toBe(7);
  const exhausted = createEvolutionBudget(7, 1, vi.fn(), () => true);
  exhausted.controls.take('item', '物品');
  await rt.runNpcEvolutionPhase(gathering, false, { ...context, ...exhausted.controls });
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(exhausted.report.lastAppliedTurn.npc).toBeUndefined();
  expect(exhausted.report.blocked).toContain('npc');
});
