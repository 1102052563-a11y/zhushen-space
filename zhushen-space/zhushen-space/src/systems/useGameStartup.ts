import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useComposer } from '../store/composerStore';
import { APP_VERSION } from '../version';
import { ensureBuiltins } from './builtinPresets';
import { startGame, type StartupContext } from './gameStartup';
import type { StartupStep } from './startupSteps';
import type { ImageQueue } from './inputImages';
import { requestPersistentStorage } from './saveManager';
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
        replay: { images: action.images, submitted },
      }),
      async recalculate(data, started) {
        const valid = initial.turns.phaseGuard();
        const turn = initial.turnCountRef.current, last = initial.msgId.current;
        const ran = await initial.turns.run('recover', async () => {
          await ensureBuiltins();
          if (active && valid() && turn === initial.turnCountRef.current && last === initial.msgId.current) {
            current.current.reprocessVars(data, started);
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
