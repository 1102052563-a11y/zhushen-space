// 每个邀请码只保留一个检查点。正文、共享世界和各人最近见闻独立于活动房间保存。
// 分块先写入新一代，全部成功后再替换单个指针，失败时上一代仍然可用。
import { branchKey } from './RoomPov.js';

const HEADER = 'roomCheckpoint';
const CHUNK = 20000;
const BATCH = 12;
const part = (generation, n) => 'roomSave:' + generation + ':' + n;
const range = (count, fn) => Array.from({ length: count }, (_, n) => fn(n));

async function fetchStrings(storage, names) {
  const out = [];
  for (let i = 0; i < names.length; i += BATCH) {
    const page = names.slice(i, i + BATCH);
    const values = await storage.get(page);
    for (const k of page) {
      const text = values.get(k);
      if (typeof text !== 'string') throw new Error('房间存档或个人见闻缺少内容。');
      out.push(text);
    }
  }
  return out;
}

async function writeStrings(storage, names, pieces) {
  for (let i = 0; i < names.length; i += BATCH) {
    await storage.put(Object.fromEntries(names.slice(i, i + BATCH).map((k, offset) => [k, pieces[i + offset]])));
  }
}

async function cleanup(storage, keys) {
  // 切换后只处理不再被引用的块，清理失败不能让客户端把刚完成的保存判作失败。
  for (let i = 0; i < keys.length; i += BATCH)
    await Promise.allSettled(keys.slice(i, i + BATCH).map(k => storage.delete(k)));
}
const parts = h => range(h.count, n => part(h.generation, n));
const branchKeys = index => index.flatMap(({ requestId, entries }) => entries.flatMap(
  ({ seatId, count }) => range(count, i => branchKey(requestId, seatId, i))));

export class RoomCheckpoint {
  constructor(storage) {
    this.storage = storage;
  }
  header() {
    return this.storage.get(HEADER);
  }

  async save(room, saveId) {
    const storage = this.storage;
    const previous = await this.header();
    const { hostSession, hostOfflineUntil, resumedAt, resumedFrom, ...meta } = room.meta;
    const seats = room.seats.map(({ sessionId, offlineUntil, ...seat }) => seat);
    const branches = (await storage.get('branchIndex') || []).map(({ requestId, entries }) => ({
      requestId, entries: entries.filter(e => seats.some(s => s.seatId === e.seatId && s.playerId === e.playerId))
    })).filter(b => b.entries.length);
    const chunks = await fetchStrings(storage, branchKeys(branches));
    const data = JSON.stringify({ meta, seats, turn:room.turn, world:room.world,
      comments:room.comments, transcript:room.transcript, branches, chunks });
    const header = { saveId, turnId:room.turn?.turnId ?? 0, savedAt:Date.now(),
      count:Math.ceil(data.length / CHUNK), generation:crypto.randomUUID() };
    try {
      await writeStrings(storage, parts(header), range(header.count, n => data.slice(n * CHUNK, (n + 1) * CHUNK)));
      await storage.put(HEADER, header);
    } catch (error) {
      await cleanup(storage, parts(header));
      throw error;
    }
    if (previous) await cleanup(storage, parts(previous));
    return { saveId, turnId:header.turnId, savedAt:header.savedAt };
  }

  async remove(saveId) {
    const previous = await this.header();
    if (!previous || previous.saveId !== saveId) return false;
    await this.storage.delete(HEADER);
    await cleanup(this.storage, parts(previous));
    return true;
  }

  // 恢复前先完整读取校验，不能将损坏的部分游戏态写回运行中的房间。
  async load(saveId, current) {
    const header = await this.header();
    if (!header || header.saveId !== saveId) return null;
    const data = JSON.parse((await fetchStrings(this.storage, parts(header))).join(''));
    if (data.meta.roomId !== current.roomId || data.meta.hostId !== current.hostId ||
        data.meta.hostCredential !== current.hostCredential || data.meta.mode !== 'adventure' ||
        data.chunks.length !== branchKeys(data.branches).length) return null;
    return data;
  }

  async restore(data, saveId) {
    const storage = this.storage;
    const { meta, seats, turn, world, comments, transcript, branches, chunks } = data;
    const current = await storage.get('branchIndex') || [];
    const names = branchKeys(branches);
    await writeStrings(storage, names, chunks);
    const now = Date.now();
    Object.assign(meta, { status:'open', resumedAt:now, resumedFrom:saveId, hostOfflineUntil:null });
    for (const seat of seats) seat.offlineUntil = now + 10 * 60_000;
    const state = { meta, seats, turn, world, comments, transcript, combat:null };
    // 恢复后的见闻索引与主回合状态一起切换，旧时间线后续发生的事件不会重播。
    await storage.put({ ...state, branchIndex:branches });
    const keep = new Set(names);
    await cleanup(storage, branchKeys(current).filter(k => !keep.has(k)));
    return state;
  }
}
