import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoomExchange } from './src/RoomExchange.js';

const sword = { id:'sword', name:'试炼剑', quantity:2, category:'武器', effect:'锋利', addedAt:10, tags:[] };
const helm = { id:'helm', name:'头盔', quantity:1, category:'防具', effect:'防御', addedAt:11, tags:[] };
const host = { role:'host', name:'主', playerId:'a', sessionId:'1' };
const player = { role:'player', name:'队友', playerId:'b', sessionId:'2', seatId:'S2' };
const outsider = { role:'player', name:'旁人', playerId:'c', sessionId:'3', seatId:'S3' };
const watcher = { role:'spectator', playerId:'d', sessionId:'4' };

function setup() {
  const room = {
    meta: { status:'open', hostName:host.name, hostId:host.playerId, hostSession:host.sessionId },
    seats:[{ ...player, snapshot:{ items:[{ ...helm, notes:'隐私' }] } }, { ...outsider, snapshot:{ items:[sword] } }],
  };
  const ws = [host, player, outsider, watcher].map(a => ({
    messages:[], deserializeAttachment: () => a,
    send(raw) { this.messages.push(JSON.parse(raw).payload); },
  }));
  const kv = new Map();
  const ctx = {
    getWebSockets: () => ws,
    storage: {
      get: async key => structuredClone(kv.get(key)), put: async (key, value) => kv.set(key, structuredClone(value)),
    },
  };
  const service = new RoomExchange(ctx);
  const send = (actor, op, msg = {}) => service.handle(actor, { type:'exchange', op, ...msg }, room);
  const last = (index = 0) => ws[index].messages.at(-1);
  const begin = async () => {
    await send(host, 'offer', { to:'b', item:{ ...sword, notes:'秘密', image:'图片' } });
    return last().trade.id;
  };
  const review = async () => {
    const id = await begin();
    await send(player, 'counter', { id, item:helm });
    return id;
  };
  const apply = async () => {
    const id = await review();
    await send(host, 'confirm', { id, item:sword });
    await send(player, 'confirm', { id, item:helm });
    return id;
  };
  return { service, room, ctx, ws, kv, send, last, begin, review, apply };
}

test('仅向当事人发送报价，不下发会话凭证、备注和图片，旁观者及过期连接无权参与', async () => {
  const { ws, send, last, begin } = setup();
  const id = await begin();
  assert.equal(last().trade.phase, 'offered');
  assert.deepEqual(last(), last(1));
  assert.doesNotMatch(JSON.stringify(last()), /sessionId|秘密|图片|隐私/);
  assert.deepEqual(ws[2].messages, []);
  await send(watcher, 'cancel', { id });
  await send({ ...player, sessionId:'old' }, 'counter', { id, item:helm });
  assert.equal(ws[3].messages.length, 0);
  await send(outsider, 'cancel', { id });
  assert.equal(last(2).kind, 'error');
  assert.equal(last().trade.phase, 'offered');
});

test('整组双向确认、双方应用后才可生成，互借期间禁止存档，任一方归还', async () => {
  const { service, send, last, review } = setup();
  const id = await review();
  assert.equal(last().trade.phase, 'review');
  assert.deepEqual(last().trade.parties.map(p => p.item.quantity), [2, 1]);
  await send(host, 'confirm', { id, item:sword });
  await send(host, 'confirm', { id, item:sword });
  assert.equal(last().trade.phase, 'review');
  await send(player, 'confirm', { id, item:helm });
  assert.equal(last().trade.phase, 'applying');
  await send(player, 'applied', { id });
  assert.equal(await service.pending(), true);
  await send(host, 'applied', { id });
  assert.equal(last().trade.phase, 'active');
  assert.equal(await service.pending(false), false);
  assert.equal(await service.pending(true), true);
  await send(player, 'cancel', { id });
  assert.equal(last().kind, 'ended');
  assert.equal(await service.pending(true), false);
  await send(host, 'applied', { id });
  assert.equal(last().kind, 'error');
});

test('同人并发邀约不会被后一笔覆盖，也不可修改对价', async () => {
  const { send, kv, last } = setup();
  await Promise.all([send(host, 'offer', { to:'b', item:sword }), send(outsider, 'offer', { to:'b', item:sword })]);
  assert.equal(kv.get('exchange').length, 1);
  assert.equal(last(2).kind, 'error');
  const id = last().trade.id;
  await send(host, 'counter', { id, item:sword });
  assert.equal(last().kind, 'error');
  await send(player, 'counter', { id, item:helm });
  await send(player, 'counter', { id, item:sword });
  assert.equal(last(1).kind, 'error');
  await send(host, 'confirm', { id, item:{ ...sword, quantity:1 } });
  assert.equal(last().kind, 'ended');
});

test('来宾库存中的物品已穿戴、移除、数量或属性变动，服务器强制取消', async () => {
  for (const replacement of [[], [{ ...helm, equipped:true }], [{ ...helm, quantity:2 }], [{ ...helm, effect:'不同' }]]) {
    const { room, send, last, review } = setup();
    const id = await review();
    await send(player, 'confirm', { id, item:helm });
    room.seats[0].snapshot.items = replacement;
    await send(host, 'confirm', { id, item:sword });
    assert.equal(last().kind, 'ended');
    assert.equal(last(1).kind, 'ended');
  }
});

test('拒绝不合规物品、虚假来宾报价、忙碌或离线、不允许自借', async () => {
  const { send, room, last, service } = setup();
  for (const patch of [{ equipped:true }, { locked:true }, { gems:[{}] }, { category:'消耗品' },
    { quantity:0 }, { quantity:1.2 }, { id:{ includes:1 } }, { id:'mp__mp_loan_x' }, { effect:'字'.repeat(3000) }]) {
    await send(host, 'offer', { to:'b', item:{ ...sword, ...patch } });
    assert.equal(last().kind, 'error');
  }
  await send(player, 'offer', { to:'a', item:sword });
  assert.equal(last(1).kind, 'error');
  await send(host, 'offer', { to:'a', item:sword });
  room.turn = { phase:'generating' };
  await send(host, 'offer', { to:'b', item:sword });
  room.turn = null;
  room.seats[0].offlineUntil = Date.now() + 60_000;
  await send(host, 'offer', { to:'b', item:sword });
  assert.equal(await service.pending(true), false);
});

test('拒绝、断线、换连接、关房、回档、超时都撤销且可在 DO 休眠后清理', async () => {
  for (const action of ['reject', 'disconnect', 'replace', 'close', 'restore', 'timeout']) {
    const { room, ctx, last, send, begin, apply, kv } = setup();
    const id = action === 'reject' ? await begin() : await apply();
    const resumed = new RoomExchange(ctx);
    if (action === 'reject') await send(player, 'cancel', { id });
    if (action === 'disconnect') await resumed.disconnect(player, room);
    if (action === 'replace') await resumed.sync({ ...player, sessionId:'new' }, room);
    if (action === 'restore') await resumed.restore(room);
    if (action === 'close') await resumed.close(room);
    if (action === 'timeout') kv.get('exchange')[0].expiresAt = Date.now() - 5;
    assert.equal(await resumed.pending(true), false, action);
    assert.equal(last().kind, 'ended', action);
    assert.equal(last().id, id, action);
  }
});
