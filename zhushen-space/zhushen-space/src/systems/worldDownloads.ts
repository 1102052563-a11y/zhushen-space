import type { WorldDetail } from './worldDetail';

// 玩家主动保留的原版世界资料独立存放，不进入存档、自动备份和世界修订。
export interface WorldDownload extends WorldDetail { lib: string; item?: string }
const storeName = 'worlds';
let pending: Promise<IDBDatabase> | undefined;
function database() {
  if (!pending) {
    pending = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('drpg-world-downloads', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(storeName, { keyPath: 'name' });
        store.createIndex('category', ['name', 'lib']);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); pending = undefined; };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch(error => { pending = undefined; throw error; });
  }
  return pending;
}

export async function downloadedWorld(name: string): Promise<WorldDownload | undefined> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await database();
    return await new Promise<WorldDownload | undefined>((resolve, reject) => {
      const request = db.transaction(storeName).objectStore(storeName).get(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch { return undefined; }
}

// 离线列表只遍历索引键，不把正文一起加载。
export async function downloadedWorldIndex(): Promise<{ name: string; lib: string }[]> {
  try {
    const db = await database();
    return await new Promise<{ name: string; lib: string }[]>((resolve, reject) => {
      const rows: { name: string; lib: string }[] = [];
      const request = db.transaction(storeName).objectStore(storeName).index('category').openKeyCursor();
      request.onsuccess = () => {
        const row = request.result;
        if (!row) { resolve(rows); return; }
        const [name, lib] = row.key as string[];
        rows.push({ name, lib });
        row.continue();
      };
      request.onerror = () => reject(request.error);
    });
  } catch { return []; }
}

export async function setWorldDownload(name: string, data: WorldDownload | null) {
  if (data && (data.name !== name || !data.plot || !data.lib)) throw Error('无法保存无效的世界资料');
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    if (data) store.put(data); else store.delete(name);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
