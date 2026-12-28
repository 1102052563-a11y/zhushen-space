import { useEffect, useRef, useState } from 'react';
import { useMp, type MpTurn } from '../store/multiplayerStore';
import { usePlayer } from '../store/playerStore';
import { mpClient } from './mpClient';
import { buildPartyTurnText, buildPlayerSnapshot, buildWorldSnapshot } from './mpSnapshot';
import { prepareHiddenConditions } from './mpParty';
import { mpCheckVerdict } from './mpCheck';
import { teamSummary } from './mpClues';
import type { PublishBranches } from './mpPovRounds';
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
    || (live.turn && live.turn.phase !== 'collecting')) return;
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
  settled(): Promise<boolean>;
  error(message: string): void;
  force?: boolean;
  hold(input: Pending): void;
  saves: { beforeTurn(current: () => boolean): Promise<boolean>; beforeChange(): Promise<boolean> };
  consume(): void;
  append(content: string): void;
  remember(text: string): void;
  invalidate(): void;
  stop(): void;
  pov(text: string, inputs: MpTurn['inputs'] | undefined, publish: PublishBranches): Promise<void>;
}

/** 分流前统一等存档。来宾只提交给房主，观众、重连中和发包失败都保留原草稿。 */
export async function prepareRoomAction(s: Session) {
  const mp = useMp.getState();
  const { text, images } = s;
  const connected = mp.status === 'connected';
  if (mp.saveBusy) { s.error('正在保存冒险，请稍后提交。'); return; }
  if (mp.status === 'connecting') { s.error('正在连接房间，请稍后再提交。'); return; }
  if (connected && mp.room?.hostOfflineUntil) { s.error('房主正在重连，行动草稿已保留。'); return; }
  if (connected && mp.turn && mp.turn.phase !== 'collecting') { s.error('本轮已锁定，下一轮开始后可提交。'); return; }
  if (connected && mp.role === 'player') {
    if (mp.submission?.status === 'sending') { s.error('正在等待上一份行动的回执。'); return; }
    if (!await s.saves.beforeChange() || !s.current() || !sameRoomTurn(mp)) return;
    const action = mp.splitMode ? '【分头行动·脱离主队独自行动】' + text : text;
    if (mp.room?.protocolVersion === 1 && action.length > 4000) { s.error('兼容房的行动最多 4000 字，草稿已保留。'); return; }
    if (!mpClient.submitInput(action, buildPlayerSnapshot(), () => {
      s.remember(text);
      s.append(mp.splitMode ? '🚶（分头行动）' + text : text);
      s.consume();
      s.error('');
    })) {
      s.error('行动未发送，请检查房间连接后重试。');
      return;
    }
    return;
  }
  if (connected && (mp.role !== 'host' || !mp.room)) {
    s.error('旁观时不能提交角色行动。');
    return;
  }
  const privatePov = !!mp.room?.privatePov;
  const settlement = text.includes('【结算任务】');
  if (connected && privatePov && settlement && text.trim() !== '【结算任务】') {
    s.error('结算任务会向全队公开，请单独发送【结算任务】，保留个人行动到独立回合。');
    return;
  }
  if (connected && mp.turn?.check && !mp.turn.check.result) {
    s.error('请在队伍面板完成或取消联合检定，再推进剧情。');
    return;
  }
  if (connected && settlement && (mp.turn?.check || (privatePov && Object.keys(mp.turn?.inputs ?? {}).length))) {
    s.error('本轮还有检定或独立行动，请先完成本回合再结算任务。');
    return;
  }
  if (connected && !s.force && !(privatePov && settlement) && missingPlayers(mp).length) {
    s.hold({ start: mp, text, images });
    s.consume();
    return;
  }
  const ready = connected ? await s.saves.beforeTurn(s.canCommit) : await s.saves.beforeChange();
  if (!ready || !s.canCommit() || !sameRoomTurn(mp)) { s.stop(); return; }
  if (!connected) return { connected: false, effectiveText: text, publish: () => {}, release: undefined };
  const lock = await mpClient.lockTurn(mp);
  if (!lock || !s.canCommit() || !sameRoomTurn(mp)) {
    lock?.release();
    s.error('未锁定本轮，队友行动或连接可能已变化。请核对后重试。');
    return;
  }
  s.invalidate();
  const { inject: hidden, commit } = prepareHiddenConditions();
  const verdict = mpCheckVerdict(mp.turn?.check);
  const inject = [verdict, hidden].filter(Boolean).join('\n\n');
  let published = false;
  const publish = async (payload: object, finals?: Parameters<PublishBranches>[0]) => {
    const ok = await lock.publish({ ...payload, world: buildWorldSnapshot() }, finals);
    if (ok) {
      published = true;
      commit(lock.requestId);
    }
    else s.error('未收到房间发布确认，请先核对联机回合。隐藏结局未提前解锁。');
    return ok;
  };
  const party = buildPartyTurnText(text, mp.turn?.inputs, usePlayer.getState().profile.name || mp.room?.hostName || '房主');
  const effectiveText = inject ? inject + '\n\n' + party : party;
  // 系统结算依赖正文状态指令，不能经过仅输出叙事的分头路径。
  if ((mp.povMode || privatePov) && !settlement) {
    s.append(privatePov ? [verdict, text].filter(Boolean).join('\n\n') : effectiveText);
    s.consume();
    try {
      const info = privatePov ? { povMode: true, publicSummary: teamSummary(mp.turn) } : { povMode: true };
      await s.pov(inject ? inject + '\n\n' + text : text, mp.turn?.inputs, finals => publish(info, finals));
      // 分头生成只有在收到发布确认后才启动房主结算。
      if (published) void mpClient.refreshAfterSettlement(lock.requestId, s.settled);
    } finally { lock.release(); }
    return;
  }
  return {
    connected: true, effectiveText,
    release: lock.release,
    async publish(narrative?: string) {
      try {
        if (narrative && s.current() && sameRoomTurn(mp) && await publish({ narrative, turnUser: effectiveText }))
          void mpClient.refreshAfterSettlement(lock.requestId, s.settled);
      } finally { lock.release(); }
    },
  };
}
