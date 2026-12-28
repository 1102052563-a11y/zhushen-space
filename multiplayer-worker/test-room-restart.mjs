// 真正销毁并重建独立 Miniflare 服务。每次使用测试专属临时目录，绝不读取用户房间。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localWorker } from './local.mjs';

function connect(url, pid, clientKey, resumeId) {
  const target = new URL(url + '/ws');
  target.protocol = 'ws:';
  target.searchParams.set('pid',pid);
  target.searchParams.set('clientKey',clientKey);
  target.searchParams.set('want','play');
  if (resumeId) target.searchParams.set('resumeId',resumeId);
  const ws = new WebSocket(target);
  const events = [];
  const waiters = new Set();
  const closed = new Promise(resolve => ws.addEventListener('close',resolve,{once:true}));
  ws.addEventListener('message',e => {
    const msg = JSON.parse(e.data);
    events.push(msg);
    for (const onMessage of waiters) onMessage(msg);
  });
  async function expect(type, pred = () => true) {
    return new Promise((resolve,reject) => {
      function finish(message, error) {
        clearTimeout(timer);
        waiters.delete(onMessage);
        if (error) reject(error);
        else resolve(message);
      }
      function onMessage(m) {
        if (m.type === 'error') finish(null, Error(m.reason));
        if (m.type === type && pred(m)) finish(m);
      }
      const timer = setTimeout(() => finish(null,Error('没有收到 ' + type)),6000);
      waiters.add(onMessage);
      for (const msg of events) onMessage(msg);
    });
  }
  return { expect, send:m=>ws.send(JSON.stringify(m)), close:async () => { ws.close(); await closed; } };
}

test('本地服务完全重启后，原房主从相同邀请码恢复到已确认的检查点', { timeout:35000 }, async () => {
  const root = realpathSync(dirname(fileURLToPath(import.meta.url)));
  const folder = mkdtempSync(join(root,'.room-restart-test-'));
  const hostId = crypto.randomUUID(), hostKey = crypto.randomUUID();
  const guestId = crypto.randomUUID(), guestKey = crypto.randomUUID();
  const saveId = crypto.randomUUID();
  let worker;
  try {
    worker = await localWorker(0, folder);
    const rooms = (await worker.ready).origin + '/api/multiplayer/rooms';
    const created = await fetch(rooms, { method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({hostId,clientKey:hostKey,name:'独立房间续玩',mode:'adventure'}) });
    assert.equal(created.status,200);
    const {roomId} = await created.json();
    const url = rooms + '/' + roomId;
    const host = connect(url,hostId,hostKey);
    const guest = connect(url,guestId,guestKey);
    await host.expect('room_state');
    const seat = (await guest.expect('room_state')).you.seatId;
    guest.send({type:'sync_card',snapshot:{name:'沈岚',skills:['医术']}});
    await host.expect('player_snapshots',m => m.seats.some(s => s.snapshot?.name === '沈岚'));
    host.send({type:'lock_turn',turnId:0,revision:0,requestId:'first'});
    await host.expect('turn_updated',m => m.turn.requestId === 'first');
    host.send({type:'publish_world_snapshot',requestId:'first',startNext:true,payload:{
      turnId:0,narrative:'远处一盏灯亮起。',world:{misc:{worldTime:'夜半'}}}});
    await guest.expect('turn_started',m=>m.turn.turnId===1);
    host.send({type:'save_room',saveId,turnId:1,revision:0});
    assert.equal((await host.expect('room_saved')).saveId,saveId);
    assert.equal((await guest.expect('room_saved')).saveId,saveId);
    guest.send({type:'submit_input',turnId:1,actionId:'after-save',text:'此举晚于检查点'});
    await host.expect('turn_updated',m => m.turn.inputs[seat]?.actionId === 'after-save');
    // 未主动关房，重建运行时后存储中的 live 状态与目标检查点不同。
    await guest.close();
    await host.close();
    await worker.dispose();
    worker = undefined;

    worker = await localWorker(0, folder);
    const url2 = (await worker.ready).origin + '/api/multiplayer/rooms/' + roomId;
    const resumed = connect(url2,hostId,hostKey,saveId);
    const savedRoom = (await resumed.expect('room_state')).room;
    assert.equal(savedRoom.resumedFrom,saveId);
    assert.equal(savedRoom.roomId,roomId);
    assert.equal(savedRoom.turn.turnId,1);
    assert.deepEqual(savedRoom.turn.inputs,{});
    assert.ok(savedRoom.seats[0].offlineUntil > Date.now() + 540000);
    const info = await fetch(url2).then(r => r.json());
    assert.equal(info.room.resumedFrom,saveId);
    const back = connect(url2,guestId,guestKey);
    assert.equal((await back.expect('room_state')).you.seatId,seat);
    assert.deepEqual((await back.expect('player_snapshots')).seats[0].snapshot.skills,['医术']);
    assert.equal((await back.expect('world_snapshot')).payload.world.misc.worldTime,'夜半');
    assert.equal((await back.expect('narrative_log')).entries[0].content,'远处一盏灯亮起。');
    resumed.send({type:'close_room'});
    await back.expect('room_closed');
    await Promise.all([resumed.close(),back.close()]);
    const deleted = await fetch(url2 + '/delete-save', {method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({playerId:hostId,clientKey:hostKey,saveId})});
    assert.equal(deleted.status,200);
    assert.equal((await deleted.json()).ok,true);
  } finally {
    await worker?.dispose();
    const target = realpathSync(folder);
    assert.equal(dirname(target),root);
    assert.equal(target,folder);
    assert.ok(basename(target).startsWith('.room-restart-test-'));
    await rm(target,{recursive:true,maxRetries:6,retryDelay:150});
  }
});
