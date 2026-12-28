import { isMvuMode } from '../store/variableMode';
import type { SetStateAction } from 'react';
import type { ChatMessage } from './chatMessage';
import type { EvolutionContext } from './evolutionRequest';
import {
  canRetryChange, runManualPhase, type FloorRange, type ManualBatches, type ManualPhase, type ManualRunners,
} from './manualEvolution';
import { lastRow } from './recentNarrative';
import { recordTurnNotice } from './turnChanges';
import type { TurnManager } from './turnManager';

interface ManualContext {
  turns: TurnManager;
  evolution: EvolutionContext;
  jobs: ManualBatches;
  runners: ManualRunners;
  rows(): ChatMessage[];
  narrative(): string;
  blocked(key: ManualPhase): boolean;
  online(): boolean;
  saveChanges?(): Promise<void>;
  setFailure(update: (prior: Record<string, boolean>) => Record<string, boolean>): void;
  setItemLog(text: SetStateAction<string>): void;
  error(text: string): void;
}

// 刷新后最近正文缓存为空，从当前对话补取。不能把未提交的模型草稿当作正式结算依据。
export function latestNarrative(cached: string, rows: ChatMessage[]) {
  return cached || lastRow(rows, row => row.role === 'assistant' && !row.narrativeDraft && !!row.content.trim())?.content || '';
}

export function createManualEvolution(ctx: ManualContext) {
  const { turns, evolution, jobs, runners } = ctx;

  function claim(key: ManualPhase) {
    if (isMvuMode()) {
      ctx.error('当前使用 MVU，请在最新回复下重 Roll 或补录。需要常规演化时可先切换变量模式。');
      return;
    }
    if (jobs.busy(key) || ctx.blocked(key) || turns.busy || turns.isSettling() || turns.snapshot().unfinished) return;
    const guard = evolution.evolutionTurn();
    if (!guard.current()) return;
    turns.resumePhases();
    const active = turns.phaseGuard();
    return { turn: guard.turn, current: () => active() && guard.current() };
  }

  function failed(key: ManualPhase, value: boolean) {
    ctx.setFailure(old => {
      if (!!old[key] === value) return old;
      const next = { ...old };
      if (value) next[key] = true;
      else delete next[key];
      return next;
    });
  }

  function reportError(key: ManualPhase, error: unknown) {
    failed(key, true);
    ctx.error(error instanceof Error ? error.message : '手动更新失败，请检查变更记录。');
  }

  // 手动重算发生在回合自动存档之后。只在实际提交后保存一次，沿用现有存档锁和开关。
  async function persistResult(applied: unknown, current: () => boolean) {
    if (applied === true && current() && !ctx.online() && !turns.busy && !turns.isSettling() &&
      !turns.snapshot().unfinished) await ctx.saveChanges?.();
  }

  async function single(key: ManualPhase, history: boolean) {
    const guard = claim(key);
    if (!guard) return;
    if (lastRow(ctx.rows(), row => row.role === 'assistant' && !row.narrativeDraft && !!row.content.trim())?.mvu) {
      ctx.error('最新回复已使用 MVU。要更新这一楼，请切回 MVU 后重 Roll，或用常规模式开始下一回合。');
      return;
    }
    const text = ctx.narrative();
    if (!text) {
      const warning = '⚠ 暂无正文内容，请先发送消息后再手动更新';
      if (history) ctx.error(warning);
      else {
        ctx.setItemLog(warning);
        setTimeout(() => ctx.setItemLog(old => old === warning ? '' : old), 4000);
      }
      return;
    }
    await jobs.single(key, async owns => {
      failed(key, false);
      try {
        const applied = await runManualPhase(runners, key, text);
        await persistResult(applied, () => owns() && guard.current());
      } catch (error) {
        if (!owns() || !guard.current()) return;
        reportError(key, error);
        if (history) recordTurnNotice({
          source: key, turn: guard.turn, status: 'rejected', eventId: 'retry:' + key, reason: '重算未完成',
        });
      }
    });
  }

  function recalculate(key: string) {
    if (!canRetryChange(key) || ctx.online() || jobs.busy()) return;
    return single(key, true);
  }

  async function runFloorBatches(key: ManualPhase, range: FloorRange, extra: string) {
    if (!range.times) return;
    const guard = claim(key);
    if (!guard) return;
    failed(key, false);
    try {
      const applied = await jobs.run(ctx.rows(), { key, range, extra, runners, current: guard.current });
      await persistResult(applied, guard.current);
    } catch (error) {
      if (guard.current()) reportError(key, error);
    }
  }

  return { triggerItemPhaseManually: () => single('item', false), recalculate, runFloorBatches };
}
