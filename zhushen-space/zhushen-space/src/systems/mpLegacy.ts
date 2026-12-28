import { useMp } from '../store/multiplayerStore';
import type { MpOutbound } from './mpProtocol';
import type { RoomLock } from './mpReceipts';
import { sameRoomTurn, type RoomState } from './mpSession';

// v1 仅回显座位、文本和时间。座位与轮次由 mpReceipts 先核对，禁止降级匹配新版行动号。
export function legacyReceipt(st: RoomState, posted: { text: string; actionId?: string } | undefined,
  ticket: { text: string }): boolean {
  return st.room?.protocolVersion === 1 && !st.room.privatePov &&
    !!posted && posted.actionId === undefined && ticket.text.length <= 4000 && posted.text === ticket.text;
}

function eligible(st: RoomState) {
  return st.status === 'connected' && st.role === 'host' && st.room?.protocolVersion === 1 &&
    !st.room.privatePov && (!st.turn || st.turn.phase === 'collecting');
}

// 旧服没有生成锁和定向投递。此句柄只保证本次生成最多发送一次，绝不发送 v2 锁指令。
export async function legacyLock(start: RoomState, send: (msg: MpOutbound) => boolean): Promise<RoomLock | undefined> {
  if (!eligible(start)) return;
  const current = () => {
    const live = useMp.getState();
    return sameRoomTurn(start, live) && eligible(live);
  };
  if (!current()) return;
  const turnId = start.turn?.turnId ?? 0;
  const requestId = crypto.randomUUID();
  let released = false;
  let publishing = false;
  let abort: (() => void) | undefined;
  function release() {
    released = true;
    abort?.();
  }
  function transmit(msg: MpOutbound) {
    if (released || !current()) return false;
    try { return send(msg); } catch { return false; }
  }

  return {
    requestId, release,
    async publish(payload, finals) {
      if (released || publishing || !current()) return false;
      publishing = true;
      try {
        for (const final of finals ?? []) {
          if (!transmit({ type: 'relay', event: 'pov_final', payload: final })) return false;
        }
        // v1 忽略外层 requestId，却会原样广播 payload。只有在原连接收到对应回显才算已发布。
        return await new Promise<boolean>(resolve => {
          function finish(ok: boolean) {
            abort = undefined;
            clearTimeout(timer);
            unsubscribe();
            resolve(ok);
          }
          const timer = setTimeout(() => finish(false), 12_000);
          const unsubscribe = useMp.subscribe(st => {
            if (!current()) return finish(false);
            if (st.worldSnapshot?.legacyPublishId !== requestId || st.worldSnapshot.turnId !== turnId) return;
            finish(true);
            // 世界已经广播，开轮失败不应引导房主重复发布正文。
            if (!transmit({ type: 'start_turn' }) && current())
              st._set({ error: '正文已广播，请在联机面板手动开启下一回合。' });
          });
          abort = () => finish(false);
          if (!transmit({ type: 'publish_world_snapshot', requestId, startNext: false,
            payload: { ...payload, turnId, legacyPublishId: requestId } })) finish(false);
        });
      } finally {
        release();
      }
    },
  };
}
