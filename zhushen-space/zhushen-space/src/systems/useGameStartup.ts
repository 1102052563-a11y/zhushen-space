import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useComposer } from '../store/composerStore';
import { APP_VERSION } from '../version';
import { ensureBuiltins } from './builtinPresets';
import { startGame, type StartupContext } from './gameStartup';
import type { StartupStep } from './startupSteps';
import type { ImageQueue } from './inputImages';
import { readMvuReplayFromSlot, requestPersistentStorage } from './saveManager';
import { rerollPolicy } from './mvu/replayStore';
import { readRerollNotice, recoverRejectedReroll } from './mvu/rerollRecovery';
import type { readRecalculation } from './turnReplay';
import type { useActionSender } from './useActionSender';

type Context = Omit<StartupContext, 'ready' | 'send' | 'restore' | 'recalculate'> & {
  attachments: ImageQueue;
  showVersion(): void;
  sendMessage: ReturnType<typeof useActionSender>['sendMessage'];
  reprocessVars(data: ReturnType<typeof readRecalculation>, started: () => void): void;
};

export function useGameStartup(ctx: Context) {
  const [failure, setFailure] = useState<StartupStep | null>(null);
  const [ready, setReady] = useState(false);
  const retry = useRef<() => void>();
  const current = useRef(ctx);
  useLayoutEffect(() => { current.current = ctx; }, [ctx]);

  useEffect(() => {
    let active = true;
    const initial = current.current;
    const runner = startGame({
      ...initial,
      ready() {
        setReady(true);
        const recovered = readRerollNotice(initial.turnCountRef.current, initial.msgId.current);
        if (recovered) initial.error(recovered);
        try {
          const seen = localStorage.getItem('zs-seen-version');
          if (seen && seen !== APP_VERSION) current.current.showVersion();
          localStorage.setItem('zs-seen-version', APP_VERSION);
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
        replay: { images: action.images, decision: action.decision, submitted },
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
              await recoverRejectedReroll(reroll, turn + 1, last + 2, error, () => initial.turns.restored());
            }
          }
        });
        if (!ran) throw Error('当前还有未完成的操作。');
      },
    }, setFailure);
    retry.current = runner.retry;
    return () => { active = false; runner.dispose(); retry.current = undefined; };
  }, []);
  const retryReading = useCallback(() => { retry.current?.(); }, []);
  return { ready, failure, retryReading };
}
