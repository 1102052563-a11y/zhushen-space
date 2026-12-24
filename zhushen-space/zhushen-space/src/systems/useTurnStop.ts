import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { abortAllApiCalls } from './apiChat';
import { onCancelBackground } from './backgroundTasks';
import { abortAllImageGen } from './imageGen';
import type { NarrativePlanning } from './narrativePlanning';
import type { TurnManager } from './turnManager';
import type { useTurnReviews } from './useTurnReviews';

interface Session {
  turns: TurnManager;
  saves: { isSavingPoint(): boolean };
  planning: Pick<NarrativePlanning, 'clearDraft' | 'resolveReview'>;
  reviews: Pick<ReturnType<typeof useTurnReviews>, 'cancel'>;
  reviewLoading: boolean;
  stopAutoAdvance(): void;
  setGenError: Dispatch<SetStateAction<string>>;
  resetImagePhases(): void;
  resetChoicesPhase(): void;
  resetEvolution(): void;
  clearPhaseStatus(): void;
}

/** 停正文只取消当前请求。停止全部、切世界和替换进度都要释放后台任务与等待玩家决定的发送。 */
export function createTurnStop(current: () => Session) {
  let notice: ReturnType<typeof setTimeout> | undefined;
  function stopGeneration(reason?: 'narrative-pause') {
    const { turns, stopAutoAdvance } = current();
    stopAutoAdvance();
    turns.stop(reason);
  }

  function cancelReviews() {
    const { reviewLoading, reviews, planning } = current();
    if (reviewLoading) stopGeneration();
    reviews.cancel();
    planning.resolveReview(null);
  }

  function stopAllPhases() {
    const { saves, turns, setGenError } = current();
    if (saves.isSavingPoint() || turns.committingGeneration) return;
    turns.stopAll();
    const stopped = '已停止所有变量生成';
    clearTimeout(notice);
    setGenError(stopped);
    notice = setTimeout(() => setGenError(old => old === stopped ? '' : old), 3000);
  }

  function bind() {
    const release = onCancelBackground(() => {
      const s = current();
      if (s.reviewLoading) stopGeneration();
      s.reviews.cancel();
      s.planning.clearDraft();
      abortAllApiCalls();
      abortAllImageGen();
      s.resetImagePhases();
      s.resetChoicesPhase();
      s.resetEvolution();
      s.clearPhaseStatus();
    });
    return () => {
      release();
      clearTimeout(notice);
    };
  }

  return { stopGeneration, stopAllPhases, cancelReviews, bind };
}

export function useTurnStop(session: Session) {
  const latest = useRef(session);
  useLayoutEffect(() => { latest.current = session; }, [session]);
  const [controls] = useState(() => createTurnStop(() => latest.current));
  useLayoutEffect(() => controls.bind(), [controls]);
  return controls;
}
