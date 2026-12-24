/* 桌面存档走 SQLite，网页保留 IndexedDB。启动导入旧库时不加载任何业务 store。 */
import { isDesktop } from '../platform';
import { sqlite } from '../platform/sqlite';
import { clearSlotDates, forgetSlotDate, rememberSlotDate, slotDate } from './webSlotDates';
import { createSlotIndexes, editSlotMeta, readSlotDate, readSlotSummaries } from './webSlotMeta';
import {
  addWebArchives, coveredRows, createHistoryStores, planWebArchive, readWebArchive, rejectInternalHistory,
  writeWebArchive, type RestoredHistory, type WebArchivePlan,
} from './webHistoryParts';

const DB_NAME = 'drpg-archive';
const STORE = 'slots';

// 仅给准备清空的原回退点分配一个本地身份。以后即使整份槽被复制写回，也不能复用这个身份。
export interface UndoCleanup { id: 'undo-point'; token: string }
type Tagged = { id: string; __undoCleanup?: string };
function withoutUndoTag(value: unknown) {
  if (!value || typeof value !== 'object' || !('__undoCleanup' in value)) return value;
  const copy = { ...value };
  Reflect.deleteProperty(copy, '__undoCleanup');
  return copy;
}

/** 迁移时按原有版本打开，不升级旧库。没有历史数据的设备也不创建空数据库。 */
export function openLegacyDb(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    let missing = false;
    req.onupgradeneeded = (event) => {
      missing = event.oldVersion === 0;
      req.transaction!.abort();
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      if (missing && req.error?.name === 'AbortError') resolve(null);
      else reject(req.error);
    };
  });
}

// v4 只新增原生索引，槽和图片格式不变。老浏览器无法建索引时保持 v3，查询时按主键补读。
let indexUnavailable = false;
function openDb(version = indexUnavailable ? 3 : 4): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, version);
    let blocked = false;
    let upgrading = false;
    req.onblocked = () => {
      blocked = true;
      reject(Error('旧页面仍占用存档库，请关闭其他游戏标签页后重试。'));
    };
    req.onupgradeneeded = () => {
      if (blocked) { req.transaction?.abort(); return; }
      upgrading = true;
      clearSlotDates();
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      createHistoryStores(db);
      if (version === 4 && req.transaction) {
        try { createSlotIndexes(req.transaction.objectStore(STORE)); }
        catch { req.transaction.abort(); }
      }
    };
    req.onsuccess = () => {
      if (blocked) return req.result.close();
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => {
      if (blocked) return;
      if (version === 4 && upgrading) {
        indexUnavailable = true;
        resolve(openDb(3));
      } else if (version === 3 && req.error?.name === 'VersionError') {
        // 本窗口回退期间可能有另一窗口成功升级。
        indexUnavailable = false;
        resolve(openDb(4));
      } else reject(req.error);
    };
  });
}

function request<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result as T);
    tx.onabort = () => reject(tx.error ?? new Error('存档事务已取消'));
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  try { return await request<T>(db, mode, fn); }
  finally { db.close(); }
}

/** 原槽和所有历史、图片引用一直保留到聊天清空事务提交。失败重试仍使用同一个标记。 */
export async function captureWebUndo<T>(id: string): Promise<{ slot: T; cleanup: UndoCleanup } | undefined> {
  if (id !== 'undo-point') throw Error('回退点编号无效。');
  const slot = await run<(T & Tagged) | undefined>('readwrite', store => {
    const req = store.get(id);
    req.onsuccess = () => {
      const row = req.result as Tagged | undefined;
      if (!row || row.__undoCleanup) return;
      row.__undoCleanup = crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
      store.put(row);
    };
    return req;
  });
  if (!slot) return;
  if (!slot.__undoCleanup) throw Error('回退点标记失败。');
  return { slot, cleanup: { id, token: slot.__undoCleanup } };
}

/** 比对和删除处在同一笔存档事务内，保留另一窗口后来创建的回退点及其所有引用。 */
export async function finishWebUndoCleanup({ id, token }: UndoCleanup) {
  if (id !== 'undo-point' || !token) throw Error('回退点清理记录无效。');
  const db = await openDb();
  const matches = (slot: unknown) => (slot as Tagged | undefined)?.__undoCleanup === token;
  try {
    if (db.version >= 2) await writeWebArchive(db, id, undefined, undefined, matches);
    else await request(db, 'readwrite', store => {
      const req = store.get(id);
      req.onsuccess = () => { if (matches(req.result)) store.delete(id); };
      return req;
    });
    forgetSlotDate(id);
  } finally { db.close(); }
}

/** 迁移时只保留主键列表和当前一条记录。每次 yield 之间事务会自动关闭，下一条另开只读事务。 */
export async function* legacySlots(): AsyncGenerator<unknown> {
  const db = await openLegacyDb(DB_NAME);
  if (!db) return;
  try {
    const keys = await request<IDBValidKey[]>(db, 'readonly', (s) => s.getAllKeys());
    for (const id of keys) {
      const slot = db.version >= 2 ? (await readWebArchive(db, id))[0] : await request<unknown>(db, 'readonly', (s) => s.get(id));
      if (slot == null) throw new Error('迁移期间旧存档发生变化，请重试。');
      yield slot;
    }
  } finally { db.close(); }
}

async function allMeta<T = any>(accept: (id: string) => boolean = () => true): Promise<T[]> {
  if (isDesktop()) return sqlite<T[]>({ op: 'slotMeta' });
  const db = await openDb();
  try { return await readSlotSummaries(db, accept) as T[]; }
  finally { db.close(); }
}

async function creationDate<T>(id: string) {
  const db = await openDb();
  try { return await readSlotDate(db, id) as T | undefined; }
  finally { db.close(); }
}

// 外部导入只允许新增。所有槽同一事务，遇到重复主键或配额不足整批回滚。
// 请求的 onsuccess 可能早于真正落盘，必须等事务完成再让界面报成功。
async function addMany(slots: readonly unknown[]): Promise<void> {
  if (!slots.length) return;
  slots.forEach(rejectInternalHistory);
  if (isDesktop()) return sqlite({ op: 'slotAddMany', slots });
  slots = slots.map(withoutUndoTag);
  const db = await openDb();
  const dates: NonNullable<ReturnType<typeof slotDate>>[] = [];
  try {
    if (db.version >= 3) {
      const prepared = slots.map(slotDate);
      await addWebArchives(db, slots);
      for (const date of prepared) rememberSlotDate(date);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('存档导入已取消'));
      try {
        for (const slot of slots) {
          const date = slotDate(slot);
          if (date) dates.push(date);
          store.add(slot);
        }
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
    for (const date of dates) rememberSlotDate(date);
  } finally {
    db.close();
  }
}

export async function coveredHistory(origin: string): Promise<number> {
  const db = await openDb();
  try { return await coveredRows(db, origin); }
  finally { db.close(); }
}

async function webSlots<T>(id?: string, restore?: RestoredHistory): Promise<T[]> {
  const db = await openDb();
  try {
    if (db.version >= 2) return await readWebArchive(db, id, restore) as T[];
    return id === undefined ? await request<T[]>(db, 'readonly', s => s.getAll()) : [await request<T>(db, 'readonly', s => s.get(id))];
  } finally { db.close(); }
}

export const saveDb = {
  addMany,
  async planWeb(expected: string, embedUndo: boolean) {
    const db = await openDb();
    try { return await planWebArchive(db, expected, embedUndo); }
    finally { db.close(); }
  },
  async put(slot: unknown, plan?: WebArchivePlan) {
    rejectInternalHistory(slot);
    if (isDesktop()) return sqlite<string>({ op: 'slotPut', slot });
    slot = withoutUndoTag(slot);
    const db = await openDb();
    try {
      const date = slotDate(slot);
      const id = (slot as { id: string }).id;
      if (db.version >= 2) await writeWebArchive(db, id, slot, plan);
      else if (plan) throw Error('存档库尚未升级，已取消分页写入。');
      else await request(db, 'readwrite', s => s.put(slot));
      rememberSlotDate(date);
      return id;
    } finally { db.close(); }
  },
  // 仅限仍会写回本机 SQLite 的操作使用短引用，导出和其他读者默认取完整存档。
  get: <T = any>(id: string, options?: { deferImages?: boolean; packed?: boolean; restore?: RestoredHistory; dateOnly?: boolean }) => isDesktop()
    ? sqlite<T | null>({ op: 'slotGet', id, ...(options?.deferImages && { deferImages: true }) })
    : options?.dateOnly ? creationDate<T>(id)
    : options?.packed ? run<T | undefined>('readonly', s => s.get(id)) : webSlots<T>(id, options?.restore).then(slots => slots[0]),
  all: <T = any>() => isDesktop() ? sqlite<T[]>({ op: 'slotAll' }) : webSlots<T>(),
  keys: () => isDesktop() ? sqlite<string[]>({ op: 'slotKeys' }) : run<IDBValidKey[]>('readonly', (s) => s.getAllKeys()),
  allMeta,
  async editMeta(id: string, edit: Parameters<typeof editSlotMeta>[2]) {
    if (isDesktop()) return sqlite<void>({ op: 'slotEditMeta', id, ...edit });
    await run('readwrite', store => editSlotMeta(store, id, edit));
  },
  async del(id: string) {
    if (isDesktop()) return sqlite({ op: 'slotDelete', id });
    const db = await openDb();
    try {
      if (db.version >= 2) await writeWebArchive(db, id);
      else await request(db, 'readwrite', store => store.delete(id));
      forgetSlotDate(id);
    } finally { db.close(); }
  },
};
