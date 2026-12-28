// 个人终稿只在房间确认本轮结算后下发。按座位和本人身份补发，旧座位不会跨局复用。
const RECENT = 6;
const CHUNK = 18000; // 单键即使是中文正文也留出存储余量
const send = (ws, data) => { try { ws.send(JSON.stringify(data)); } catch {} };
const key = (id, seat, i) => 'branch:' + id + ':' + seat + ':' + i;
export { key as branchKey };

export class RoomPov {
  async save(ctx, seats, finals, requestId) {
    if (!Array.isArray(finals) || !finals.length) return;
    const sockets = ctx.getWebSockets();
    const entries = [];
    const rows = {};
    for (const seat of seats) {
      const p = finals.find(x => x?.toSeatId === seat.seatId);
      if (!p || typeof p.text !== 'string' || !p.text || typeof p.roundId !== 'string') continue;
      const payload = { roundId: p.roundId, toSeatId: seat.seatId, text: p.text, evoText: String(p.evoText || '') };
      const data = JSON.stringify(payload);
      const count = Math.ceil(data.length / CHUNK);
      entries.push({ seatId: seat.seatId, playerId: seat.playerId, count });
      for (let i = 0; i < count; i++) rows[key(requestId, seat.seatId, i)] = data.slice(i * CHUNK, (i + 1) * CHUNK);
      for (const ws of sockets) {
        const who = ws.deserializeAttachment();
        if (who?.role === 'player' && !who.retired && who.sessionId === seat.sessionId &&
            who.seatId === seat.seatId && who.playerId === seat.playerId)
          send(ws, { type: 'pov_delivery', payload, requestId });
      }
    }
    if (!entries.length) return;
    try {
      const index = await ctx.storage.get('branchIndex') || [];
      index.push({ requestId, entries });
      const names = Object.keys(rows);
      for (let i = 0; i < names.length; i += 64)
        await ctx.storage.put(Object.fromEntries(names.slice(i,i + 64).map(k => [k, rows[k]])));
      await ctx.storage.put('branchIndex', index.slice(-RECENT));
      for (const expired of index.slice(0, -RECENT)) {
        for (const e of expired.entries) {
          for (let i = 0; i < e.count; i++) await ctx.storage.delete(key(expired.requestId, e.seatId, i));
        }
      }
    } catch {
      for (const ws of sockets) if (ws.deserializeAttachment()?.role === 'host')
        send(ws, { type: 'error', reason: '分头终稿已发送，本轮断线补发记录保存不完整。' });
    }
  }

  async replay(ctx, server, playerId, role) {
    if (role !== 'player') return;
    const seatId = server.deserializeAttachment()?.seatId;
    try {
      const index = await ctx.storage.get('branchIndex') || [];
      for (const { requestId, entries } of index) {
        const e = entries.find(x => x.seatId === seatId && x.playerId === playerId);
        if (!e) continue;
        let data = '';
        for (let i = 0; i < e.count; i++) data += await ctx.storage.get(key(requestId, seatId, i));
        send(server, { type: 'pov_delivery', requestId, payload: JSON.parse(data), replay: true });
      }
    } catch {
      send(server, { type: 'error', reason: '个人分头见闻未能完整恢复，请重新连接。' });
    }
  }
}
