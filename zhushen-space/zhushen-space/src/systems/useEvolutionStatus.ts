import { isMvuMode, useVariableMode } from '../store/variableMode';
import { useState, type SetStateAction } from 'react';
import { currentApiSignal } from './apiChat';
import { captureBackground } from './backgroundTasks';
import { currentEvoEpoch, evoEpochStale } from './evoGuard';
import type { EvolutionContext } from './evolutionRequest';
import { ManualBatches, manualPhases, type ManualPhase, type ManualProgress } from './manualEvolution';
import type { NarrativeState } from './narrativeState';

type Session = Pick<NarrativeState, 'generationEpoch' | 'turnCountRef'>;
type Phase = NonNullable<Parameters<EvolutionContext['evolutionTurn']>[1]>;
type Flags = Record<string, boolean>;
type Log = SetStateAction<string>;
type Status = { logs: Record<ManualPhase, string>; failures: Flags };

export function createEvolutionContext({ turnCountRef, generationEpoch }: Session): EvolutionContext {
  const latestRun = new Map<Phase, symbol>();
  const currentTurn = () => turnCountRef.current;
  return {
    currentTurn,
    evolutionTurn(turn = currentTurn(), phase) {
      const mode = useVariableMode.getState(), mvu = isMvuMode();
      const epoch = currentEvoEpoch(), generation = generationEpoch.current;
      const signal = currentApiSignal(), live = captureBackground(signal);
      const run = Symbol();
      if (phase) latestRun.set(phase, run);
      const latest = () => !phase || latestRun.get(phase) === run;
      const current = () => latest() && live() && mode === useVariableMode.getState() && mvu === isMvuMode() &&
        generation === generationEpoch.current &&
        turn === currentTurn() && !evoEpochStale(epoch);
      return { turn, current, latest, signal };
    },
  };
}

export function initialStatus(): Status {
  return { logs: Object.fromEntries(manualPhases.map(p => [p.key, ''])) as Status['logs'], failures: {} };
}

// 一次日志写入只影响来源阶段。重复的失败文字也可能来自新请求，清空提示不等于重算成功。
export function updatePhaseLog(state: Status, key: ManualPhase, update: Log): Status {
  const previous = state.logs[key];
  const text = typeof update === 'function' ? update(previous) : update;
  if (typeof update === 'function' && previous === text) return state;
  let failures = state.failures;
  if (text.startsWith('✓')) {
    if (failures[key]) { failures = { ...failures }; delete failures[key]; }
  } else if (/失败|API 未配置/.test(text) && !failures[key]) {
    failures = { ...failures, [key]: true };
  }
  return {
    logs: previous === text ? state.logs : { ...state.logs, [key]: text },
    failures,
  };
}

export function useEvolutionStatus(session: Session) {
  const [evolution] = useState(() => createEvolutionContext(session));
  const [status, setStatus] = useState(initialStatus);
  const [floorProg, setFloorProg] = useState<ManualProgress>({});
  const [floorJobs] = useState(() => new ManualBatches(setFloorProg));
  const [phaseBusy, setPhaseBusy] = useState<Flags>({});
  const [log] = useState(() => Object.fromEntries(manualPhases.map(({ key }) =>
    [key, (update: Log) => setStatus(state => updatePhaseLog(state, key, update))],
  )) as Record<ManualPhase, (update: Log) => void>);

  function setPhaseFail(update: SetStateAction<Flags>) {
    setStatus(state => {
      const failures = typeof update === 'function' ? update(state.failures) : update;
      return failures === state.failures ? state : { ...state, failures };
    });
  }

  function resetEvolution() {
    floorJobs.reset();
    setPhaseBusy({});
    setStatus(initialStatus());
  }

  return { evolution, logs: status.logs, log, phaseFail: status.failures, setPhaseFail, phaseBusy, setPhaseBusy,
    floorProg, floorJobs, resetEvolution };
}
