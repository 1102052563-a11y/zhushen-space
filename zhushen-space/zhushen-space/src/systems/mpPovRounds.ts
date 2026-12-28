import type { MpTurn, useMp } from '../store/multiplayerStore';
import type { PovDraftPayload, PovOutlinePayload, PovFinalPayload, RelayedInbound, RelayPayloads } from './mpProtocol';

export interface PovAction { id: string; name: string; text: string }
type Branches = Record<string, string>;
export type PublishBranches = (finals: PovFinalPayload[]) => Promise<boolean>;
type PovEvent = 'pov_outline' | 'pov_draft' | 'pov_final';
type Room = Pick<ReturnType<typeof useMp.getState>, 'status' | 'role' | 'room' | 'turn' | 'cards' | 'seats' | 'mySeatId'>;
export interface PovRuntime {
  state(): Room;
  hostName(): string;
  busy(status: string): void;
  append(text: string): number;
  replace(id: number, text: string): void;
  remove(id: number): void;
  relay<E extends PovEvent>(event: E, payload: RelayPayloads[E]): void;
  derive(roster: PovAction[], signal: AbortSignal): Promise<Branches>;
  narrate(outline: string, signal: AbortSignal): Promise<string | undefined>;
  render(outline: string, guest: PovAction, others: string[], signal: AbortSignal): Promise<string>;
  align(drafts: Branches, roster: PovAction[], signal: AbortSignal, privateOutlines?: Branches): Promise<Branches>;
  commit(text: string, id: number, turnId: number, startNext: boolean): void;
  evolve(text: string, id: number): void;
}

const FAILURE = '（主控编排失败，请重试——检查房主「正文生成」API）';
const WAIT_MS = 120000;
type TurnIdentity = {
  roomId: string;
  turnId: number;
  seatId: string | null;
  role: 'player' | 'host';
};
type Round = TurnIdentity & {
  locked?: boolean;
  roundId?: string;
  messageId: number;
  controller: AbortController;
  onDraft?: (p: PovDraftPayload) => void;
};

function sameTurn(room: Room, round: TurnIdentity) {
  return room.status === 'connected' && room.room?.roomId === round.roomId &&
    room.role === round.role && room.mySeatId === round.seatId && (room.turn?.turnId ?? 0) === round.turnId;
}

// 先登记收件人再发大纲。收到 noKey 也先认领席位，超时和重复上报不能再启动第二次代写。
function collectDrafts(round: Round, roster: PovAction[], outlines: Branches, io: PovRuntime) {
  const guests = roster.slice(1);
  const drafts: Branches = {};
  if (!guests.length) return Promise.resolve(drafts);
  const pending = new Map(guests.map(g => [g.id, g]));
  const { signal } = round.controller;
  return new Promise<Branches>(resolve => {
    let left = guests.length;
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      round.onDraft = undefined;
      resolve(drafts);
    }
    async function receive({ seatId, draft, noKey, roundId }: PovDraftPayload) {
      if (signal.aborted || (roundId != null && roundId !== round.roundId)) return;
      const guest = pending.get(seatId);
      if (!guest) return;
      pending.delete(seatId);
      if (noKey || !draft) {
        const outline = outlines[seatId] || '';
        const names = roster.map(g => g.name);
        const others = Array.from(new Set(names.filter(name => name !== guest.name)));
        try { draft = await io.render(outline, guest, others, signal) || outline; }
        catch { draft = outline; }
      }
      if (signal.aborted) return;
      drafts[seatId] = draft;
      if (--left === 0) finish();
    }
    const timer = setTimeout(() => {
      for (const seatId of pending.keys()) void receive({ seatId, draft: '', noKey: true });
    }, WAIT_MS);
    signal.addEventListener('abort', finish, { once: true });
    round.onDraft = p => void receive(p);
  });
}

export function createPovRounds(io: PovRuntime) {
  let active: Round | undefined;
  let completed: TurnIdentity | undefined;

  function close(round: Round, discard = false) {
    if (active !== round) return;
    active = undefined;
    round.controller.abort();
    if (discard) io.remove(round.messageId);
    if (round.role === 'host') io.busy('');
  }
  function dispose() {
    if (active) close(active, true);
    completed = undefined;
  }
  function sync() {
    const room = io.state();
    if (completed && !sameTurn(room, completed)) completed = undefined;
    if (active && (!sameTurn(room, active) || (active.locked && room.turn?.phase === 'collecting'))) close(active, true);
  }

  async function hostStages(round: Round, roster: PovAction[]) {
    const { signal } = round.controller;
    const { roundId, messageId } = round;
    const [host, ...guests] = roster;
    const outlines = await io.derive(roster, signal);
    if (signal.aborted) return;
    if (!roster.some(g => outlines[g.id])) {
      io.replace(messageId, FAILURE);
      return;
    }

    io.busy('🎨 各自渲染正文…');
    const collected = collectDrafts(round, roster, outlines, io);
    for (const g of guests) {
      if (signal.aborted) return;
      io.relay('pov_outline', { roundId, toSeatId: g.id, outline: outlines[g.id] || `你（${g.name}）本回合的行动：${g.text}` });
    }
    if (signal.aborted) return;
    const hostOutline = outlines.HOST || host.text;
    const [drafts, mine] = await Promise.all([collected, io.narrate(hostOutline, signal).catch(() => '')]);
    if (signal.aborted) return;
    drafts.HOST = mine || hostOutline;
    io.busy('🧭 主控对齐冲突…');
    const finals = await io.align(drafts, roster, signal, io.state().room?.privatePov ? outlines : undefined);
    if (signal.aborted) return;

    // 独立见闻只投递本人正文。来宾按自己的支线演化，房主按合并稿演化共享世界。
    const finalOf = (id: string) => finals[id] || drafts[id] || outlines[id] || '';
    function viewFor(selfId: string) {
      const mine = finalOf(selfId);
      if (io.state().room?.privatePov) return mine;
      const others = roster.filter(y => y.id !== selfId).map(y => {
        const text = finalOf(y.id);
        return text ? `◆ ${y.name}\n${text}` : '';
      }).filter(Boolean).join('\n\n');
      return others ? `${mine}\n\n──────────\n【其他队友·本回合分头见闻】\n\n${others}` : mine;
    }
    const deliveries = guests.map(g => ({ roundId, toSeatId: g.id, text: viewFor(g.id) || '（生成失败）', evoText: finalOf(g.id) }));
    if (signal.aborted) return;
    const combined = roster.map(x => `【${x.name}】\n${finals[x.id] || drafts[x.id] || ''}`).join('\n\n');
    return { combined, deliveries, view: viewFor('HOST') || hostOutline };
  }

  async function runPovTurn(hostText: string, inputsSnapshot: MpTurn['inputs'] | undefined, publish: PublishBranches) {
    const room = io.state();
    if (active || room.status !== 'connected' || room.role !== 'host' || !room.room) return;
    // 房主点击发送时的输入优先，开启下一轮可能已清空 store 里的输入。
    const roster: PovAction[] = [{ id: 'HOST', name: io.hostName(), text: hostText }];
    for (const [id, input] of Object.entries(inputsSnapshot ?? room.turn?.inputs ?? {})) {
      const text = (input.text || '').trim();
      if (!text) continue;
      const card = room.cards.find(c => c.seatId === id)?.snapshot;
      roster.push({ id, name: card?.name || input.name || '队友', text });
    }
    const messageId = io.append('🎬 主控编排分头支线中……（你的正文马上呈现）');
    const turnId = room.turn?.turnId || 0;
    const round: Round = {
      roomId: room.room.roomId, seatId: room.mySeatId, role: 'host', messageId, turnId,
      roundId: `pov:${turnId}:${messageId}:${Date.now()}`, controller: new AbortController(),
    };
    active = round;
    io.busy('🎬 主控编排分头支线…');
    // 有的调用在底层取消之后才结束。断线时立即释放发送锁，迟到的结果由每个阶段的 signal 检查丢弃。
    const interrupted = new Promise<undefined>(resolve => {
      round.controller.signal.addEventListener('abort', () => resolve(undefined), { once: true });
    });
    let result: Awaited<ReturnType<typeof hostStages>>;
    try {
      result = await Promise.race([hostStages(round, roster), interrupted]);
      if (active !== round) return;
    } catch (e) {
      if (active !== round) return;
      console.warn('[分头] 房主编排失败', e);
      io.replace(messageId, FAILURE);
    } finally {
      close(round);
    }
    if (!result) return;
    // 服务器一次接收全部终稿和世界快照。确认前不写回本地演化。
    const accepted = await publish(result.deliveries);
    if (io.state().room?.roomId !== room.room.roomId || io.state().role !== 'host') return;
    io.replace(messageId, accepted ? result.view : '（分头正文尚未取得房间确认，请核对回合后再继续。）');
    if (accepted) io.commit(result.combined, messageId, turnId, room.seats.length > 0);
  }

  async function onOutline(p: PovOutlinePayload, room: Room) {
    if (!room.room || active || completed) return;
    const round: Round = {
      roomId: room.room.roomId, role: 'player', turnId: room.turn?.turnId ?? 0,
      seatId: p.toSeatId, roundId: p.roundId, controller: new AbortController(), locked: room.turn?.phase === 'generating',
      messageId: io.append('🎬 你的分头正文推演中……'),
    };
    active = round;
    let draft = '';
    try { draft = await io.narrate(p.outline, round.controller.signal) || ''; }
    catch (e) { if (active === round) console.warn('[分头] 来宾本人渲染失败（多半是没配「正文生成」API key）→ 请房主代渲染', e); }
    // 主控可能已经超时代写完毕，或者这一席位已换人。
    if (active !== round) return;
    io.relay('pov_draft', { seatId: p.toSeatId, draft, ...(draft ? {} : { noKey: true }), ...(p.roundId && { roundId: p.roundId }) });
  }

  function onFinal(p: PovFinalPayload, room: Room) {
    const round = active;
    if (!round) {
      // 旧房主可能只发最终稿，仍允许追加；有轮次号的新稿必须与已收到的大纲配对。
      if (completed || p.roundId != null || !room.room) return;
      completed = { roomId: room.room.roomId, role: 'player', turnId: room.turn?.turnId ?? 0, seatId: p.toSeatId };
      const id = io.append(p.text);
      if (p.evoText || p.text) io.evolve(p.evoText || p.text, id);
      return;
    }
    if (round.roundId !== p.roundId) return;
    completed = round;
    close(round);
    io.replace(round.messageId, p.text);
    if (p.evoText || p.text) io.evolve(p.evoText || p.text, round.messageId);
  }

  function onRelay(m: Extract<RelayedInbound, { event: PovEvent }>) {
    sync();
    const room = io.state();
    if (room.status !== 'connected' || !room.room) return;
    if (m.event === 'pov_draft') {
      if (room.role !== 'host' || (m.from?.role && m.from.role !== 'player')) return;
      if (m.from?.seatId && m.from.seatId !== m.payload.seatId) return;
      active?.onDraft?.(m.payload);
      return;
    }
    if (room.role !== 'player' || !room.mySeatId || room.mySeatId !== m.payload.toSeatId) return;
    if (m.from?.role && m.from.role !== 'host') return;
    const origin = /^pov:(\d+):/.exec(m.payload.roundId ?? '');
    if (origin && Number(origin[1]) !== (room.turn?.turnId ?? 0)) return;
    if (m.event === 'pov_outline') void onOutline(m.payload, room);
    else onFinal(m.payload, room);
  }

  function deliver(p: PovFinalPayload, replay: boolean) {
    const room = io.state();
    if (room.status !== 'connected' || room.role !== 'player' || room.mySeatId !== p.toSeatId || !p.text) return;
    if (replay) {
      // 与共享正文回放一致，仅恢复阅读记录，避免将旧回合物品演化到当前进度。
      io.append('【断线补回 · 分头见闻】仅补回正文，请核对角色与物品变化。\n' + p.text);
      return;
    }
    if (active) onFinal(p, room);
    else {
      const id = io.append(p.text);
      io.evolve(p.evoText || p.text, id);
    }
  }
  return { runPovTurn, onRelay, deliver, sync, dispose };
}
