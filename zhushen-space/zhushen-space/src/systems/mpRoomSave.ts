import { useCombat } from '../store/combatStore';
import { useMp, type MpRoom, type MpTurn } from '../store/multiplayerStore';
import { myPlayerId, roomBase } from './mpConfig';
import { mpClient, roomInfo, deleteRoomSave } from './mpClient';
import { hasExchange, leaveExchange } from './mpExchange';
import { sameRoomTurn, type RoomState } from './mpSession';
import { saveSlot, loadSlot, deleteSlot, listSlots } from './saveManager';
import { reserveGuestBackup } from './mpSolo';
import type { ChatMessage } from './chatMessage';

export type RoomSaved = { saveId: string; turnId: number; savedAt: number };
export type RoomBookmark = RoomSaved & {
  roomId: string; roomName: string; hostId: string; role: 'host' | 'player'; name: string;
  povMode: boolean; privatePov: boolean; preset: boolean;
};
type Context = { ready(): Promise<boolean>; beforeChange(): Promise<boolean>; messagesRef: { current: ChatMessage[] };
  turns: { readonly busy: boolean; isSettling(): boolean } };
const booksKey = () => 'drpg-mp-room-saves-v1:' + roomBase();
const START = 'drpg-mp-room-open-v1';
const slot = (b: RoomSaved) => 'mp-room-' + b.saveId;
const state = useMp.getState;
const fail = (message: string) => state()._set({ saveBusy: false, error: message, saveNotice:'' });
const explain = (e: unknown) => e instanceof Error ? e.message : String(e);

export function bookmarks(): RoomBookmark[] {
  try {
    const data = JSON.parse(localStorage.getItem(booksKey()) || '[]');
    return Array.isArray(data) ? data.filter(r => r && /^[A-Z0-9]{6}$/.test(r.roomId) && /^[a-f0-9-]{36}$/.test(r.saveId)
      && (r.role === 'host' || r.role === 'player') && typeof r.roomName === 'string' && typeof r.name === 'string') : [];
  } catch { return []; }
}

function remember(entry: RoomBookmark) {
  const all = bookmarks();
  const old = all.find(b => b.roomId === entry.roomId);
  localStorage.setItem(booksKey(), JSON.stringify([entry, ...all.filter(b => b.roomId !== entry.roomId)]));
  if (old && old.saveId !== entry.saveId) void deleteSlot(slot(old)).catch(() => {});
}

export function idleForSave(st: RoomState): string {
  if (st.status !== 'connected' || st.room?.mode !== 'adventure') return '只能保存已连接的共同冒险房间。';
  if (st.turn && (st.turn.phase !== 'collecting' || st.turn.check || Object.keys(st.turn.inputs).length))
    return '请在一轮结束、下一轮尚无人行动或检定时保存。';
  if (st.seats.some(s => s.offlineUntil)) return '队友尚未重连，请等队伍到齐后保存。';
  if (useCombat.getState().battle.active) return '请先结束战斗。';
  if (hasExchange()) return '请先结束互借并归还装备。';
  return '';
}

function makeBookmark(st: RoomState, info: RoomSaved): RoomBookmark {
  const room = st.room!;
  const host = st.role === 'host';
  return { saveId: info.saveId, turnId: info.turnId, savedAt: info.savedAt, roomId: room.roomId, roomName: room.name,
    hostId: room.hostId, role: host ? 'host' : 'player',
    name: host ? room.hostName : st.seats.find(s => s.seatId === st.mySeatId)?.name || '队友',
    privatePov: !!room.privatePov, povMode: st.povMode, preset: st.mpPresetOn };
}

async function ready(ctx: Context) {
  if (ctx.turns.busy || !await ctx.ready() || !await ctx.beforeChange() || ctx.turns.busy || ctx.turns.isSettling())
    throw Error('剧情还在加载或结算，结束后再试。');
}
async function snapshot(st: RoomState, ctx: Context, info: RoomSaved) {
  await ready(ctx);
  if (!sameRoomTurn(st) || idleForSave(state())) throw Error('房间状态已变化，未保存个人进度。');
  const book = makeBookmark(st, info);
  await saveSlot(slot(info), '联机 · ' + book.roomName + ' · 第 ' + (info.turnId || 1) + ' 回合', ctx.messagesRef.current);
  return book;
}

export function createRoomSaves(context: () => Context) {
  let pending: { book: RoomBookmark; timer: ReturnType<typeof setTimeout> } | undefined;
  let receipts: { book:RoomBookmark; seats:RoomState['seats']; results:Map<string,boolean> } | undefined;
  function showReceipts() {
    if (!receipts || receipts.book.roomId !== state().room?.roomId || state().role !== 'host') return;
    const { seats, results } = receipts;
    const missing = seats.filter(s => !results.has(s.seatId)).map(s => s.name);
    const failed = seats.filter(s => results.get(s.seatId) === false).map(s => s.name);
    const lines = ['房间与房主进度已保存。'];
    if (missing.length) lines.push('等待本机保存确认 · ' + missing.join('、'));
    if (failed.length) lines.push(failed.join('、') + ' 保存失败，请处理后重新保存。');
    if (seats.length && !missing.length && !failed.length) lines.push('全队保存完成，可以关房。');
    state()._set({ saveNotice:lines.join(' ') });
  }
  function acceptReceipt(from: { role?:string; seatId?:string; playerId?:string }, receipt: {saveId:string;ok:boolean}) {
    if (!receipts || receipts.book.saveId !== receipt?.saveId || from?.role !== 'player' || !from.seatId ||
      !receipts.seats.some(s => s.seatId === from.seatId && s.playerId === from.playerId) || receipts.results.has(from.seatId)) return;
    receipts.results.set(from.seatId, receipt.ok);
    showReceipts();
  }
  function finish(saveId: string) {
    if (!pending || pending.book.saveId !== saveId) return;
    const { book, timer } = pending;
    clearTimeout(timer);
    pending = undefined;
    return book;
  }
  async function save() {
    const start = state();
    if (start.role !== 'host' || start.saveBusy) return;
    const reason = idleForSave(start);
    if (reason) return fail(reason);
    receipts = undefined;
    start._set({ saveBusy:true, error:null, saveNotice:'正在写入本机角色进度…' });
    const info = { saveId:crypto.randomUUID(), turnId:start.turn?.turnId ?? 0, savedAt:Date.now() };
    try {
      const book = await snapshot(start, context(), info);
      if (!sameRoomTurn(start) || idleForSave(state())) throw Error('房间进度已变化，请重新保存。');
      // 先验证索引可写，再请求房间替换检查点。旧进度只在服务端确认后移除。
      localStorage.setItem(booksKey(), JSON.stringify(bookmarks()));
      if (!mpClient.send({ type:'save_room', saveId:info.saveId, turnId:info.turnId, revision:start.turn?.revision ?? 0 }))
        throw Error('未能发送保存请求。');
      pending = { book, timer:setTimeout(() => {
        if (finish(info.saveId) && state().room?.roomId === book.roomId)
          fail('未收到房间保存确认，请在当前房间再次保存后再关房。');
      }, 15000) };
    } catch(e) {
      void deleteSlot(slot(info)).catch(() => {});
      if (state().room?.roomId === start.room?.roomId) fail(explain(e));
    }
  }
  async function saved(info: RoomSaved) {
    const start = state();
    if (!start.room || (start.role !== 'host' && start.role !== 'player')) return;
    try {
      let book = finish(info.saveId);
      if (start.role === 'player') {
        start._set({ saveBusy:true, saveNotice:'正在保存本机角色…' });
        book = await snapshot(start, context(), info);
      }
      if (!book || start.room.roomId !== book.roomId) return;
      remember({ ...book, savedAt:info.savedAt });
      if (state().room?.roomId !== book.roomId) return;
      start._set({ saveBusy:false, error:null });
      if (start.role === 'host') {
        receipts = { book, seats:start.seats, results:new Map() };
        showReceipts();
      } else {
        start._set({saveNotice:'本人进度已保存，可安全离房。'});
        mpClient.relay('room_save_ack',{ saveId:info.saveId, ok:true });
      }
    } catch(e) {
      if (state().room?.roomId !== start.room.roomId) return;
      fail('本机联机存档未保存。' + explain(e));
      if (start.role === 'player') mpClient.relay('room_save_ack',{ saveId:info.saveId, ok:false });
    }
  }
  function rejected(id: string, reason: string) {
    const book = finish(id);
    if (book) {
      void deleteSlot(slot(book)).catch(() => {});
      fail(reason);
    }
  }
  async function resume(b: RoomBookmark) {
    if (state().saveBusy || state().room) return;
    state()._set({ saveBusy:true, error:null });
    try {
      const ctx = context();
      await ready(ctx);
      if (!(await listSlots()).some(s => s.id === slot(b))) throw Error('找不到这个角色在本机的联机存档。');
      const r = await roomInfo(b.roomId);
      if (!r.ok) throw Error('未找到原房间，请确认启动的是原来的房间服务。');
      const room: MpRoom & {turn?:MpTurn} = r.data.room;
      if (room?.hostId !== b.hostId) throw Error('房间身份已变化。');
      if (b.role === 'player' && (room.status !== 'open' || room.resumedFrom !== b.saveId || (room.turn?.turnId ?? 0) !== b.turnId))
        throw Error('请让房主先恢复同一存档，并在推进下一回合前加入。');
      if (b.role === 'host' && myPlayerId() !== b.hostId) throw Error('请用原房主窗口恢复。');
      if (state().room || ctx.turns.busy || useCombat.getState().battle.active) throw Error('请先结束战斗和当前操作。');
      leaveExchange();
      if (b.role === 'player') await reserveGuestBackup(id => saveSlot(id,'🔙 联机前·单机备份',ctx.messagesRef.current));
      else await saveSlot('mp-pre-resume-' + b.roomId, '续玩前备份 · ' + b.roomName, ctx.messagesRef.current);
      sessionStorage.setItem(START, JSON.stringify({saveId:b.saveId,at:Date.now()}));
      if (!await loadSlot(slot(b))) throw Error('本机进度读取失败。');
    } catch(e) {
      try { sessionStorage.removeItem(START); } catch {}
      fail(explain(e));
    }
  }
  return { onSaveRoom:save, onRoomSaved:saved, onRoomSaveFailed:rejected, onResumeRoom:resume, acceptReceipt };
}

// 读档会重载页面，只在原标签中消费一次续玩意图。
export function takeResume(): RoomBookmark | undefined {
  try {
    const item = JSON.parse(sessionStorage.getItem(START) || 'null');
    sessionStorage.removeItem(START);
    if (item && Date.now() - item.at < 120000) return bookmarks().find(b => b.saveId === item.saveId);
  } catch {}
}
export async function removeBookmark(b: RoomBookmark) {
  if (b.role === 'host') {
    const r = await deleteRoomSave(b.roomId, b.saveId);
    if (!r.ok && r.status !== 404) throw Error('房间存档删除失败，请确认房主身份。');
  }
  await deleteSlot(slot(b));
  localStorage.setItem(booksKey(), JSON.stringify(bookmarks().filter(x => x.saveId !== b.saveId)));
}
