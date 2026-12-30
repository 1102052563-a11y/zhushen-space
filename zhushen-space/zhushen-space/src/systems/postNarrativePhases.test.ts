import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  planPostNarrativePhases, runPostNarrativePipeline, type EvolutionRunners, type PostNarrativeInput,
} from './postNarrativePhases';
import type { ManagedPhase } from './turnPlan';
import { StateTransactionError } from './stateTransactionCore';

function book(...requested: ManagedPhase[]): PostNarrativeInput['book'] {
  return { plan: new Set(requested), needsReview: false, deferred: [] };
}

function setup(options: Partial<PostNarrativeInput> = {}) {
  const input = {
    turn: 6, narrative: '当前正文', assistantMsgId: 12, cosmosEnabled: true,
    smartEvolution: true, inCombat: false, connected: false, variables: [],
    hostExcludeRule: '（排除队友）', book: { needsReview: false, deferred: [] },
    ...options,
    buildRecentNarrative: vi.fn((text: string, n: number) => '最近' + n + '轮·' + text),
    onCombat: vi.fn<() => void>(),
  } satisfies PostNarrativeInput;
  const text = () => vi.fn<EvolutionRunners['npc']>();
  const simple = () => vi.fn<EvolutionRunners['memory']>();
  const run = {
    item: vi.fn<EvolutionRunners['item']>(async () => true),
    player: vi.fn<EvolutionRunners['player']>(async () => true),
    npc: text(), pet: text(), faction: text(), territory: vi.fn<EvolutionRunners['territory']>(), subprof: text(), team: text(), cosmos: text(),
    misc: text(),
    choices: vi.fn<EvolutionRunners['choices']>(), storyImg: vi.fn<EvolutionRunners['storyImg']>(),
    memory: simple(), inlineComm: simple(), portrait: simple(), equipImg: simple(),
  } satisfies EvolutionRunners;
  const guard = { currentTurn: vi.fn(() => true), currentBook: vi.fn(() => true), staleWorld: vi.fn(() => false) };
  const { phases, skipped } = planPostNarrativePhases(input, run);
  const enabled = phases.filter(p => p.enabled).map(p => p.key);
  return { phases, skipped, enabled, input, run, guard, start: () => runPostNarrativePipeline(phases, guard) };
}

function pending<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>(resolve => { release = resolve; });
  return { release, promise };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('正文后的演化调度', () => {
  it('MVU 只额外运行已开启的万族，沿用正文读取范围和间隔', async () => {
    const phaseSched = { cosmos: { every: 3, read: 2 } };
    const ctx = setup({ phaseSched, book: { ...book(), mvu: {} } });
    expect(ctx.enabled).toContain('cosmos');
    expect(ctx.phases.find(p => p.key === 'cosmos')?.barrier).toBe(true);
    expect(ctx.skipped).not.toContain('cosmos');
    expect(ctx.skipped).toEqual(expect.arrayContaining(['team', 'faction', 'npc', 'player', 'item']));
    await ctx.start().barrierReady;
    expect(ctx.run.cosmos).toHaveBeenCalledExactlyOnceWith('最近2轮·当前正文');
    const late = setup({ turn: 5, phaseSched, book: { ...book(), mvu: {} } });
    expect(late.enabled).not.toContain('cosmos');
    expect(late.skipped).not.toContain('cosmos');
  });

  it('MVU 中领地和万族各用自己的开关，沿用原楼时都不重复调用', async () => {
    for (const independentTerritory of [false, true]) {
      for (const cosmosEnabled of [false, true]) {
        for (const replayTeam of [false, true]) {
          const ctx = setup({ independentTerritory, cosmosEnabled, book: { ...book(), mvu: {}, replayTeam } });
          await ctx.start().barrierReady;
          expect(ctx.run.territory).toHaveBeenCalledTimes(independentTerritory && !replayTeam ? 1 : 0);
          expect(ctx.run.cosmos).toHaveBeenCalledTimes(cosmosEnabled && !replayTeam ? 1 : 0);
        }
      }
    }
  });

  it('开启 MVU 万族后仍跳过待核对、原楼重放、重 Roll、联机、清算与空正文', async () => {
    for (const options of [
      { book: { ...book(), mvu: { pending: '待核对' } } },
      { book: { ...book(), mvu: {}, replayTeam: true } },
      { book: { ...book(), mvu: { reroll: true } } },
      { book: { ...book(), mvu: {} }, connected: true },
      { book: { ...book(), mvuMode: true } },
      { book: { ...book(), mvu: {} }, narrative: ' ' },
    ]) {
      const ctx = setup(options);
      expect(ctx.enabled).not.toContain('cosmos');
      expect(ctx.skipped).toContain('cosmos');
      await ctx.start().barrierReady;
      expect(ctx.run.cosmos).not.toHaveBeenCalled();
    }
  });

  it('MVU 在战斗、关掉智能调度或变量待核对时也不会另发被接管的演化请求', async () => {
    for (const pending of [undefined, '更新截断']) {
      const { enabled, start, run } = setup({ smartEvolution: false, inCombat: true, cosmosEnabled: false,
        book: { ...book('player', 'item'), mvu: { pending } } });
      const covered = ['player', 'item', 'npc', 'pet', 'misc', 'subprof', 'faction', 'territory', 'team', 'cosmos'] as const;
      expect(enabled).toContain('memory');
      expect(enabled.filter(k => covered.some(key => key === k))).toEqual([]);
      await start().barrierReady;
      for (const key of covered) expect(run[key]).not.toHaveBeenCalled();
    }
    const linked = setup({ connected: true, book: { ...book(), mvu: {} } });
    expect(linked.enabled).not.toContain('player');
    const panel = setup({ book: { ...book(), mvuMode: true } });
    for (const phase of ['player', 'item', 'npc', 'faction', 'team', 'territory', 'cosmos']) {
      expect(panel.enabled).not.toContain(phase);
    }
    const { enabled } = setup({ connected: true, book: book() });
    expect(enabled).toEqual(expect.arrayContaining(['item', 'player', 'npc', 'pet', 'misc', 'subprof']));
  });

  it('默认包含全部阶段，快照、发送屏障和延迟任务各自等待对应的阶段', () => {
    const { phases, enabled } = setup();
    expect(enabled).toEqual([
      'item', 'player', 'npc', 'pet', 'faction', 'territory', 'subprof', 'team', 'cosmos',
      'memory', 'misc', 'choices', 'inlineComm', 'portrait', 'equipImg', 'storyImg',
    ]);
    const snapshot = ['item', 'player', 'npc', 'pet', 'faction'];
    expect(phases.filter(p => p.awaitForSnapshot).map(p => p.key)).toEqual(snapshot);
    expect(phases.filter(p => p.barrier).map(p => p.key)).toEqual([
      ...snapshot, 'territory', 'subprof', 'team', 'cosmos', 'misc',
    ]);
    expect(phases.filter(p => p.delayMs).map(p => p.key)).toEqual(['portrait', 'equipImg']);
  });

  it('普通频率先于智能判断，不到期不记为智能跳过', () => {
    const { enabled, skipped } = setup({
      book: book(), phaseSched: { item: { every: 4 }, npc: { every: 5 }, misc: { every: 3 } },
    });
    expect(skipped).toEqual(['player']);
    expect(enabled).not.toContain('item');
    expect(enabled).not.toContain('npc');
    expect(enabled).toContain('misc');
    expect(setup({ assistantMsgId: undefined }).enabled).not.toContain('storyImg');
  });

  it('智能演化跳过无变化阶段，保留被标记、跨轮读取、独立频率和待补建物品', () => {
    expect(setup({ book: book() }).skipped).toEqual(['item', 'player']);
    expect(setup({ book: book('item') }).skipped).toEqual(['player']);
    expect(setup({ book: book(), itemFrequency: 2, playerFrequency: 3, phaseSched: { player: { read: 3 } } }).skipped).toEqual([]);
    const deferred = book();
    deferred.deferred.push({ type: 'createItem', data: { name: '水壶' }, raw: '' });
    const { enabled, skipped } = setup({ book: deferred });
    expect(enabled).toEqual(expect.arrayContaining(['item']));
    expect(skipped).toEqual(['player']);
  });

  it('关闭智能演化、战斗、联机、同名变量或需复核时均保留普通调度', () => {
    for (const condition of [
      { smartEvolution: false }, { inCombat: true }, { connected: true },
      { variables: [{ key: 'evolve' }] }, { book: { ...book(), needsReview: true } },
    ]) {
      const { enabled, skipped } = setup({ book: book(), ...condition });
      expect(skipped).toEqual([]);
      expect(enabled).toEqual(expect.arrayContaining(['item', 'player']));
    }
  });

  it('只在实际执行时读取各自正文窗口，联机排除规则只附在物品、NPC 和宠物正文', async () => {
    const ctx = setup({ phaseSched: { item: { read: 3 }, player: { read: 4 }, misc: { read: 2 } } });
    expect(ctx.input.buildRecentNarrative).not.toHaveBeenCalled();
    await ctx.start().barrierReady;
    expect(ctx.run.item).toHaveBeenCalledWith('最近3轮·当前正文（排除队友）');
    expect(ctx.run.player).toHaveBeenCalledWith('最近4轮·当前正文');
    expect(ctx.run.misc).toHaveBeenCalledWith('最近2轮·当前正文');
    expect(ctx.run.npc).toHaveBeenCalledWith('最近1轮·当前正文（排除队友）');
    expect(ctx.run.pet).toHaveBeenCalledWith('最近1轮·当前正文（排除队友）');
    expect(ctx.run.faction).toHaveBeenCalledWith('最近1轮·当前正文');
    expect(ctx.run.choices).toHaveBeenCalledWith('当前正文', 12);
    expect(ctx.run.storyImg).toHaveBeenCalledWith('当前正文', 12);
  });
});

describe('关键阶段依赖与一致性屏障', () => {
  it('物品和主角并发启动，两者均结束后才执行本地战斗校正', async () => {
    const ctx = setup();
    const item = pending<boolean>();
    const player = pending<boolean>();
    ctx.run.item.mockReturnValue(item.promise);
    ctx.run.player.mockReturnValue(player.promise);
    const pipe = ctx.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.run.item).toHaveBeenCalledOnce();
    expect(ctx.run.player).toHaveBeenCalledOnce();
    player.release(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.input.onCombat).toHaveBeenCalledTimes(2);
    item.release(true);
    await pipe.snapshotReady;
    expect(ctx.input.onCombat).toHaveBeenCalledTimes(3);
  });

  it('智能调度只运行主角时也会校正战斗数值，两者都跳过时只保留 NPC 和宠物校正', async () => {
    const inactive = setup({ book: book() });
    await inactive.start().barrierReady;
    expect(inactive.input.onCombat).toHaveBeenCalledTimes(2);
    const player = setup({ book: book('player') });
    await player.start().barrierReady;
    expect(player.run.item).not.toHaveBeenCalled();
    expect(player.run.player).toHaveBeenCalledOnce();
    expect(player.input.onCombat).toHaveBeenCalledTimes(3);
  });

  it('快照先于世界时间完成，发送屏障等待世界时间，无需等待 6 秒后的生图', async () => {
    const ctx = setup();
    const misc = pending<void>();
    ctx.run.misc.mockReturnValue(misc.promise);
    const pipe = ctx.start();
    const released = vi.fn();
    void pipe.barrierReady.then(released);
    await pipe.snapshotReady;
    expect(released).not.toHaveBeenCalled();
    misc.release();
    await pipe.barrierReady;
    expect(released).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5999);
    expect(ctx.run.portrait).not.toHaveBeenCalled();
    expect(ctx.run.equipImg).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pipe.allDone;
    expect(ctx.run.portrait).toHaveBeenCalledOnce();
    expect(ctx.run.equipImg).toHaveBeenCalledOnce();
  });

  it('事务回滚后不追加战斗校正，等独立阶段结束并保留错误原因', async () => {
    const ctx = setup();
    const error = new StateTransactionError('主角演化', Error('写入失败'), []);
    ctx.run.player.mockRejectedValue(error);
    const pipe = ctx.start();
    await pipe.barrierReady;
    expect(pipe.barrierFailures).toEqual(['player']);
    expect(pipe.barrierErrors).toEqual([error]);
    expect(ctx.run.item).toHaveBeenCalledOnce();
    expect(ctx.run.misc).toHaveBeenCalledOnce();
    expect(ctx.input.onCombat).toHaveBeenCalledTimes(2);
  });

  it('关键阶段异常传给结算方，后台异常不占屏障，另一侧仍独立执行', async () => {
    const ctx = setup();
    ctx.run.item.mockRejectedValue(new Error('物品异常'));
    ctx.run.misc.mockRejectedValue(new Error('任务异常'));
    ctx.run.memory.mockRejectedValue(new Error('后台异常'));
    const pipe = ctx.start();
    await pipe.barrierReady;
    expect(pipe.barrierFailures).toEqual(['item', 'misc']);
    expect(ctx.run.player).toHaveBeenCalledOnce();
  });

  it.each(['run', 'onDone'] as const)('%s 写入失败后禁止直接和间接依赖继续写入，仍等待独立任务', async hook => {
    const ctx = setup();
    const error = new StateTransactionError('主角演化', Error('写入失败'), []);
    const last = pending<void>();
    const player = ctx.phases.find(p => p.key === 'player')!;
    const team = ctx.phases.find(p => p.key === 'team')!;
    const faction = ctx.phases.find(p => p.key === 'faction')!;
    const done = vi.fn();
    const factionDone = vi.fn();
    faction.deps = ['player', 'item'];
    faction.onDone = factionDone;
    team.deps = ['faction'];
    team.onDone = done;
    ctx.run.misc.mockReturnValue(last.promise);
    player[hook] = async () => { throw error; };
    const pipe = ctx.start();
    const settled = vi.fn();
    void pipe.barrierReady.then(settled);
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).not.toHaveBeenCalled();
    expect(ctx.run.misc).toHaveBeenCalledOnce();
    last.release();
    await pipe.barrierReady;
    expect(pipe.barrierFailures).toEqual(['player']);
    expect(pipe.barrierErrors).toEqual([error]);
    expect(ctx.run.faction).not.toHaveBeenCalled();
    expect(factionDone).not.toHaveBeenCalled();
    expect(ctx.run.team).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });

  it('启动时已过期的任务不能在后续检查恢复时执行成功回调', async () => {
    const ctx = setup();
    ctx.guard.currentTurn.mockReturnValueOnce(false);
    const npc = ctx.phases.find(p => p.key === 'npc')!;
    await runPostNarrativePipeline([npc], ctx.guard).barrierReady;
    expect(ctx.run.npc).not.toHaveBeenCalled();
    expect(ctx.input.onCombat).not.toHaveBeenCalled();
  });

  it('新回合或同轮重算会阻止旧关键阶段启动，切世界还会阻止延迟任务', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = setup();
    ctx.guard.currentTurn.mockReturnValue(false);
    const pipe = ctx.start();
    await pipe.barrierReady;
    expect(ctx.run.item).not.toHaveBeenCalled();
    expect(ctx.run.misc).not.toHaveBeenCalled();
    expect(ctx.input.onCombat).not.toHaveBeenCalled();
    expect(ctx.run.memory).toHaveBeenCalledOnce();
    ctx.guard.staleWorld.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(6000);
    await pipe.allDone;
    expect(ctx.run.portrait).not.toHaveBeenCalled();
    const replay = setup();
    replay.guard.currentBook.mockReturnValue(false);
    await replay.start().barrierReady;
    expect(replay.run.player).not.toHaveBeenCalled();
    expect(replay.run.npc).not.toHaveBeenCalled();
    expect(replay.input.onCombat).not.toHaveBeenCalled();
  });

  it.each(['subprof', 'cosmos'] as const)('%s 的迟到写入必须先完成，写入异常仍交给整轮恢复', async key => {
    const ctx = setup();
    const pendingWrite = pending<void>();
    const error = new StateTransactionError(key, Error('写入失败'), []);
    ctx.run[key].mockImplementation(async () => { await pendingWrite.promise; throw error; });
    const pipe = ctx.start();
    const committed = vi.fn();
    void pipe.barrierReady.then(committed);
    await pipe.snapshotReady;
    expect(committed).not.toHaveBeenCalled();
    pendingWrite.release();
    await pipe.barrierReady;
    expect(pipe.barrierFailures).toEqual([key]);
    expect(pipe.barrierErrors).toEqual([error]);
  });

  it('同一回合重算替换了进行中的结算时，旧回复不能覆盖战斗结果', async () => {
    const ctx = setup();
    const wait = pending<void>();
    ctx.run.npc.mockReturnValue(wait.promise);
    const pipe = ctx.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.run.npc).toHaveBeenCalledOnce();
    ctx.input.onCombat.mockClear();
    ctx.guard.currentBook.mockReturnValue(false);
    wait.release();
    await pipe.barrierReady;
    expect(ctx.input.onCombat).not.toHaveBeenCalled();
  });
});
