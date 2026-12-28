// RoomDO —— 每个房间一个实例。WS 协调中继 + 房间权威状态。
// 设计：房主权威。世界/战斗快照只由房主 publish，服务器只转发；玩家提交行动文本+自己的角色卡。
// 用 WebSocket Hibernation API（acceptWebSocket + webSocket* 方法 + 自动 ping/pong），空闲不计时长 → 省钱关键。

import { RoomPov } from "./RoomPov.js";
import { updateCheck } from "./RoomCheck.js";
import { RoomCheckpoint } from "./RoomCheckpoint.js";
import { RoomExchange } from "./RoomExchange.js";

function json(o, init = {}) {
  return new Response(JSON.stringify(o), {
    ...init,
    headers: { "Content-Type": "application/json" },
  });
}

const RECONNECT_MS = 90_000;
const V2_ACTIONS = new Set(["exchange", "save_room", "open_check", "choose_check", "cancel_check",
  "roll_check", "lock_turn", "unlock_turn", "refresh_world"]);
const validId = id => typeof id === "string" && !!id.trim() && id.length <= 128;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
// 独立见闻房的公开玩家编号用于显示和道具传递，不能单靠它接替房主或其他人的席位。
async function credential(roomId, playerId, key) {
  if (!validId(key) || key.length < 16) return null;
  const data = new TextEncoder().encode(JSON.stringify([roomId, playerId, key]));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function publicCard(card) {
  if (!card) return null;
  return {
    hidden: true,
    name: typeof card.name === "string" ? card.name : "",
    maxHp: Number.isFinite(card.maxHp) ? card.maxHp : undefined,
    skillCount: Array.isArray(card.skills) ? card.skills.length : 0,
  };
}
function collecting(turnId) {
  return { turnId, phase: "collecting", revision: 0, startedAt: Date.now(), inputs: {}, replaced: {} };
}

export class RoomDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.pov = new RoomPov();
    this.checkpoint = new RoomCheckpoint(ctx.storage);
    this.exchange = new RoomExchange(ctx);
    this.meta = null; // {roomId,name,hostId,hostName,maxSeats,visibility,status,createdAt}
    this.seats = []; // [{seatId,playerId,name,joinedAt,snapshot}]
    this.world = null; // 最后一次 world_snapshot 载荷（不透明，后端不解析）
    this.combat = null; // 最后一次 combat_snapshot 载荷
    this.turn = null; // collecting → generating（房主持有 requestId）→ resolved 或下一轮 collecting
    this.comments = []; // 弹幕环形缓冲（最多 100）
    this.transcript = []; // 正文进度日志（供中途加入者补看，最多 80 条）
    this._loaded = null;
    // 心跳：客户端发字符串 "ping" → 运行时直接回 "pong"，不唤醒 DO（不计费）
    try {
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    } catch {}
  }

  // 休眠唤醒后构造函数是全新的 → 处理任何消息前先从存储读回状态
  #ensureLoaded() {
    if (!this._loaded) {
      this._loaded = (async () => {
        const s = await this.ctx.storage.get(["meta", "seats", "world", "combat", "turn", "comments", "transcript"]);
        this.meta = s.get("meta") || this.meta;
        this.seats = s.get("seats") || [];
        this.world = s.get("world") || null;
        this.combat = s.get("combat") || null;
        this.turn = s.get("turn") || null;
        this.comments = s.get("comments") || [];
        this.transcript = s.get("transcript") || [];
        if (this.meta?.status === "open" && !this.meta.privatePov && !Object.hasOwn(this.meta, "hostCredential"))
          await this.#upgradeLegacyRoom();
      })();
    }
    return this._loaded;
  }

  // 老主版的回合没有 revision/replaced，休眠附件没有 sessionId。
  // 只在旧房升级时绑定与持久化身份吻合的连接，绝不为受凭证保护的房间补造会话。
  async #upgradeLegacyRoom() {
    this.meta.hostCredential = null;
    this.meta.privatePov = false;
    this.meta.mode ??= "adventure";
    if (this.turn) {
      this.turn.inputs ??= {};
      this.turn.revision ??= 0;
      this.turn.replaced ??= {};
    }
    const deadline = Date.now() + RECONNECT_MS;
    delete this.meta.hostSession;
    this.meta.hostOfflineUntil = deadline;
    for (const seat of this.seats) {
      delete seat.sessionId;
      seat.offlineUntil = deadline;
    }
    for (const peer of this.ctx.getWebSockets()) {
      const att = peer.deserializeAttachment();
      if (!att || att.retired) continue;
      const sessionId = crypto.randomUUID();
      const seat = this.seats.find(s => s.playerId === att.playerId && s.seatId === att.seatId);
      if (att.role === "host" && att.playerId === this.meta.hostId && !this.meta.hostSession) {
        this.meta.hostSession = sessionId;
        this.meta.hostOfflineUntil = null;
      } else if (att.role === "player" && seat && !seat.sessionId && att.playerId !== this.meta.hostId) {
        seat.sessionId = sessionId;
        delete seat.offlineUntil;
      } else if (att.role !== "spectator") {
        try { peer.close(4001, "reconnect"); } catch {}
        continue;
      }
      peer.serializeAttachment({ ...att, sessionId });
    }
    await this.#savePresence(!!this.turn);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get("Upgrade") === "websocket") return this.#handleWs(request, url);
    const p = url.pathname;
    if (p.endsWith("/init")) return this.#init(request);
    if (p.endsWith("/info")) return this.#info();
    if (p.endsWith("/close")) return this.#httpClose(request);
    if (p.endsWith("/delete-save")) return this.#deleteSave(request);
    return new Response("not found", { status: 404 });
  }

  async #init(request) {
    await this.#ensureLoaded();
    if ((this.meta && this.meta.status !== "closed") || await this.checkpoint.header())
      return json({ error: "邀请码已占用，请重新创建房间。" }, { status: 409 });
    const b = await request.json();
    const privatePov = b.privatePov === true;
    const hostCredential = await credential(b.roomId, b.hostId, b.clientKey);
    if ((privatePov || b.clientKey != null) && !hostCredential) return json({ error: "请提供有效的本机身份凭证。" }, { status: 400 });
    this.meta = {
      privatePov,
      hostCredential,
      roomId: b.roomId,
      name: b.name || "未命名秘境",
      hostId: b.hostId,
      hostName: b.hostName || "房主",
      maxSeats: Math.max(2, Math.min(8, b.maxSeats || 4)),
      visibility: b.visibility === "private" ? "private" : "public",
      mode: b.mode === "raid" ? "raid" : "adventure",   // adventure=共同冒险 / raid=组队讨伐
      status: "open",
      createdAt: Date.now(),
    };
    this.seats = [];
    this.turn = null;
    this.comments = [];
    this.transcript = [];
    this.world = null;
    this.combat = null;
    await this.ctx.storage.put({ meta: this.meta, seats: [], turn: null, comments: [], transcript: [], world: null, combat: null });
    return json({ ok: true, room: this.#publicState() });
  }

  async #info() {
    await this.#ensureLoaded();
    await this.#expireReservations();
    if (!this.meta) return json({ error: "not found" }, { status: 404 });
    return json({ room: this.#publicState() });
  }

  async #httpClose(request) {
    await this.#ensureLoaded();
    if (!this.meta) return json({ error: "no room" }, { status: 404 });
    const b = await request.json().catch(() => ({}));
    if (b.playerId !== this.meta.hostId) return json({ error: "forbidden" }, { status: 403 });
    if (this.meta.hostCredential && await credential(this.meta.roomId, b.playerId, b.clientKey) !== this.meta.hostCredential)
      return json({ error: "forbidden" }, { status: 403 });
    await this.#close();
    return json({ ok: true });
  }

  async #deleteSave(request) {
    await this.#ensureLoaded();
    const body = await request.json().catch(() => null);
    if (!this.meta?.hostCredential || body?.playerId !== this.meta.hostId ||
        await credential(this.meta.roomId, body.playerId, body.clientKey) !== this.meta.hostCredential)
      return json({ error: "仅原房主可删除检查点。" }, { status: 403 });
    if (!validId(body.saveId) || !await this.checkpoint.remove(body.saveId))
      return json({ error: "找不到对应检查点。" }, { status: 404 });
    return json({ ok: true });
  }

  async #resume(saveId, playerId, identity) {
    if (!validId(saveId) || !this.meta.hostCredential || playerId !== this.meta.hostId ||
        identity !== this.meta.hostCredential) return new Response("请由原房主在原设备上恢复。", { status: 403 });
    // 本地服务重启后 meta 可能仍是 open，实际已无连接。任何仍在场的玩家或观众都禁止覆盖。
    if (this.ctx.getWebSockets().some(ws => this.#current(ws.deserializeAttachment() || {})))
      return new Response("房间仍有人在线，请先关闭房间。", { status: 409 });
    try {
      const saved = await this.checkpoint.load(saveId, this.meta);
      if (!saved) return new Response("房间检查点不存在或已更新。", { status: 404 });
      await this.exchange.restore(this);
      Object.assign(this, await this.checkpoint.restore(saved, saveId));
    } catch {
      return new Response("房间检查点恢复失败，请稍后重试。", { status: 500 });
    }
  }

  // ---- WebSocket 接入 ----
  async #handleWs(request, url) {
    await this.#ensureLoaded();
    await this.#expireReservations();
    const resumeId = url.searchParams.get("resumeId");
    if (!this.meta || (this.meta.status === "closed" && resumeId === null)) {
      return new Response("room closed", { status: 410 });
    }
    const playerId = url.searchParams.get("pid") || crypto.randomUUID();
    const name = (url.searchParams.get("name") || "道友").slice(0, 24);
    const want = url.searchParams.get("want") || "play"; // play | watch
    const sessionId = crypto.randomUUID();
    let identity = null;
    if (this.meta.hostCredential || this.meta.privatePov) {
      identity = await credential(this.meta.roomId, playerId, url.searchParams.get("clientKey"));
      const required = playerId === this.meta.hostId
        ? this.meta.hostCredential
        : this.seats.find(s => s.playerId === playerId)?.credential;
      // 先验证再处理旁观切换与顶替，原连接和原席位不受失败的请求影响。
      if (!identity || (required && identity !== required)) return new Response("身份凭证不匹配", { status: 403 });
    }
    if (resumeId !== null) {
      const problem = await this.#resume(resumeId, playerId, identity);
      if (problem) return problem;
    }
    if (this.meta.status !== "open") return new Response("room closed", { status: 410 });

    let role = "spectator";
    let seatId = null;
    let turnChanged = false;
    if (playerId === this.meta.hostId) {
      role = "host";
      // 房主刷新时旧连接可能还在，旧请求不能跨连接持有生成锁。
      this.meta.hostSession = sessionId;
      this.meta.hostOfflineUntil = null;
      turnChanged = this.#releaseLock();
    } else if (want === "play") {
      const seat = this.#assignSeat(playerId, name, sessionId, identity);
      if (seat) {
        role = "player";
        seatId = seat.seatId;
      }
    } else {
      // 同一身份主动换成旁观者，应立即腾出自己的座位。
      const seat = this.seats.find(s => s.playerId === playerId);
      if (seat) turnChanged = this.#releaseSeats([seat.seatId]);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    // 同一 playerId 重连 → 踢掉旧连接
    for (const old of this.ctx.getWebSockets()) {
      const a = old.deserializeAttachment();
      if (a && a.playerId === playerId) {
        try {
          old.serializeAttachment({ ...a, retired: true });
          old.close(4001, "replaced");
        } catch {}
      }
    }

    this.ctx.acceptWebSocket(server, [playerId, role]); // 可休眠
    server.serializeAttachment({ playerId, name, role, seatId, sessionId });
    await this.#savePresence(turnChanged);

    // 给新连接做完整同步（晚加入/重连都靠这一段）
    const viewer = server.deserializeAttachment();
    await this.exchange.sync(viewer, this);
    this.#sendTo(server, { type: "room_state", room: this.#publicState(viewer), you: { playerId, role, seatId } });
    if (this.world) this.#sendTo(server, { type: "world_snapshot", payload: this.world, requestId: this.meta.lastRequestId, replay: true });
    if (this.transcript.length) this.#sendTo(server, { type: "narrative_log", entries: this.transcript });  // 中途加入：补看房主正文进度
    await this.pov.replay(this.ctx, server, playerId, role);
    if (this.combat) this.#sendTo(server, { type: "combat_snapshot", payload: this.combat });
    this.#sendTo(server, { type: "player_snapshots", seats: this.#seatCards(viewer) });
    if (this.comments.length) this.#sendTo(server, { type: "room_comment", backlog: this.comments.slice(-50) });

    // 通知其他人座位变化
    if (turnChanged) this.#broadcastTurn();
    this.#broadcastSeats(server);
    if (role === "host") this.#broadcastHost(server);
    this.#touchLobby();

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    await this.#ensureLoaded();
    let msg;
    try {
      msg = JSON.parse(message);
    } catch {
      return;
    }
    const att = ws.deserializeAttachment() || {};
    if (!isRecord(msg) || !this.#current(att)) return;
    const isHost = att.role === "host";
    const deny = reason => this.#deny(ws, reason, msg);
    // 由建房时的持久化凭证决定协议，连接参数和单条消息均不能将已认证房降级。
    const legacy = !this.meta.hostCredential && !this.meta.privatePov;
    if (legacy && V2_ACTIONS.has(msg.type)) return deny("旧版房间不支持该操作，请用新版客户端创建房间。");

    switch (msg.type) {
      case "exchange": {
        await this.exchange.handle(att, msg, this);
        break;
      }
      case "save_room": {
        if (!isHost) return deny();
        if (this.meta.mode !== "adventure" || !this.meta.hostCredential || this.seats.some(s => !s.credential))
          return deny("仅支持保存新版共同冒险房间。");
        if (!validId(msg.saveId) || msg.turnId !== (this.turn?.turnId ?? 0) || msg.revision !== (this.turn?.revision ?? 0))
          return deny("房间进度已变化，请重新保存。");
        if (this.turn && (this.turn.phase !== "collecting" || this.turn.check || Object.keys(this.turn.inputs).length))
          return deny("请在本轮行动和检定结束后的空回合保存。");
        if (this.combat?.battle?.active) return deny("请先结束战斗再保存房间。");
        // 每位队友都要收到 room_saved 才能保存对应的本机角色。重启后旧 sessionId 也可能已无连接。
        const sessions = new Set(this.ctx.getWebSockets().map(peer => peer.deserializeAttachment()?.sessionId));
        if (this.seats.some(seat => !seat.sessionId || !sessions.has(seat.sessionId)))
          return deny("队友尚未重连，请等队伍到齐后保存。");
        if (await this.exchange.pending(true)) return deny("请先结束互借、归还装备再保存。");
        try {
          const info = await this.checkpoint.save(this, msg.saveId);
          this.#sendMatching({ type: "room_saved", ...info }, to => to.role === "host" || to.role === "player");
        } catch {
          return deny("房间检查点未写入，已保留上次保存。");
        }
        break;
      }
      case "start_turn": {
        if (!isHost) return deny();
        if (!legacy && this.turn && this.turn.phase !== "resolved") return deny("当前回合尚未结算，请继续本轮。");
        this.turn = collecting((this.turn?.turnId || 0) + 1);
        await this.ctx.storage.put("turn", this.turn);
        this.#broadcastTurn("turn_started");
        break;
      }
      case "sync_card": {
        if (att.role !== "player") return deny("只有座位玩家能同步角色卡。");
        if (!isRecord(msg.snapshot)) return deny("角色卡数据无效，请重新同步。");
        this.#setSeatCard(att.seatId, msg.snapshot);
        await this.ctx.storage.put("seats", this.seats);
        this.#broadcastSeats();
        break;
      }
      case "submit_input": {
        if (att.role !== "player") return deny("只有座位玩家能提交行动。");
        if (legacy) {
          msg.actionId ??= crypto.randomUUID();
          msg.turnId ??= this.turn?.turnId ?? 0;
        }
        if (!validId(msg.actionId) || !Number.isSafeInteger(msg.turnId)) return deny("缺少行动编号或回合号，请更新客户端。");
        if (this.meta.hostOfflineUntil) return deny("房主正在重连，请稍候再提交。");
        const reopen = legacy && this.turn?.phase === "resolved";
        if (this.turn && this.turn.phase !== "collecting" && !reopen) return deny("本轮已锁定或结算，请等待下一轮。");
        // 首批来宾可能同时在空房提交 0，只有这批行动可从 0 过渡到 1。
        const prior = this.turn?.inputs[att.seatId];
        const firstBatch = msg.turnId === 0 && this.turn?.fromZero && (!prior || prior.actionId === msg.actionId);
        if (msg.turnId !== (this.turn?.turnId ?? 0) && !firstBatch) return deny("回合已经变化，请核对后再提交。");
        const text = typeof msg.text === "string" ? msg.text.trim() : "";
        if (!text || text.length > 4000) return deny("行动内容需为 1 至 4000 个字符。");
        const seat = att.seatId;
        const turn = reopen ? collecting(this.turn.turnId + 1) : this.turn ?? { ...collecting(1), fromZero: true };
        const previous = turn.inputs[seat]?.actionId;
        if (previous === msg.actionId) {
          this.#sendTo(ws, { type: "turn_updated", turn: this.#turnPublic(att) });
          break;
        }
        const replaced = turn.replaced[seat] ??= [];
        if (replaced.includes(msg.actionId)) return deny("该行动已有更新版本。");
        if (previous) replaced.push(previous);
        turn.inputs[seat] = { actionId: msg.actionId, name: att.name, text, at: Date.now() };
        turn.revision++;
        this.turn = turn;
        const card = isRecord(msg.snapshot);
        if (card) this.#setSeatCard(seat, msg.snapshot);
        await this.ctx.storage.put(card ? { turn, seats: this.seats } : { turn });
        // 先同步卡，再确认行动。房主的自动发送会在最后一份行动确认时触发。
        if (card) this.#broadcastSeats();
        this.#broadcastTurn();
        break;
      }
      case "open_check":
      case "choose_check":
      case "cancel_check":
      case "roll_check": {
        if (this.meta.mode !== "adventure") return deny("联合检定只在共同冒险中可用。");
        if (this.meta.hostOfflineUntil) return deny("房主正在重连，检定暂停。");
        if (msg.turnId !== (this.turn?.turnId ?? 0) || (this.turn && this.turn.phase !== "collecting"))
          return deny("请在当前回合收集行动时进行检定。");
        const turn = this.turn ?? { ...collecting(1), fromZero: true };
        const reason = updateCheck(turn, msg, att, this.seats, this.meta.hostName);
        if (reason) return deny(reason);
        turn.revision++;
        this.turn = turn;
        await this.ctx.storage.put("turn", turn);
        this.#broadcastTurn();
        break;
      }
      case "lock_turn": {
        if (!isHost) return deny();
        if (await this.exchange.pending(false)) return deny("请先完成或取消互借申请。");
        if (!validId(msg.requestId) || msg.turnId !== (this.turn?.turnId ?? 0)) return deny("回合已经变化，请重新提交。");
        if (msg.requestId === this.meta.lastRequestId) return deny("此请求已经结算。");
        if (this.turn && this.turn.phase !== "collecting") return deny("该回合已锁定或结算。");
        if (this.turn?.check && !this.turn.check.result) return deny("请先完成或取消本轮联合检定。");
        if (msg.revision !== (this.turn?.revision ?? 0)) return deny("队友行动已更新，请确认后再发送。");
        this.turn = { ...(this.turn ?? collecting(0)), phase: "generating", requestId: msg.requestId };
        await this.ctx.storage.put("turn", this.turn);
        this.#broadcastTurn();
        break;
      }
      case "unlock_turn": {
        if (!isHost) return deny();
        if (!this.#ownsLock(msg.requestId, msg.turnId)) return deny("本次生成已结束。");
        this.#releaseLock();
        await this.ctx.storage.put("turn", this.turn);
        this.#broadcastTurn();
        break;
      }
      case "publish_world_snapshot": {
        if (!isHost) return deny();
        let pl = msg.payload;
        if (!isRecord(pl)) return deny("世界快照格式错误。");
        if (legacy) {
          // 老房主独立发送世界与 start_turn。保留兼容客户端附带的回执编号。
          if (pl.turnId != null && pl.turnId !== (this.turn?.turnId ?? 0)) return deny("回合已经变化。");
          if (msg.requestId != null && (!validId(msg.requestId) || msg.requestId === this.meta.lastRequestId))
            return deny("该请求无效或已结算。");
        } else if (!this.#ownsLock(msg.requestId, pl.turnId)) return deny("本轮已结算或生成请求已失效。");
        if (this.meta.privatePov) {
          if (pl.povMode === true) {
            // 仅将共享世界和公开摘要保存在回放中，任何全队输入和私稿均不进入公共日志。
            const publicSummary = typeof pl.publicSummary === "string" ? pl.publicSummary.trim().slice(0, 8000) : "";
            pl = { turnId: pl.turnId, povMode: true, world: pl.world, publicSummary };
            if (publicSummary) this.transcript.push({ role: "assistant", content: publicSummary });
          } else if (Object.keys(this.turn.inputs).length) {
            return deny("本轮已有独立行动，请使用分头生成。");
          }
        }
        if (this.turn?.check?.result) this.meta.lastCheck = { ...this.turn.check, turnId: this.turn.turnId };
        delete pl.lastCheck;
        if (this.meta.lastCheck) pl.lastCheck = this.meta.lastCheck;
        this.world = pl;
        if (pl.turnUser) this.transcript.push({ role: "user", content: String(pl.turnUser).slice(0, 4000) });
        if (pl.narrative) this.transcript.push({ role: "assistant", content: String(pl.narrative).slice(0, 8000) });
        this.transcript = this.transcript.slice(-80);
        if (this.turn) this.turn.phase = "resolved";
        const resolved = this.turn;
        if (msg.startNext === true) this.turn = collecting((resolved?.turnId ?? 0) + 1);
        this.meta.lastRequestId = msg.requestId;
        // 世界、日志、下一回合一次落盘。已提交的请求不能再次追加正文。
        await this.ctx.storage.put({ meta: this.meta, world: pl, transcript: this.transcript, turn: this.turn });
        if (!legacy && msg.finals) await this.pov.save(this.ctx, this.seats, msg.finals, msg.requestId);
        this.#broadcast({ type: "world_snapshot", requestId: msg.requestId, payload: pl });
        this.#broadcastTurn("turn_resolved", resolved);
        if (msg.startNext === true) this.#broadcastTurn("turn_started");
        break;
      }
      case "refresh_world": {
        // 演化在正文发布后才落盘，此处只补世界状态。旧回合的迟到结果不能覆盖更新的世界。
        if (!isHost) return deny();
        if (!this.world || !validId(msg.requestId) || this.meta.lastRequestId !== msg.requestId)
          return deny("世界状态所属回合已经变化。");
        if (!isRecord(msg.world)) return deny("世界状态无效，本轮原有快照已保留。");
        const next = { ...this.world, world: msg.world };
        await this.ctx.storage.put("world", next);
        this.world = next;
        this.#broadcast({ type: "world_snapshot", payload: next, replay: true });
        break;
      }
      case "publish_combat_snapshot": {
        if (!isHost) return this.#deny(ws);
        if (msg.payload?.battle?.active && !this.combat?.battle?.active && await this.exchange.pending(false))
          return deny("有未完成的互借申请，请先处理再开战。");
        this.combat = msg.payload;
        await this.ctx.storage.put("combat", this.combat);
        this.#broadcast({ type: "combat_snapshot", payload: this.combat });
        break;
      }
      case "start_combat_action": {
        if (!isHost) return this.#deny(ws);
        this.#broadcast({ type: "combat_action_required", payload: msg.payload });
        break;
      }
      case "submit_combat_action": {
        this.#broadcast({ type: "combat_action_updated", seatId: att.seatId, name: att.name, payload: msg.payload });
        break;
      }
      case "skip_combat_action": {
        this.#broadcast({ type: "combat_action_updated", seatId: att.seatId, name: att.name, skip: true });
        break;
      }
      case "send_room_comment": {
        const c = {
          id: crypto.randomUUID(),
          name: att.name,
          role: att.role,
          text: String(msg.text || "").slice(0, 500),
          at: Date.now(),
        };
        if (!c.text) break;
        this.comments.push(c);
        if (this.comments.length > 100) this.comments.shift();
        await this.ctx.storage.put("comments", this.comments);
        this.#broadcast({ type: "room_comment", comment: c });
        break;
      }
      case "approve_join":
      case "reject_join": {
        if (!isHost) return this.#deny(ws);
        // v1 自动入座，无审批；保留消息类型以便后续开启审批模式
        break;
      }
      case "leave_room": {
        if (isHost) return this.#close();
        await this.#disconnect(ws, true);
        try {
          ws.close(1000, "left");
        } catch {}
        break;
      }
      case "close_room": {
        if (!isHost) return this.#deny(ws);
        await this.#close();
        break;
      }
      case "relay": {
        if (typeof msg.event !== 'string') return deny("转发事件无效。");
        if (!legacy && msg.event === "pov_final") return deny("分头终稿需随房间回合一并结算。");
        if (legacy && (msg.event === "raid_ready" || msg.event === "room_save_ack")) return deny("旧版房间不支持该操作。");
        if (msg.event === "raid_dungeon" && !isHost) return deny("仅房主可同步副本。");
        if (msg.event === "raid_ready") {
          const kind = msg.payload?.kind;
          const requestSync = kind === "ask" && msg.payload?.id === "sync";
          if (!requestSync && (kind === "vote" ? att.role !== "player" : !isHost || !["ask", "cancel", "sync"].includes(kind)))
            return deny("仅房主可发起准备，座位玩家可确认准备。");
        }
        const packet = {
          type: "relayed",
          event: msg.event,
          from: { seatId: att.seatId, name: att.name, role: att.role, playerId: att.playerId },
          payload: msg.payload,
        };
        if (msg.event === "room_save_ack") {
          if (att.role !== "player" || !validId(msg.payload?.saveId) || typeof msg.payload?.ok !== "boolean")
            return deny("只能由队员确认本机存档。");
          this.#sendMatching(packet, to => to.role === "host");
        } else if (msg.event === "pov_outline" || msg.event === "pov_final") {
          if (!isHost || !validId(msg.payload?.toSeatId)) return deny("仅房主可以分发指定席位稿件。");
          this.#sendMatching(packet, to => to.role === "player" && to.seatId === msg.payload.toSeatId);
        } else if (msg.event === "pov_draft") {
          if (att.role !== "player" || att.seatId !== msg.payload?.seatId) return deny("只能提交自己的支线初稿。");
          this.#sendMatching(packet, to => to.role === "host");
        } else if (this.meta.privatePov && msg.event === "gift_offer") {
          this.#sendMatching(packet, to => to.playerId === msg.payload?.toPlayerId);
        } else this.#broadcast(packet);
        break;
      }
      case "ping": {
        this.#sendTo(ws, { type: "pong", t: Date.now() });
        break;
      }
      default:
        this.#sendTo(ws, { type: "error", error: "unknown_type", of: msg.type });
    }
  }

  // 房间休眠后仍通过持久化的会话编号辨别迟到的消息和断线回调。
  #current(att) {
    if (att.retired || !att.sessionId || this.meta?.status !== "open") return false;
    if (att.role === "host") return this.meta.hostSession === att.sessionId;
    if (att.role === "player") return this.seats.some(s => s.seatId === att.seatId && s.sessionId === att.sessionId);
    return att.role === "spectator";
  }

  #ownsLock(requestId, turnId) {
    return this.turn?.phase === "generating" && this.turn.requestId === requestId && this.turn.turnId === turnId;
  }

  #releaseLock() {
    if (this.turn?.phase !== "generating") return false;
    this.turn.phase = "collecting";
    delete this.turn.requestId;
    this.#pruneInputs();
    return true;
  }

  #pruneInputs() {
    if (this.turn?.phase !== "collecting") return false;
    let changed = false;
    const check = this.turn.check;
    if (check && !check.result) {
      for (const id of Object.keys(check.choices)) {
        if (id === "HOST" || this.seats.some(s => s.seatId === id)) continue;
        delete check.choices[id];
        this.turn.revision++;
        changed = true;
      }
    }
    for (const id of Object.keys(this.turn.inputs)) {
      if (this.seats.some(s => s.seatId === id)) continue;
      delete this.turn.inputs[id];
      delete this.turn.replaced[id];
      this.turn.revision++;
      changed = true;
    }
    return changed;
  }

  #releaseSeats(ids) {
    this.seats = this.seats.filter(s => !ids.includes(s.seatId));
    // 已锁定的参与者及其行动要保留到该次生成取消或结算后。
    return this.#pruneInputs();
  }

  async #savePresence(turnChanged) {
    const times = [this.meta.hostOfflineUntil, ...this.seats.map(s => s.offlineUntil)].filter(Boolean);
    const state = { meta: this.meta, seats: this.seats };
    if (turnChanged) state.turn = this.turn;
    await Promise.all([
      this.ctx.storage.put(state),
      times.length ? this.ctx.storage.setAlarm(Math.min(...times)) : this.ctx.storage.deleteAlarm(),
    ]);
  }

  async #expireReservations(reschedule = false) {
    if (this.meta?.status !== "open") return;
    const now = Date.now();
    if (this.meta.hostOfflineUntil && this.meta.hostOfflineUntil <= now) return this.#close();
    const expired = this.seats.filter(s => s.offlineUntil && s.offlineUntil <= now);
    if (!expired.length && !reschedule) return;
    const changed = this.#releaseSeats(expired.map(s => s.seatId));
    await this.#savePresence(changed);
    if (!expired.length) return;
    if (changed) this.#broadcastTurn();
    this.#broadcastSeats();
    this.#touchLobby();
  }

  async alarm() {
    await this.#ensureLoaded();
    await this.#expireReservations(true);
  }

  async #disconnect(ws, voluntary) {
    const att = ws.deserializeAttachment() || {};
    if (!this.#current(att) || att.role === "spectator") return;
    await this.exchange.disconnect(att, this);
    if (!this.#current(att)) return;
    const deadline = Date.now() + RECONNECT_MS;
    let changed = false;
    if (att.role === "host") {
      delete this.meta.hostSession;
      this.meta.hostOfflineUntil = deadline;
      changed = this.#releaseLock();
    } else if (voluntary) {
      changed = this.#releaseSeats([att.seatId]);
    } else {
      const seat = this.seats.find(s => s.seatId === att.seatId);
      delete seat.sessionId;
      seat.offlineUntil = deadline;
    }
    await this.#savePresence(changed);
    if (changed) this.#broadcastTurn();
    if (att.role === "host") this.#broadcastHost();
    else this.#broadcastSeats();
    this.#touchLobby();
  }

  async webSocketClose(ws, code) {
    await this.#ensureLoaded();
    await this.#disconnect(ws, false);
    // 旧版兼容日期下须显式完成关闭握手，防止客户端等待到 TCP 超时。
    try { ws.close(code >= 3000 && code < 5000 ? code : 1000, "closed"); } catch {}
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws, 1000);
  }

  // ---- 关房 ----
  async #close() {
    await this.exchange.close(this);
    if (this.meta) {
      this.meta.status = "closed";
      await Promise.all([this.ctx.storage.put("meta", this.meta), this.ctx.storage.deleteAlarm()]);
    }
    this.#broadcast({ type: "room_closed" });
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.serializeAttachment({ ...ws.deserializeAttachment(), retired: true }); } catch {}
      try {
        ws.close(1000, "room closed");
      } catch {}
    }
    await this.#deregisterLobby();
  }

  // ---- 座位 ----
  #assignSeat(playerId, name, sessionId, identity) {
    let seat = this.seats.find((s) => s.playerId === playerId);
    if (seat) {
      seat.name = name;
      seat.sessionId = sessionId;
      delete seat.offlineUntil;
      return seat;
    }
    if (this.seats.length >= (this.meta.maxSeats || 4)) return null; // 满 → 转旁观
    seat = {
      seatId: "S" + crypto.randomUUID().replaceAll("-", ""),
      sessionId,
      credential: identity,
      playerId,
      name,
      joinedAt: Date.now(),
      snapshot: null,
    };
    this.seats.push(seat);
    return seat;
  }
  #setSeatCard(seatId, card) {
    const s = this.seats.find((x) => x.seatId === seatId);
    if (s) s.snapshot = card;
  }

  // ---- 大厅同步 ----
  #lobbyStub() {
    return this.env.LOBBY.get(this.env.LOBBY.idFromName("global"));
  }
  #lobbyEntry() {
    return {
      roomId: this.meta.roomId,
      name: this.meta.name,
      hostName: this.meta.hostName,
      players: this.seats.length,
      maxSeats: this.meta.maxSeats,
      status: this.meta.status,
      visibility: this.meta.visibility,
      mode: this.meta.mode,
      privatePov: this.meta.privatePov,
      protocolVersion: this.meta.hostCredential ? 2 : 1,
      updatedAt: Date.now(),
    };
  }
  async #touchLobby() {
    if (!this.meta) return;
    try {
      await this.#lobbyStub().fetch("https://do/register", {
        method: "POST",
        body: JSON.stringify(this.#lobbyEntry()),
      });
    } catch {}
  }
  async #deregisterLobby() {
    try {
      await this.#lobbyStub().fetch("https://do/deregister", {
        method: "POST",
        body: JSON.stringify({ roomId: this.meta?.roomId }),
      });
    } catch {}
  }

  // ---- 视图/工具 ----
  #publicState(viewer = null) {
    const { hostSession, hostCredential, ...room } = this.meta;
    return { ...room, protocolVersion: hostCredential ? 2 : 1, seats: this.#publicSeats(), turn: this.#turnPublic(viewer) };
  }
  #publicSeats() {
    return this.seats.map((s) => ({ seatId: s.seatId, name: s.name, playerId: s.playerId, hasCard: !!s.snapshot, offlineUntil: s.offlineUntil }));
  }
  #canSee(viewer, seatId) {
    return !this.meta.privatePov || viewer?.role === "host" || (viewer?.role === "player" && viewer.seatId === seatId);
  }
  #seatCards(viewer) {
    return this.seats.map(({ seatId, name, snapshot }) => ({
      seatId, name, snapshot: this.#canSee(viewer, seatId) ? snapshot : publicCard(snapshot),
    }));
  }
  #turnPublic(viewer, turn = this.turn) {
    if (!turn) return null;
    const { turnId, phase, revision, inputs, requestId, check } = turn;
    const visible = this.meta.privatePov ? Object.fromEntries(Object.entries(inputs).map(([id, input]) =>
      [id, this.#canSee(viewer, id) ? input : { name: input.name, text: "已提交", at: input.at, hidden: true }])) : inputs;
    return { turnId, phase, revision, inputs: visible, requestId, check };
  }
  #broadcastSeats(except) {
    this.#broadcast({ type: "seats_updated", seats: this.#publicSeats() }, except);
    this.#broadcastView(viewer => ({ type: "player_snapshots", seats: this.#seatCards(viewer) }), except);
  }
  #broadcastHost(except) {
    this.#broadcast({ type: "host_presence", hostOfflineUntil: this.meta.hostOfflineUntil }, except);
  }
  #broadcastTurn(type = "turn_updated", turn = this.turn) {
    this.#broadcastView(viewer => ({ type, turn: this.#turnPublic(viewer, turn) }));
  }
  #broadcastView(build, except = null) {
    if (!this.meta.privatePov) return this.#broadcast(build(null), except);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const viewer = ws.deserializeAttachment();
      if (viewer && this.#current(viewer)) this.#sendTo(ws, build(viewer));
    }
  }
  #sendMatching(packet, matches) {
    for (const ws of this.ctx.getWebSockets()) {
      const viewer = ws.deserializeAttachment();
      if (viewer && this.#current(viewer) && matches(viewer)) this.#sendTo(ws, packet);
    }
  }
  #broadcast(obj, except) {
    const m = JSON.stringify(obj);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try {
        ws.send(m);
      } catch {}
    }
  }
  #sendTo(ws, obj) {
    try {
      ws.send(JSON.stringify(obj));
    } catch {}
  }
  #deny(ws, why, msg = {}) {
    this.#sendTo(ws, { type: "error", error: "forbidden", reason: why || "仅房主可操作",
      saveId: validId(msg.saveId) ? msg.saveId : undefined,
      requestId: validId(msg.requestId) ? msg.requestId : undefined, actionId: validId(msg.actionId) ? msg.actionId : undefined });
  }
}
