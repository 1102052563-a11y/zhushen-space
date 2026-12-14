/* 桌面存档走 SQLite，网页保留 IndexedDB。启动导入旧库时不加载任何业务 store。 */
import { isDesktop } from '../platform';
import { sqlite } from '../platform/sqlite';

const DB_NAME = 'drpg-archive';
const STORE = 'slots';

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

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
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

/** 迁移时只保留主键列表和当前一条记录。每次 yield 之间事务会自动关闭，下一条另开只读事务。 */
export async function* legacySlots(): AsyncGenerator<unknown> {
  const db = await openLegacyDb(DB_NAME);
  if (!db) return;
  try {
    const keys = await request<IDBValidKey[]>(db, 'readonly', (s) => s.getAllKeys());
    for (const id of keys) {
      const slot = await request<unknown>(db, 'readonly', (s) => s.get(id));
      if (slot == null) throw new Error('迁移期间旧存档发生变化，请重试。');
      yield slot;
    }
  } finally { db.close(); }
}

/* 仅取所有存档的「元数据」(剥掉巨大的 data 字段)：用游标逐条读、当场剥 data，
   避免 getAll() 把所有存档(各可能几十 MB 含图)同时载入内存——多档时会撑爆标签页内存导致崩溃。
   峰值内存 = 单条记录，而非全部之和。供存档列表(listSlots)用。 */
async function allMeta<T = any>(): Promise<T[]> {
  if (isDesktop()) return sqlite<T[]>({ op: 'slotMeta' });
  const out: T[] = [];
  await run('readonly', (store) => {
    const req = store.openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return;
      // 单条结构异常只跳过该条，事务本身失败则向调用方报错。
      try { const { data, ...meta } = cur.value; void data; out.push(meta as T); } catch { /* 跳过坏档 */ }
      cur.continue();
    };
    return req;
  });
  return out;
}

// 外部导入只允许新增。所有槽同一事务，遇到重复主键或配额不足整批回滚。
// 请求的 onsuccess 可能早于真正落盘，必须等事务完成再让界面报成功。
async function addMany(slots: readonly unknown[]): Promise<void> {
  if (!slots.length) return;
  if (isDesktop()) return sqlite({ op: 'slotAddMany', slots });
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('存档导入已取消'));
      try {
        for (const slot of slots) store.add(slot);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

export const saveDb = {
  addMany,
  put: (slot: unknown) => isDesktop() ? sqlite<string>({ op: 'slotPut', slot }) : run<IDBValidKey>('readwrite', (s) => s.put(slot)),
  // 仅限仍会写回本机 SQLite 的操作使用短引用，导出和其他读者默认取完整存档。
  get: <T = any>(id: string, options?: { deferImages?: boolean }) => isDesktop()
    ? sqlite<T | null>({ op: 'slotGet', id, ...(options?.deferImages && { deferImages: true }) })
    : run<T | undefined>('readonly', (s) => s.get(id)),
  all: <T = any>() => isDesktop() ? sqlite<T[]>({ op: 'slotAll' }) : run<T[]>('readonly', (s) => s.getAll()),
  keys: () => isDesktop() ? sqlite<string[]>({ op: 'slotKeys' }) : run<IDBValidKey[]>('readonly', (s) => s.getAllKeys()),
  allMeta,
  del: (id: string) => isDesktop() ? sqlite({ op: 'slotDelete', id }) : run<void>('readwrite', (s) => s.delete(id)),
};
