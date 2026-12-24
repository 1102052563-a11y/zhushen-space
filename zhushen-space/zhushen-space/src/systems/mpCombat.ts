import { useCombat, type CombatActionKind } from '../store/combatStore';
import { useMp } from '../store/multiplayerStore';
import { takeCombatItem } from './combatUndo';
import { mpClient } from './mpClient';
import { runStateTransaction } from './stateTransaction';
import { stageStateWrite } from './stateTransactionCore';
import { sameRoom, type RoomState } from './mpSession';

function combatStep(seatId?: string | null) {
  const { battle } = useCombat.getState();
  if (!seatId || !battle.active || battle.stage !== 'awaiting_player' || battle.order[battle.turn] !== 'MP_' + seatId) return;
  return [battle.battleId, battle.round, battle.turn, seatId].join(':');
}

export function acceptsGuestAction(seat: string | undefined, step: string | undefined) {
  const room = useMp.getState();
  const active = combatStep(seat);
  // 老客户端没有 step 字段，仍核对服务器广播的座位。
  return room.status === 'connected' && room.role === 'host' && !!active && (step == null || step === active);
}

export function createGuestCombat(error: (text: string) => void) {
  let sent: { room: RoomState; step: string } | undefined;
  return (kind: CombatActionKind, targetIds: string[], skillId?: string, itemId?: string) => {
    const room = useMp.getState();
    const step = combatStep(room.mySeatId);
    if (room.status !== 'connected' || room.role !== 'player' || !step) return;
    if (sent?.step === step && sameRoom(sent.room)) return;
    try {
      runStateTransaction('联机出手', () => {
        if (kind === 'item') {
          if (!itemId) throw Error('请重新选择道具。');
          takeCombatItem('B1', itemId, 1);
        }
        // 扣除和本地持久化排程成功后才发包。连接不能发包时，同步撤销已扣道具。
        stageStateWrite('mp-action', () => {
          if (!sameRoom(room) || step !== combatStep(room.mySeatId)
            || !mpClient.submitCombatAction({ kind, targetIds, skillId, itemId, step })) {
            throw Error('未能提交到房间，请检查连接后重试。');
          }
        });
      });
      sent = { room, step };
    } catch (e) { error(e instanceof Error ? e.message : '联机出手失败。'); }
  };
}
