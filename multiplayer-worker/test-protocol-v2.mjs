// 联机后端协议集成测试：用 Miniflare 在随机本机端口启动主版本房间，
// 模拟 房主 + 2 来宾 + 中途加入者 走完整 WS 协议，断言广播/中继/补看/权限。
// 跑法：在 multiplayer-worker/ 下  ->  node test-protocol-v2.mjs
// 仅测后端协议（建房/回合/世界快照/战斗/relay 赠予分享/补看/权限/重连），不测前端 UI。
import { localWorker } from './local.mjs';

let pass = 0, fail = 0;
const log = (...a) => console.log(...a);
function check(cond, label) { if (cond) { pass++; log('  PASS', label); } else { fail++; log('  FAIL', label); } }

function mkClient(WS_BASE, roomId, pid, name, want, clientKey, resumeId) {
  const url = `${WS_BASE}/api/multiplayer/rooms/${roomId}/ws?pid=${encodeURIComponent(pid)}&name=${encodeURIComponent(name)}&want=${want}`;
  const ws = new WebSocket(url + (clientKey ? '&clientKey=' + encodeURIComponent(clientKey) : '') +
    (resumeId ? '&resumeId=' + encodeURIComponent(resumeId) : ''));
  const msgs = [];
  const waiters = [];
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    msgs.push(m);
    for (let i = waiters.length - 1; i >= 0; i--) { if (waiters[i].pred(m)) { waiters[i].resolve(m); waiters.splice(i, 1); } }
  });
  const ready = new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  return {
    ws, msgs, ready,
    send: (o) => ws.send(JSON.stringify(o)),
    waitFor: (pred, timeout = 4000) => new Promise((resolve, reject) => {
      const hit = msgs.find(pred); if (hit) return resolve(hit);
      const w = { pred, resolve }; waiters.push(w);
      setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1); reject(new Error('timeout: ' + pred)); }, timeout);
    }),
    close: () => { try { ws.close(); } catch {} },
  };
}
function closing(ws) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error("旧连接一直未关闭")), 4000);
    ws.addEventListener("close", e => { clearTimeout(timeout); resolve(e.code); }, { once:true });
  });
}

let worker;
async function main() {
  worker = await localWorker(0);
  const BASE = (await worker.ready).origin;
  const WS_BASE = BASE.replace(/^http/, 'ws');
  log('worker up at', BASE);

  // 0. 健康检查
  const diag = await fetch(`${BASE}/api/multiplayer/diagnostics`).then((r) => r.json());
  check(diag.ok === true, '诊断 diagnostics ok');
  for (const origin of ['http://127.0.0.1:15748', 'http://127.0.0.1:15749',
                        'http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost']) {
    const r = await fetch(BASE + '/api/multiplayer/rooms', { headers:{ Origin:origin } });
    check(r.ok && r.headers.get('Access-Control-Allow-Origin') === origin &&
          (await r.json()).protocolVersion === 2, '允许主版本机客户端 ' + origin);
  }
  const other = await fetch(BASE + '/api/multiplayer/rooms', { headers:{ Origin:'http://127.0.0.1:14748' } });
  check(other.status === 403, '主版本机房间与独立版来源隔离');
  await other.text();

  for (const feature of ["chat", "trade", "assist", "shop"]) {
    const response = await fetch(BASE + "/api/" + feature + "/info");
    check(response.status === 404, feature + " 与本机房间服务隔离");
    await response.text();
  }
  for (const route of ["/api/arena-world/ws", "/api/arena-world/info"]) {
    const response = await fetch(BASE + route);
    check(response.status === 404, "已移除接口 " + route);
    await response.text();
  }

  // 1. 建房（组队讨伐 raid 模式）
  const hostId = 'host-' + Math.random().toString(36).slice(2, 8);
  const hostKey = crypto.randomUUID(), guestKey = crypto.randomUUID();
  const created = await fetch(`${BASE}/api/multiplayer/rooms`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostId, clientKey:hostKey, hostName: '房主阿强', name: '讨伐测试房', maxSeats: 4, mode: 'raid' }),
  }).then((r) => r.json());
  const roomId = created.roomId;
  check(!!roomId, '建房成功 roomId=' + roomId);
  check(created.room?.mode === 'raid', '房间 mode=raid 已持久化（新后端字段）');

  // 2. GET 房间信息带 mode
  const info = await fetch(`${BASE}/api/multiplayer/rooms/${roomId}`).then((r) => r.json());
  check(info.room?.mode === 'raid', 'GET 房间信息 mode=raid');

  // 3. 房主连入
  const host = mkClient(WS_BASE, roomId, hostId, '房主阿强', 'play', hostKey);
  await host.ready;
  const hrs = await host.waitFor((m) => m.type === 'room_state');
  check(hrs.you?.role === 'host', '房主 role=host');
  check([created.room, info.room, hrs.room].every(r => r.protocolVersion === 2), '新版建房、房间详情、WS 欢迎消息均标明版本 2');
  const forged = mkClient(WS_BASE, roomId, hostId, '冒名用户', 'play');
  check(await forged.ready.then(() => false, () => true), '凭证房不能绕过校验退回旧连接');
  forged.close();

  // 4. 两个来宾连入并入座
  const g1id = 'g1-' + Math.random().toString(36).slice(2, 8);
  const g2id = 'g2-' + Math.random().toString(36).slice(2, 8);
  const g1 = mkClient(WS_BASE, roomId, g1id, '小红', 'play', guestKey);
  const g2 = mkClient(WS_BASE, roomId, g2id, '小明', 'play', crypto.randomUUID());
  await g1.ready; await g2.ready;
  const g1rs = await g1.waitFor((m) => m.type === 'room_state');
  const g2rs = await g2.waitFor((m) => m.type === 'room_state');
  check(g1rs.you?.role === 'player' && !!g1rs.you?.seatId, '来宾1 入座为 player');
  check(g2rs.you?.role === 'player' && !!g2rs.you?.seatId, '来宾2 入座为 player');
  const seat1 = g1rs.you.seatId, seat2 = g2rs.you.seatId;
  const joined = await host.waitFor(m => m.type === 'seats_updated' && m.seats.length === 2);
  check(!!joined, '房主收到 seats_updated（有人入座）');
  g1.send({ type: "sync_card", snapshot: { name: "小红", skills: ["格挡"] } });
  const prepared = await host.waitFor(m => m.type === 'player_snapshots' && m.seats.some(s => s.snapshot?.skills[0] === '格挡'));
  check(!!prepared, '未提交剧情行动已同步战斗卡');

  // 5. 房主开回合 → 来宾收到 turn_started
  host.send({ type: 'start_turn' });
  const ts1 = await g1.waitFor((m) => m.type === 'turn_started');
  check(ts1.turn?.phase === 'collecting', '来宾1 收到 turn_started(collecting)');

  // 6. 来宾提交行动+角色卡 → 房主收到 turn_updated + player_snapshots(带卡)
  const turnId = ts1.turn.turnId;
  g1.send({ type: 'submit_input', turnId, actionId: 'sword', text: '我挥剑斩向BOSS', snapshot: { name: '小红', attrs: { str: 30 }, skills: [{ id: 's1', name: '斩击' }], items: [{ name: '回血丹' }] } });
  g2.send({ type: 'submit_input', turnId, actionId: 'fire', text: '我放火球', snapshot: { name: '小明', attrs: { int: 40 }, skills: [], items: [] } });
  const tu = await host.waitFor((m) => m.type === 'turn_updated' && m.turn?.inputs && Object.keys(m.turn.inputs).length === 2);
  check(!!tu, '房主收到 turn_updated（含来宾行动文本）');
  const ps = await host.waitFor((m) => m.type === 'player_snapshots' && m.seats?.some((s) => s.snapshot?.name === '小红'));
  check(!!ps, 'player_snapshots 携带来宾角色卡（房主据此组装 MP_ 战斗角色）');

  // 7. 房主广播世界快照（含正文）→ 来宾收到 world_snapshot + turn_resolved；transcript 累积
  const requestId = 'first-turn';
  host.send({ type: 'lock_turn', turnId, requestId, revision: tu.turn.revision });
  await host.waitFor(m => m.type === 'turn_updated' && m.turn?.phase === 'generating' && m.turn.requestId === requestId);
  host.send({ type: 'publish_world_snapshot', requestId, startNext: false, payload: { turnId, narrative: 'BOSS被你们打得节节败退……', turnUser: '【全队行动】小红斩击 / 小明火球', world: { npc: {}, faction: {}, misc: {} } } });
  const ws1 = await g1.waitFor((m) => m.type === 'world_snapshot' && !m.replay);
  check(ws1.payload?.narrative?.includes('节节败退'), '来宾1 收到本回合正文 world_snapshot');
  const tr1 = await g1.waitFor((m) => m.type === 'turn_resolved');
  check(tr1.turn?.phase === 'resolved', '来宾1 收到 turn_resolved');
  host.send({type:'refresh_world',requestId,world:{npcs:{guard:'离开'},factions:{},misc:{}}});
  const refreshed = await g1.waitFor(m => m.type === 'world_snapshot' && m.replay && m.payload.world?.npcs?.guard === '离开');
  check(refreshed.payload.narrative === ws1.payload.narrative && refreshed.payload.turnId === turnId,
    '普通房演化完成后单独同步世界，不重复新正文');

  // 8. 房主广播战斗快照 → 来宾收到 combat_snapshot（观战）
  host.send({ type: 'publish_combat_snapshot', payload: { battle: { active: true, round: 1, order: ['B1', 'MP_' + seat1, 'BOSS'] } } });
  const cs1 = await g1.waitFor((m) => m.type === 'combat_snapshot');
  check(cs1.payload?.battle?.round === 1, '来宾1 收到 combat_snapshot');

  // 9. 来宾提交战斗出手 → 房主收到 combat_action_updated（带 seatId 用于结算）
  g1.send({ type: 'submit_combat_action', payload: { kind: 'attack', targetIds: ['BOSS'] } });
  const cau = await host.waitFor((m) => m.type === 'combat_action_updated' && m.seatId === seat1);
  check(cau.payload?.kind === 'attack', '房主收到来宾1 的 combat_action_updated');

  // 10. relay：房主广播 raid_boss → 来宾收到 relayed(from=host)
  host.send({ type: 'relay', event: 'raid_boss', payload: { name: '噬渊魔龙', difficulty: 'nightmare' } });
  const rb = await g1.waitFor((m) => m.type === 'relayed' && m.event === 'raid_boss');
  check(rb.payload?.name === '噬渊魔龙' && rb.from?.role === 'host', '来宾1 收到 relayed raid_boss（from 房主）');

  // 11. relay：来宾1 赠予来宾2 → relayed 带发送者座位信息
  g1.send({ type: 'relay', event: 'gift_offer', payload: { toPlayerId: g2id, items: [{ name: '回血丹' }] } });
  const gift = await g2.waitFor((m) => m.type === 'relayed' && m.event === 'gift_offer');
  check(gift.from?.seatId === seat1 && gift.payload?.toPlayerId === g2id, '来宾2 收到 relayed gift_offer（from 来宾1）');

  // 12. 房间聊天弹幕 → 全员收到 room_comment
  g2.send({ type: 'send_room_comment', text: '稳住能赢！' });
  const cm = await g1.waitFor((m) => m.type === 'room_comment' && m.comment);
  check(cm.comment?.text === '稳住能赢！', '来宾1 收到 room_comment');

  // 13. 权限：来宾尝试 start_turn → 被拒 forbidden
  g1.send({ type: 'start_turn' });
  const den = await g1.waitFor((m) => m.type === 'error' && m.error === 'forbidden');
  check(!!den, '来宾 start_turn 被拒（仅房主）');

  // 14. 中途加入：一次性补全 room_state + world(replay) + narrative_log + combat + comments backlog
  const lateId = 'late-' + Math.random().toString(36).slice(2, 8);
  const late = mkClient(WS_BASE, roomId, lateId, '迟到道友', 'play', crypto.randomUUID());
  await late.ready;
  await late.waitFor((m) => m.type === 'room_state');
  const lw = await late.waitFor((m) => m.type === 'world_snapshot' && m.replay === true);
  check(lw.payload.world?.npcs?.guard === '离开', '中途加入者收到演化后的 world_snapshot(replay=true)');
  const ln = await late.waitFor((m) => m.type === 'narrative_log');
  check(ln.entries?.length >= 1 && ln.entries.some((e) => String(e.content).includes('节节败退')), '中途加入者收到 narrative_log 补看正文');
  const lc = await late.waitFor((m) => m.type === 'combat_snapshot');
  check(!!lc, '中途加入者收到 combat_snapshot');
  const lb = await late.waitFor((m) => m.type === 'room_comment' && m.backlog);
  check(lb.backlog?.length >= 1, '中途加入者收到弹幕 backlog');

  // 15. 同 pid 重连 → 踢掉旧连接
  const closed = closing(g1.ws);
  const g1b = mkClient(WS_BASE, roomId, g1id, '小红', 'play', guestKey);
  await g1b.ready;
  check(await closed === 4001, '来宾1 旧连接在同 pid 重连时被踢，关闭码 4001');
  const replacement = await g1b.waitFor(m => m.type === 'room_state');
  check(replacement.you.seatId === seat1, '接替连接继承原座位');

  // 来宾正常掉线经过与真实浏览器相同的回调，房主锁定期间断开也不能丢失原稿。
  host.send({ type:'start_turn' });
  const second = await g1b.waitFor(m => m.type === 'turn_started' && m.turn.turnId === 2);
  g1b.send({ type:'submit_input', turnId:second.turn.turnId, actionId:'g1-second', text:'举盾' });
  const entered = await host.waitFor(m => m.type === 'turn_updated' && m.turn?.inputs[seat1]?.actionId === 'g1-second');
  const secondId = 'second-turn';
  host.send({ type:'lock_turn', turnId:2, revision:entered.turn.revision, requestId:secondId });
  await g1b.waitFor(m => m.type === 'turn_updated' && m.turn.requestId === secondId);
  g1b.close();
  const gone = await host.waitFor(m => m.type === 'seats_updated' && m.seats.some(s => s.seatId === seat1 && s.offlineUntil));
  check(!!gone, '锁定后掉线仍然为原玩家保留座位');
  const g1c = mkClient(WS_BASE, roomId, g1id, '小红', 'play', guestKey);
  const resumed = await g1c.waitFor(m => m.type === 'room_state');
  check(resumed.you.seatId === seat1 && resumed.room.turn.inputs[seat1].actionId === 'g1-second' &&
        resumed.room.turn.requestId === secondId && resumed.room.turn.phase === 'generating', '来宾原席位、生成锁和行动均保持');
  g1c.send({ type:'submit_input', turnId:2, actionId:'late', text:'迟到' });
  check(!!await g1c.waitFor(m => m.type === 'error' && m.actionId === 'late'), '锁定后拒绝新输入');
  const result = { type:'publish_world_snapshot', startNext:true, requestId:secondId,
    payload:{ turnId:2, world:{ round:2 }, povMode:true },
    finals:[{toSeatId:seat1, roundId:'pov:2:1', text:'个人见闻'}] };
  host.send(result);
  const branch = await g1c.waitFor(m => m.type === 'pov_delivery' && m.requestId === secondId);
  check(branch.payload.text === '个人见闻', '终稿随本次结算送达');
  check(!!await g1c.waitFor(m => m.type === 'turn_started' && m.turn.turnId === 3), '结算成功自动开始下一轮');
  host.send(result);
  check(!!await host.waitFor(m => m.type === 'error' && m.requestId === secondId), '拒绝重复结算');
  host.close();
  check(!!await g2.waitFor(m => m.type === 'host_presence' && m.hostOfflineUntil), '房主掉线时全房可见暂停');
  const back = mkClient(WS_BASE, roomId, hostId, '房主阿强', 'play', hostKey);
  const restored = await back.waitFor(m => m.type === 'room_state');
  check(restored.room.lastRequestId === secondId && restored.room.turn.turnId === 3, '房主恢复后能核对最后一次成功提交');

  // 16. 房主关房 → 其他人收到 room_closed
  back.send({ type: 'close_room' });
  const rc = await g2.waitFor((m) => m.type === 'room_closed');
  check(!!rc, '来宾2 收到 room_closed');

  [host, back, g1, g1b, g1c, g2, late].forEach((c) => c.close());
  await verifyPrivateRoom(BASE, WS_BASE);
  await verifyLegacyRoom(BASE, WS_BASE);
}

async function verifyLegacyRoom(base, socketBase) {
  const url = base + '/api/multiplayer/rooms';
  const hostId = crypto.randomUUID();
  const { room, roomId } = await fetch(url, {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hostId})
  }).then(r => r.json());
  const host = mkClient(socketBase, roomId, hostId, '旧房主', 'play');
  const guest = mkClient(socketBase, roomId, 'guest', '队友', 'play', crypto.randomUUID());
  await Promise.all([host.ready, guest.ready]);
  const state = await guest.waitFor(m => m.type === 'room_state');
  const seat = state.you.seatId;
  const info = await fetch(url + '/' + roomId).then(r => r.json());
  const list = await fetch(url).then(r => r.json());
  check(list.protocolVersion === 2 &&
    [room, state.room, info.room, list.rooms.find(r => r.roomId === roomId)].every(r => r?.protocolVersion === 1),
    '新版服务区分旧房，兼容连接不会更改房间版本');
  guest.send({type:'submit_input', turnId:0, actionId:'a1', text:'旧房来宾'});
  await host.waitFor(m => m.type === 'turn_updated' && m.turn.inputs[seat]?.actionId === 'a1');
  host.send({type:'publish_world_snapshot', requestId:'legacy1', startNext:false,
    payload:{turnId:1, narrative:'旧房已结算'}});
  const resolved = await guest.waitFor(m => m.type === 'world_snapshot');
  check(resolved.requestId === 'legacy1' && resolved.payload.narrative === '旧房已结算', '旧房兼容附带编号的行动和直接结算');
  host.send({type:'close_room'});
  await guest.waitFor(m => m.type === 'room_closed');
  host.close();
  guest.close();
}

async function verifyPrivateRoom(base, socketBase) {
  const url = base + '/api/multiplayer/rooms';
  const hostId = crypto.randomUUID(), hostKey = crypto.randomUUID(), playerKey = crypto.randomUUID();
  const { room, roomId } = await fetch(url, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({ hostId, clientKey:hostKey, hostName:'星河', privatePov:true, mode:'adventure' }),
  }).then(r => r.json());
  check(room?.privatePov === true && !('hostCredential' in room), '建房开启独立见闻，响应仅返回公开设置');
  const host = mkClient(socketBase,roomId,hostId,'星河','play',hostKey);
  const a = mkClient(socketBase,roomId,'alice','云岚','play',playerKey);
  const b = mkClient(socketBase,roomId,'bob','问风','play',crypto.randomUUID());
  const s = mkClient(socketBase,roomId,'watch','路人','watch',crypto.randomUUID());
  await Promise.all([host.ready,a.ready,b.ready,s.ready]);
  const state = await a.waitFor(m => m.type === 'room_state');
  const seat = state.you.seatId;
  await host.waitFor(m => m.type === 'seats_updated' && m.seats.length === 2);
  const list = await fetch(url).then(r => r.json());
  check(list.protocolVersion === 2 && list.rooms.some(r => r.roomId === roomId && r.protocolVersion === 2 &&
    r.privatePov && r.mode === 'adventure'), '大厅刷新后仍显示新版房间、共同冒险和独立见闻');
  a.send({ type:'submit_input', actionId:'my-action', turnId:0, text:'只给房主的行动',
    snapshot:{ name:'云岚', maxHp:90, skills:[{name:'只给房主的技能'}], items:['只给房主的背包'] } });
  const delivered = await host.waitFor(m => m.type === 'turn_updated' && m.turn.inputs[seat]?.actionId === 'my-action');
  check(delivered.turn.inputs[seat].text === '只给房主的行动', '房主能读取提交的行动');
  const peer = await b.waitFor(m => m.type === 'turn_updated' && m.turn.inputs[seat]);
  check(peer.turn.inputs[seat].hidden && peer.turn.inputs[seat].text === '已提交', '队友仅看见提交进度');
  const overview = await b.waitFor(m => m.type === 'player_snapshots' && m.seats.find(x => x.seatId === seat)?.snapshot);
  const card = overview.seats.find(x => x.seatId === seat).snapshot;
  check(card.hidden && card.maxHp === 90 && card.skillCount === 1 && !card.skills && !card.items, '公开战力概况无技能和物资明细');
  const info = await fetch(url + '/' + roomId).then(r => r.json());
  check(info.room.turn.inputs[seat].hidden && !JSON.stringify(info).includes('只给房主'), '房间 HTTP 信息按旁观者投影');
  const checkId = crypto.randomUUID();
  host.send({ type:'open_check',turnId:1,check:{ id:checkId, action:'穿过侧门',skill:'隐匿',lead:seat,leadName:'云岚',
    modifier:3,edge:'norm',helpEdge:'adv',dc:15 } });
  await a.waitFor(m => m.type === 'turn_updated' && m.turn.check?.id === checkId);
  a.send({ type:'choose_check',turnId:1,checkId,choice:'lead' });
  b.send({ type:'choose_check',turnId:1,checkId,choice:'help' });
  await host.waitFor(m => m.type === 'turn_updated' && m.turn.revision === 4);
  host.send({ type:'roll_check',turnId:1,checkId });
  const publicRoll = await s.waitFor(m => m.type === 'turn_updated' && m.turn.check?.result);
  check(publicRoll.turn.check.result.dice.length === 2 && publicRoll.turn.check.result.helpers[0] === '问风', '旁观者可见统一投点和协助者');
  const requestId = crypto.randomUUID();
  host.send({ type:'lock_turn', requestId, turnId:1, revision:publicRoll.turn.revision });
  await host.waitFor(m => m.type === 'turn_updated' && m.turn.requestId === requestId);
  host.send({ type:'relay',event:'pov_outline',payload:{toSeatId:seat,outline:'只给房主和云岚的大纲'} });
  await a.waitFor(m => m.type === 'relayed' && m.event === 'pov_outline');
  a.send({ type:'relay',event:'pov_draft',payload:{seatId:seat,draft:'只给房主的初稿'} });
  await host.waitFor(m => m.type === 'relayed' && m.event === 'pov_draft');
  host.send({ type:'publish_world_snapshot',requestId,startNext:true,
    payload:{ turnId:1,povMode:true,world:{time:'夜'},turnUser:'只给房主的全队输入',narrative:'只给房主的全文',publicSummary:'钟声响起' },
    finals:[{ roundId:'pov:1:1',toSeatId:seat,text:'只给房主和云岚的见闻' }] });
  await Promise.all([a,b,s].map(ws => ws.waitFor(m => m.type === 'turn_started' && m.turn.turnId === 2)));
  check(a.msgs.some(m => m.type === 'pov_delivery'), '个人见闻送达对应玩家');
  check([b,s].every(ws => !JSON.stringify(ws.msgs).includes('只给房主')), '其他玩家及旁观者全程未收到角色卡明细、他人行动和私人稿件');
  const world = await s.waitFor(m => m.type === 'world_snapshot');
  check(world.payload.publicSummary === '钟声响起' && world.payload.lastCheck.turnId === 1, '共享摘要带上一次检定结果');
  host.send({type:'refresh_world',requestId,world:{time:'清晨'}});
  const update = await s.waitFor(m => m.type === 'world_snapshot' && m.replay && m.payload.world?.time === '清晨');
  check(update.payload.publicSummary === '钟声响起' && update.payload.lastCheck.result.chosen === publicRoll.turn.check.result.chosen &&
    s.msgs.filter(m => m.type === 'turn_started').length === 1, '独立房补发世界不触发下一轮或改判');
  a.close();
  await host.waitFor(m => m.type === 'seats_updated' && m.seats.some(x => x.seatId === seat && x.offlineUntil));
  const back = mkClient(socketBase,roomId,'alice','云岚','play',playerKey);
  await back.ready;
  const recap = await back.waitFor(m => m.type === 'narrative_log');
  const branch = await back.waitFor(m => m.type === 'pov_delivery' && m.replay);
  const latest = await back.waitFor(m => m.type === 'world_snapshot' && m.replay);
  check(latest.payload.world.time === '清晨' && latest.payload.publicSummary === '钟声响起','独立房重连读到最新世界与原纪要');
  check(recap.entries.length === 1 && recap.entries[0].content === '钟声响起' && branch.payload.toSeatId === seat,
    '重连后分别补回公共摘要和本席位见闻');
  const saveId = crypto.randomUUID();
  host.send({type:'save_room',saveId,turnId:2,revision:0});
  const saved = await back.waitFor(m => m.type === 'room_saved' && m.saveId === saveId);
  check(saved.turnId === 2 && saved.savedAt > 0, '房间检查点写入后在席玩家收到同一保存编号');
  host.send({type:'close_room'});
  await s.waitFor(m => m.type === 'room_closed');
  for (const peer of [host,a,b,s,back]) peer.close();
  const resume = mkClient(socketBase,roomId,hostId,'星河','play',hostKey,saveId);
  await resume.ready;
  const restored = await resume.waitFor(m => m.type === 'room_state');
  check(restored.room.resumedFrom === saveId && restored.room.turn.turnId === 2 &&
    restored.room.lastCheck.result.chosen === publicRoll.turn.check.result.chosen, '主动关房后原房主恢复回合与判定');
  const seated = mkClient(socketBase,roomId,'alice','云岚','play',playerKey);
  await seated.ready;
  const story = await seated.waitFor(m => m.type === 'pov_delivery' && m.replay);
  check(story.payload.toSeatId === seat && story.payload.text === '只给房主和云岚的见闻',
    '凭据匹配的来宾继承原有席位和个人见闻');
  resume.send({type:'close_room'});
  await seated.waitFor(m => m.type === 'room_closed');
  resume.close();
  seated.close();
}

main()
  .then(() => log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`))
  .catch((e) => { fail++; console.error('HARNESS ERROR:', e); })
  .finally(async () => { await worker?.dispose(); process.exit(fail ? 1 : 0); });
