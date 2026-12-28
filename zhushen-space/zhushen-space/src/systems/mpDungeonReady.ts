import { create } from 'zustand';
import { useCombat } from '../store/combatStore';
import { useMp, type MpSeat } from '../store/multiplayerStore';
import { mpClient } from './mpClient';
import { battleWaitReason, isReadyCard } from './mpCardStatus';
import type { RoomState } from './mpSession';
import type { RaidDungeon, RaidEncounter } from './raidBoss';

// 只由房主发布集结快照。来宾投票不携带席位，以服务端标注的发送者为准。
type Ask = { kind: 'ask'; id: string; dungeonId: string; encId: string; readySeats: string[]; launchId?: string };
export type RaidReadyPayload = Ask | { kind: 'ask'; id: 'sync' } |
  { kind: 'vote'; id: string; ready: boolean } | { kind: 'cancel'; id: string };

type Target = Omit<Ask, 'kind' | 'launchId'> & { roster: string };
type ReadyState = { target: Target | null; launchId?: string; voting?: boolean; error?: string };
export const useDungeonReady = create<ReadyState>(() => ({ target: null }));
let timer: ReturnType<typeof setTimeout> | undefined;

function update(target: Target | null, pending: Omit<ReadyState, 'target'> = {}) {
  clearTimeout(timer);
  useDungeonReady.setState({ target, ...pending }, true);
  if (pending.launchId || pending.voting != null) {
    timer = setTimeout(() => update(target, { error: '房间未确认，请重试。' }), 6500);
  }
}

// 同一席位被接替、保留席掉线、重连都使旧投票和在途的开战指令失效。
const roster = (st: RoomState) => JSON.stringify(st.seats.map(s => [s.seatId, s.playerId, !!s.offlineUntil]).sort());
const newId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
const online = (st: RoomState) => st.status === 'connected' && st.room?.mode === 'raid' && st.room.protocolVersion !== 1 && !st.room.hostOfflineUntil;
const hasCard = (st: RoomState, s: MpSeat) =>
  s.hasCard !== false && isReadyCard(st.cards.find(c => c.seatId === s.seatId)?.snapshot);

export function availableEncounter(dj: RaidDungeon | null, encId: string): RaidEncounter | undefined {
  if (!dj || (dj.stage && dj.stage !== 'ongoing')) return;
  const idx = dj.encounters.findIndex(e => e.id === encId);
  const enc = dj.encounters[idx];
  if (enc?.status !== 'pending') return;
  if (dj.linear && dj.encounters.slice(0, idx).some(e => e.status !== 'cleared')) return;
  if (enc.kind === 'boss' && dj.encounters.some(e => e.kind === 'dragon' && e.status !== 'cleared')) return;
  return enc;
}

function current(st: RoomState, target: Target) {
  return online(st) && st.raidDungeon?.id === target.dungeonId && roster(st) === target.roster &&
    !!availableEncounter(st.raidDungeon, target.encId);
}

export function dungeonReadyToStart(st: RoomState, target: Target) {
  return st.role === 'host' && current(st, target) && !battleWaitReason(st) &&
    st.seats.every(s => s.hasCard !== false && target.readySeats.includes(s.seatId));
}

function publish(target: Target, launchId?: string) {
  const { id, dungeonId, encId, readySeats } = target;
  const sent = mpClient.relay('raid_ready', { kind: 'ask', id, dungeonId, encId, readySeats, launchId });
  if (!sent) update(target, { error: '未能同步集结，请检查连接后重试。' });
}

function replay(st: RoomState) {
  mpClient.relay('raid_dungeon', st.raidDungeon);
  const { target } = useDungeonReady.getState();
  if (target) publish(target);
}

export function chooseDungeonTarget(encId: string) {
  const st = useMp.getState();
  if (!online(st) || st.role !== 'host' || useCombat.getState().battle.active || !availableEncounter(st.raidDungeon, encId)) return;
  const target = { id: newId(), encId, dungeonId: st.raidDungeon.id, readySeats: [], roster: roster(st) };
  update(target);
  publish(target);
}

export function cancelDungeonTarget(id: string) {
  const st = useMp.getState();
  if (!online(st) || st.role !== 'host' || useDungeonReady.getState().target?.id !== id) return;
  update(null);
  mpClient.relay('raid_ready', { kind: 'cancel', id });
}

export function voteDungeonReady(id: string, ready: boolean) {
  const st = useMp.getState();
  const { target, voting } = useDungeonReady.getState();
  const me = st.seats.find(s => s.seatId === st.mySeatId);
  if (st.role !== 'player' || !me || me.offlineUntil || target?.id !== id || !current(st, target) ||
      voting != null || (ready && !hasCard(st, me))) return;
  update(target, { voting: ready });
  if (!mpClient.relay('raid_ready', { kind: 'vote', id, ready })) update(target, { error: '投票未送达，请重试。' });
}

// 先给房间一个往返，待同一连接先前的座位变化和取消投票送达，再由房主开战。
export function launchDungeonTarget(id: string) {
  const st = useMp.getState();
  const { target, launchId } = useDungeonReady.getState();
  if (target?.id !== id || launchId || useCombat.getState().battle.active || !dungeonReadyToStart(st, target)) return;
  const request = newId();
  update(target, { launchId: request });
  publish(target, request);
}

type Relay = { from: { role?: string; playerId?: string; seatId?: string }; payload: RaidReadyPayload };
export function handleDungeonReady({ from, payload: p }: Relay) {
  const st = useMp.getState();
  if (!online(st) || !from || !p || typeof p.id !== 'string' || !p.id) return;
  const { target, launchId, voting } = useDungeonReady.getState();
  if (st.role === 'host') {
    if (p.kind === 'ask' && p.id === 'sync' && (from.role === 'player' || from.role === 'spectator')) {
      // 同一身份直接换到新窗口时，服务端可能没有发过离线席位通知。
      if (target && from.role === 'player' && from.seatId && target.readySeats.includes(from.seatId) &&
          st.seats.some(s => s.seatId === from.seatId && (!from.playerId || s.playerId === from.playerId))) {
        update({ ...target, id: newId(), readySeats: target.readySeats.filter(s => s !== from.seatId) });
      }
      replay(st);
      return;
    }
    if (target?.id !== p.id || !current(st, target)) return;
    if (p.kind === 'vote' && from.role === 'player' && typeof p.ready === 'boolean') {
      const seat = st.seats.find(s => s.seatId === from.seatId);
      if (!seat || seat.offlineUntil || (from.playerId && seat.playerId !== from.playerId)) return;
      const readySeats = new Set(target.readySeats);
      const ready = p.ready && hasCard(st, seat);
      if (ready === readySeats.has(seat.seatId)) { publish(target); return; }
      if (ready) readySeats.add(seat.seatId);
      else readySeats.delete(seat.seatId);
      const next = { ...target, readySeats: [...readySeats] };
      update(next);
      publish(next);
    } else if (p.kind === 'ask' && from.role === 'host' && 'launchId' in p && launchId &&
        p.launchId === launchId && p.dungeonId === target.dungeonId && p.encId === target.encId) {
      update(target);
      if (!dungeonReadyToStart(st, target) || useCombat.getState().battle.active) return;
      st.handlers.onStartDungeonEncounter?.(target.encId);
      if (useCombat.getState().battle.active) cancelDungeonTarget(target.id);
      else update(target, { error: '本次未能开战，请检查队伍状态后重试。' });
    }
    return;
  }

  if (from.role !== 'host' || (from.playerId && from.playerId !== st.room?.hostId)) return;
  if (p.kind === 'cancel' && p.id === target?.id) update(null);
  if (p.kind !== 'ask' || !('encId' in p) || st.raidDungeon?.id !== p.dungeonId ||
      !availableEncounter(st.raidDungeon, p.encId) || !Array.isArray(p.readySeats)) return;
  const readySeats = st.seats.filter(s => !s.offlineUntil && p.readySeats.includes(s.seatId)).map(s => s.seatId);
  const pending = target?.id === p.id && voting != null && voting !== readySeats.includes(st.mySeatId ?? '');
  update({ id: p.id, dungeonId: p.dungeonId, encId: p.encId, readySeats, roster: roster(st) }, pending ? { voting } : {});
}

// 订阅随房间事件生命周期工作，面板收起也能投递、撤销和补发。
export function bindDungeonReady() {
  const stop = useMp.subscribe((st, prev) => {
    let { target } = useDungeonReady.getState();
    if (target && (!st.room || st.room.mode !== 'raid' || st.room.roomId !== prev.room?.roomId ||
        st.room.hostId !== prev.room?.hostId || st.role !== prev.role ||
        st.raidDungeon?.id !== target.dungeonId || !availableEncounter(st.raidDungeon, target.encId))) {
      update(null);
      target = null;
    }
    if (!online(st)) {
      if (target && online(prev)) update(st.role === 'host' ? { ...target, readySeats: [] } : null);
      return;
    }
    const rejoined = !online(prev) || st.connectionId !== prev.connectionId;
    if (st.role !== 'host') {
      if (rejoined) mpClient.relay('raid_ready', { kind: 'ask', id: 'sync' });
      return;
    }
    if (!target) {
      if (rejoined && st.raidDungeon) replay(st);
      return;
    }
    if (rejoined || target.roster !== roster(st)) {
      if (st.seats.length === 0 && prev.seats.length > 0) cancelDungeonTarget(target.id);
      else {
        const readySeats = rejoined ? [] : target.readySeats.filter(id => {
          const seat = st.seats.find(s => s.seatId === id);
          return seat && !seat.offlineUntil && prev.seats.some(s => s.seatId === id && s.playerId === seat.playerId);
        });
        const next = { ...target, id: newId(), roster: roster(st), readySeats };
        update(next);
        if (rejoined) replay(st);
        else publish(next);
      }
    } else if (st.cards !== prev.cards) {
      const readySeats = target.readySeats.filter(id => st.seats.some(s => s.seatId === id && hasCard(st, s)));
      if (readySeats.length !== target.readySeats.length) {
        const next = { ...target, readySeats };
        update(next);
        publish(next);
      }
    }
  });
  return () => { stop(); update(null); };
}
