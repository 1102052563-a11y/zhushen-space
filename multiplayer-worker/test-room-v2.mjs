// 仅在进程内运行。用可控时钟触发 Worker alarm，模拟同一房间的休眠与重连。
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomDO } from './src/RoomDO.js';
import { checkOutcome } from './src/RoomCheck.js';

class Socket {
  messages = [];
  send(data) { this.messages.push(JSON.parse(data)); }
  close(code) { this.closeCode = code; }
  serializeAttachment(value) { this.attachment = structuredClone(value); }
  deserializeAttachment() { return structuredClone(this.attachment); }
  last(type) { return this.messages.findLast(m => m.type === type); }
  get seat() { return this.last('room_state').you.seatId; }
}

async function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  const nativeResponse = globalThis.Response;
  const nativePair = globalThis.WebSocketPair;
  globalThis.WebSocketPair = class { client = {}; server = new Socket(); };
  globalThis.Response = class {
    constructor(body, init) { this.status = init?.status ?? 200; this.body = body; }
    async json() { return JSON.parse(this.body); }
  };
  t.after(() => { globalThis.Response = nativeResponse; globalThis.WebSocketPair = nativePair; });
  const sockets = new Set();
  const data = new Map();
  const storage = {
    async get(key) {
      return structuredClone(Array.isArray(key) ? new Map(key.map(k => [k, data.get(k)])) : data.get(key));
    },
    async put(key, value) {
      const obj = typeof key === 'string' ? { [key]: value } : key;
      for (const [k,v] of Object.entries(obj)) data.set(k, structuredClone(v));
    },
    async delete(key) { return data.delete(key); },
    async setAlarm(time) { this.alarm = time; },
    async deleteAlarm() { this.alarm = null; },
  };
  const ctx = { storage, acceptWebSocket: ws => sockets.add(ws), getWebSockets: () => [...sockets] };
  const env = { LOBBY: { idFromName: x => x, get: () => ({ fetch: async () => {} }) } };
  let room = new RoomDO(ctx, env);
  const url = 'http://127.0.0.1/';
  const keys = new Map();
  function key(pid) {
    if (!keys.has(pid)) keys.set(pid, crypto.randomUUID());
    return keys.get(pid);
  }
  await room.fetch({ url: url + 'init', headers: new Headers(), json: async () => ({
    hostId: 'h', roomId: 'test', maxSeats: 2, clientKey: options.keyless ? undefined : key('h'), ...options,
  }) });
  async function join(pid, want = 'play', resumeId = undefined) {
    const query = new URLSearchParams({ pid, want });
    if (!options.keyless) query.set('clientKey', key(pid));
    if (resumeId) query.set('resumeId', resumeId);
    const res = await room.fetch({ url: url + 'ws?' + query, headers: new Headers({ Upgrade: 'websocket' }) });
    if (res.status !== 101) return res.status;
    return [...sockets].at(-1);
  }
  async function drop(ws) {
    sockets.delete(ws);
    await room.webSocketClose(ws);
  }
  const send = (ws, msg) => room.webSocketMessage(ws, JSON.stringify(msg));
  const act = (ws, turnId, actionId, text = actionId) => send(ws, { type:'submit_input', turnId, actionId, text });
  return {
    host: await join('h'), join, drop, send, act, storage, sockets,
    async info() { return (await room.fetch({ url: url + 'info', headers: new Headers() })).json(); },
    resume: id => join('h', 'play', id),
    async remove(id) {
      return room.fetch({ url:url+'delete-save', headers:new Headers(), json:async () => ({ saveId:id, playerId:'h', clientKey:key('h') }) });
    },
    restart() { sockets.clear(); room = new RoomDO(ctx, env); },
    reload() { room = new RoomDO(ctx, env); },
    async advance(ms) { t.mock.timers.tick(ms); await room.alarm(); },
  };
}

test('进房独立同步角色卡，重连保持原席位、行动和卡，旧连接迟到的断开无效', async t => {
  const { host, join, send, act, drop, reload, storage } = await setup(t);
  const a = await join('a');
  const snapshot = { name:'小明', skills:['治疗'], items:['解药'] };
  await send(a, { type:'sync_card', snapshot });
  assert.equal(host.last('seats_updated').seats[0].hasCard, true);
  assert.deepEqual(host.last('player_snapshots').seats[0].snapshot, snapshot);
  assert.ok(!host.last('turn_updated'));
  await act(a, 0, 'a1');
  await drop(a);
  assert.equal(host.last('seats_updated').seats[0].offlineUntil, Date.now() + 90000);
  assert.equal(storage.alarm, Date.now() + 90000);
  reload();
  const b = await join('a');
  assert.equal(b.seat, a.seat);
  assert.equal(b.last('room_state').room.turn.inputs[b.seat].actionId, 'a1');
  assert.deepEqual(b.last('player_snapshots').seats[0].snapshot, snapshot);
  assert.equal(storage.alarm, null);
  const c = await join('a');
  assert.equal(b.closeCode, 4001);
  await drop(b);
  assert.ok(!host.last('seats_updated').seats[0].offlineUntil);
  await act(c, 1, 'a2');
  const inputs = host.last('turn_updated').turn.inputs;
  assert.deepEqual(Object.keys(inputs), [a.seat]);
  assert.equal(inputs[a.seat].actionId, 'a2');
});

test('离席保留 90 秒，闹钟按最早到期时间重排，主动离开即时清除记录', async t => {
  const { host, join, send, act, drop, advance, reload, storage } = await setup(t);
  const a = await join('a'), b = await join('b');
  await act(a, 0, 'a1');
  await act(b, 0, 'b1');
  await drop(a);
  await advance(3000);
  await drop(b);
  assert.equal((await join('c')).last('room_state').you.role, 'spectator');
  reload();
  await advance(86999);
  assert.equal(host.last('seats_updated').seats.length, 2);
  await advance(1);
  assert.deepEqual(host.last('seats_updated').seats.map(s => s.seatId), [b.seat]);
  assert.deepEqual(Object.keys(host.last('turn_updated').turn.inputs), [b.seat]);
  assert.equal(storage.alarm, Date.now() + 3000);
  const back = await join('b');
  await send(back, { type:'leave_room' });
  await drop(back);
  assert.deepEqual(host.last('seats_updated').seats, []);
  assert.deepEqual(host.last('turn_updated').turn.inputs, {});
  assert.equal(storage.alarm, null);
});

test('重复投递、旧版包、过期版本及生成中的改稿均不能覆盖已确认输入', async t => {
  const { host, join, send, act } = await setup(t);
  const a = await join('a');
  await send(a, { type:'submit_input', text:'无编号' });
  assert.equal(a.last('error').error, 'forbidden');
  await act(a, 0, 'a1');
  await act(a, 1, 'a1', '重试');
  assert.equal(a.last('turn_updated').turn.revision, 1);
  assert.equal(a.last('turn_updated').turn.inputs[a.seat].text, 'a1');
  await act(a, 1, 'a2');
  await act(a, 1, 'a1');
  assert.equal(a.last('error').actionId, 'a1');
  await send(host, { type:'lock_turn', turnId:1, requestId:'old', revision:1 });
  assert.equal(host.last('error').requestId, 'old');
  await send(host, { type:'lock_turn', turnId:1, requestId:'r', revision:2 });
  assert.equal(a.last('turn_updated').turn.phase, 'generating');
  await act(a, 1, 'late');
  assert.equal(a.last('error').actionId, 'late');
  await send(host, { type:'start_turn' });
  assert.ok(!host.last('turn_started'));
  await send(host, { type:'unlock_turn', turnId:1, requestId:'other' });
  assert.equal(host.last('error').requestId, 'other');
  await send(host, { type:'unlock_turn', turnId:1, requestId:'r' });
  const turn = host.last('turn_updated').turn;
  assert.equal(turn.phase, 'collecting');
  assert.equal(turn.inputs[a.seat].actionId, 'a2');
});

test('房主断开解锁并暂停提交，重连恢复，第二次离线超时关房', async t => {
  const { host, join, send, act, drop, advance, reload } = await setup(t);
  const a = await join('a');
  await act(a, 0, 'first');
  await send(host, { type:'lock_turn', turnId:1, requestId:'r', revision:1 });
  await drop(host);
  assert.equal(a.last('host_presence').hostOfflineUntil, Date.now() + 90000);
  assert.equal(a.last('turn_updated').turn.phase, 'collecting');
  await act(a, 1, 'pause');
  assert.equal(a.last('error').actionId, 'pause');
  reload();
  const h = await join('h');
  assert.equal(a.last('host_presence').hostOfflineUntil, null);
  assert.equal(h.last('room_state').room.turn.inputs[a.seat].actionId, 'first');
  await drop(h);
  await advance(90000);
  assert.ok(a.last('room_closed'));
  assert.equal(await join('h'), 410);
});

test('房主和来宾旧连接在新一轮锁定后迟到关闭，不可解锁或标记掉线', async t => {
  const { host, join, send, act, drop, reload, storage } = await setup(t);
  const old = await join('a');
  await act(old, 0, 'submitted');
  await send(host, { type:'lock_turn', turnId:1, requestId:'old', revision:1 });
  const live = await join('h');
  const back = await join('a');
  assert.equal(live.last('room_state').room.turn.phase, 'collecting');
  await send(live, { type:'lock_turn', turnId:1, requestId:'new', revision:1 });
  const n = back.messages.length;
  reload();
  await drop(host);
  await drop(old);
  assert.equal(back.messages.length, n);
  assert.equal(storage.alarm, null);
  await send(live, { type:'publish_world_snapshot', requestId:'new', startNext:true, payload:{ turnId:1, world:{} } });
  assert.equal(back.last('turn_started').turn.turnId, 2);
});

test('结算只提交一次，自动开下一回合，拒绝迟到行动并重放个人见闻', async t => {
  const { host, join, send, act, drop, reload } = await setup(t);
  const a = await join('a');
  await act(a, 0, 'a1');
  await send(host, { type:'lock_turn', turnId:1, requestId:'r', revision:1 });
  await drop(a);
  const result = { type:'publish_world_snapshot', requestId:'r', startNext:true,
    payload:{ turnId:1, narrative:'第一轮故事', world:{n:1} },
    finals:[{ toSeatId:a.seat, roundId:'pov:1:r', text:'只给甲' }] };
  await send(host, result);
  assert.deepEqual(host.messages.slice(-3).map(m => m.type), ['world_snapshot','turn_resolved','turn_started']);
  assert.equal(host.last('world_snapshot').requestId,'r');
  assert.equal(host.last('turn_started').turn.turnId, 2);
  reload();
  await send(host, result);
  assert.equal(host.last('error').requestId, 'r');
  const back = await join('a');
  assert.equal(back.last('room_state').room.lastRequestId, 'r');
  assert.equal(back.last('narrative_log').entries.length, 1);
  assert.equal(back.last('pov_delivery').payload.text, '只给甲');
  assert.ok(back.last('pov_delivery').replay);
  assert.ok(!(await join('b')).last('pov_delivery'));
  await act(back, 1, 'late');
  assert.equal(back.last('error').actionId, 'late');
  await act(back, 2, 'ok');
  assert.equal(host.last('turn_updated').turn.inputs[a.seat].actionId, 'ok');
});

test('房主可直接锁定空房第 0 轮，取消生成后重试，只有已结算回合允许手动开启下一轮', async t => {
  const { host, send } = await setup(t);
  const lock = { type:'lock_turn', turnId:0, requestId:'r', revision:0 };
  await send(host, lock);
  await send(host, { type:'unlock_turn', turnId:0, requestId:'r' });
  await send(host, { ...lock, requestId:'retry' });
  await send(host, { type:'publish_world_snapshot', requestId:'retry', startNext:false, payload:{ turnId:0, world:{} } });
  assert.equal(host.last('turn_resolved').turn.turnId, 0);
  assert.ok(!host.last('turn_started'));
  await send(host, { type:'start_turn' });
  assert.equal(host.last('turn_started').turn.turnId, 1);
});

test('独立见闻按当前角色和席位过滤行动、卡片、大纲、草稿、结算与各类补看', async t => {
  const { host, join, send, act, drop, reload, info } = await setup(t, { privatePov:true });
  const a = await join('a'), b = await join('b'), observer = await join('s','watch');
  const snapshot = { name:'青竹', maxHp:117, skills:[{ name:'私人技能' }], items:['私人背包'], equipment:['私人套装'] };
  await send(a, { type:'sync_card', snapshot });
  await act(a, 0, 'a1', '私人行动');
  await act(b, 1, 'b1', '仅乙知道');
  await act(b, 1, 'b1', '重试');
  const card = ws => ws.last('player_snapshots').seats.find(s => s.seatId === a.seat).snapshot;
  const hidden = { hidden:true, name:'青竹', maxHp:117, skillCount:1 };
  for (const ws of [a, host]) {
    assert.deepEqual(card(ws), snapshot);
    assert.equal(ws.last('turn_updated').turn.inputs[a.seat].text, '私人行动');
  }
  for (const ws of [b, observer]) {
    assert.deepEqual(card(ws), hidden);
    const other = ws.last('turn_updated').turn.inputs[a.seat];
    assert.ok(other.hidden && other.text === '已提交');
    assert.ok(!other.actionId);
  }
  assert.equal(b.last('turn_updated').turn.inputs[b.seat].actionId, 'b1');
  const roomInfo = (await info()).room;
  assert.equal(roomInfo.privatePov,true);
  assert.ok(!('hostCredential' in roomInfo));
  assert.ok(Object.values(roomInfo.turn.inputs).every(i => i.hidden));
  await drop(a);
  reload();
  const rejoined = await join('a');
  const room = rejoined.last('room_state').room;
  assert.deepEqual(card(rejoined),snapshot);
  assert.equal(room.turn.inputs[a.seat].text,'私人行动');
  assert.equal(room.turn.inputs[b.seat].hidden,true);
  await send(host, { type:'lock_turn', turnId:1, requestId:'priv', revision:2 });
  await send(host, { type:'relay', event:'pov_outline', payload:{ toSeatId:a.seat, outline:'私人大纲' } });
  assert.equal(rejoined.last('relayed').payload.outline,'私人大纲');
  await send(rejoined, { type:'relay', event:'pov_draft', payload:{ seatId:a.seat, draft:'私人初稿' } });
  assert.equal(host.last('relayed').payload.draft,'私人初稿');
  await send(host, { type:'publish_world_snapshot', requestId:'priv', payload:{ turnId:1, narrative:'私人结算' } });
  assert.equal(host.last('error').requestId,'priv');
  assert.ok(!observer.last('world_snapshot'));
  await send(host, { type:'publish_world_snapshot', requestId:'priv', startNext:true,
    payload:{turnId:1, world:{ worldTime:10 }, povMode:true, publicSummary:'一声钟响', turnUser:'私人输入', narrative:'私人结算'},
    finals:[{ toSeatId:a.seat, roundId:'pov:1:1', text:'私人终稿' }] });
  assert.equal(rejoined.last('pov_delivery').payload.text,'私人终稿');
  assert.equal(b.last('turn_resolved').turn.inputs[a.seat].hidden,true);
  assert.equal(observeSummary(observer),'一声钟响');
  await drop(b);
  reload();
  const back = await join('b');
  assert.equal(observeSummary(back),'一声钟响');
  assert.deepEqual(back.last('narrative_log').entries,[{ role:'assistant',content:'一声钟响' }]);
  assert.deepEqual(card(back),hidden);
  for (const ws of [b, back, observer]) assert.ok(!JSON.stringify(ws.messages).includes('私人'));
  for (const ws of [rejoined, observer]) assert.ok(!JSON.stringify(ws.messages).includes('仅乙知道'));
  await send(rejoined, { type:'send_room_comment', text:'我主动分享线索' });
  assert.equal(back.last('room_comment').comment.text,'我主动分享线索');

  function observeSummary(ws) { return ws.last('world_snapshot').payload.publicSummary; }
});

test('独立房无来宾输入时保留公共世界开场', async t => {
  const { host, join, send } = await setup(t, { privatePov:true });
  const a = await join('a');
  await send(host,{ type:'lock_turn', turnId:0, revision:0, requestId:'init' });
  await send(host,{ type:'publish_world_snapshot', requestId:'init', startNext:true, payload:{ turnId:0, narrative:'世界开场' } });
  assert.equal(a.last('world_snapshot').payload.narrative,'世界开场');
});

test('普通房保留共同剧情和完整卡片，分头大纲与初稿仍只投递指定玩家和房主', async t => {
  const { host, join, send } = await setup(t);
  const a = await join('a'), b = await join('b');
  await send(a, { type:'submit_input', turnId:0, actionId:'x', text:'我来开门', snapshot:{ skills:['开锁'] } });
  assert.equal(b.last('turn_updated').turn.inputs[a.seat].text,'我来开门');
  assert.deepEqual(b.last('player_snapshots').seats[0].snapshot.skills,['开锁']);
  await send(host,{ type:'relay', event:'pov_outline', payload:{ toSeatId:a.seat, outline:'夜行' } });
  await send(a,{ type:'relay', event:'pov_draft', payload:{ seatId:a.seat, draft:'捡到一枚徽章' } });
  assert.equal(a.last('relayed').event,'pov_outline');
  assert.equal(host.last('relayed').event,'pov_draft');
  assert.equal(b.last('relayed'),undefined);
});

const spec = {
  id:'check-1', lead:'HOST', leadName:'云程', skill:'调查', action:'破译石碑', dc:14, modifier:3, edge:'norm', helpEdge:'adv',
};
const select = choice => ({ type:'choose_check', turnId:1, checkId:spec.id, choice });
const roll = { type:'roll_check', turnId:1, checkId:spec.id };
const cancel = { ...roll, type:'cancel_check' };

test('联合检定需主判同意，公开掷骰只执行一次，取消生成不改判，下一轮只留上次结果', async t => {
  const { host, join, send, drop, reload } = await setup(t, { privatePov:true });
  const a = await join('a'), b = await join('b'), observer = await join('s','watch');
  await send(b, { type:'sync_card', snapshot:{name:'协助者'} });
  const open = { type:'open_check', turnId:0, check:{...spec, lead:a.seat, choices:{HOST:'help'}, result:{success:true}} };
  await send(host,open);
  const latest = () => host.last('turn_updated').turn;
  assert.equal(latest().turnId,1);
  assert.deepEqual(latest().check.choices,{});
  assert.ok(!latest().check.result);
  await send(host,roll);
  assert.equal(latest().revision,1);
  await send(observer,select('help'));
  await send(a,select('help'));
  await send(b,select('lead'));
  assert.equal(latest().revision,1);
  await send(a,select('lead'));
  await send(b,select('help'));
  await send(host,{ type:'lock_turn', requestId:'blocked', revision:3, turnId:1 });
  assert.equal(host.last('error').requestId,'blocked');
  await drop(a);
  await send(host,roll);
  assert.ok(!latest().check.result);
  await join('a');
  await send(host,roll);
  const check = latest().check;
  assert.equal(check.result.edge,'adv');
  assert.equal(check.result.dice.length,2);
  assert.equal(check.result.chosen,Math.max(...check.result.dice));
  assert.deepEqual(check.result.helpers,['协助者']);
  assert.deepEqual(observer.last('turn_updated').turn.check, check);
  for (const msg of [roll, cancel, {...open,turnId:1}, select('solo')]) await send(host,msg);
  assert.equal(latest().revision,4);
  for (const id of ['failed','success']) {
    await send(host,{ type:'lock_turn', requestId:id, revision:4, turnId:1 });
    assert.equal(latest().phase,'generating');
    assert.deepEqual(latest().check,check);
    if (id === 'failed') await send(host,{ type:'unlock_turn', requestId:id, turnId:1 });
  }
  await send(host,{ type:'publish_world_snapshot', requestId:'success', startNext:true,
    payload:{ turnId:1, povMode:true, publicSummary:'石碑升起', world:{} } });
  const finished = { ...check, turnId:1 };
  assert.deepEqual(observer.last('world_snapshot').payload.lastCheck,finished);
  assert.ok(!observer.last('turn_started').turn.check);
  reload();
  const spectator = await join('x','watch');
  assert.deepEqual(spectator.last('room_state').room.lastCheck,finished);
  assert.deepEqual(spectator.last('world_snapshot').payload.lastCheck,finished);
  assert.ok(!spectator.last('room_state').room.turn.check);
});

test('检定仅限共同冒险本轮，房主默认同意，待决可取消，离线队友不提供协助', async t => {
  const { host, join, send, drop } = await setup(t);
  const a = await join('a');
  await send(a,{ type:'open_check', turnId:0, check:spec });
  await send(host,{ type:'open_check', turnId:0, check:{...spec,dc:31} });
  assert.ok(!host.last('turn_updated'));
  await send(host,{ type:'open_check', turnId:0, check:spec });
  const latest = () => host.last('turn_updated').turn;
  assert.equal(latest().check.choices.HOST,'lead');
  await send(host,{...cancel,turnId:0});
  assert.ok(latest().check);
  await send(host,cancel);
  assert.ok(!latest().check);
  await send(host,{ type:'open_check', turnId:1, check:spec });
  await send(a,select('help'));
  await drop(a);
  await send(host,roll);
  assert.deepEqual(latest().check.result.helpers,[]);
  assert.equal(latest().check.result.dice.length,1);
});

test('讨伐房不启用剧情检定', async t => {
  const { host, send } = await setup(t, {mode:'raid'});
  await send(host,{ type:'open_check', turnId:0, check:spec });
  assert.ok(!host.last('turn_updated'));
  assert.ok(host.last('error'));
});

test('D20 优势和劣势分别取高低值，自然 1 与 20 优先于总值', () => {
  const dice = [1,20,20,1];
  const low = checkOutcome({ ...spec,edge:'dis',modifier:25 },[],()=>dice.shift());
  const high = checkOutcome({ ...spec,modifier:-20 },['助攻'],()=>dice.shift());
  assert.equal(low.chosen,1);
  assert.equal(low.success,false);
  assert.equal(high.chosen,20);
  assert.equal(high.success,true);
});

test('世界结算补发仅更新最近正文的世界，来宾和迟到的老回合都不能覆盖', async t => {
  const {host, join, send, reload, info} = await setup(t);
  const a = await join('a');
  const first = { type:'refresh_world', requestId:'first', world:{ npcs:{ guard:'离开' } } };
  await send(host,first);
  assert.ok(!a.last('world_snapshot'));
  await send(host,{type:'lock_turn', requestId:'first', turnId:0,revision:0});
  const published = {turnId:0,narrative:'门卫离开',turnUser:'打听消息',world:{npcs:{guard:'在场'}}};
  await send(host,{type:'publish_world_snapshot',requestId:'first',startNext:true,payload:published});
  await send(a,first);
  await send(host,{...first,world:null});
  assert.equal(a.last('world_snapshot').payload.world.npcs.guard,'在场');
  const before = (await info()).room.turn;
  const count = a.messages.length;
  await send(host,{...first,narrative:'重复',turnUser:'迟到',lastCheck:{},publicSummary:'额外数据'});
  assert.equal(a.messages.length, count+1);
  assert.deepEqual(a.last('world_snapshot'),{type:'world_snapshot',replay:true,payload:{...published,world:first.world}});
  assert.deepEqual((await info()).room.turn, before);
  reload();
  const b = await join('b');
  assert.equal(b.last('world_snapshot').payload.world.npcs.guard,'离开');
  assert.deepEqual(b.last('narrative_log').entries.map(e => e.content), ['打听消息','门卫离开']);
  await send(host,{type:'lock_turn', requestId:'second',turnId:1,revision:0});
  await send(host,{type:'publish_world_snapshot',requestId:'second',startNext:true,payload:{turnId:1,world:{npcs:{guard:'返回'}}}});
  await send(host,first);
  assert.equal(host.last('error').requestId,'first');
  assert.equal(b.last('world_snapshot').payload.world.npcs.guard,'返回');
});

test('独立见闻补发世界不重复发稿，不改纪要、检定、下一轮行动或个人见闻记录', async t => {
  const {host, join, act, send, reload, info, drop} = await setup(t,{privatePov:true});
  const a = await join('a');
  await send(host,{type:'open_check',turnId:0,check:spec});
  await send(host,roll);
  await send(host,{type:'lock_turn',requestId:'priv',turnId:1,revision:2});
  await send(host,{type:'publish_world_snapshot',requestId:'priv',startNext:true,
    payload:{turnId:1,povMode:true,publicSummary:'钟响',world:{time:'晨'}},
    finals:[{roundId:'pov:1:1',toSeatId:a.seat,text:'天台见闻'}]});
  const before = a.last('world_snapshot').payload;
  await act(a,2,'a2','查看城门');
  const turn = (await info()).room.turn;
  await send(host,{type:'refresh_world',requestId:'priv',world:{time:'午'},publicSummary:'覆盖',lastCheck:null});
  assert.equal(a.messages.filter(m => m.type === 'pov_delivery').length,1);
  assert.deepEqual(a.last('world_snapshot').payload,{...before,world:{time:'午'}});
  assert.equal(a.last('world_snapshot').replay,true);
  assert.deepEqual((await info()).room.turn,turn);
  await drop(a);
  reload();
  const back = await join('a');
  assert.equal(back.last('world_snapshot').payload.world.time,'午');
  assert.deepEqual(back.last('narrative_log').entries, [{role:'assistant',content:'钟响'}]);
  assert.equal(back.last('room_state').room.turn.inputs[back.seat].text,'查看城门');
  assert.equal(back.last('pov_delivery').payload.text,'天台见闻');
  assert.equal(back.messages.filter(m => m.type === 'pov_delivery').length,1);
});

const checkpoint = (saveId, turnId = 0, revision = 0) => ({ type:'save_room', saveId, turnId, revision });

test('独立见闻关房续玩恢复保存时的个人见闻、线索、卡片、世界和回合，并保留座位十分钟', async t => {
  const { host, join, send, resume, info, advance, restart } = await setup(t, {privatePov:true});
  const a = await join('a'), b = await join('b'), watcher = await join('spectator','watch');
  const story = '灯塔里的钥匙。'.repeat(7000);
  const card = {name:'萤火',items:['钥匙']};
  await send(a,{type:'sync_card',snapshot:card});
  await send(a,{type:'send_room_comment',text:'【共享线索】灯塔'});
  // 继续六轮以上将使活动房间自动清掉最早的见闻，检查点中的原件必须独立保存。
  for (let turnId = 0; turnId < 8; turnId++) {
    const requestId = 'round-' + turnId;
    await send(host,{type:'lock_turn',turnId,revision:0,requestId});
    await send(host,{type:'publish_world_snapshot',requestId,startNext:true,
      payload:{turnId,povMode:true,world:{npcs:{status:turnId}},publicSummary:'灯亮'+turnId},
      finals:[{roundId:'pov:'+turnId+':1',toSeatId:a.seat,text:turnId ? '旧时间线' : story}]});
    if (!turnId) await send(host,checkpoint('slot1',1));
  }
  assert.equal(a.last('room_saved').turnId,1);
  assert.equal(b.last('room_saved').saveId,'slot1');
  assert.equal(watcher.last('room_saved'),undefined);
  await send(a,{type:'sync_card',snapshot:{name:'新角色'}});
  await send(host,{type:'send_room_comment',text:'旧时间线'});
  await send(host,{type:'close_room'});
  restart();
  const back = await resume('slot1');
  const restored = back.last('room_state').room;
  assert.equal(restored.turn.turnId,1);
  assert.equal(restored.resumedFrom,'slot1');
  assert.equal((await info()).room.resumedFrom,'slot1');
  assert.equal(restored.seats[0].offlineUntil,Date.now()+600000);
  assert.equal(back.last('world_snapshot').payload.world.npcs.status,0);
  assert.deepEqual(back.last('narrative_log').entries,[{role:'assistant',content:'灯亮0'}]);
  assert.deepEqual(back.last('room_comment').backlog.map(c => c.text),['【共享线索】灯塔']);
  const returned = await join('a');
  assert.equal(returned.seat,a.seat);
  assert.equal(returned.messages.filter(m => m.type === 'pov_delivery').length,1);
  assert.equal(returned.last('pov_delivery').payload.text,story);
  assert.deepEqual(returned.last('player_snapshots').seats[0].snapshot,card);
  assert.ok(!(await join('other','watch')).last('pov_delivery'));
  await advance(599999);
  assert.equal((await info()).room.seats.length,2);
  await advance(1);
  assert.deepEqual((await info()).room.seats.map(s => s.seatId),[a.seat]);
});

test('在线房不可被覆盖，重启无连接时和房主超时后均能恢复，删除只接受指定检查点', async t => {
  const {host, join, send, resume, restart, remove, drop, advance} = await setup(t);
  const a = await join('a');
  await send(host,checkpoint('first'));
  assert.equal(await resume('first'),409);
  await drop(host);
  assert.equal(await resume('first'),409);
  assert.equal(a.closeCode,undefined);
  restart();
  const h = await resume('first');
  assert.equal(h.last('room_state').room.resumedFrom,'first');
  await send(h,checkpoint('missing-player'));
  assert.equal(h.last('error').saveId,'missing-player');
  const guest = await join('a');
  await send(h,checkpoint('second'));
  assert.equal(guest.last('room_saved').saveId,'second');
  await drop(h);
  await advance(90000);
  assert.equal(await resume('first'),404);
  const h2 = await resume('second');
  assert.equal(h2.last('room_state').room.resumedFrom,'second');
  assert.equal((await remove('first')).status,404);
  await send(h2,{type:'close_room'});
  assert.equal((await remove('second')).status,200);
  assert.equal(await resume('second'),404);
});

test('存储写入中断时保留原检查点，失败的新存档不广播完成', async t => {
  const {host,send,storage,resume} = await setup(t);
  await send(host,checkpoint('old'));
  const write = storage.put;
  storage.put = async (k,v) => {
    if (k === 'roomCheckpoint') throw Error('磁盘写入失败');
    return write(k,v);
  };
  await send(host,checkpoint('new'));
  assert.equal(host.last('error').saveId,'new');
  assert.equal(host.last('room_saved').saveId,'old');
  storage.put = write;
  await send(host,{type:'close_room'});
  assert.equal(await resume('new'),404);
  assert.equal((await resume('old')).last('room_state').room.resumedFrom,'old');
});

test('冒险房仅允许房主在空闲收集阶段保存', async t => {
  const {host,join,send,act} = await setup(t);
  const a = await join('a');
  await send(a,checkpoint('guest'));
  assert.equal(a.last('error').saveId,'guest');
  await send(host,{type:'publish_combat_snapshot',payload:{battle:{active:true}}});
  await send(host,checkpoint('battle'));
  assert.equal(host.last('error').saveId,'battle');
  await send(host,{type:'publish_combat_snapshot',payload:{battle:{active:false}}});
  await send(host,{type:'open_check',turnId:0,check:spec});
  await send(host,checkpoint('check',1,1));
  assert.equal(host.last('error').saveId,'check');
  await send(host,cancel);
  await send(host,checkpoint('stale',1,1));
  assert.equal(host.last('error').saveId,'stale');
  await act(a,1,'act');
  await send(host,checkpoint('input',1,3));
  assert.equal(host.last('error').saveId,'input');
  await send(host,{type:'lock_turn',requestId:'busy',turnId:1,revision:3});
  await send(host,checkpoint('lock',1,3));
  assert.equal(host.last('error').saveId,'lock');
  assert.equal(host.last('room_saved'),undefined);
});

test('无客户端凭证的旧版房间仍可游玩，禁用存档', async t => {
  const {host,send,join,act} = await setup(t,{keyless:true});
  await send(host,checkpoint('keyless'));
  assert.equal(host.last('error').saveId,'keyless');
  await act(await join('a'),0,'action');
  assert.equal(host.last('turn_updated').turn.turnId,1);
});

// 模拟升级前的主版 sqlite 数据与 WebSocket Hibernation 附件。
async function previousRelease(t) {
  const io = await setup(t, {keyless:true});
  const a = await io.join('a'), b = await io.join('b'), watcher = await io.join('s', 'watch');
  for (const socket of io.sockets) {
    const {sessionId, ...old} = socket.deserializeAttachment();
    socket.serializeAttachment(old);
  }
  const { hostCredential, hostSession, hostOfflineUntil, privatePov, ...meta } = await io.storage.get('meta');
  const seats = (await io.storage.get('seats')).map(({sessionId, credential, ...seat}) =>
    ({ ...seat, snapshot:{name:seat.name, items:['银钥匙']} }));
  await io.storage.put({
    meta, seats, world:{narrative:'雾中灯塔',turnId:5,world:{weather:'雨'}},
    comments:[{name:'旅人',text:'钟楼'}], transcript:[{role:'assistant',content:'雾中灯塔'}],
    turn:{turnId:6,phase:'collecting',startedAt:Date.now(),inputs:{
      [a.seat]:{name:'行者',text:'赶往灯塔',at:Date.now()}}}
  });
  return {...io, a, b, watcher};
}

test('升级休眠旧房保留行动、卡片和活跃会话，拒绝不匹配的旧附件', async t => {
  const {host, a, b, watcher, info, join, drop, storage, reload, send} = await previousRelease(t);
  watcher.serializeAttachment({playerId:'not-the-host',name:'旁观',role:'host',seatId:null});
  reload();
  const before = (await info()).room;
  assert.equal(before.protocolVersion,1);
  assert.equal(before.turn.inputs[a.seat].text,'赶往灯塔');
  assert.equal(before.turn.revision,0);
  assert.equal(before.hostOfflineUntil,null);
  assert.equal(watcher.closeCode,4001);
  await send(watcher,{type:'close_room'});
  assert.equal((await info()).room.status,'open');
  assert.equal((await storage.get('meta')).hostSession,host.deserializeAttachment().sessionId);
  await send(b,{type:'submit_input',text:'打开灯罩'});
  assert.equal(host.last('turn_updated').turn.revision,1);
  assert.equal(host.last('turn_updated').turn.inputs[b.seat].text,'打开灯罩');
  const next = await join('a');
  assert.equal(next.seat,a.seat);
  assert.equal(next.last('world_snapshot').payload.world.weather,'雨');
  assert.equal(next.last('narrative_log').entries[0].content,'雾中灯塔');
  assert.equal(next.last('room_comment').backlog[0].text,'钟楼');
  assert.deepEqual(next.last('player_snapshots').seats[0].snapshot.items,['银钥匙']);
  await drop(a);
  reload();
  await send(next,{type:'submit_input',text:'改走正门'});
  assert.equal(host.last('turn_updated').turn.revision,2);
  assert.equal(host.last('turn_updated').turn.inputs[next.seat].text,'改走正门');
  await send(host,{type:'publish_world_snapshot',payload:{turnId:6,narrative:'透过薄雾'}});
  assert.equal(next.last('turn_resolved').turn.turnId,6);
  assert.equal(next.last('world_snapshot').payload.narrative,'透过薄雾');
});

test('旧房冷启动无人在线时给原席位留出重连时间，重新入座不丢旧行动', async t => {
  const {a,info,restart,join,advance,storage} = await previousRelease(t);
  restart();
  const old = (await info()).room;
  assert.equal(old.hostOfflineUntil,Date.now()+90000);
  assert.equal(storage.alarm,old.hostOfflineUntil);
  await advance(89000);
  const host = await join('h');
  const back = await join('a');
  assert.equal(back.seat,a.seat);
  assert.equal(host.last('room_state').room.turn.inputs[a.seat].text,'赶往灯塔');
  await advance(1001);
  assert.deepEqual((await info()).room.seats.map(s=>s.seatId),[a.seat]);
  assert.equal((await info()).room.status,'open');
});

test('旧房仅允许房主定向转发分头终稿，未认证会话不能启用新版事务', async t => {
  const {host,join,send} = await setup(t,{keyless:true});
  const a = await join('a'), b = await join('b');
  const final = {type:'relay',event:'pov_final',payload:{toSeatId:a.seat,roundId:'pov:0:test',text:'私人视角'}};
  await send(b,final);
  assert.equal(b.last('error').error,'forbidden');
  assert.equal(a.last('relayed'),undefined);
  await send(host,final);
  assert.equal(a.last('relayed').payload.text,'私人视角');
  assert.equal(b.last('relayed'),undefined);
  await send(host,{type:'publish_world_snapshot',payload:{turnId:0,narrative:'开场'}});
  assert.equal(a.last('world_snapshot').payload.narrative,'开场');
  assert.equal(a.last('turn_resolved').turn,null);
  for (const type of ['open_check','lock_turn','exchange','refresh_world','save_room']) {
    const before = host.messages.length;
    await send(host,{type});
    assert.equal(host.messages[before].error,'forbidden');
  }
});

test('新版房间不能通过旧附件、旧结算或旧分头终稿绕开身份与回合校验', async t => {
  const {host,join,send,reload,info} = await setup(t);
  const guest = await join('a');
  await send(host,{type:'publish_world_snapshot',payload:{turnId:0,narrative:'未锁定'}});
  assert.equal(host.last('error').error,'forbidden');
  assert.equal(guest.last('world_snapshot'),undefined);
  await send(host,{type:'relay',event:'pov_final',payload:{toSeatId:guest.seat,text:'抢发'}});
  assert.equal(guest.last('relayed'),undefined);
  host.serializeAttachment({playerId:'h',role:'host',name:'房主',seatId:null});
  reload();
  await send(host,{type:'close_room'});
  assert.equal((await info()).room.status,'open');
  assert.equal((await info()).room.protocolVersion,2);
});

test('讨伐准备按角色验证并保留原字段和回声，旁观者可请求进度', async t => {
  const {host,send,join} = await setup(t,{mode:'raid'});
  const a = await join('a'), s = await join('spectator','watch');
  const ready = payload => ({ type:'relay',event:'raid_ready',payload });
  const ask = {kind:'ask', id:'ready', launchId:'battle-1', dungeonId:'dungeon-1', encId:'gate', readySeats:[a.seat]};
  await send(host,checkpoint('raid'));
  assert.equal(host.last('error').saveId,'raid');
  await send(a,ready(ask));
  await send(a,{type:'relay',event:'raid_dungeon',payload:{}});
  await send(s,ready({kind:'vote',id:'ready',ready:true}));
  assert.ok(!host.last('relayed'));
  await send(host,ready(ask));
  assert.deepEqual(host.last('relayed').payload,ask);
  assert.deepEqual(a.last('relayed').payload,ask);
  await send(a,ready({kind:'vote',id:'ready',ready:true}));
  assert.equal(a.last('relayed').from.seatId,a.seat);
  assert.equal(host.last('relayed').payload.ready,true);
  await send(s,ready({kind:'ask',id:'sync'}));
  assert.equal(host.last('relayed').from.role,'spectator');
  await send(host,ready({kind:'cancel',id:'ready'}));
  assert.equal(a.last('relayed').payload.kind,'cancel');
});
