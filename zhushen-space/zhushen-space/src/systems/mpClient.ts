import { useMp } from '../store/multiplayerStore';
import { roomBase, roomWsBase, myPlayerId, mpClientKey } from './mpConfig';
import { buildPlayerSnapshot, buildWorldSnapshot, restoreWorldBackup } from './mpSnapshot';
import { createReceipts } from './mpReceipts';
import { leaveExchange, receiveExchange } from './mpExchange';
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
const receipts = createReceipts(sendRaw);
const seenFinals = new Set<string>();
let retrySince = 0;
let lastMessage = 0;

function set(p: any) { useMp.getState()._set(p); }

// 大厅和房间存档共用固定服务地址。等待包含响应体，掉线时不让操作停在加载状态。
async function roomRequest(path = '', body?: object) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const r = await fetch(roomBase() + '/api/multiplayer/rooms' + path, {
      signal:controller.signal,
      ...(body && { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body) }),
    });
    const data = await r.json().catch(() => ({}));
    return { ok:r.ok, status:r.status, data };
  } finally { clearTimeout(timer); }
}

async function createRoom(opts: { name: string; hostName: string; maxSeats?: number; visibility?: string; mode?: string; privatePov?: boolean }) {
  if (opts.privatePov) {
    const info = await roomRequest();
    if (!info.ok || info.data.protocolVersion !== 2) throw Error('当前服务不支持独立见闻，未创建房间。');
  }
  const r = await roomRequest('', {
      hostId: myPlayerId(),
      privatePov: !!opts.privatePov, clientKey: mpClientKey(),
      hostName: opts.hostName,
      name: opts.name,
      maxSeats: opts.maxSeats,
      visibility: opts.visibility,
      mode: opts.mode,
  });
  if (!r.ok || !r.data.roomId) throw new Error(r.data.error || '建房失败 ' + r.status);
  if (opts.privatePov && (r.data.room?.protocolVersion !== 2 || !r.data.room.privatePov))
    throw Error('服务未确认独立见闻，已停止连接。');
  return r.data.roomId as string;
}

async function listRooms(version?: (v: 1 | 2) => void) {
  const r = await roomRequest();
  if (!r.ok) throw new Error('大厅获取失败 ' + r.status);
  version?.(r.data.protocolVersion === 2 ? 2 : 1);
  return (r.data.rooms || []) as any[];
}

export const roomInfo = (id: string) => roomRequest('/' + encodeURIComponent(id));
export const deleteRoomSave = (id: string, saveId: string) =>
  roomRequest('/' + encodeURIComponent(id) + '/delete-save', { playerId:myPlayerId(), clientKey:mpClientKey(), saveId });

function connect(roomId: string, opts: { name: string; want: 'play' | 'watch'; resumeId?: string; savedGuestId?: string; savedTurn?: number }) {
  if (restoring || (backup && backup.room !== roomId)) {
    set({ error: '请先完成上一房间的单机存档还原。' });
    return;
  }
  cleanupSocket();
  leaveExchange();
  if (curRoom !== roomId) {
    receipts.reset();
    seenFinals.clear();
    retrySince = Date.now();
    useMp.getState().reset();
  }
  manualClose = false;
  curRoom = roomId; curName = opts.name; curWant = opts.want;
  set({ status: 'connecting', connectionId: ++connection, error: null });
  const url = `${roomWsBase()}/api/multiplayer/rooms/${roomId}/ws`
    + `?pid=${encodeURIComponent(myPlayerId())}`
    + `&clientKey=${encodeURIComponent(mpClientKey())}`
    + `&name=${encodeURIComponent(opts.name)}`
    + `&want=${opts.want}`
    + (opts.resumeId ? '&resumeId=' + encodeURIComponent(opts.resumeId) : '');
  const socket = new WebSocket(url);
  ws = socket;
  let waiting: MpInbound[] | undefined;
  socket.onopen = () => { if (socket === ws) { lastMessage = Date.now(); startHb(); } };
  socket.onmessage = (ev) => {
    if (socket !== ws) return;
    lastMessage = Date.now();
    if (ev.data === 'pong') return;
    let m: MpInbound; try { m = JSON.parse(ev.data); } catch { return; }
    if (waiting) { waiting.push(m); return; }
    if (m.type === 'room_state' && m.room?.roomId && m.room.roomId !== roomId) return;
    if (m.type === 'room_state' && m.room?.privatePov && m.room.protocolVersion !== 2) {
      leave();
      set({ status: 'error', error: '服务未确认独立见闻，已停止连接。' });
      return;
    }
    if (m.type === 'room_state' && opts.savedGuestId && (m.room?.resumedFrom !== opts.savedGuestId ||
        (m.room?.turn?.turnId ?? 0) !== opts.savedTurn || m.you?.role !== 'player')) {
      leave();
      set({ status: 'error', error: '队伍已经切换进度或没有空位，请还原单机备份。' });
      return;
    }
    if (m.type === 'room_state' && m.you?.role && m.you.role !== 'host' && !backup?.applied) {
      // 先落盘，再按接收顺序处理房间快照与奖励。重连沿用同一份备份。
      const join = useMp.getState().handlers.onGuestJoin;
      const entry = backup ??= { room: roomId, applied: false, ready: Promise.resolve().then(() => {
        if (!join) throw Error('界面尚未准备好');
        return join(opts.savedGuestId);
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
  socket.onclose = event => {
    if (ws !== socket) return;
    leaveExchange();
    ws = null;
    stopHb();
    receipts.disconnected();
    if (!useMp.getState().room && (opts.resumeId || opts.savedGuestId)) {
      leave();
      set({ status: 'error', error: '未能恢复房间。请确认当前房间已关闭、保存记录存在，并使用原来的浏览器身份。' });
      return;
    }
    if (!retrySince) retrySince = Date.now();
    if (event?.code === 4001 || Date.now() - retrySince > (useMp.getState().room ? 95000 : 10000)) {
      leave();
      set({ status: 'closed', error: event?.code === 4001 ? '同一身份已在另一窗口连接。' : '未能恢复房间，请核对邀请码和本地服务。' });
    }
    else if (manualClose) { set({ status: 'closed' }); }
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

function startHb() {
  stopHb();
  hbTimer = setInterval(() => {
    if (Date.now() - lastMessage > 35000) { ws?.close(); return; }
    try { ws?.send('ping'); } catch { ws?.close(); }
  }, 12000);
}
function syncCard() {
  const mp = useMp.getState();
  return mp.room?.protocolVersion !== 1 && mp.role === 'player' && !!mp.mySeatId && sendRaw({ type: 'sync_card', snapshot: buildPlayerSnapshot() });
}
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
  leaveExchange();
  manualClose = true;
  sendRaw({ type: 'leave_room' });
  cleanupSocket();
  curRoom = null;
  receipts.reset();
  seenFinals.clear();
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
    case 'exchange_state': receiveExchange(m.payload); break;
    case 'room_saved': st.handlers.onRoomSaved?.(m); break;
    case 'room_state':
      retrySince = 0;
      set({
        status: 'connected',
        room: m.room ? { ...m.room, protocolVersion: m.room.protocolVersion === 2 ? 2 : 1 } : null,
        seats: m.room?.seats || [],
        turn: m.room?.turn || null,
        role: m.you?.role ?? st.role,
        mySeatId: m.you && 'seatId' in m.you ? m.you.seatId ?? null : st.mySeatId,
      });
      receipts.rejoined(m.room?.lastRequestId);
      syncCard();
      break;
    case 'host_presence':
      if (st.room) set({ room: { ...st.room, hostOfflineUntil: m.hostOfflineUntil } });
      break;
    case 'seats_updated': set({ seats: m.seats || [] }); break;
    case 'player_snapshots': set({ cards: m.seats || [] }); break;
    case 'turn_started': set({ turn: m.turn || null }); receipts.reconcile(); st.handlers.onTurnStarted?.(m.turn || null); break;
    case 'turn_updated':
      set({ turn: m.turn || null });
      if (m.turn?.phase === 'generating') receipts.confirm(m.turn.requestId, 'lock');
      receipts.reconcile();
      break;
    case 'turn_resolved': set({ turn: m.turn || null }); st.handlers.onTurnResolved?.(m.turn || null); break;
    case 'world_snapshot':
      set({ worldSnapshot: m.payload, lastWorldAt: Date.now(),
        ...(st.room && m.requestId && { room: { ...st.room, lastRequestId: m.requestId,
          lastCheck: m.payload?.lastCheck ?? st.room.lastCheck } }) });
      receipts.confirm(m.requestId, 'publish');
      st.handlers.onWorld?.(m.payload, m.replay === true);
      break;
    case 'pov_delivery':
      if (st.role !== 'player' || !m.requestId || st.mySeatId !== m.payload?.toSeatId || seenFinals.has(m.requestId)) break;
      seenFinals.add(m.requestId);
      if (seenFinals.size > 64) seenFinals.delete(seenFinals.values().next().value!);
      st.handlers.onPovDelivery?.(m.payload, !!m.replay);
      break;
    case 'narrative_log': st.handlers.onNarrativeLog?.(m.entries || []); break;
    case 'combat_snapshot': set({ combatSnapshot: m.payload }); st.handlers.onCombat?.(m.payload); break;
    case 'combat_action_updated': st.handlers.onCombatAction?.(m.skip ? { kind: 'defend', targetIds: [] } : m.payload, m.seatId); break;
    case 'relayed': st.handlers.onRelay?.(m); break;
    case 'room_comment':
      if (m.backlog) set({ comments: m.backlog });
      else if (m.comment) set({ comments: [...useMp.getState().comments, m.comment].slice(-100) });
      break;
    case 'room_closed': cleanupSocket(); leave(); set({ status: 'closed', error: '房间已被房主关闭' }); break;
    case 'error': {
      const reason = m.reason || m.error || '未知错误';
      if (m.saveId) st.handlers.onRoomSaveFailed?.(m.saveId, reason);
      receipts.error(reason, m.actionId, m.requestId);
      set({ error: reason });
      break;
    }
    default: assertNever(m);   // 新增 MpInbound 类型却忘了在此处理 → 编译期报错（穷尽性守卫）
  }
}
function assertNever(_m: never): void { /* 仅用于穷尽性检查；运行时对未知 type 是 no-op */ }

// 正文先发布，NPC、任务等共享变更要等本机所有结算成功。补发不带正文，过期请求双端均丢弃。
async function refreshAfterSettlement(requestId: string, settled: () => Promise<boolean>) {
  if (!await settled()) return;
  const live = useMp.getState();
  if (live.room?.protocolVersion === 1 || live.role !== 'host' || live.status !== 'connected' || live.room?.lastRequestId !== requestId) return;
  const world = buildWorldSnapshot();
  if (world) sendRaw({ type: 'refresh_world', requestId, world });
}

export const mpClient = {
  refreshAfterSettlement,
  createRoom,
  listRooms,
  connect,
  leave,
  startTurn: () => sendRaw({ type: 'start_turn' }),
  submitInput: receipts.submitInput,
  resendInput: () => receipts.resendInput(buildPlayerSnapshot()),
  syncCard,
  lockTurn: receipts.lockTurn,
  publishCombat: (payload: any) => sendRaw({ type: 'publish_combat_snapshot', payload }),
  submitCombatAction: (payload: any) => sendRaw({ type: 'submit_combat_action', payload }),
  relay: <E extends RelayEvent>(event: E, payload: RelayPayloads[E]) => sendRaw({ type: 'relay', event, payload }),
  comment: (text: string) => sendRaw({ type: 'send_room_comment', text }),
  closeRoom: () => sendRaw({ type: 'close_room' }),
  send: sendRaw,
};
