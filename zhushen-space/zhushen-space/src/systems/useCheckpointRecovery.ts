import { useEffect, useState } from 'react';
import type { NarrativeMeta } from './narrativeCheckpoint';

/** 同步保存票据供事件处理器核对身份，仅在票据更换时更新弹窗。 */
export function createCheckpointSession(show: (meta?: NarrativeMeta) => void) {
  const pendingTurn: { current?: NarrativeMeta } = {};
  function setPendingTurn(meta?: NarrativeMeta) {
    if (pendingTurn.current === meta) return;
    pendingTurn.current = meta;
    show(meta);
  }
  function dispose() {
    pendingTurn.current = undefined;
  }
  return { pendingTurn, setPendingTurn, dispose };
}

export function useCheckpointRecovery() {
  const [narrativePending, show] = useState<NarrativeMeta>();
  const [session] = useState(() => createCheckpointSession(show));
  useEffect(() => session.dispose, [session]);
  const [narrativePhase, setNarrativePhase] = useState('');
  const [canPauseNarrative, setCanPauseNarrative] = useState(false);

  function generationControls(meta?: NarrativeMeta) {
    return {
      pendingId: () => meta && session.pendingTurn.current === meta ? meta.id : undefined,
      clearPending: () => { if (meta && session.pendingTurn.current === meta) session.setPendingTurn(); },
      setCanPauseNarrative, setNarrativePhase,
    };
  }

  return {
    ...session, narrativePending, pending: narrativePending,
    controls: { narrativePhase, canPauseNarrative }, generationControls,
  };
}
