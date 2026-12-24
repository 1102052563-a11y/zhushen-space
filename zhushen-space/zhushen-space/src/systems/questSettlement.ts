import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useLedger } from './ledger/ledgerStore';
import { applyMiscCommands } from './miscParser';
import { runStateTransaction } from './stateTransaction';
import { onStateCommit } from './stateTransactionCore';
import { captureTurnValues, recordTurnChanges } from './turnChanges';
import { pendingDerivations } from './worldEvent';
import { isHomeWorld, sameWorld } from './worldScope';

interface PhaseGuard { turn: number; current(): boolean }

// 这里只读。等待杂项回复时，世界、事件列表乃至同回合的重算请求都可能变化。
export function prepareQuestEvolution(guard: PhaseGuard, previous: { current: string }) {
  const { worldName, worldEvents, lastWorldSettleAt, tasks, frozenTasks, archivedTasks } = useMisc.getState();
  const enteredNewWorld = !!worldName && !isHomeWorld(worldName) && isHomeWorld(previous.current);
  const playerTier = usePlayer.getState().profile.tier || '';
  const derivations = pendingDerivations(worldEvents ?? []).filter(e => !e.worldName || sameWorld(e.worldName, worldName));
  const current = () => {
    const now = useMisc.getState();
    return guard.current() && now.tasks === tasks && now.archivedTasks === archivedTasks && now.frozenTasks === frozenTasks &&
      now.lastWorldSettleAt === lastWorldSettleAt &&
      (now.worldName === worldName || sameWorld(now.worldName, worldName));
  };
  return { turn: guard.turn, current, previous, worldName, enteredNewWorld, playerTier, derivations };
}

export function settleQuestEvolution(request: ReturnType<typeof prepareQuestEvolution>, checked: string, narrative: string) {
  if (!request.current()) return;
  return runStateTransaction('杂项 · 任务', () => {
    const { turn, playerTier, worldName } = request;
    const M = useMisc.getState();
    // setTime 在进世界时已有边界。只给缺少边界的旧档补记，避免把等待期间完成的任务划到上一世界。
    if (request.enteredNewWorld && !M.lastWorldSettleAt) M.markWorldSettled();
    if (!isHomeWorld(worldName) && !M.worldTier && playerTier) M.setWorldTier(playerTier);

    const before = captureTurnValues();
    // 仅消费本轮提到、仍属原世界且实际生成支线的事件。杂项刚结算的事件留给下轮。
    const derivations = new Set(request.derivations.filter(event => {
      const current = M.worldEvents.find(e => e.id === event.id);
      return current?.outcome === 'derived' && !current.derivedAt &&
        current.settledAt === event.settledAt && current.worldName === event.worldName;
    }).map(e => e.id));
    const consumed = new Set<string>();
    const applied = applyMiscCommands(checked, { domain: 'tasks', narrative, derivations, consumed });
    for (const id of consumed) M.markEventDerived(id);
    recordTurnChanges(before, { source: 'quest', turn, eventId: 'quest:' + turn, reason: '杂项中的任务更新与推进校验' });
    if (applied > 0) useLedger.getState().append({
      turn, source: 'quest-phase', entity: 'misc', op: 'apply', ref: '任务', outcome: 'applied', detail: `${applied} 项`,
    });
    // ref 不属于可回滚 store，外层事务也确认成功后才推进基线。
    onStateCommit(() => { if (worldName) request.previous.current = worldName; });
    return applied;
  });
}
