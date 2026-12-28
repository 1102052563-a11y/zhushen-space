import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assistClient } from './assistClient';
import { shopClient } from './shopClient';
import { tradeClient } from './tradeClient';
import { useAssist } from '../store/assistStore';
import { useShopMarket } from '../store/shopMarketStore';
import { useTrade } from '../store/tradeStore';
import { useItems } from '../store/itemStore';

const sockets: FakeSocket[] = [];
class FakeSocket {
  readyState = 0;
  sent: string[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  onerror?: () => void;
  constructor(readonly url: string) { sockets.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  send(text: string) { this.sent.push(text); }
  receive(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }); }
  close() { this.readyState = 3; this.onclose?.(); }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  sockets.length = 0;
  localStorage.clear();
  localStorage.setItem('drpg-mp-base', 'https://lobby.test');
  localStorage.setItem('drpg-chat-avv', '7');
  localStorage.setItem('drpg-chat-ds', 'd & s');
  localStorage.setItem('drpg-chat-nc', '#abcd');
});
afterEach(() => {
  assistClient.leave();
  shopClient.leave();
  tradeClient.leave();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

it('三路连接的路径、身份、消息、心跳和离开互相独立', () => {
  assistClient.connect(' 帮手 ', 'a&b');
  shopClient.connect(' ', 'shop');
  tradeClient.connect('客人', 'trade');
  const [assist, shop, trade] = sockets;
  expect(sockets.map(s => s.url)).toEqual([
    ['assist', 'a&b', '帮手'], ['shop', 'shop', '道友'], ['trade', 'trade', '客人'],
  ].map(([service, token, name]) =>
    `wss://lobby.test/api/${service}/ws?token=${encodeURIComponent(token)}&name=${encodeURIComponent(name)}&avv=7&ds=d%20%26%20s&nc=%23abcd`));
  expect(assistClient.invite('a')).toBe(false);
  expect(useAssist.getState().status).toBe('connecting');
  for (const ws of sockets) ws.open();
  expect(assistClient.isOpen()).toBe(true);
  assist.receive({ type: 'hello', cards: [{ id: 'a' }], online: 1 });
  shop.receive({ type: 'hello', shops: [{ id: 's' }], online: 2 });
  trade.receive({ type: 'hello', listings: [{ id: 't' }], history: [], online: 3 });
  expect(useAssist.getState().cards[0].id).toBe('a');
  expect(useShopMarket.getState().shops[0].id).toBe('s');
  expect(useTrade.getState().listings[0].id).toBe('t');
  assist.onmessage?.({ data: 'pong' });
  shop.onmessage?.({ data: '{' });
  expect(assistClient.invite('a')).toBe(true);
  expect(shopClient.visit('s')).toBe(true);
  expect(tradeClient.closeListing('t')).toBe(true);
  expect(sockets.map(s => JSON.parse(s.sent[0]))).toEqual([
    { type: 'invite', cardId: 'a' }, { type: 'visit', shopId: 's' }, { type: 'close_listing', listingId: 't' },
  ]);
  vi.advanceTimersByTime(24999);
  expect(sockets.map(s => s.sent.length)).toEqual([1, 1, 1]);
  shopClient.leave();
  vi.advanceTimersByTime(1);
  expect(sockets.map(s => s.sent[1])).toEqual(['ping', undefined, 'ping']);
  expect(useShopMarket.getState()).toMatchObject({ status: 'idle', shops: [], online: 0 });
  expect(useAssist.getState().online).toBe(1);
  expect(useTrade.getState().online).toBe(3);
});

it('断开后只重连一次并刷新头像，重新连接、离开和卸载均隔离旧回调', () => {
  assistClient.connect('甲', 'old');
  const old = sockets[0];
  old.open();
  old.onerror?.();
  expect(useAssist.getState().error).toBe('连接错误');
  old.close();
  expect(assistClient.isOpen()).toBe(false);
  localStorage.setItem('drpg-chat-avv', '8');
  vi.advanceTimersByTime(1999);
  expect(sockets).toHaveLength(1);
  vi.advanceTimersByTime(1);
  const retry = sockets[1];
  expect(retry.url).toBe(old.url.replace('avv=7', 'avv=8'));
  expect(useAssist.getState().error).toBeNull();
  const { onopen, onmessage, onclose, onerror } = retry;
  assistClient.connect('乙', 'new');
  expect(retry.readyState).toBe(3);
  const current = sockets[2];
  expect(current.url).toContain('token=new');
  current.open();
  onopen?.();
  onmessage?.({ data: '{"type":"hello","online":44}' });
  onerror?.();
  onclose?.();
  vi.advanceTimersByTime(25000);
  expect(useAssist.getState()).toMatchObject({ status: 'connected', online: 0, error: null });
  expect(sockets.map(s => s.sent)).toEqual([[], [], ['ping']]);
  current.close();
  assistClient.leave();
  vi.advanceTimersByTime(30000);
  expect(sockets).toHaveLength(3);
  expect(useAssist.getState().status).toBe('idle');
  expect(vi.getTimerCount()).toBe(0);
});

it('交易断线后 hello 仍按记录对账，已托管的出价不重复扣款或交付', () => {
  const record = {
    id: 'R1', listingId: 'L1', offerId: 'O1', sellerId: 'other', buyerId: 'me',
    currency: '乐园币', price: 20, item: { name: '药剂', category: '消耗品', quantity: 1 },
  };
  localStorage.setItem('drpg-trade-applied', '["existing"]');
  useItems.setState({ items: [], currency: { ...useItems.getState().currency, 乐园币: 100 } });
  tradeClient.connect('客人', 'trade');
  sockets[0].open();
  expect(tradeClient.makeOffer('L1', 20, '出价', '乐园币')).toBe(true);
  const { clientToken } = JSON.parse(sockets[0].sent[0]);
  sockets[0].receive({ type: 'offer_added', listingId: 'L1', offer: { id: 'O1', clientToken } });
  expect(useItems.getState().currency.乐园币).toBe(80);
  sockets[0].close();
  vi.advanceTimersByTime(2000);
  sockets[1].open();
  const hello = { type: 'hello', you: { playerId: 'me' }, listings: [], history: [record] };
  sockets[1].receive(hello);
  sockets[1].receive(hello);
  vi.advanceTimersByTime(8000);
  expect(useItems.getState().items).toMatchObject([{ name: '药剂', quantity: 1 }]);
  expect(useItems.getState().currency.乐园币).toBe(80);
  expect(localStorage.getItem('drpg-trade-coin-escrow')).toBe('{}');
});
