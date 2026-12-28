// 当局装备互借。房间只保存双方明确选中的装备和同意状态，不替玩家保管或发放永久财物。
// 两人各自确认后，再由各端核对本地背包、临时替换并回执。任一会话结束即撤销。
const KEY = "exchange";
const OFFER_MS = 120_000;
const APPLY_MS = 15_000;
const categories = new Set(["武器", "防具", "饰品"]);
const textFields = ["id", "name", "category", "gradeDesc", "effect", "subType", "combatStat",
  "durability", "requirement", "affix", "activeEffect", "activeDuration", "score", "equipSet"];

// 和前端 mpExchangeInventory.ts 同一白名单，不转发图片、私有备注、脚本和任意附加对象。
function equipment(raw) {
  if (!raw || !categories.has(raw.category) || raw.equipped || raw.locked || raw.archived ||
      raw.gems?.length || typeof raw.id !== "string" || raw.id.includes("__mp_loan_") ||
      !Number.isSafeInteger(raw.quantity) || raw.quantity < 1) return;
  const item = {};
  for (const key of textFields) {
    if (raw[key] == null) continue;
    if (typeof raw[key] !== "string") return;
    item[key] = raw[key];
  }
  if (!item.id?.trim() || !item.name?.trim() || item.id.length > 160 || item.name.length > 160) return;
  item.quantity = raw.quantity;
  for (const key of ["enhanceLevel", "addedAt", "sockets"]) {
    if (raw[key] == null) continue;
    if (!Number.isSafeInteger(raw[key]) || raw[key] < 0) return;
    item[key] = raw[key];
  }
  if (raw.condBonus) item.condBonus = true;
  if (raw.tags != null) {
    if (!Array.isArray(raw.tags) || raw.tags.some(t => typeof t !== "string")) return;
    item.tags = raw.tags;
  }
  if (new TextEncoder().encode(JSON.stringify(item)).length <= 8192) return item;
}

function owner(room, playerId) {
  if (room.meta?.status !== "open" || !playerId) return;
  if (playerId === room.meta.hostId) {
    if (!room.meta.hostOfflineUntil && room.meta.hostSession) {
      return { playerId, name: room.meta.hostName, sessionId: room.meta.hostSession };
    }
    return;
  }
  const seat = room.seats.find(s => s.playerId === playerId && s.sessionId && !s.offlineUntil);
  if (seat) return { playerId, name: seat.name, sessionId: seat.sessionId };
}

function hasItem(room, party, item) {
  // 房主没有席位卡，双方都须在报价、确认、应用时核对本地库存。来宾另核对最新的私有角色卡。
  if (!item) return false;
  if (party.playerId === room.meta.hostId) return true;
  const bag = room.seats.find(s => s.sessionId === party.sessionId)?.snapshot?.items;
  if (!Array.isArray(bag)) return false;
  const hits = bag.filter(it => it?.id === item.id);
  return hits.length === 1 && JSON.stringify(equipment(hits[0])) === JSON.stringify(item);
}

export class RoomExchange {
  constructor(ctx) {
    this.ctx = ctx;
    this.queue = Promise.resolve();
  }

  // 所有检查和修改依次执行，避免相向报价、重复点击和断线清理各自覆写另一条消息。
  #run(fn) {
    const op = this.queue.then(async () => {
      const stored = await this.ctx.storage.get(KEY) || [];
      const trades = stored.filter(t => !t.expiresAt || t.expiresAt > Date.now());
      if (trades.length !== stored.length) {
        await this.ctx.storage.put(KEY, trades);
        for (const t of stored) if (!trades.includes(t)) this.#ended(t, "互借超时，已取消。");
      }
      return fn(trades);
    });
    this.queue = op.catch(() => {});
    return op;
  }

  #socket(p) {
    return this.ctx.getWebSockets().find(ws => {
      try {
        const a = ws.deserializeAttachment();
        return a && !a.retired && a.playerId === p.playerId && a.sessionId === p.sessionId;
      } catch { return false; }
    });
  }

  #send(p, payload) {
    try {
      const socket = this.#socket(p);
      if (!socket) return false;
      socket.send(JSON.stringify({ type: "exchange_state", payload }));
      return true;
    } catch { return false; }
  }

  #ended(t, message) {
    for (const p of t.parties) this.#send(p, { kind: "ended", id: t.id, message });
  }

  async #remove(trades, match, message) {
    const removed = trades.filter(match);
    if (!removed.length) return;
    await this.ctx.storage.put(KEY, trades.filter(t => !removed.includes(t)));
    for (const t of removed) this.#ended(t, message);
  }

  async #update(trades, t) {
    await this.ctx.storage.put(KEY, trades);
    const parties = t.parties.map(({ sessionId, ...fields }) => fields);
    const payload = { kind: "update", trade: { ...t, parties } };
    if (!t.parties.every(p => this.#send(p, payload))) {
      await this.#remove(trades, x => x === t, "队友已断线，互借结束。");
    }
  }

  pending(forSave = false) {
    return this.#run(trades => trades.some(t => forSave || t.phase !== "active"));
  }

  sync(att, room) {
    return this.#run(trades => this.#remove(trades,
      t => t.parties.some(p => p.playerId === att.playerId && p.sessionId !== att.sessionId),
      "队友重新连接，互借结束。"));
  }

  disconnect(att, room) {
    return this.#run(trades => this.#remove(trades,
      t => t.parties.some(p => p.playerId === att.playerId && p.sessionId === att.sessionId),
      "队友已离线，互借结束。"));
  }

  close(room) {
    return this.#run(trades => this.#remove(trades, () => true, "房间已关闭，互借结束。"));
  }

  restore(room) {
    return this.#run(trades => this.#remove(trades, () => true, "房间已读档，互借结束。"));
  }

  handle(att, msg, room) {
    return this.#run(async trades => {
      const actor = owner(room, att.playerId);
      if (!actor || actor.sessionId !== att.sessionId || att.retired ||
          (att.role !== "host" && att.role !== "player")) return;
      const deny = message => this.#send(actor, { kind: "error", message });
      const busy = room.turn?.phase === "generating" || room.combat?.battle?.active;
      if (msg.op === "offer") {
        if (busy) return deny("请在战斗和推演结束后再互借。");
        const other = owner(room, msg.to);
        if (!other || other.playerId === actor.playerId || !this.#socket(other)) return deny("请选择在线队友。");
        if (trades.some(t => t.parties.some(p => p.playerId === actor.playerId || p.playerId === other.playerId)))
          return deny("一方已有互借，请先结束。");
        const item = equipment(msg.item);
        if (!hasItem(room, actor, item)) return deny("装备已变更，请重新选择。");
        const t = { id: crypto.randomUUID(), phase: "offered", expiresAt: Date.now() + OFFER_MS,
          parties: [{ ...actor, item }, other] };
        trades.push(t);
        return this.#update(trades, t);
      }

      const t = trades.find(x => x.id === msg.id);
      const me = t?.parties.find(p => p.sessionId === att.sessionId && p.playerId === actor.playerId);
      if (!me) return deny("互借已失效或不属于你。");
      const end = message => this.#remove(trades, x => x === t, message);
      if (msg.op === "cancel") {
        return end(t.phase === "active" ? "已归还双方装备。" :
          t.phase === "offered" && me === t.parties[1] ? "队友拒绝了互借。" : "互借已取消。");
      }
      if (!t.parties.every(p => owner(room, p.playerId)?.sessionId === p.sessionId && this.#socket(p)))
        return end("队友已离线，互借结束。");
      if (t.phase === "active") return deny("互借已生效。");
      if (busy) return end("战斗或推演已开始，互借取消。");
      if (msg.op === "applied" && t.phase === "applying") {
        me.applied = true;
        if (!t.parties.every(p => p.applied)) {
          await this.ctx.storage.put(KEY, trades);
          return;
        }
        t.phase = "active";
        t.expiresAt = 0;
        return this.#update(trades, t);
      }
      if (msg.op === "counter" && t.phase === "offered" && me === t.parties[1]) {
        me.item = equipment(msg.item);
        t.phase = "review";
        t.expiresAt = Date.now() + OFFER_MS;
      } else if (msg.op === "confirm" && t.phase === "review") {
        if (JSON.stringify(equipment(msg.item)) !== JSON.stringify(me.item))
          return end("报价与库存不符，互借已取消。");
        me.confirmed = true;
        if (t.parties.every(p => p.confirmed)) {
          t.phase = "applying";
          t.expiresAt = Date.now() + APPLY_MS;
        }
      } else return deny("当前互借步骤已变化，请核对双方报价。");

      if (!t.parties.every(p => hasItem(room, p, p.item))) return end("装备库存已变化，互借已取消。");
      return this.#update(trades, t);
    });
  }
}
