import { create } from 'zustand';
import { useMp } from '../store/multiplayerStore';
import { pushToast } from '../store/toastStore';
import { mpClient } from './mpClient';
import type { RoomState } from './mpSession';
import { applyLoan, currentQuote, loanId, returnLoan, type ExchangeItem } from './mpExchangeInventory';

export { isLoanItem, quoteItem } from './mpExchangeInventory';
export type ExchangeCommand = { type: 'exchange' } & (
  | { op: 'offer'; to: string; item: ExchangeItem }
  | { op: 'counter' | 'confirm'; id: string; item: ExchangeItem }
  | { op: 'cancel' | 'applied'; id: string }
);
interface Party {
  playerId: string;
  name: string;
  item?: ExchangeItem;
  confirmed?: boolean;
  applied?: boolean;
}
interface ExchangeTrade {
  id: string;
  phase: 'offered' | 'review' | 'applying' | 'active';
  parties: [Party, Party];
  expiresAt: number;
}
export type ExchangeEvent =
  | { kind: 'update'; trade: ExchangeTrade }
  | { kind: 'ended'; id: string; message: string }
  | { kind: 'error'; message: string };

export const useExchange = create<{ trade: ExchangeTrade | null; note: string }>(() => ({ trade: null, note: '' }));

export function exchangePlayer(st: RoomState) {
  return st.role === 'host' ? st.room?.hostId :
    st.role === 'player' ? st.seats.find(s => s.seatId === st.mySeatId)?.playerId : undefined;
}

let deadline: ReturnType<typeof setTimeout> | undefined;
let consent = '';
function terms(t: ExchangeTrade) {
  return JSON.stringify([t.id, ...t.parties.map(p => [p.playerId, p.item])]);
}
export function hasExchange(): boolean {
  return !!useExchange.getState().trade || !!loanId();
}

export function leaveExchange() {
  clearTimeout(deadline);
  consent = '';
  returnLoan();
  useExchange.setState({ trade: null, note: '' });
}

function stop(id: string, note: string) {
  mpClient.send({ type: 'exchange', op: 'cancel', id });
  if (useExchange.getState().trade?.id !== id) return;
  leaveExchange();
  useExchange.setState({ note });
  mpClient.syncCard();
}

export function cancelExchange() {
  const t = useExchange.getState().trade;
  if (!t) return;
  consent = '';
  if (!mpClient.send({ type: 'exchange', op: 'cancel', id: t.id })) leaveExchange();
}

export function submitExchange(selected?: ExchangeItem, to?: string) {
  const t = useExchange.getState().trade;
  const me = t?.parties.find(p => p.playerId === exchangePlayer(useMp.getState()));
  const item = currentQuote(t?.phase === 'review' ? me?.item : selected);
  if (!item) {
    const note = '装备库存已变化，请重新选择。';
    if (t) stop(t.id, note);
    else useExchange.setState({ note });
    return;
  }
  let msg: ExchangeCommand;
  if (!t && to) msg = { type: 'exchange', op: 'offer', to, item };
  else if (t?.phase === 'offered' && me === t.parties[1]) {
    msg = { type: 'exchange', op: 'counter', id: t.id, item };
  } else if (t?.phase === 'review' && me && !me.confirmed) {
    consent = terms(t);
    msg = { type: 'exchange', op: 'confirm', id: t.id, item };
  } else return;
  mpClient.syncCard();
  if (!mpClient.send(msg)) {
    consent = '';
    useExchange.setState({ note: '发送失败，请检查连接。' });
  }
}

// 由常驻 socket 分发，关闭联机面板不会中断回执和归还。
export function receiveExchange(event: ExchangeEvent) {
  const st = useMp.getState();
  const player = exchangePlayer(st);
  if (st.status !== 'connected' || !player) return;
  const previous = useExchange.getState().trade;
  if (event.kind === 'error') {
    useExchange.setState({ note: event.message });
    return;
  }
  if (event.kind === 'ended') {
    if (event.id !== previous?.id) return;
    leaveExchange();
    useExchange.setState({ note: event.message });
    mpClient.syncCard();
    pushToast('info', event.message);
    return;
  }

  const t = event.trade;
  const mine = t.parties.find(p => p.playerId === player);
  const other = t.parties.find(p => p.playerId !== player);
  if (!mine || !other || (previous && previous.id !== t.id)) return;
  if (t.phase === 'applying' || t.phase === 'active') {
    // 核对上次明确同意的双方身份与完整价码。无会话、报价变化、重放的成交包都不能换包。
    if (!previous || !mine.item || !other.item || !t.parties.every(p => p.confirmed) ||
        terms(t) !== consent || (t.phase === 'active' && loanId() !== t.id)) {
      return stop(t.id, '互借未通过确认，已取消。');
    }
    if (t.phase === 'applying') {
      if (!applyLoan(t.id, mine.item, other.item)) return stop(t.id, '装备库存已变化，互借已取消。');
      if (!mpClient.send({ type: 'exchange', op: 'applied', id: t.id })) return leaveExchange();
    } else if (previous.phase !== 'active') {
      mpClient.syncCard();
      pushToast('ok', '已借入「' + other.item.name + '」，仅本局有效。');
    }
  } else if (t.phase === 'offered' && mine === t.parties[1] && !previous) {
    pushToast('info', other.name + ' 发来装备互借邀请，请在联机面板查看。');
  }

  clearTimeout(deadline);
  if (t.phase !== 'active') {
    const max = t.phase === 'applying' ? 15_000 : 120_000;
    deadline = setTimeout(() => stop(t.id, '互借超时，已取消。'), max + 500);
  }
  useExchange.setState({ trade: t, note: '' });
}
