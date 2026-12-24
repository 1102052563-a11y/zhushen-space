import { isDesktop } from '../platform';
import { useMisc } from '../store/miscStore';
import { hydrateImages, initImageSync } from './imageSync';
import { preloadEventCores } from './ledger/preloadCores';
import { hydrateLibrary } from './libraryStartup';
import { narrativeCheckpoints, type NarrativeMeta } from './narrativeCheckpoint';
import { lastRow } from './recentNarrative';
import { claimStartupIntent, type StartupIntent } from './resumeFlag';
import { executeStartupRecovery, startupCounters, startupRecovery } from './startupRecovery';
import { hasInterruptedTurn, type TurnManager } from './turnManager';
import type { useConversation } from './useConversation';
import type { useTurnSaves } from './useTurnSaves';
import { restoreLegacyProgress } from './legacyProgress';
import { startSteps, type StartupStep } from './startupSteps';

type Open = ReturnType<typeof useConversation>['open'];
export interface StartupContext extends Omit<Parameters<typeof executeStartupRecovery>[0], 'active'> {
  turns: TurnManager;
  saves: Pick<ReturnType<typeof useTurnSaves>, 'refreshUndo' | 'restoreFailure'>;
  open: Open;
  msgId: { current: number };
  turnCountRef: { current: number };
  setNarrative(meta?: NarrativeMeta): void;
  recoveryPending(): boolean;
  notice(text: string): void;
  restoreMvuReplay?(rows: import('./chatMessage').ChatMessage[]): void;
  ready(): void;
}

export function startGame(ctx: StartupContext, failure: (step: StartupStep | null) => void) {
  let intent: StartupIntent | undefined;
  let interrupted = false;
  let conversation: Awaited<ReturnType<Open>> | undefined;
  return startSteps([
    { name: 'intent', async load(active) {
      intent = await claimStartupIntent(active);
    } },
    { name: 'ledger', load: preloadEventCores },
    { name: 'library', load: hydrateLibrary },
    { name: 'images', async load(active) {
      await hydrateImages();
      if (active()) return initImageSync();
    } },
    { name: 'checkpoints', async load(active) {
      if (!isDesktop()) return;
      const narrative = await narrativeCheckpoints.peek();
      if (!active()) return;
      ctx.setNarrative(narrative ?? undefined);
    } },
    { name: 'chat', async load() {
      const count = useMisc.getState().turnCount;
      const paging = interrupted || !(intent?.regen || intent?.revar);
      conversation = await ctx.open(paging, Number.isSafeInteger(count) && count > 0 && !hasInterruptedTurn());
    } },
    { name: 'restore', async load(active) {
      if (!conversation || !intent) throw Error('缺少对话恢复信息');
      const { messages, page } = conversation;
      const { turn, lastId } = startupCounters(messages, useMisc.getState().turnCount, page?.userCount);
      ctx.msgId.current = lastId;
      ctx.turnCountRef.current = turn;
      useMisc.getState().setTurnCount(turn);
      restoreLegacyProgress(ctx.notice);
      await ctx.saves.refreshUndo(messages, () => !active());
      if (!active()) return;
      const pendingSave = await ctx.saves.restoreFailure(messages, page, active);
      if (!active()) return;
      ctx.turns.restoreInterrupted(turn, lastRow(messages, row => row.role === 'user')?.id);
      const allowed = !interrupted && !pendingSave && !ctx.turns.snapshot().unfinished && !ctx.recoveryPending();
      const action = startupRecovery(intent, turn, allowed);
      if (action.kind === 'none' && !ctx.turns.snapshot().unfinished && !ctx.recoveryPending()) ctx.restoreMvuReplay?.(messages);
      if (intent.started) ctx.enter();
      // 切回分页后不让启动闭包常驻第一份完整历史。重放失败由回合界面接管，重试读取不能重放。
      conversation = undefined;
      intent = undefined;
      ctx.ready();
      await executeStartupRecovery({ ...ctx, active }, action, turn);
    } },
  ], step => {
    if (step) interrupted = true;
    failure(step);
  });
}
