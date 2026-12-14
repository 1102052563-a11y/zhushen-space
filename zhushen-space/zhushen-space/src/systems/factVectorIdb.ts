// 网页端的事实向量库，也是 Windows 升级时的只读迁移来源。
export interface VecRow { k: string; model: string; vec: number[] }
const STORE = 'vecs';

async function withDb<T>(run: (db: IDBDatabase) => Promise<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const rq = indexedDB.open('drpg-factvec', 1);
    rq.onupgradeneeded = () => {
      if (!rq.result.objectStoreNames.contains(STORE)) rq.result.createObjectStore(STORE, { keyPath: 'k' });
    };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
  try { return await run(db); } finally { db.close(); }
}

// 每页使用独立只读事务。等待 SQLite 写完本页再取下一页，避免跨 IPC 持有事务或整库 getAll。
export async function readVectorPages(receive: (rows: VecRow[]) => Promise<void>) {
  await withDb(async (db) => {
    let last: IDBValidKey | undefined;
    for (;;) {
      const rows: VecRow[] = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).getAll(last == null ? undefined : IDBKeyRange.lowerBound(last, true), 64);
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error ?? new Error('读取向量库失败'));
      });
      if (!rows.length) return;
      last = rows[rows.length - 1].k;
      await receive(rows);
      if (rows.length < 64) return;
    }
  });
}

export function writeVectorRows(change: { put: VecRow[] } | { remove: string[] } | { clear: true }) {
  return withDb((db) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('写入向量库失败'));
    const store = tx.objectStore(STORE);
    try {
      if ('clear' in change) store.clear();
      else if ('put' in change) for (const row of change.put) store.put(row);
      else for (const key of change.remove) store.delete(key);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  }));
}
