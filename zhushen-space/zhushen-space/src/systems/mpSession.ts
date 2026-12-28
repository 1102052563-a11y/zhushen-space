import { useMp } from '../store/multiplayerStore';

export type RoomState = ReturnType<typeof useMp.getState>;

export function sameRoom(start: RoomState, live = useMp.getState()) {
  return start.connectionId === live.connectionId && start.status === live.status &&
    start.role === live.role && start.room?.roomId === live.room?.roomId &&
    start.room?.hostId === live.room?.hostId && start.mySeatId === live.mySeatId;
}

export function sameRoomTurn(start: RoomState, live = useMp.getState()) {
  return sameRoom(start, live) && (start.turn?.turnId ?? 0) === (live.turn?.turnId ?? 0);
}

export function missingPlayers(mp: RoomState) {
  return mp.seats.filter(s => s.playerId && s.playerId !== mp.room?.hostId && !mp.turn?.inputs?.[s.seatId]?.text?.trim());
}
