import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMisc } from '../store/miscStore';
import { useComposer } from '../store/composerStore';
import { UPDATE_HINT_ID } from '../version';
import { ensureBuiltins } from './builtinPresets';
import { startGame, type StartupContext } from './gameStartup';
import type { StartupStep } from './startupSteps';
import type { ImageQueue } from './inputImages';
import { executeStartupRecovery, startupCounters, type startupRecovery } from './startupRecovery';
import { readMvuReplayFromSlot, requestPersistentStorage, type InstallTurn } from './saveManager';
import { rerollPolicy } from './mvu/replayStore';
import { readRerollNotice, recoverRejectedReroll } from './mvu/rerollRecovery';
import type { readRecalculation } from './turnReplay';
import type { useActionSender } from './useActionSender';

type Context = Omit<StartupContext, 'ready' | 'send' | 'restore' | 'recalculate'> & {
  attachments: ImageQueue;
  installTurn: InstallTurn;
  showVersion(): void;
  sendMessage: ReturnType<typeof useActionSender>['sendMessage'];
  reprocessVars(data: ReturnType<typeof readRecalculation>, started: () => void): void;
};

export function useGameStartup(ctx: Context) {
  const [failure, setFailure] = useState<StartupStep | null>(null);
  const [ready, setReady] = useState(false);
  const retry = useRef<() => void>();
  const current = useRef(ctx);
  const recovery = useRef<Parameters<typeof executeStartupRecovery>[0]>();
  useLayoutEffect(() => { current.current = ctx; }, [ctx]);

  const install = useCallback<InstallTurn>(rows => {
    const { turn, lastId } = startupCounters(rows, useMisc.getState().turnCount);
    const session = current.current;
    session.turnCountRef.current = turn;
    session.msgId.current = lastId;
    session.installTurn(rows);
  }, []);

  useEffect(() => {
    let active = true;
    const initial = current.current;
    const actions: StartupContext = {
      ...initial,
      ready() {
        setReady(true);
        const recovered = readRerollNotice(initial.turnCountRef.current, initial.msgId.current);
        if (recovered) initial.error(recovered);
        try {
          const seen = localStorage.getItem('zs-seen-version');
          if (seen && seen !== UPDATE_HINT_ID) current.current.showVersion();
          localStorage.setItem('zs-seen-version', UPDATE_HINT_ID);
        } catch { /* 无本地存储时跳过版本提示 */ }
        void requestPersistentStorage();
      },
      restore(action) {
        const editor = useComposer.getState();
        if (editor.value.trim() && editor.value !== action.input) return false;
        editor.fill(action.input);
        initial.attachments.append(action.images ?? []);
        return true;
      },
      send: (action, submitted) => current.current.sendMessage(action.input, {
        replay: { ...(action.entry && { entry:action.entry }), images: action.images, decision: action.decision, submitted },
      }),
      async recalculate(data, started) {
        const valid = initial.turns.phaseGuard();
        const turn = initial.turnCountRef.current, last = initial.msgId.current;
        const ran = await initial.turns.run('recover', async () => {
          await ensureBuiltins();
          if (active && valid() && turn === initial.turnCountRef.current && last === initial.msgId.current) {
            try {
              if (data.mvu?.reroll?.checkpoint) {
                const raw = await readMvuReplayFromSlot(data.mvu.reroll.checkpoint);
                if (!active || !valid() || turn !== initial.turnCountRef.current || last !== initial.msgId.current) return;
                data.mvu.context = rerollPolicy(raw, data, turn + 1);
              }
              current.current.reprocessVars(data, started);
            } catch (error) {
              const reroll = data.mvu?.reroll;
              if (!reroll?.checkpoint || !active || !valid()) throw error;
              let restored: Parameters<InstallTurn>[0] | undefined;
              await recoverRejectedReroll(reroll, turn + 1, last + 2, error, () => initial.turns.restored('in-place'),
                rows => { install(rows); restored = rows; });
              if (!active || !restored) return;
              await initial.saves.refreshUndo(restored, () => !active);
              if (!active) return;
              current.current.restoreMvuReplay?.(restored);
              const notice = readRerollNotice(initial.turnCountRef.current, initial.msgId.current);
              if (notice) initial.error(notice);
            }
          }
        });
        if (!ran) throw Error('当前还有未完成的操作。');
      },
    };
    recovery.current = { ...actions, active: () => active };
    const runner = startGame(actions, setFailure);
    retry.current = runner.retry;
    return () => { active = false; runner.dispose(); retry.current = undefined; recovery.current = undefined; };
  }, [install]);
  const retryReading = useCallback(() => { retry.current?.(); }, []);
  const replay = {
    install,
    async run(action: ReturnType<typeof startupRecovery>, before: number) {
      if (recovery.current) await executeStartupRecovery(recovery.current, action, before);
    },
  };
  return { ready, failure, retryReading, replay };
}
