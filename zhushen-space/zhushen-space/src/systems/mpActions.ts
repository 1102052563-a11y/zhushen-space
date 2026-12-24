import { useEffect, useRef, useState } from 'react';
import { useMp, type MpTurn } from '../store/multiplayerStore';
import { usePlayer } from '../store/playerStore';
import { mpClient } from './mpClient';
import { buildPartyTurnText, buildPlayerSnapshot, buildWorldSnapshot } from './mpSnapshot';
import { checkHiddenConditions } from './mpParty';
import { missingPlayers, sameRoom, sameRoomTurn, type RoomState } from './mpSession';

interface Pending {
  start: RoomState;
  text: string;
  images: string[];
}
export type QueuedInput = Pending & { sent(): void };

// 首次提交时，房间服务会把尚未开启的回合补为 1。这种变化仍属于同一轮。
export function queueStatus(start: RoomState, live = useMp.getState()) {
  if (!sameRoom(start, live) || live.role !== 'host' || live.status !== 'connected'
    || (!sameRoomTurn(start, live) && !(start.turn == null && live.turn?.turnId === 1))
    || live.turn?.phase === 'resolved') return;
  return missingPlayers(live);
}

export function useHostWait(busy: boolean,
  send: (input: QueuedInput, force: boolean) => Promise<void>,
  restore: (text: string, images: string[]) => void) {
  const [pending, set] = useState<Pending>();
  const queue = useRef<Pending>();
  const start = pending?.start;
  // 关注席位变更，包括最后一名未就绪的队友离开。
  const room = useMp(s => pending ? s : undefined);
  const missing = start && queueStatus(start, room);
  function take() {
    if (!pending || queue.current !== pending) return;
    queue.current = undefined;
    set(undefined);
    return pending;
  }
  function cancelHostSend() {
    const input = take();
    if (input) restore(input.text, input.images);
  }
  async function submitQueued(force: boolean) {
    if (busy) return;
    const input = take();
    if (!input) return;
    let sent = false;
    try {
      if (queueStatus(input.start)) await send({ ...input, sent: () => { sent = true; } }, force);
    } finally {
      if (!sent) restore(input.text, input.images);
    }
  }
  useEffect(() => {
    if (!pending) return;
    if (!missing) cancelHostSend();
    else if (!missing.length && !busy) void submitQueued(false);
  });
  return {
    waitingSubmit: missing?.length ? '⏳ 已就绪，等 ' + missing.length + ' 位队友提交行动后一起发送：' +
      missing.map(s => s.name || s.seatId).join('、') : '',
    forceHostSend: () => { void submitQueued(true); },
    cancelHostSend,
    queued: () => !!queue.current,
    hold(action: Pending) { queue.current = action; set(action); },
  };
}

interface Session {
  text: string;
  images: string[];
  current(): boolean;
  canCommit(): boolean;
  error(message: string): void;
  force?: boolean;
  hold(input: Pending): void;
  saves: { beforeTurn(current: () => boolean): Promise<boolean>; beforeChange(): Promise<boolean> };
  consume(): void;
  append(content: string): void;
  remember(text: string): void;
  invalidate(): void;
  stop(): void;
  pov(text: string, inputs?: MpTurn['inputs']): Promise<void>;
}

/** 分流前统一等存档。来宾只提交给房主，观众、重连中和发包失败都保留原草稿。 */
export async function prepareRoomAction(s: Session) {
  const mp = useMp.getState();
  const { text, images } = s;
  const connected = mp.status === 'connected';
  if (mp.status === 'connecting') { s.error('正在连接房间，请稍后再提交。'); return; }
  if (connected && mp.role === 'player') {
    if (!await s.saves.beforeChange() || !s.current() || !sameRoomTurn(mp)) return;
    const action = mp.splitMode ? '【分头行动·脱离主队独自行动】' + text : text;
    if (!mpClient.submitInput(action, buildPlayerSnapshot())) {
      s.error('行动未发送，请检查房间连接后重试。');
      return;
    }
    s.remember(text);
    s.append(mp.splitMode ? '🚶（分头行动）' + text : text);
    s.consume();
    return;
  }
  if (connected && (mp.role !== 'host' || !mp.room)) {
    s.error('旁观时不能提交角色行动。');
    return;
  }
  if (connected && !s.force && missingPlayers(mp).length) {
    s.hold({ start: mp, text, images });
    s.consume();
    return;
  }
  const ready = connected ? await s.saves.beforeTurn(s.canCommit) : await s.saves.beforeChange();
  if (!ready || !s.canCommit() || !sameRoomTurn(mp)) { s.stop(); return; }
  if (!connected) return { connected: false, effectiveText: text, publish: () => {} };
  s.invalidate();
  const inject = checkHiddenConditions();
  const party = buildPartyTurnText(text, mp.turn?.inputs, usePlayer.getState().profile.name || mp.room?.hostName || '房主');
  const effectiveText = inject ? inject + '\n\n' + party : party;
  // 系统结算依赖正文状态指令，不能经过仅输出叙事的分头路径。
  if (mp.povMode && !/【结算任务】/.test(effectiveText)) {
    s.append(effectiveText);
    s.consume();
    await s.pov(inject ? inject + '\n\n' + text : text, mp.turn?.inputs);
    return;
  }
  return {
    connected: true, effectiveText,
    publish(narrative?: string) {
      if (!narrative || !s.current() || !sameRoomTurn(mp)) return;
      if (!mpClient.publishWorld({ narrative, turnUser: effectiveText, turnId: mp.turn?.turnId || 0, world: buildWorldSnapshot() })) {
        s.error('正文已在本机生成，但未能广播给队友。');
        return;
      }
      if (sameRoomTurn(mp) && useMp.getState().seats.length > 0 && !mpClient.startTurn()) {
        s.error('正文已广播，请在联机面板手动开启下一回合。');
      }
    },
  };
}
