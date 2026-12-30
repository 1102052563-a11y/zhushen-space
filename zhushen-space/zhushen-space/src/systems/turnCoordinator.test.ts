import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { useTeam } from '../store/adventureTeamStore';
import { useCosmos } from '../store/cosmosStore';
import { useTurnChanges } from '../store/turnChangesStore';
import * as api from './apiChat';
import { createGroupEvolution } from './groupEvolution';
import { buildMvuSnapshot } from './mvu/snapshot';
import { finalizeNarrative, parseNarrativeReply } from './narrativeOutput';
import { bumpEvoEpoch } from './evoGuard';
import { replaceProgress } from './backgroundTasks';
import * as settlement from './narrativeSettlement';
import * as dispatch from './dispatchReport';
import { StateTransactionError } from './stateTransaction';
import { coordinateTurn } from './turnCoordinator';
import { TurnManager } from './turnManager';
import { TurnSettlement } from './turnSettlement';

const settings = useSettings.getState();
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  useTeam.setState(useTeam.getInitialState(), true);
  useCosmos.setState(useCosmos.getInitialState(), true);
  useTurnChanges.setState(useTurnChanges.getInitialState(), true);
  useSettings.setState(settings, true);
  localStorage.clear();
  vi.useRealTimers();
});

function pending() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

function setup() {
  const turns = new TurnManager();
  turns.beginTurn(6, 11);
  const entry = { before: 5, id: 'new' };
  const prepare = vi.spyOn(settlement, 'prepareEvolution').mockReturnValue({
    bag: { npc: [], player: [] }, report: undefined, baseline: undefined,
  });
  const finish = vi.spyOn(settlement, 'finishEvolution').mockImplementation(() => {});
  const options = {
    turns, book: new TurnSettlement(6), combat: null, facilityGranted: [], narrative: '返回营地', assistantMsgId: 12,
    currentBook: vi.fn(() => true), connected: vi.fn(() => false), point: vi.fn(() => entry), rows: () => [],
    buildRecentNarrative: (n: string) => n, hostExcludeRule: () => '', refreshOwners: vi.fn(), captureSnapshot: vi.fn(),
    onTerritoryNotice: vi.fn(), onItemNotice: vi.fn(), complete: vi.fn(),
    fail: vi.fn<Parameters<typeof coordinateTurn>[0]['fail']>(async () => {}),
    runners: {
      item: vi.fn(async () => false), player: vi.fn(async () => false),
      npc: vi.fn(), pet: vi.fn(), faction: vi.fn(), territory: vi.fn(), subprof: vi.fn(), team: vi.fn(), cosmos: vi.fn(),
      misc: vi.fn(), settleStory: vi.fn(async () => {}),
      choices: vi.fn(), storyImg: vi.fn(), memory: vi.fn(), inlineComm: vi.fn(), portrait: vi.fn(), equipImg: vi.fn(),
    },
  };
  return { ...options, prepare, finish, start: () => coordinateTurn(options) };
}

describe('正文交付后的回合调度', () => {
  it.each(['正文路由', '万族路由', '独立直填'])('MVU 正式楼只向万族发送正文，不发送或改写变量表 · %s', async route => {
    const endpoint = (id: string) => ({ ...settings.api, enabled: true, id, name: id, modelId: id,
      apiKey: 'mock', baseUrl: 'https://local.test/' + id });
    const own = endpoint('独立直填');
    useSettings.setState({
      apiLibrary: ['正文路由', '万族路由', 'MVU路由'].map(endpoint),
      apiRoutes: { text: ['正文路由'], mvu: ['MVU路由'], cosmos: route === '万族路由' ? ['万族路由'] : [] },
      api: { ...settings.api, apiKey: '' }, textApi: { ...settings.textApi, apiKey: '' },
    });
    useCosmos.setState({ cosmosUseSharedApi: route !== '独立直填', cosmosApi: own });
    useCosmos.getState().setSettings({ enabled: true, mvuEnabled: true, frequency: 3, seedMode: 'blank' });
    const ctx = setup();
    const group = createGroupEvolution({
      currentTurn: () => 6, eventBook: () => ctx.book,
      evolutionTurn: () => ({ turn: 6, latest: () => true, current: () => true }),
      setTeamPhaseLog: vi.fn(), setTerritoryPhaseLog: vi.fn(), setCosmosPhaseLog: vi.fn(),
    });
    ctx.runners.cosmos.mockImplementation(group.runCosmosEvolutionPhase);
    const ask = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: own, content: JSON.stringify({
      entities: [{ name: '云海族', category: '种族', status: '扩张' }], eras: [], digest: '云海族重启航道',
      主角: { 生命值: 9 }, JSONPatch: [{ op: 'replace', path: '/主角/生命值', value: 9 }],
    }) });
    const story = '云海族的商船重启航道。';
    const raw = story + '<UpdateVariable><Analysis>变量私有内容</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
    ctx.narrative = finalizeNarrative(parseNarrativeReply(raw, {}), text => text, text => {
      ctx.book.apply(text, 'narrative', { mvu: { commands: '', plan: {} } });
      return '';
    }).evolution;
    const before = buildMvuSnapshot().data;
    await coordinateTurn(ctx);
    expect(ask).toHaveBeenCalledOnce();
    const [chain, messages, options] = ask.mock.calls[0];
    expect(chain.map(e => e.modelId)).toEqual([route]);
    expect(options?.promptTask).toBe('cosmosEvolution');
    expect(messages[0].content).toContain(story);
    expect(JSON.stringify(messages)).not.toMatch(/变量私有内容|UpdateVariable|JSONPatch|status_current_variable/);
    expect(buildMvuSnapshot().data).toEqual(before);
    expect(useCosmos.getState().news).toMatchObject([{ turn: 6, digest: '云海族重启航道' }]);
    expect(ctx.complete).toHaveBeenCalledOnce();
  });

  it('万族仅处理一次正式 MVU 正文，写入完成才存档', async () => {
    useCosmos.getState().setSettings({ enabled: true, mvuEnabled: true, frequency: 2 });
    useSettings.getState().setPhaseSched('cosmos', { every: 3 });
    const ctx = setup(), gate = pending();
    ctx.book.mvu = {};
    ctx.runners.cosmos.mockReturnValue(gate.promise);
    const done = Promise.all([ctx.start(), ctx.start()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.runners.cosmos).toHaveBeenCalledExactlyOnceWith(ctx.narrative, true);
    expect(ctx.runners.team).not.toHaveBeenCalled();
    expect(ctx.finish).not.toHaveBeenCalled();
    expect(ctx.complete).not.toHaveBeenCalled();
    gate.release();
    await done;
    expect(ctx.complete).toHaveBeenCalledOnce();
    expect(useTurnChanges.getState().records.find(r => r.source === 'cosmos')).toBeUndefined();
  });

  it.each([
    { enabled: false, mvuEnabled: true, every: 3, frequency: 2 },
    { enabled: true, mvuEnabled: false, every: 3, frequency: 2 },
    { enabled: true, mvuEnabled: true, every: 4, frequency: 3 },
    { enabled: true, mvuEnabled: true, every: 2, frequency: 5 },
  ])('万族双开关或调度间隔未满足时不发起额外请求 %#', async ({ enabled, mvuEnabled, every, frequency }) => {
    useCosmos.getState().setSettings({ enabled, mvuEnabled, frequency });
    useSettings.getState().setPhaseSched('cosmos', { every });
    const ctx = setup();
    ctx.book.mvu = {};
    await ctx.start();
    expect(ctx.runners.cosmos).not.toHaveBeenCalled();
    const notice = useTurnChanges.getState().records.find(r => r.source === 'cosmos');
    expect(notice).toBeUndefined();
  });

  it('普通模式默认不调度万族，也不留下跳过通知', async () => {
    const ctx = setup();
    await ctx.start();
    expect(ctx.runners.cosmos).not.toHaveBeenCalled();
    expect(useTurnChanges.getState().records.some(r => r.source === 'cosmos')).toBe(false);
  });

  it.each(['新回合', '待修复', '原楼重算', '清算'])('仅在新回合成功后核对一次大纲并等候存档 · %s', async mode => {
    const c = setup();
    Object.assign(c.book, { mvuMode: true });
    if (mode !== '清算') c.book.mvu = { reroll: mode === '原楼重算', pending: mode === '待修复' ? '待核对' : undefined };
    const reviewPlan = vi.fn(async (live: () => boolean) => {
      if (!live() || c.complete.mock.calls.length) throw Error('错误的核对时机');
    });
    const ctx = { ...c, reviewPlan };
    await Promise.all([coordinateTurn(ctx), coordinateTurn(ctx)]);
    expect(reviewPlan).toHaveBeenCalledTimes(mode === '新回合' ? 1 : 0);
    if (mode === '新回合') await expect(reviewPlan.mock.results[0].value).resolves.toBeUndefined();
    expect(c.complete).toHaveBeenCalledOnce();
  });

  it.each([true, false])('从行动前恢复时，先结算派遣，再本地重放一次冒险团增量，重 Roll %s', async reroll => {
    const c = setup();
    useTeam.setState({ established: true, name: '青鸟', teamExp: 0, teamUseSharedApi: false,
      settings: { ...useTeam.getState().settings, enabled: true } });
    c.book.mvu = { reroll };
    c.book.replayTeam = true;
    c.book.teamReply = '<state>team.exp += 5</state>';
    c.prepare.mockImplementationOnce(() => {
      useTeam.getState().addExp(7);
      return { bag: { npc: [], player: [] }, report: undefined, baseline: undefined };
    });
    c.finish.mockImplementationOnce(() => { expect(useTeam.getState().teamExp).toBe(12); });
    await Promise.all([c.start(), c.start()]);
    expect(c.runners.team).not.toHaveBeenCalled();
    expect(useTurnChanges.getState().records.find(r => r.source === 'team')?.reason).toContain('已沿用原楼');
    expect(useTeam.getState().teamExp).toBe(12);
    expect(c.complete).toHaveBeenCalledOnce();
  });

  it('旧快照无冒险团指令时，即便独立演化已开启也不重新发起请求', async () => {
    const c = setup();
    useTeam.setState({ teamUseSharedApi: false, settings: { ...useTeam.getState().settings, enabled: true } });
    c.book.mvu = {};
    c.book.replayTeam = true;
    await c.start();
    expect(c.runners.team).not.toHaveBeenCalled();
    expect(useTurnChanges.getState().records.find(r => r.source === 'team')?.reason).toContain('原楼没有');
  });

  it('单独重算 MVU 只做本地结算、剧情登记与保存，延迟任务和派遣战报也不再请求模型', async () => {
    const c = setup();
    const report = vi.spyOn(dispatch, 'generateDispatchReport').mockResolvedValue(undefined);
    c.book.mvu = { reroll: true };
    c.prepare.mockReturnValueOnce({ bag: { npc: [], player: [] }, report: '派遣1', baseline: undefined });
    await c.start();
    await vi.advanceTimersByTimeAsync(7000);
    const { settleStory, ...requests } = c.runners;
    for (const runner of Object.values(requests)) expect(runner).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect(c.prepare).toHaveBeenCalledOnce();
    expect(c.refreshOwners).toHaveBeenCalledOnce();
    expect(c.finish).toHaveBeenCalledOnce();
    expect(c.captureSnapshot).toHaveBeenCalledOnce();
    expect(settleStory).toHaveBeenCalledWith(expect.any(Function), { localOnly: true });
    expect(c.complete).toHaveBeenCalledWith(6, 12);
    expect(c.turns.snapshot().unfinished).toBeUndefined();
  });

  it('普通 MVU 仍保留独立功能的调度和剧情总结', async () => {
    const c = setup();
    const report = vi.spyOn(dispatch, 'generateDispatchReport').mockResolvedValue(undefined);
    c.book.mvu = {};
    c.prepare.mockReturnValueOnce({ bag: { npc: [], player: [] }, report: '派遣2', baseline: undefined });
    await c.start();
    await vi.advanceTimersByTimeAsync(7000);
    for (const key of ['choices', 'storyImg', 'memory', 'inlineComm', 'portrait', 'equipImg'] as const) {
      expect(c.runners[key]).toHaveBeenCalledOnce();
    }
    expect(report).toHaveBeenCalledWith('派遣2');
    expect(c.runners.settleStory).toHaveBeenCalledWith(expect.any(Function));
    expect(c.complete).toHaveBeenCalledWith(6, 12);
  });

  it('MVU 回合不派发独立的主角、物品、NPC、宠物、任务与复核请求，仍正常收尾存档', async () => {
    const c = setup();
    c.book.mvu = {};
    await c.start();
    for (const key of ['item', 'player', 'npc', 'pet', 'misc', 'subprof'] as const) {
      expect(c.runners[key]).not.toHaveBeenCalled();
    }
    expect(c.finish).toHaveBeenCalledOnce();
    expect(c.complete).toHaveBeenCalledOnce();
  });

  it('剧情总结在关键结算后执行且不晚于存档，失败的演化不累计记忆', async () => {
    const c = setup();
    const gate = pending(), begun = pending();
    c.runners.settleStory.mockImplementation(async () => { begun.release(); await gate.promise; });
    const complete = c.start();
    await begun.promise;
    expect(c.finish).toHaveBeenCalledOnce();
    expect(c.captureSnapshot).toHaveBeenCalledOnce();
    expect(c.complete).not.toHaveBeenCalled();
    gate.release();
    await complete;
    expect(c.complete).toHaveBeenCalledOnce();
    const failure = setup();
    failure.finish.mockImplementationOnce(() => { throw Error('演化未完成'); });
    await failure.start();
    expect(failure.runners.settleStory).not.toHaveBeenCalled();
    expect(failure.complete).not.toHaveBeenCalled();
  });

  it('同步准备时被订阅者重入也只提交一次，返回前已建立结算屏障', async () => {
    const ctx = setup();
    let nested: Promise<void> | undefined;
    ctx.refreshOwners.mockImplementationOnce(() => { nested = ctx.start(); });
    const first = ctx.start();
    expect(ctx.turns.isSettling()).toBe(true);
    expect(nested).toBe(first);
    await first;
    expect(ctx.prepare).toHaveBeenCalledOnce();
    expect(ctx.finish).toHaveBeenCalledOnce();
    expect(ctx.complete).toHaveBeenCalledOnce();
  });

  it('同步准备触发的订阅者也须等本轮真正结算，不能在阶段运行前读到成功', async () => {
    const ctx = setup();
    let observed: Promise<boolean> | undefined;
    ctx.refreshOwners.mockImplementationOnce(() => { observed = ctx.turns.waitForSettlement(); });
    ctx.runners.misc.mockRejectedValueOnce(Error('写入失败'));
    await ctx.start();
    expect(await observed).toBe(false);
    expect(ctx.fail).toHaveBeenCalledOnce();
  });

  it('同一回合重复回调共用结算和存档，完成后再回调也不发奖', async () => {
    const ctx = setup();
    const gate = pending();
    ctx.runners.misc.mockReturnValueOnce(gate.promise);
    const first = ctx.start();
    expect(ctx.start()).toBe(first);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.prepare).toHaveBeenCalledOnce();
    expect(ctx.runners.misc).toHaveBeenCalledOnce();
    expect(ctx.complete).not.toHaveBeenCalled();
    gate.release();
    await first;
    await ctx.start();
    expect(ctx.finish).toHaveBeenCalledOnce();
    expect(ctx.captureSnapshot).toHaveBeenCalledOnce();
    expect(ctx.complete).toHaveBeenCalledOnce();
  });

  it('旧账本在结算启动前已经失效时不做任何准备写入', async () => {
    const ctx = setup();
    ctx.currentBook.mockReturnValue(false);
    await ctx.start();
    expect(ctx.prepare).not.toHaveBeenCalled();
    expect(ctx.turns.snapshot().unfinished?.phase).toBe('generation');
    expect(ctx.complete).not.toHaveBeenCalled();
  });

  it('清空对话后延迟启动的肖像和装备任务不能借用下一局的许可', async () => {
    const ctx = setup();
    await ctx.start();
    await replaceProgress(async () => {});
    await vi.advanceTimersByTimeAsync(6500);
    expect(ctx.runners.portrait).not.toHaveBeenCalled();
    expect(ctx.runners.equipImg).not.toHaveBeenCalled();
    const next = setup();
    await next.start();
    await vi.advanceTimersByTimeAsync(6500);
    expect(next.runners.portrait).toHaveBeenCalledOnce();
    expect(next.runners.equipImg).toHaveBeenCalledOnce();
  });

  it('最后一次关键更新落地并完成对账、快照之后才触发存档，后台任务不拦截', async () => {
    const ctx = setup();
    const gate = pending();
    ctx.runners.misc.mockReturnValue(gate.promise);
    ctx.runners.memory.mockReturnValue(pending().promise);
    const done = ctx.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.turns.snapshot().unfinished?.phase).toBe('settlement');
    expect(ctx.finish).not.toHaveBeenCalled();
    expect(ctx.complete).not.toHaveBeenCalled();
    gate.release();
    await done;
    expect(ctx.finish).toHaveBeenCalledOnce();
    expect(ctx.finish).toHaveBeenCalledBefore(ctx.captureSnapshot);
    expect(ctx.captureSnapshot).toHaveBeenCalledBefore(ctx.complete);
    expect(ctx.complete).toHaveBeenCalledExactlyOnceWith(6, 12);
    expect(ctx.turns.snapshot().unfinished).toBeUndefined();
  });

  it('多个阶段先后失败时等待其余请求，优先处理可以恢复的写入错误', async () => {
    useCosmos.getState().setSettings({ enabled: true });
    const ctx = setup(), gate = pending();
    const error = new StateTransactionError('世界总结', Error('写入失败'), []);
    ctx.runners.item.mockRejectedValue(Error('请求失败'));
    ctx.runners.misc.mockRejectedValue(error);
    ctx.runners.cosmos.mockReturnValue(gate.promise);
    const done = ctx.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.fail).not.toHaveBeenCalled();
    gate.release();
    await done;
    expect(ctx.fail).toHaveBeenCalledOnce();
    const [reason, recovery] = ctx.fail.mock.calls[0];
    expect(reason).toBe(error);
    expect(recovery).toMatchObject({ inputId: 11, replyId: 12, point: { id: 'new', before: 5 } });
    expect(recovery?.current()).toBe(true);
    ctx.point.mockReturnValue({ id: 'other', before: 5 });
    expect(recovery?.current()).toBe(false);
    expect(ctx.finish).not.toHaveBeenCalled();
    expect(ctx.complete).not.toHaveBeenCalled();
    expect(ctx.turns.snapshot().unfinished?.phase).toBe('settlement');
  });

  it.each(['prepare', 'finish'] as const)('%s 同步写入失败也走整轮恢复，且不触发快照或存档', async where => {
    const ctx = setup();
    const error = new StateTransactionError('数值校验', Error('异常'), []);
    ctx[where].mockImplementation(() => { throw error; });
    await ctx.start();
    expect(ctx.fail).toHaveBeenCalledWith(error, expect.objectContaining({ inputId: 11 }));
    expect(ctx.captureSnapshot).not.toHaveBeenCalled();
    expect(ctx.complete).not.toHaveBeenCalled();
    if (where === 'prepare') expect(ctx.runners.item).not.toHaveBeenCalled();
  });

  it.each(['停止后重启', '切换世界', '同回合重算', '替换提交记录'])('%s 之后不再执行旧任务的任何收尾操作', async action => {
    const ctx = setup(), gate = pending();
    ctx.runners.subprof.mockReturnValue(gate.promise);
    const done = ctx.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.runners.subprof).toHaveBeenCalledOnce();
    if (action === '切换世界') bumpEvoEpoch();
    else if (action === '同回合重算') ctx.currentBook.mockReturnValue(false);
    else if (action === '停止后重启') { ctx.turns.stopAll(); ctx.turns.resumePhases(); }
    else ctx.turns.beginTurn(6, 11);
    gate.release();
    await done;
    expect(ctx.finish).not.toHaveBeenCalled();
    expect(ctx.complete).not.toHaveBeenCalled();
    expect(ctx.fail).not.toHaveBeenCalled();
    expect(ctx.turns.snapshot().unfinished).toBeDefined();
  });

  it('联机发起后的中途断线不会使本轮获得单机自动读档资格', async () => {
    const ctx = setup();
    ctx.connected.mockReturnValueOnce(true);
    const error = new StateTransactionError('副职业', Error('异常'), []);
    ctx.runners.subprof.mockRejectedValue(error);
    await ctx.start();
    expect(ctx.fail).toHaveBeenCalledWith(error, undefined);
    expect(ctx.complete).not.toHaveBeenCalled();
  });
});
