import type { ChatMessage } from './chatMessage';
import type { ArchivePrefix as Prefix } from './webChatStorage';
import type { SaveSlot } from './saveManager';
import {
  ARCHIVE_IMAGES, compactArchiveRows, expandArchiveImages, prepareArchiveImages, rejectArchiveHandles, writeArchiveImages,
} from './webArchiveImages';
import { readWebArchiveSpan, webHistoryState, WEB_TAIL_SIZE } from './webMessageWindow';
import { archivedEdits, historyEdits, reusableRanges } from './webHistoryEdits';

// 只在 drpg-archive 内部使用。每份存档独立持有可变尾部，旧楼按连续的 128 楼共享。
// origin 只在旧楼确定未变化时沿用。编辑旧楼、换档、缩短对话后使用新的 origin。
const PARTS = 'historyParts';
const LINKS = 'historyLinks';
const SIZE = 128;
// 仅由本机读档路径交给恢复事务，不写入导出的存档或撤销日志。
export interface RestoredHistory { main?: Prefix; undo?: Prefix }
type Body = { messages: ChatMessage[]; history?: Prefix; stores: Record<string, string> };
type Packed = SaveSlot & { data: Body & { undo?: Body } };
// 字符串主键对应槽的尾部与回退点，数组主键对应一个共享块的 [来源, 起始楼序]。
type Link = { id: string | [string, number]; refs: Prefix[]; images?: string[] };
export interface WebArchivePlan {
  body: Omit<Body, 'stores'> & { undo?: Body };
  start: number;
  blocks: ChatMessage[][];
  images?: Awaited<ReturnType<typeof prepareArchiveImages>>;
}

export function createHistoryStores(db: IDBDatabase) {
  if (!db.objectStoreNames.contains(PARTS)) db.createObjectStore(PARTS);
  if (!db.objectStoreNames.contains(LINKS)) db.createObjectStore(LINKS, { keyPath: 'id' });
  if (!db.objectStoreNames.contains(ARCHIVE_IMAGES)) db.createObjectStore(ARCHIVE_IMAGES);
}

function read<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function transactionDone(tx: IDBTransaction) {
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error('存档事务已取消'));
  });
  // 请求或内容校验也可能先报错退出。保留原始错误，不额外触发未处理的 rejection。
  void done.catch(() => {});
  return done;
}

function partsRange(origin: string, start: number, end: number) {
  return IDBKeyRange.bound([origin, start / SIZE], [origin, end / SIZE], false, true);
}

export async function coveredRows(db: IDBDatabase, origin: string) {
  const tx = db.transaction(PARTS, 'readonly');
  const range = IDBKeyRange.bound([origin, 0], [origin, Number.MAX_SAFE_INTEGER]);
  return await read(tx.objectStore(PARTS).count(range)) * SIZE;
}

function prefix(data?: Body): Prefix | undefined {
  if (!data || data.history === undefined) return;
  const ref = data.history;
  if (!ref || !ref.origin || typeof ref.origin !== 'string' || !Number.isSafeInteger(ref.count)
    || ref.count < SIZE || ref.count % SIZE || !Array.isArray(data.messages)) {
    throw Error('存档历史引用异常，无法还原完整对话。');
  }
  return ref;
}

export function rejectInternalHistory(value: unknown) {
  const data = (value as Packed | null)?.data;
  if (data?.history !== undefined || data?.undo?.history !== undefined) {
    throw Error('存档中包含本地历史引用，请从游戏中导出完整存档后再导入。');
  }
  rejectArchiveHandles(data?.messages);
  rejectArchiveHandles(data?.undo?.messages);
}

function checkOrder(rows: ChatMessage[], previous = -Infinity) {
  for (const row of rows) {
    if (!Number.isSafeInteger(row?.id) || row.id <= previous) throw Error('存档楼层顺序异常，已停止读档。');
    previous = row.id;
  }
}

function copyMessage(row: ChatMessage): ChatMessage {
  const copy = { ...row };
  // 长正文、原文与思维链都是不可变字符串，无需再次序列化。骰卡、选项、配图等可变字段逐个分离。
  const fields: Record<string, unknown> = copy;
  for (const key of Object.keys(fields)) {
    const value = fields[key];
    if (value && typeof value === 'object') fields[key] = structuredClone(value);
  }
  return copy;
}

// 同一来源的前缀都从第 0 块开始。只在本次只读事务内复用最长的一份，逐份核对与各自尾部的接缝。
async function unpack(bodies: (Body | undefined)[], store: IDBObjectStore) {
  // 旧 WebView 缺少原生深拷贝时沿用逐份读取，不能通过浅拷贝共用可变字段。
  if (typeof structuredClone !== 'function' && bodies.length > 1) {
    await Promise.all(bodies.map(data => unpack([data], store)));
    return;
  }
  const groups = new Map<string, { data: Body; count: number }[]>();
  for (const data of bodies) {
    const ref = prefix(data);
    if (!ref || !data) continue;
    const group = groups.get(ref.origin) ?? [];
    group.push({ data, count: ref.count });
    groups.set(ref.origin, group);
  }
  await Promise.all(Array.from(groups, async ([origin, group]) => {
    group.sort((a, b) => b.count - a.count);
    const end = group[0].count;
    const blocks: ChatMessage[][] = await read(store.getAll(partsRange(origin, 0, end)));
    if (blocks.length !== end / SIZE || blocks.some(b => !Array.isArray(b) || b.length !== SIZE)) {
      throw Error('存档历史分块缺失，已停止读档。');
    }
    const rows = blocks.flat();
    if (rows.length !== end) throw Error('存档历史分块缺失，已停止读档。');
    checkOrder(rows);
    for (const { data, count } of group) checkOrder(data.messages, rows[count - 1].id);
    for (const [i, { data, count }] of group.entries()) {
      // 图片仍为短键。其余引用必须分离所有可变对象，正文编辑不能写到回退点或别的导出槽。
      const history = i ? rows.slice(0, count).map(copyMessage) : rows;
      data.messages = history.concat(data.messages);
      delete data.history;
    }
  }));
}

// 槽与分块在同一个只读事务中取得，避免导出过程中旧槽被删除、块被回收。
export async function readWebArchive(db: IDBDatabase, id?: IDBValidKey, restore?: RestoredHistory) {
  const tx = db.transaction(db.version >= 3 ? ['slots', PARTS, ARCHIVE_IMAGES] : ['slots', PARTS], 'readonly');
  const done = transactionDone(tx);
  const slots = tx.objectStore('slots');
  const parts = tx.objectStore(PARTS);
  const results: Packed[] = id === undefined ? await read(slots.getAll()) : [await read(slots.get(id))];
  const main = restore && prefix(results[0]?.data);
  const undo = restore && prefix(results[0]?.data?.undo);
  const bodies = results.flatMap(slot => [slot?.data, slot?.data?.undo]);
  await unpack(bodies, parts);
  if (db.version >= 3) {
    await expandArchiveImages(tx, bodies.map(data => data?.messages));
  }
  // 最后一块请求成功后事务仍可能中止。整笔读取确认后再交付，旧库迁移随后即可安全关库升级。
  await done;
  if (restore && id !== undefined) {
    // 旧格式可能不保留足够的可编辑尾部，不能把它当成不可变前缀。
    const data = results[0]?.data;
    restore.main = main && main.count <= data.messages.length - WEB_TAIL_SIZE ? main : undefined;
    restore.undo = undo && data.undo && undo.count <= data.undo.messages.length - WEB_TAIL_SIZE ? undo : undefined;
  }
  return results;
}

// 还原内嵌回退点时，只写其尾部。事务提交前仍会确认来源块未被其它页面回收。
export async function planRestoredUndo(rows: ChatMessage[], history: Prefix): Promise<WebArchivePlan> {
  const messages = rows.slice(history.count);
  if (!messages.length) throw Error('回退点缺少尾部对话，已停止读档。');
  return { body: { messages, history }, start: history.count, blocks: [], images: await prepareArchiveImages([messages]) };
}

// 历史编辑会创建新来源。旧块只作为本次计划的独立副本，读和还原图片共用一个事务。
// 若源槽已删除或只封存了一部分，缺失区间回到实时对话读取，不能复用别的分支。
async function unchangedAfterEdit(tx: IDBTransaction, origin: string, count: number) {
  const edit = historyEdits(origin);
  if (!edit || !count) return;
  const store = tx.objectStore(PARTS);
  const ranges = reusableRanges(edit, count);
  const pages = await Promise.all(ranges.map(([start, end]) =>
    read<ChatMessage[][]>(store.getAll(partsRange(edit.source, start, end)))));
  const blocks = new Map<number, ChatMessage[]>();
  for (const [i, rows] of pages.entries()) {
    const [start, end] = ranges[i];
    // getAll 不返回键。数量有差异时整段放弃，不能按顺序填补中间的空洞。
    if (rows.length * SIZE !== end - start) continue;
    rows.forEach((part, j) => {
      if (Array.isArray(part) && part.length === SIZE) blocks.set(start + j * SIZE, part);
    });
  }
  await expandArchiveImages(tx, [...blocks.values()]);
  return blocks;
}

export async function planWebArchive(db: IDBDatabase, expected: string, embedUndo: boolean): Promise<WebArchivePlan> {
  const { total, origin, inherited } = await webHistoryState(expected);
  const count = Math.max(0, Math.floor((total - WEB_TAIL_SIZE) / SIZE) * SIZE);
  const tx = db.transaction([PARTS, 'slots', ARCHIVE_IMAGES], 'readonly');
  const parts = tx.objectStore(PARTS);
  const base = inherited && inherited.count <= count && inherited.count > 0 && inherited.count % SIZE === 0
    ? inherited : undefined;
  const [covered, before, borrowed] = await Promise.all([
    count ? read(parts.count(partsRange(origin, 0, count))) : 0,
    embedUndo ? read<Packed | undefined>(tx.objectStore('slots').get('undo-point')) : undefined,
    base ? read(parts.count(partsRange(base.origin, 0, base.count))) : 0,
  ]);
  let target = origin;
  let start = covered * SIZE;
  let previous: ChatMessage[] = [];
  // 原存档已被删除时直接从当前对话重建。只读档时已有的块，绝不能采纳原分支后续的剧情。
  if (!start && base && borrowed * SIZE === base.count) {
    if (base.count === count) {
      target = base.origin;
      start = count;
    } else {
      // 首次越过读档边界才复制前缀，此后仅追加新块。按块读取避免逐楼重扫。
      const shared: Body = { history: base, messages: [], stores: {} };
      await unpack([shared], parts);
      await expandArchiveImages(tx, [shared.messages]);
      previous = shared.messages;
    }
  }
  const offset = start + previous.length;
  const unchanged = !offset && !base ? await unchangedAfterEdit(tx, origin, count) : undefined;
  // 键盘快速提交或未聚焦就自动推进时也能接续解压。异步解压必须在只读事务外完成，
  // 随后 readWebArchiveSpan 仍会核对 expected、校验顺序并从本次事务读取可变尾部。
  const tail = await readWebArchiveSpan(expected, offset, total - offset, unchanged, origin);
  if (previous.length && previous[previous.length - 1].id >= tail[0].id) throw Error('分支历史楼层异常，已停止存档。');
  const rows = previous.length ? previous.concat(tail) : tail;
  if (rows.some(row => row.narrativeDraft)) throw Error('对话含有尚未结算的草稿，已取消写入存档。');
  const blocks = [];
  for (let i = 0; i < count - start; i += SIZE) blocks.push(rows.slice(i, i + SIZE));
  const body: WebArchivePlan['body'] = { messages: rows.slice(count - start) };
  if (count) body.history = { origin: target, count };
  const up = before?.data;
  if (up?.messages?.length) {
    const { stores, messages } = up;
    body.undo = { stores, messages, ...(prefix(up) && { history: up.history }) };
  }
  const images = await prepareArchiveImages([body.messages, ...blocks], body.undo?.messages);
  return { body, start, blocks, images };
}

function coverage(links: Link[]) {
  const lengths = new Map<string, number>();
  for (const { refs } of links) {
    for (const ref of refs) lengths.set(ref.origin, Math.max(lengths.get(ref.origin) ?? 0, ref.count));
  }
  return lengths;
}

// 所有不属于 IDB 的异步工作（例如计算图片键）在创建事务前完成。
async function commit(db: IDBDatabase, work: (tx: IDBTransaction) => Promise<void>) {
  const tx = db.transaction(['slots', PARTS, LINKS, ARCHIVE_IMAGES], 'readwrite');
  const done = transactionDone(tx);
  try { await work(tx); }
  catch (error) {
    try { tx.abort(); } catch { /* IDB 已自动中止 */ }
    await done.catch(() => {});
    throw error;
  }
  await done;
}

function packSlot(saved: SaveSlot, keys: Map<string, string> | undefined, refs: Set<string>) {
  if (!keys) return saved;
  const data = { ...saved.data };
  if (Array.isArray(data.messages)) data.messages = compactArchiveRows(data.messages, keys, refs);
  if (data.undo) data.undo = { ...data.undo, messages: compactArchiveRows(data.undo.messages, keys, refs) };
  return { ...saved, data };
}

/** 仅新增的导入档与对话配图批量提交。主键冲突时一起撤销。 */
export async function addWebArchives(db: IDBDatabase, values: readonly unknown[]) {
  const slots = values as SaveSlot[];
  const images = await prepareArchiveImages(slots.flatMap(s => [s.data?.messages, s.data?.undo?.messages]));
  await commit(db, async tx => {
    const keys = images && await writeArchiveImages(tx, images);
    for (const slot of slots) {
      const refs = new Set<string>();
      tx.objectStore('slots').add(packSlot(slot, keys, refs));
      if (refs.size) tx.objectStore(LINKS).add({ id: slot.id, refs: [], images: [...refs] });
    }
  });
}

/** 每个引用从第 0 块开始，保留所有槽（含内嵌回退点）需要的最长前缀即可。 */
export async function writeWebArchive(db: IDBDatabase, id: string, slot?: unknown, plan?: WebArchivePlan,
  removeIf?: (value: unknown) => boolean) {
  const raw = slot as SaveSlot | undefined;
  const saved = raw && plan ? { ...raw, data: { ...raw.data, ...plan.body } } : raw;
  const images = plan ? plan.images : await prepareArchiveImages([raw?.data?.messages, raw?.data?.undo?.messages]);
  await commit(db, async tx => {
    const parts = tx.objectStore(PARTS);
    const links = tx.objectStore(LINKS);
    const slots = tx.objectStore('slots');
    // 清空后的补清理可能晚于另一个窗口的新回合。只在同一写事务中核对并删除原槽。
    if (saved === undefined && removeIf && !removeIf(await read(slots.get(id)))) return;
    const keys = images && await writeArchiveImages(tx, images);
    const slotImages = new Set<string>();
    if (saved === undefined) slots.delete(id);
    else slots.put(packSlot(saved, keys, slotImages));

    const refs = [plan?.body.history, plan?.body.undo?.history].filter((r): r is Prefix => !!r);
    const all: Link[] = await read(links.getAll());
    const old = coverage(all);
    const remaining = all.filter(link => link.id !== id);
    if (refs.length || slotImages.size) {
      const link: Link = { id, refs, ...(slotImages.size && { images: [...slotImages] }) };
      remaining.push(link);
      links.put(link);
    } else if (remaining.length !== all.length) links.delete(id);
    const next = coverage(remaining);
    const ref = plan?.body.history;
    if (plan && ref) {
      // 固定自动档和滚动备份可并发准备，后提交者复用先提交的分块。
      const existing = old.get(ref.origin) ?? 0;
      if (existing < plan.start) throw Error('已共享的历史发生变化，请重新保存。');
      for (let i = 0; i < plan.blocks.length; i++) {
        const offset = plan.start + i * SIZE;
        if (offset < existing) continue;
        const blockImages = new Set<string>();
        const block = keys ? compactArchiveRows(plan.blocks[i], keys, blockImages) : plan.blocks[i];
        parts.add(block, [ref.origin, offset / SIZE]);
        if (blockImages.size) {
          const link: Link = { id: [ref.origin, offset], refs: [], images: [...blockImages] };
          remaining.push(link);
          links.add(link);
        }
      }
    }
    for (const { origin, count } of refs) {
      const stored = await read(parts.count(partsRange(origin, 0, count)));
      if (stored !== count / SIZE) throw Error('存档缺少历史分块，已取消写入。');
    }
    for (const [origin, count] of old) {
      const keep = next.get(origin) ?? 0;
      if (count > keep) parts.delete(partsRange(origin, keep, count));
    }

    // 只依据所有者的短键回收。仍被任意槽、内嵌回退点或共享块使用的图片都要保留。
    const removed = new Set<string>();
    for (const link of all) if (link.images) {
      if (link.id === id) link.images.forEach(key => removed.add(key));
      else if (Array.isArray(link.id) && link.id[1] >= (next.get(link.id[0]) ?? 0)) {
        links.delete(link.id);
        link.images.forEach(key => removed.add(key));
      }
    }
    if (removed.size) {
      for (const link of remaining) {
        if (Array.isArray(link.id) && link.id[1] >= (next.get(link.id[0]) ?? 0)) continue;
        link.images?.forEach(key => removed.delete(key));
      }
      for (const key of removed) tx.objectStore(ARCHIVE_IMAGES).delete(key);
    }
  });
  if (plan?.body.history) archivedEdits(plan.body.history.origin);
}
