import { runPhasePipeline, type Phase } from './phasePipeline';
import { captureBackground } from './backgroundTasks';
import { StateTransactionError } from './stateTransactionCore';
import { evolutionDue, type EvolutionContext } from './evolutionSchedule';
import { allowSkip, type ManagedPhase } from './turnPlan';
import type { TurnSettlement } from './turnSettlement';

type TextPhase = 'npc' | 'pet' | 'faction' | 'territory' | 'subprof' | 'team' | 'cosmos'
  | 'misc';
type ReadPhase = TextPhase | 'item' | 'player';
type Result = void | Promise<void>;

export type EvolutionRunners = Record<Exclude<TextPhase, 'npc' | 'pet' | 'faction' | 'territory' | 'team' | 'cosmos'>, (text: string) => Result>
  & Record<'npc' | 'pet', (text: string, force?: boolean, ctx?: EvolutionContext) => Result>
  & { territory: (text: string, force?: boolean, automatic?: boolean) => Result }
  & Record<'faction' | 'team' | 'cosmos', (text: string, force?: boolean) => Result>
  & Record<'memory' | 'inlineComm' | 'portrait' | 'equipImg', () => Result>
  & {
    settleStory?: (current: () => boolean, options?: { localOnly: boolean }) => Promise<void>;
    item: (text: string, ctx?: EvolutionContext) => Promise<boolean | undefined>;
    player: (text: string, force?: boolean, ctx?: EvolutionContext) => Promise<boolean>;
    choices: (text: string, messageId?: number) => Result;
    storyImg: (text: string, messageId: number, raw?: string) => Result;
  };

type EvolutionPhase = Omit<Phase, 'key' | 'deps'> & {
  key: keyof EvolutionRunners;
  deps?: (keyof EvolutionRunners)[];
};

export interface PostNarrativeInput {
  turn: number;
  narrative: string;
  assistantMsgId?: number;
  phaseSched?: Partial<Record<ReadPhase, { every?: number; read?: number }>>;
  itemFrequency?: number;
  playerFrequency?: number;
  smartEvolution: boolean;
  inCombat: boolean;
  connected: boolean;
  independentTeam?: boolean;
  cosmosEnabled?: boolean;
  independentTerritory?: boolean;
  variables: readonly { key: string }[];
  book: Pick<TurnSettlement, 'plan' | 'needsReview' | 'deferred' | 'mvu' | 'replayTeam'> & { mvuMode?: boolean };
  hostExcludeRule: string;
  buildRecentNarrative: (latest: string, read: number) => string;
  onCombat: () => void;
}

/** 每回合创建一次。只安排阶段，正文窗口和处理器都等到实际启动时再读取。 */
export function planPostNarrativePhases(input: PostNarrativeInput, run: EvolutionRunners) {
  const { turn, assistantMsgId, narrative, book, onCombat } = input;
  const sched = input.phaseSched ?? {};
  const due = (key: ReadPhase, frequency?: number) =>
    (key !== 'cosmos' || input.cosmosEnabled === true) && evolutionDue(turn, sched[key], frequency);
  const recent = (key: ReadPhase) => {
    const text = input.buildRecentNarrative(narrative, sched[key]?.read ?? 1);
    return key === 'item' || key === 'npc' || key === 'pet' ? text + input.hostExcludeRule : text;
  };

  // 跨轮读取时不能只凭本轮的 evolve 信号略过整段。
  const smart = input.smartEvolution && !input.inCombat && !input.connected &&
    !input.variables.some(variable => variable.key === 'evolve') && !book.needsReview;
  const plan = smart ? book.plan : undefined;
  const mvu = !!book.mvu || !!book.mvuMode;
  // 两项均在 MVU 变量表之外。replayTeam 也标记沿用原文的整楼重算，不能借此再推演一次。
  const freshMvu = !!book.mvu && !book.mvu.reroll && !book.replayTeam && !input.connected;
  const extraMvu = (key: TextPhase) => freshMvu && (
    (key === 'team' && !!input.independentTeam) ||
    (key === 'cosmos' && !book.mvu?.pending && !!narrative.trim())
  );
  // 领地只接收正式剧情，等待相关档案写入后再读取。清算、重放、变量待核对和联机均不另发请求。
  const allowLand = !input.connected && (mvu
    ? !!input.independentTerritory && freshMvu && !book.mvu?.pending
    : input.independentTerritory !== false);
  const skipped: ReadPhase[] = [];
  const requested = (key: ManagedPhase, frequency = 1) => {
    if (!due(key, frequency)) return false;
    if (mvu) {
      skipped.push(key);
      return false;
    }
    if (!allowSkip(key, plan, sched[key], frequency) || (key === 'item' && book.deferred.length)) return true;
    skipped.push(key);
    return false;
  };
  const item = requested('item', input.itemFrequency);
  const player = requested('player', input.playerFrequency);
  if (mvu) {
    if (due('npc')) skipped.push('npc');
    if (due('pet')) skipped.push('pet');
    if (due('misc')) skipped.push('misc');
    if (due('subprof')) skipped.push('subprof');
    for (const key of ['faction', 'territory', 'team', 'cosmos'] as const) {
      if (due(key) && !(key === 'territory' ? allowLand : extraMvu(key))) skipped.push(key);
    }
  }

  // 两项并行更新完成后再统一校正战斗数值，避免较慢的回复覆盖已校正的结果。
  let pending = Number(item) + Number(player);
  const afterVitals = () => { if (--pending === 0) onCombat(); };
  const snapshot = { awaitForSnapshot: true, barrier: true };
  const textPhase = (key: TextPhase, flags: Pick<Phase, 'barrier' | 'awaitForSnapshot' | 'onDone'> = {}): EvolutionPhase => ({
    key, ...flags,
    enabled: (!mvu || extraMvu(key)) && due(key),
    run: () => run[key](recent(key)),
  });
  const phases: EvolutionPhase[] = [
    { key: 'item', enabled: item, ...snapshot, onDone: afterVitals, run: async () => { await run.item(recent('item')); } },
    { key: 'player', enabled: player, ...snapshot, onDone: afterVitals, run: async () => { await run.player(recent('player')); } },
    textPhase('npc', { ...snapshot, onDone: onCombat }),
    textPhase('pet', { ...snapshot, onDone: onCombat }),
    textPhase('faction', snapshot),
    { key: 'territory', enabled: allowLand && due('territory'), barrier: true,
      deps: ['item', 'player', 'npc', 'subprof'], run: () => run.territory(narrative) },
    textPhase('subprof', { barrier: true }),
    textPhase('team', { barrier: true }), textPhase('cosmos', { barrier: true }),
    { key: 'memory', enabled: true, run: run.memory },
    // 世界时间和任务直接供下轮提示词使用。它们不写洞察快照，但发送前必须完成。
    textPhase('misc', { barrier: true }),
    { key: 'choices', enabled: true, run: () => run.choices(narrative, assistantMsgId) },
    { key: 'inlineComm', enabled: true, run: run.inlineComm },
    { key: 'portrait', enabled: true, delayMs: 6000, run: run.portrait },
    { key: 'equipImg', enabled: true, delayMs: 6000, run: run.equipImg },
    { key: 'storyImg', enabled: assistantMsgId != null,
      run: () => { if (assistantMsgId != null) return run.storyImg(narrative, assistantMsgId); } },
  ];
  // 单独重算 MVU 已取得新补丁。不给调度器任何任务，避免延迟配图等稍后再发出请求。
  const localOnly = mvu && book.mvu?.reroll === true;
  return { phases: localOnly ? [] : phases, skipped, localOnly };
}

/** 关键写入不可跨回合或跨重算。后台任务可延续到下轮，但任何任务都不能跨世界启动。 */
export function runPostNarrativePipeline(phases: EvolutionPhase[], guard: {
  currentTurn: () => boolean;
  currentBook: () => boolean;
  staleWorld: () => boolean;
}) {
  // 事务失败会沿依赖链阻断写入。屏障只报告源头异常，独立阶段仍须全部完成。
  const blocked = new Set<keyof EvolutionRunners>();
  // 肖像、装备会延迟数秒才真正调用，必须在安排定时器之前取得本局的状态。
  const active = captureBackground();
  return runPhasePipeline(phases.map(({ onDone, ...phase }) => ({
    ...phase,
    run: async () => {
      if (!phase.barrier && !phase.awaitForSnapshot && !active()) return;
      if (phase.deps?.some(key => blocked.has(key))) {
        blocked.add(phase.key);
        return;
      }
      if ((phase.barrier || phase.awaitForSnapshot) && (!guard.currentTurn() || !guard.currentBook())) return;
      if (guard.staleWorld()) {
        console.warn('[演化守卫] 阶段「' + phase.key + '」属于上个世界，跳过');
        return;
      }
      try {
        await phase.run();
        // 战斗校正本身也可能写盘失败。仅对真正执行完且仍属于当前进度的阶段运行。
        if (onDone && guard.currentTurn() && guard.currentBook() && !guard.staleWorld()) await onDone();
      } catch (error) {
        if (error instanceof StateTransactionError) blocked.add(phase.key);
        throw error;
      }
    },
  })));
}
