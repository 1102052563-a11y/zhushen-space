import { useLayoutEffect, useRef, useState } from 'react';
import { PLOT_ADVANCE_DIRECTIVE } from '../promptRules';
import { useComposer } from '../store/composerStore';
import { useMp } from '../store/multiplayerStore';
import { useSettings } from '../store/settingsStore';
import { AutoAdvance } from './autoAdvance';
import { onCancelBackground } from './backgroundTasks';
import type { TurnManager } from './turnManager';

export function selectedAdvanceText() {
  const settings = useSettings.getState();
  const text = settings.advancePresets?.[settings.advanceSelected ?? 0]?.text;
  return text?.trim() ? text : PLOT_ADVANCE_DIRECTIVE;
}

type Options = {
  turns: TurnManager;
  enabled: boolean;
  turn(): number;
  send(text: string, current: () => boolean): Promise<void>;
  reply(): number | undefined;
  waitForReply(id: number): Promise<void>;
  beforeChange(): Promise<boolean>;
  error(message: string): void;
};

export function useAutoAdvance(options: Options) {
  const [active, setActive] = useState(false);
  const [loop] = useState(() => new AutoAdvance(setActive));
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
    if (!options.enabled) loop.stop();
  }, [loop, options]);
  useLayoutEffect(() => {
    const off = onCancelBackground(loop.stop);
    const room = useMp.subscribe(s => { if (s.status === 'connected') loop.stop(); });
    const draft = useComposer.subscribe((s, prev) => { if (s.value !== prev.value) loop.stop(); });
    return () => { off(); room(); draft(); loop.stop(); };
  }, [loop]);

  function toggle() {
    const config = useSettings.getState().autoAdvance ?? { maxLoops: 3, delayMs: 1500 };
    loop.toggle(config, async current => {
      const { enabled, turns, turn, send, reply, waitForReply, beforeChange, error } = latest.current;
      if (useMp.getState().status === 'connected') {
        error('联机房间内不支持循环自动推进');
        return false;
      }
      if (!enabled || turns.busy || turns.isSettling() || turns.snapshot().unfinished) return false;
      const expected = turn() + 1;
      await send(selectedAdvanceText(), current);
      // 发送被拦、审核被取消或正文未发表，都不能算作成功的一拍。
      const id = reply();
      if (!current() || id == null || turn() !== expected) return false;
      // 关键演化可能较久。先等其真正结束，再等 React 发布末楼及当轮存档。
      if (!await turns.waitForSettlement(null) || !current() || turns.snapshot().unfinished) return false;
      await waitForReply(id);
      return current() && turn() === expected && await beforeChange();
    }, error => {
      console.warn('[自动推进] 已停止', error);
      latest.current.error('自动推进已停止，请检查本回合的正文和存档。');
    });
  }
  return { autoAdvActive: active, toggleAutoAdvance: toggle, stopAutoAdvance: loop.stop };
}
