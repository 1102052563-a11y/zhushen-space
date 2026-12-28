import type { ChatMessage } from './chatMessage';
import { replaceFloorText } from './chatFloors';
import { finishHistoryPreparation, scheduleHistoryPreparation } from './webHistoryPreparation';
import { noteHistoryEdit } from './webHistoryEdits';
import type { MessageWindow, WindowQuery } from './messageWindow';
import { db, JOURNAL, MESSAGE_STATE, PENDING, recordMessages, STORE, txDone, type MessageState } from './webChatStorage';
import { clearWebMessages, deleteWebMessage, hydrateWebMessages, putWebMessage, webChatTables } from './webChatImages';
import { BLOCK, findVisibleText, historyIndex, mayContain, resetHistoryIndex, restoreIdleBlocks, SEARCH_STORE, transferAfterEdit, type HistoryIndex } from './webHistoryIndex';

// 只有这部分楼层允许在不重建共享前缀的前提下更新。按楼层序号计算，主键可能不连续。
export const WEB_TAIL_SIZE = BLOCK;

function read<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// 事务内只等待同一事务中的 IDB 请求。同步抛错也必须撤销已排队的 put / delete。
async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const database = await db();
  const tables = webChatTables(database);
  if (database.objectStoreNames?.contains(SEARCH_STORE)) tables.push(SEARCH_STORE);
  const tx = database.transaction(tables, mode);
  const done = txDone(tx);
  void done.catch(() => {}); // 请求级错误可能先于事务的最后一条请求中止整个事务。
  try {
    if (await read(tx.objectStore(JOURNAL).getKey(PENDING)) !== undefined) {
      throw new Error('读档尚未完成，请等待进度恢复。');
    }
    const result = await run(tx.objectStore(STORE));
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* 事务可能已经中止 */ }
    await done.catch(() => {});
    throw error;
  }
}

async function state(store: IDBObjectStore, expected?: string): Promise<MessageState> {
  const tx = store.transaction;
  const [saved, total] = await Promise.all([
    read<MessageState | undefined>(tx.objectStore(JOURNAL).get(MESSAGE_STATE)),
    read(store.count()),
  ]);
  if (saved && saved.total === total && typeof saved.version === 'string' && saved.version &&
      typeof saved.origin === 'string' && saved.origin && (expected === undefined || expected === saved.version)) return saved;
  if (expected !== undefined) throw new Error('对话版本已变化，请重新读取。');
  // 旧库没有版本。首次打开在写锁内创建根版本，同时打开的其它页面会读到相同的值。
  return recordMessages(tx, total);
}

function position(value: number) { return Number.isSafeInteger(value) && value >= 0; }

// 用主键游标从较近的一端跳到目标序号，只触发一到两次 success，不展开跨过的富文本和配图。
function keyAt(store: IDBObjectStore, total: number, index: number, before?: number): Promise<IDBValidKey> {
  const end = total - index - 1;
  const range = before === undefined ? null : IDBKeyRange.upperBound(before, true);
  const req = store.openKeyCursor(range, index <= end ? 'next' : 'prev');
  let skip = Math.min(index, end);
  return new Promise((resolve, reject) => {
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return reject(new Error('对话楼层已不存在。'));
      if (!skip) return resolve(cursor.key);
      cursor.advance(skip);
      skip = 0;
    };
  });
}

async function span(store: IDBObjectStore, total: number, start: number, count: number,
  adjacent?: { id: number; backward: boolean }): Promise<ChatMessage[]> {
  if (!position(start) || !position(count) || start + count > total) throw new Error('对话读取范围无效。');
  if (!count) return [];
  // 搜索连续批次时沿用相邻边界的主键。逆向从上一批首键向前跳至多一批，避免每批从表头/表尾重扫。
  let range: IDBKeyRange | undefined;
  if (adjacent && !adjacent.backward) range = IDBKeyRange.lowerBound(adjacent.id, true);
  else if (start) {
    const stop = adjacent ? start + count : total;
    range = IDBKeyRange.lowerBound(await keyAt(store, stop, start, adjacent?.id));
  }
  const rows: ChatMessage[] = await read(store.getAll(range, count));
  if (rows.length !== count || rows.some((r, i) =>
    !Number.isSafeInteger(r?.id) || (i > 0 && rows[i - 1].id >= r.id))) throw new Error('对话未完整读取。');
  return rows;
}

export function webHistoryState(expected: string) {
  return transaction('readonly', async store => {
    const { origin, total, inherited } = await state(store, expected);
    return { origin, total, inherited };
  });
}

export function readWebSpan(expected: string, start: number, count: number) {
  return transaction('readonly', async store => {
    const { total } = await state(store, expected);
    return hydrateWebMessages(store, await span(store, total, start, count));
  });
}

// 回退点提交前仍在同一只读事务中核对版本。只复用确定不可变的旧楼，
// 当前尾部、未扫到的块和图片仍从本次版本读取，不复用浏览页或 React 对象。
export async function readWebArchiveSpan(expected: string, start: number, count: number,
  unchanged?: ReadonlyMap<number, ChatMessage[]>, source?: string) {
  await finishHistoryPreparation(expected);
  // 等当前批次交接后再解压，避免与其重复取数。不能跨异步解压持有 IDB 事务。
  const restored = source ? await restoreIdleBlocks(source, start, start + count - WEB_TAIL_SIZE) : undefined;
  return transaction('readonly', async store => {
    const { origin, total } = await state(store, expected);
    if (source !== undefined && source !== origin) throw Error('对话版本已变化，请重新读取。');
    if (!position(start) || start % BLOCK || start + count !== total || start > total) throw Error('存档对话范围异常。');
    const index = historyIndex(origin);
    const cached = index.take();
    const missing: [number, number][] = [];
    const rows: ChatMessage[] = [];
    let next = start;
    const append = async (end: number) => {
      const last = rows.at(-1);
      const part = await span(store, total, next, end - next, last && { id: last.id, backward: false });
      for (const row of part) rows.push(row);
    };
    for (let base = start; base + BLOCK <= total - WEB_TAIL_SIZE; base += BLOCK) {
      const saved = cached.get(base) ?? unchanged?.get(base) ?? restored?.get(base);
      if (!saved) continue;
      if (base > next) await append(base);
      for (const row of saved) {
        if (typeof row === 'number') {
          missing.push([rows.length, row]);
          rows.length++;
        } else rows.push(row);
      }
      next = base + BLOCK;
    }
    if (next < total) await append(total);
    // 旧内嵌图、复杂扩展只保留主键。当前版本与补读共用同一事务，不允许把空位写进存档。
    await Promise.all(missing.map(async ([at, id]) => {
      const row = await read<ChatMessage | undefined>(store.get(id));
      if (!row || row.id !== id) throw Error('旧楼内容缺失，请重新载入后再保存。');
      rows[at] = row;
    }));
    if (rows.length !== count || rows.some((r, i) => !Number.isSafeInteger(r?.id) || (i && rows[i - 1].id >= r.id))) {
      throw Error('历史数据与当前进度不一致，已停止存档。');
    }
    return hydrateWebMessages(store, rows);
  });
}

// 旧档缺少累计回合数时才统计。只按块保留符合暂存条件的记录。
async function users(store: IDBObjectStore, page: MessageWindow, index: HistoryIndex) {
  let range: IDBKeyRange | undefined;
  const tail = page.start + page.rows.length === page.total ? page.rows : [];
  let count = tail.filter(m => m.role === 'user').length;
  for (let remaining = page.total - tail.length; remaining > 0; remaining -= WEB_TAIL_SIZE) {
    const size = Math.min(remaining, WEB_TAIL_SIZE);
    const rows: ChatMessage[] = await read(store.getAll(range, size));
    if (rows.length !== size) throw new Error('对话未完整读取。');
    const base = page.total - tail.length - remaining;
    if (base + size <= page.total - BLOCK) index.observe(base, rows, true);
    for (const row of rows) if (row.role === 'user') count++;
    range = IDBKeyRange.lowerBound(rows[rows.length - 1].id, true);
  }
  return count;
}

// 范围 [start,end) 按搜索方向分批读取。只匹配可见正文，跳过 raw、think 和摘要。
async function search(store: IDBObjectStore, index: HistoryIndex, total: number, query: string, from?: number, backward = false) {
  const term = query.trim().toLowerCase();
  if (!term || !total) return null;
  const previous = from != null && from < total ? from : undefined;
  const split = previous == null ? (backward ? total : 0) : (backward ? previous : previous + 1);
  const ranges = backward ? [[0, split], [split, total]] : [[split, total], [0, split]];
  for (let [start, end] of ranges) {
    let adjacent: { id: number; backward: boolean } | undefined;
    while (start < end) {
      const block = Math.floor((backward ? end - 1 : start) / BLOCK) * BLOCK;
      const base = Math.max(start, block);
      const size = Math.min(end, block + BLOCK) - base;
      if (backward) end = base;
      else start = base + size;
      // 只索引确定不再变化的完整块。范围边缘、无索引、冲突命中都按原文确认。
      const sealed = block + BLOCK <= total - WEB_TAIL_SIZE;
      if (sealed && !mayContain(index.masks.get(block), term)) {
        adjacent = undefined;
        continue;
      }
      if (sealed) {
        const cached = index.findCached(block, term, backward, base, base + size);
        if (cached !== undefined) {
          if (cached >= 0) return block + cached;
          adjacent = undefined;
          continue;
        }
      }
      const rows = await span(store, total, base, size, adjacent);
      if (sealed) index.observe(base, rows, true);
      const offset = findVisibleText(rows, term, backward);
      if (offset >= 0) return base + offset;
      adjacent = { id: rows[backward ? 0 : size - 1].id, backward };
    }
  }
  return null;
}

export async function readWebWindow(request: WindowQuery, limit: number): Promise<MessageWindow> {
  const { start, end, id, query, from, backward, expected, countUsers } = request;
  const locating = id !== undefined || query !== undefined;
  if (![start, end, from].every(v => v === undefined || position(v)) ||
      (id !== undefined && !Number.isSafeInteger(id)) || !position(limit) || !limit || limit > WEB_TAIL_SIZE ||
      [start, end, id, query].filter(v => v !== undefined).length > 1) throw new Error('对话分页参数无效。');
  return transaction(expected === undefined ? 'readwrite' : 'readonly', async store => {
    const current = await state(store, expected);
    const { total, version, origin } = current;
    const index = historyIndex(origin);
    if (query !== undefined || (expected === undefined && total > BLOCK)) await index.load(store);
    let match: number | null = null;
    if (id !== undefined) {
      if (await read(store.getKey(id)) === id) match = await read(store.count(IDBKeyRange.upperBound(id, true)));
    } else if (query !== undefined) {
      match = await search(store, index, total, query, from, backward);
    }
    const reverse = !locating && start === undefined;
    const edge = locating ? match ?? 0 : Math.min(start ?? end ?? total, total);
    const offset = reverse ? Math.max(0, edge - limit) : edge;
    const count = locating && match === null ? 0 : reverse ? edge - offset : Math.min(limit, total - offset);
    const rows = await hydrateWebMessages(store, await span(store, total, offset, count));
    const page: MessageWindow = { rows, total, start: offset, version };
    if (locating) page.match = match;
    if (expected === undefined && countUsers !== false) {
      page.userCount = await users(store, page, index);
    }
    if (expected === undefined && !locating && total >= BLOCK * 4) {
      scheduleHistoryPreparation(index, current, (base, size, after) => transaction('readonly', async source => {
        const latest = await state(source, version);
        if (latest.origin !== index.origin || index.consumed) return [];
        return span(source, total, base, size, after === undefined ? undefined : { id: after, backward: false });
      }));
    }
    return page;
  });
}

export async function webEditMessage(expected: string, id: number, content: string) {
  const { version, isLastUser, current, following } = await transaction('readwrite', async store => {
    const current = await state(store, expected);
    const row: ChatMessage | undefined = await read(store.get(id));
    if (!row || row.id !== id) throw new Error('找不到要编辑的楼层。');
    let isLastUser = row.role === 'user';
    let after = id;
    while (isLastUser) {
      const following: ChatMessage[] = await read(store.getAll(IDBKeyRange.lowerBound(after, true), WEB_TAIL_SIZE));
      if (following.some(m => m.role === 'user')) isLastUser = false;
      if (following.length < WEB_TAIL_SIZE) break;
      after = following[following.length - 1].id;
    }
    replaceFloorText(row, content);
    await hydrateWebMessages(store, [row]);
    const following = await read(store.count(IDBKeyRange.lowerBound(id)));
    const tailOnly = following <= WEB_TAIL_SIZE;
    putWebMessage(store, row);
    const version = tailOnly ? recordUpdate(store, current.total, current)
      : recordMessages(store.transaction, current.total).version;
    return { version, isLastUser, current, following };
  });
  // 必须等编辑事务完成，不能把中止的编辑记成可借用历史的版本。
  if (following > WEB_TAIL_SIZE) {
    const index = current.total - following;
    transferAfterEdit(current.origin, version, index);
    noteHistoryEdit(current, version, index);
  }
  return { version, isLastUser };
}

function recordUpdate(store: IDBObjectStore, total: number, prior?: MessageState) {
  const shared = prior && total >= prior.total ? prior : undefined;
  if (!shared) resetHistoryIndex();
  return recordMessages(store.transaction, total, shared?.origin, shared?.inherited).version;
}

export function webPatchMessages(put: readonly ChatMessage[], remove: readonly number[], expected?: string, firstId?: number) {
  return transaction('readwrite', async store => {
    let prior: MessageState | undefined;
    if (remove.some(id => !Number.isSafeInteger(id)) || put.some(row => !Number.isSafeInteger(row.id))) {
      throw new Error('对话楼层主键无效。');
    }
    if (firstId !== undefined || expected !== undefined) {
      if (expected === undefined) throw new Error('对话尾页缺少版本。');
      const current = await state(store, expected);
      if (firstId !== undefined && (!Number.isSafeInteger(firstId) || await read(store.getKey(firstId)) !== firstId ||
          remove.some(id => id <= firstId) || put.some(row => row.id < firstId))) throw new Error('对话更新超出当前尾页。');
      // 连发多轮后，末页首楼可能已在可变范围以外。只用此次真正改动的最早主键判定。
      let first = Infinity;
      for (const row of put) first = Math.min(first, row.id);
      for (const id of remove) first = Math.min(first, id);
      if (first === Infinity) return current.version;
      if (await read(store.count(IDBKeyRange.lowerBound(first))) <= WEB_TAIL_SIZE) prior = current;
    }
    for (const id of remove) deleteWebMessage(store, id);
    for (const row of put) putWebMessage(store, row);
    const total = await read(store.count());
    return recordUpdate(store, total, prior);
  });
}

export function webReplaceMessages(rows: readonly ChatMessage[]) {
  return transaction('readwrite', async store => {
    resetHistoryIndex();
    if (store.transaction.objectStoreNames?.contains(SEARCH_STORE)) store.transaction.objectStore(SEARCH_STORE).clear();
    clearWebMessages(store);
    for (const row of rows) putWebMessage(store, row, true);
    recordMessages(store.transaction, await read(store.count()));
  });
}
