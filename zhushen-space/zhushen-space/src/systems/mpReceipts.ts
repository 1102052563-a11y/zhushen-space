import { legacyLock, legacyReceipt } from './mpLegacy';
import { useMp, type MpSubmission, type MpTurn } from '../store/multiplayerStore';
import { sameRoomTurn, type RoomState } from './mpSession';
import type { MpOutbound, PovFinalPayload } from './mpProtocol';

type Send = (message: MpOutbound) => boolean;
const state = useMp.getState;
const update = (submission: MpSubmission | null) => state()._set({ submission });
const serial = (): string => crypto.randomUUID();
const turnNumber = (turn?: MpTurn | null) => turn?.turnId ?? 0;
const WAIT = 12000;

// 连接可能在服务器写入后、回执送达前断开。重连先核对同一座位的行动，不自动跨轮重发。
export interface RoomLock {
  requestId: string;
  release(): void;
  publish(payload: object, finals?: PovFinalPayload[]): Promise<boolean>;
}

export function createReceipts(send: Send) {
  let input: { id: string; seat: string; ticket: MpSubmission; confirmed(): void } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function clearInput() {
    clearTimeout(timer);
    input = undefined;
  }
  function failed(id: string, reason: string) {
    if (input?.id !== id) return;
    clearTimeout(timer);
    update({ ...input.ticket, status: 'failed', error: reason });
    state()._set({ error: reason });
  }
  function transmit(snapshot: unknown) {
    if (!input) return false;
    const { id, ticket, seat } = input;
    const mp = state();
    const turn = turnNumber(mp.turn);
    if (mp.mySeatId !== seat || mp.status !== 'connected' || mp.role !== 'player' ||
      (mp.turn && mp.turn.phase !== 'collecting') || (turn !== ticket.turnId && !(ticket.turnId === 0 && turn === 1))) {
      failed(id, '此行动不属于当前可提交的回合。原稿已保留。');
      return false;
    }
    clearTimeout(timer);
    // 房主和来宾可能同时开启第一回合。重试按房间当前轮号发送，行动编号不变。
    if (ticket.turnId === 0 && turn === 1) input.ticket = { ...ticket, turnId: turn };
    update(input.ticket);
    state()._set({ error: null });
    timer = setTimeout(() => failed(id, '未收到房间回执，请在联机面板核对后重试。'), WAIT);
    if (send({ type: 'submit_input', text: ticket.text, actionId: id, turnId: turn, snapshot })) return true;
    failed(id, '行动未发送，原稿已保留。');
    return false;
  }
  function submitInput(text: string, snapshot?: unknown, confirmed = () => {}) {
    const mp = state();
    if (!mp.mySeatId || mp.role !== 'player' || mp.status !== 'connected' || mp.submission?.status === 'sending') return false;
    if (input && input.ticket.text === text) {
      input.confirmed = confirmed;
      return transmit(snapshot);
    }
    const id = serial();
    input = { id, seat: mp.mySeatId, confirmed,
      ticket: { text, actionId: id, turnId: turnNumber(mp.turn), status: 'sending' } };
    return transmit(snapshot);
  }
  function reconcile(reconnected = false) {
    const mp = state();
    if (mp.role !== 'player' || !mp.mySeatId) { clearInput(); update(null); return; }
    const posted = mp.turn?.inputs[mp.mySeatId];
    const turnId = turnNumber(mp.turn);
    if (input) {
      const { id, ticket, seat, confirmed } = input;
      if (seat !== mp.mySeatId || (turnId !== ticket.turnId && !(turnId === 1 && ticket.turnId === 0))) {
        clearInput();
      } else if (posted?.actionId === id || legacyReceipt(mp, posted, ticket)) {
        clearInput();
        state()._set({ error: null, submission: { ...ticket, turnId, status: 'confirmed' } });
        confirmed();
        return;
      } else {
        if (reconnected) failed(id, '已恢复连接，房间未确认这份行动。请核对后重试。');
        return;
      }
    }
    update(posted?.actionId ? { text: posted.text, actionId: posted.actionId, turnId, status: 'confirmed' } : null);
  }

  // 房主每次只允许一个生成请求。锁和发布共用同一编号，接到匹配的回执才推进。
  type Pending = { requestId: string; phase: 'lock'|'publish'; finish(ok: boolean): void; waitForReconnect(): void };
  let waiting: Pending | undefined;
  function confirm(requestId: string | undefined, phase: Pending['phase']) {
    if (requestId && waiting?.requestId === requestId && waiting.phase === phase) waiting.finish(true);
  }
  function request(message: Extract<MpOutbound, { type:'lock_turn'|'publish_world_snapshot' }>) {
    if (waiting) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
      let timeout = setTimeout(() => {
        // 连接还在但授锁回执迟到，按原编号主动释放，避免遗留无人持有的锁。
        if (message.type === 'lock_turn' && state().turn?.requestId !== message.requestId)
          send({ type:'unlock_turn', requestId:message.requestId, turnId:message.turnId });
        finish(false);
      }, WAIT);
      let recovering = false;
      function waitForReconnect() {
        if (recovering) return;
        recovering = true;
        clearTimeout(timeout);
        timeout = setTimeout(() => finish(false), 90000);
      }
      function finish(ok: boolean) {
        clearTimeout(timeout);
        if (waiting?.finish === finish) waiting = undefined;
        resolve(ok);
      }
      waiting = { requestId: message.requestId, phase: message.type === 'lock_turn' ? 'lock' : 'publish', finish, waitForReconnect };
      if (!send(message)) finish(false);
    });
  }
  async function lockTurn(start: RoomState): Promise<RoomLock | undefined> {
    if (waiting || !sameRoomTurn(start) || start.role !== 'host' || start.status !== 'connected') return;
    if (start.room?.protocolVersion === 1) return legacyLock(start, send);
    const turnId = turnNumber(start.turn);
    const requestId = serial();
    let released = false;
    function release() {
      if (released) return;
      released = true;
      if (sameRoomTurn(start) && state().turn?.requestId === requestId) send({ type: 'unlock_turn', turnId, requestId });
    }
    const locked = await request({ type: 'lock_turn', turnId, revision: start.turn?.revision ?? 0, requestId });
    if (!locked || !sameRoomTurn(start)) { release(); return; }
    let publishing = false;
    return {
      release, requestId,
      async publish(payload: object, finals?: PovFinalPayload[]) {
        if (released || publishing || !sameRoomTurn(start) || state().turn?.requestId !== requestId) return false;
        publishing = true;
        const ok = await request({ type: 'publish_world_snapshot', requestId, startNext: true,
          payload: { ...payload, turnId }, finals });
        if (ok) released = true;
        else release();
        return ok;
      },
    };
  }
  return {
    submitInput, resendInput: transmit, reconcile, confirm, lockTurn,
    rejoined(lastRequestId?: string) {
      if (waiting?.phase === 'publish') waiting.finish(waiting.requestId === lastRequestId);
      reconcile(true);
    },
    error(reason: string, actionId?: string, requestId?: string) {
      if (actionId) failed(actionId, reason);
      if (requestId && waiting?.requestId === requestId) waiting.finish(false);
    },
    disconnected() {
      if (waiting?.phase === 'lock') waiting.finish(false);
      else waiting?.waitForReconnect();
      if (input) failed(input.id, '连接中断，正在核对本轮行动。');
    },
    reset() { clearInput(); waiting?.finish(false); },
  };
}
