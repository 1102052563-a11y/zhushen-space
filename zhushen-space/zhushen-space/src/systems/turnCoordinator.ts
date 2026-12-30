import { useCombat } from '../store/combatStore';
import { checkCosmosTask } from './cosmosConsequences';
import { recordCosmosContacts } from './cosmosEvolution';
import { prepareAutomaticEvolution } from './automaticEvolution';
import type { EvolutionReport } from './evolutionSchedule';
import { applyCombatVitals } from './combatHelpers';
import { generateDispatchReport } from './dispatchReport';
import { commitLandReceipt } from './landEvolution';
import { settleTeamEvolution } from './groupEvolutionSettlement';
import { currentEvoEpoch, evoEpochStale } from './evoGuard';
import { finishEvolution, prepareEvolution, type NarrativeState } from './narrativeSettlement';
import {
  planPostNarrativePhases, runPostNarrativePipeline, type EvolutionRunners, type PostNarrativeInput,
} from './postNarrativePhases';
import { runStateTransaction, StateTransactionError } from './stateTransaction';
import { recordTurnNotice } from './turnChanges';
import type { TurnManager } from './turnManager';
import type { TurnRollback, TurnPoint } from './turnRecovery';

// 手动重算和读档会新建账本。只有同一本账触发的重复回调共用同一次收尾。
const settlements = new WeakMap<NarrativeState['book'], Promise<void>>();

interface TurnContext extends NarrativeState {
  turns: TurnManager;
  assistantMsgId?: number;
  runners: EvolutionRunners;
  reviewPlan?(current: () => boolean): Promise<void>;
  rows: TurnRollback['rows'];
  point(): TurnPoint | undefined;
  currentBook(): boolean;
  connected(): boolean;
  buildRecentNarrative: PostNarrativeInput['buildRecentNarrative'];
  hostExcludeRule(): string;
  refreshOwners(): void;
  captureSnapshot(report: EvolutionReport): void;
  complete(turn: number, messageId?: number): void;
  fail(error: unknown, rollback?: TurnRollback): Promise<void>;
}

/** 从正式正文到存档。只等待会改动游戏进度的任务，图片和记忆压缩仍可在后台运行。 */
export function coordinateTurn(ctx: TurnContext) {
  const existing = settlements.get(ctx.book);
  if (existing) return existing;
  if (!ctx.currentBook()) return Promise.resolve();
  // 准备阶段会同步写 store，订阅者可能在 startSettlement 返回前重入。
  // 必须先登记同一个 Promise，且仍在本调用栈内建立 TurnManager 的结算屏障。
  let start!: () => void;
  const pending = new Promise<void>((resolve, reject) => {
    start = () => {
      try { resolve(startSettlement(ctx)); }
      catch (error) { reject(error); }
    };
  });
  settlements.set(ctx.book, pending);
  start();
  return pending;
}

function teamSkipReason(book: TurnContext['book'], connected: boolean) {
  if (connected) return '联机时暂停 MVU 的独立冒险团演化';
  if (book.replayTeam || book.mvu?.reroll) return book.teamReply
    ? '已沿用原楼的冒险团指令，未再次请求'
    : '原楼没有已保存的冒险团指令，重算时不追加请求';
  return '未启用独立冒险团演化';
}

function cosmosSkipReason(book: TurnContext['book'], connected: boolean) {
  if (connected) return '联机时暂停 MVU 万族演化';
  if (book.replayTeam || book.mvu?.reroll) return '原文重算保留当前万族进度，未再次推演';
  if (book.mvu?.pending) return 'MVU 变量待核对，暂停本轮万族演化';
  return '缺少有效正文，跳过本轮万族演化';
}

function startSettlement(ctx: TurnContext) {
  const { turns, book, narrative, combat, assistantMsgId } = ctx;
  const turn = book.turn;
  turns.resumePhases();
  turns.beginCommit();
  const active = turns.phaseGuard();
  const epoch = currentEvoEpoch();
  const record = turns.snapshot().unfinished;
  const point = ctx.point();
  const connected = ctx.connected();
  const staleWorld = () => evoEpochStale(epoch);
  const current = () => active() && !staleWorld() && ctx.currentBook() && turns.snapshot().unfinished === record;
  const rollback: TurnRollback | undefined = !connected && point && record && assistantMsgId != null &&
    point.before + 1 === turn && record.turn === turn ? {
      point, inputId: record.inputId, replyId: assistantMsgId, rows: ctx.rows,
      current: () => current() && ctx.point() === point && !ctx.connected(),
    } : undefined;

  async function resolve() {
    const auto = prepareAutomaticEvolution(book, narrative, ctx.runners, current,
      !!combat || useCombat.getState().battle.active, connected, assistantMsgId, ctx.rows);
    const prepared = prepareEvolution(ctx, auto.presence);
    // 仅本楼正式正文能验收。重算沿用已提交棋盘，清算卡和待修复的变量都不构成委托凭据。
    if (auto.routing.cosmosEnabled && !book.mvu?.pending && !book.mvu?.reroll && !book.replayTeam && !(book.mvuMode && !book.mvu)) {
      checkCosmosTask(turn, narrative, !!book.mvu);
      recordCosmosContacts(turn, narrative, !!book.mvu);
    }
    // 派遣已按行动前进度重新结算。只补原楼的团队增量，避免重复派遣奖励或带回手动修改。
    if (book.mvu && book.replayTeam && book.teamReply && !connected) {
      settleTeamEvolution({ turn, current }, book.teamReply);
    }
    if (book.replayLand && book.landReceipt?.turn === turn && !connected && current()) {
      commitLandReceipt(book.landReceipt);
    }
    ctx.refreshOwners();
    const { phases, skipped, localOnly } = planPostNarrativePhases({
      turn, narrative, assistantMsgId, book, ...auto.routing,
      hostExcludeRule: ctx.hostExcludeRule(), buildRecentNarrative: ctx.buildRecentNarrative,
      onCombat: () => { if (combat) runStateTransaction('战斗数值校正', () => applyCombatVitals(combat)); },
    }, auto.runners);
    for (const key of skipped) {
      const reason = key === 'territory' && book.mvu
        ? book.replayLand || book.mvu.reroll ? book.landReceipt?.proposal ? '已沿用原楼提案，未重复请求' : '重算时不追加领地提案'
          : book.mvu.pending ? 'MVU 变量待核对，暂停规划' : connected ? '联机时暂停个人领地规划' : '未启用领地自动演化'
        : key === 'team' && book.mvu ? teamSkipReason(book, connected)
        : key === 'cosmos' && book.mvu ? cosmosSkipReason(book, connected)
        : localOnly ? '仅重算 MVU，跳过其他演化' : book.mvuMode && !book.mvu ? '世界清算由结算面板处理，常规演化已暂停' : book.mvu
        ? book.mvu.pending ? 'MVU 变量待核对，未自动补算' : 'MVU 随正文更新，无需补充演化'
        : '正文未标记变化，本轮也未发现相关线索，跳过额外请求';
      if (key === 'item' || key === 'npc' || key === 'pet' || key === 'player') {
        auto.controls.skip(key, reason);
        continue;
      }
      const label = { misc: '杂项', subprof: '副职业', faction: '势力', team: '冒险团', territory: '领地', cosmos: '万族' }[key];
      recordTurnNotice({ turn, source: key, status: 'skipped', eventId: 'schedule:' + turn + ':' + key,
        reason: label + ' · ' + reason });
    }
    const pipe = runPostNarrativePipeline(phases, {
      currentTurn: current, currentBook: ctx.currentBook, staleWorld: () => staleWorld() || !active(),
    });
    await Promise.all([pipe.snapshotReady, pipe.barrierReady]);
    if (!current()) return;
    if (pipe.barrierFailures.length) {
      console.warn('[结算] 未完成的阶段', pipe.barrierFailures);
      // 有多个异常时优先保留可以触发整轮恢复的写入错误。
      throw pipe.barrierErrors.find(e => e instanceof StateTransactionError) ?? new Error('关键结算异常');
    }
    finishEvolution(ctx, prepared);
    ctx.captureSnapshot(auto.report);
    if (localOnly) {
      // 仍登记原文，供下一次总结使用。派遣奖励已在 prepareEvolution 本地结算。
      await ctx.runners.settleStory?.(current, { localOnly });
      return;
    }
    // 只核对成功发布的新楼，与记忆整理并行。重算变量、待修复和世界清算不推进大纲。
    const review = !book.mvu?.pending && !book.replayTeam && !(book.mvuMode && !book.mvu)
      ? ctx.reviewPlan?.(current).catch(() => console.warn('[参谋] 大纲核对未完成，保留原计划')) : undefined;
    await Promise.all([ctx.runners.settleStory?.(current), review]);
    if (!current()) return;
    if (prepared.report) void generateDispatchReport(prepared.report).catch(e => console.warn('[派遣] 战报生成失败', e));
  }

  // 同步准备和最终对账也在这条 Promise 中。任何一处写入失败都走相同的恢复路径。
  return turns.settle([resolve], () => ctx.complete(turn, assistantMsgId), error => ctx.fail(error, rollback), current);
}
