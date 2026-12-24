import { useMp } from '../store/multiplayerStore';
import { mpBase, mpWsBase, myPlayerId } from './mpConfig';
import { restoreWorldBackup } from './mpSnapshot';
import type { MpInbound, MpOutbound, RelayEvent, RelayPayloads } from './mpProtocol';

// 联机 WebSocket 客户端（事件名照搬后端协议）。心跳发字符串 "ping"（运行时自动回 pong，不唤醒 DO）。
// 断线自动重连（房主关房 / 主动离开除外）。所有状态写进 multiplayerStore，UI 订阅。

let ws: WebSocket | null = null;
let hbTimer: any = null;
let reconnectTimer: any = null;
let curRoom: string | null = null;
let curName = '道友';
let curWant: 'play' | 'watch' = 'play';
let manualClose = false;
let connection = 0;
let backup: { room: string; ready: Promise<void>; applied: boolean } | undefined;
let restoring = false;

function set(p: any) { useMp.getState()._set(p); }

async function createRoom(opts: { name: string; hostName: string; maxSeats?: number; visibility?: string; mode?: string }) {
  const r = await fetch(`${mpBase()}/api/multiplayer/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      hostId: myPlayerId(),
      hostName: opts.hostName,
      name: opts.name,
      maxSeats: opts.maxSeats,
      visibility: opts.visibility,
      mode: opts.mode,
    }),
  });
  if (!r.ok) throw new Error('建房失败 ' + r.status);
  const data = await r.json();
  return data.roomId as string;
}

async function listRooms() {
  const r = await fetch(`${mpBase()}/api/multiplayer/rooms`);
  if (!r.ok) throw new Error('大厅获取失败 ' + r.status);
  const d = await r.json();
  return (d.rooms || []) as any[];
}

function connect(roomId: string, opts: { name: string; want: 'play' | 'watch' }) {
  if (restoring || (backup && backup.room !== roomId)) {
    set({ error: '请先完成上一房间的单机存档还原。' });
    return;
  }
  cleanupSocket();
  if (curRoom !== roomId) useMp.getState().reset();
  manualClose = false;
  curRoom = roomId; curName = opts.name; curWant = opts.want;
  set({ status: 'connecting', connectionId: ++connection, error: null });
  const url = `${mpWsBase()}/api/multiplayer/rooms/${roomId}/ws`
    + `?pid=${encodeURIComponent(myPlayerId())}`
    + `&name=${encodeURIComponent(opts.name)}`
    + `&want=${opts.want}`;
  const socket = new WebSocket(url);
  ws = socket;
  let waiting: MpInbound[] | undefined;
  socket.onopen = () => { if (socket === ws) startHb(); };
  socket.onmessage = (ev) => {
    if (socket !== ws || ev.data === 'pong') return;
    let m: MpInbound; try { m = JSON.parse(ev.data); } catch { return; }
    if (waiting) { waiting.push(m); return; }
    if (m.type === 'room_state' && m.room?.roomId && m.room.roomId !== roomId) return;
    if (m.type === 'room_state' && m.you?.role && m.you.role !== 'host' && !backup?.applied) {
      // 先落盘，再按接收顺序处理房间快照与奖励。重连沿用同一份备份。
      const join = useMp.getState().handlers.onGuestJoin;
      const entry = backup ??= { room: roomId, applied: false, ready: Promise.resolve().then(() => {
        if (!join) throw Error('界面尚未准备好');
        return join();
      }) };
      const pending = waiting = [m] as MpInbound[];
      void entry.ready.then(() => {
        if (ws !== socket || backup !== entry) return;
        entry.applied = true;
        waiting = undefined;
        for (const msg of pending) {
          if (ws !== socket) break;
          dispatch(msg);
        }
      }, error => {
        if (ws !== socket || backup !== entry) return;
        backup = undefined;
        leave();
        set({ status: 'error', error: '联机前单机备份失败，已取消入房。' + String(error) });
      });
      return;
    }
    if (m.type === 'room_state' || m.type === 'error' || m.type === 'room_closed' || useMp.getState().status === 'connected') dispatch(m);
  };
  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    stopHb();
    if (manualClose) { set({ status: 'closed' }); }
    else { set({ status: 'connecting' }); scheduleReconnect(); }
  };
  socket.onerror = () => { if (socket === ws) set({ error: '连接错误' }); };
}

function sendRaw(obj: MpOutbound) {
  if (ws && ws.readyState === 1 && (obj.type === 'leave_room' || useMp.getState().status === 'connected')) {
    try { ws.send(JSON.stringify(obj)); return true; }
    catch { set({ error: '发送失败，请检查房间连接。' }); }
  }
  return false;
}

function startHb() { stopHb(); hbTimer = setInterval(() => { try { ws?.send('ping'); } catch {} }, 25000); }
function stopHb() { if (hbTimer) { clearInterval(hbTimer); hbTimer = null; } }
function scheduleReconnect() {
  if (reconnectTimer || manualClose || !curRoom) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!manualClose && curRoom) connect(curRoom, { name: curName, want: curWant });
  }, 2000);
}
function cleanupSocket() {
  stopHb();
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  const previous = ws;
  ws = null;
  if (previous) { try { previous.onclose = null; previous.close(); } catch {} }
}

function leave() {
  manualClose = true;
  sendRaw({ type: 'leave_room' });
  cleanupSocket();
  curRoom = null;
  const entry = backup;
  backup = undefined;
  const restore = useMp.getState().handlers.onGuestRestore;
  useMp.getState().reset();
  restoreWorldBackup();
  if (entry) {
    restoring = true;
    void (entry.applied ? Promise.resolve().then(() => restore?.()) : entry.ready)
      .catch(error => set({ error: '单机存档处理失败。' + String(error) }))
      .finally(() => { restoring = false; });
  }
}

function dispatch(m: MpInbound) {
  const st = useMp.getState();
  switch (m.type) {
    case 'room_state':
      set({
        status: 'connected',
        room: m.room ? { ...m.room } : null,
        seats: m.room?.seats || [],
        turn: m.room?.turn || null,
        role: m.you?.role ?? st.role,
        mySeatId: m.you && 'seatId' in m.you ? m.you.seatId ?? null : st.mySeatId,
      });
      break;
    case 'seats_updated': set({ seats: m.seats || [] }); break;
    case 'player_snapshots': set({ cards: m.seats || [] }); break;
    case 'turn_started': set({ turn: m.turn || null }); st.handlers.onTurnStarted?.(m.turn || null); break;
    case 'turn_updated': set({ turn: m.turn || null }); break;
    case 'turn_resolved': set({ turn: m.turn || null }); st.handlers.onTurnResolved?.(m.turn || null); break;
    case 'world_snapshot': set({ worldSnapshot: m.payload, lastWorldAt: Date.now() }); st.handlers.onWorld?.(m.payload, m.replay === true); break;
    case 'narrative_log': st.handlers.onNarrativeLog?.(m.entries || []); break;
    case 'combat_snapshot': set({ combatSnapshot: m.payload }); st.handlers.onCombat?.(m.payload); break;
    case 'combat_action_updated': st.handlers.onCombatAction?.(m.skip ? { kind: 'defend', targetIds: [] } : m.payload, m.seatId); break;
    case 'relayed': st.handlers.onRelay?.(m); break;
    case 'room_comment':
      if (m.backlog) set({ comments: m.backlog });
      else if (m.comment) set({ comments: [...useMp.getState().comments, m.comment].slice(-100) });
      break;
    case 'room_closed': cleanupSocket(); leave(); set({ status: 'closed', error: '房间已被房主关闭' }); break;
    case 'error': set({ error: m.reason || m.error || '未知错误' }); break;
    default: assertNever(m);   // 新增 MpInbound 类型却忘了在此处理 → 编译期报错（穷尽性守卫）
  }
}
function assertNever(_m: never): void { /* 仅用于穷尽性检查；运行时对未知 type 是 no-op */ }

export const mpClient = {
  createRoom,
  listRooms,
  connect,
  leave,
  startTurn: () => sendRaw({ type: 'start_turn' }),
  submitInput: (text: string, snapshot?: any) => sendRaw({ type: 'submit_input', text, snapshot }),
  publishWorld: (payload: any) => sendRaw({ type: 'publish_world_snapshot', payload }),
  publishCombat: (payload: any) => sendRaw({ type: 'publish_combat_snapshot', payload }),
  submitCombatAction: (payload: any) => sendRaw({ type: 'submit_combat_action', payload }),
  relay: <E extends RelayEvent>(event: E, payload: RelayPayloads[E]) => sendRaw({ type: 'relay', event, payload }),
  comment: (text: string) => sendRaw({ type: 'send_room_comment', text }),
  closeRoom: () => sendRaw({ type: 'close_room' }),
  send: sendRaw,
};
