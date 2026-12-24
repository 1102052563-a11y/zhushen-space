import { isDesktop } from './index';
import { reportStorageFailure, sqlite } from './sqlite';

// 游戏导入并开始回填图片后才有镜像可提交。封面隐藏或关闭时无需为刷盘导入整套 store。
let flushMirror: (() => Promise<void>) | undefined;
let pendingMirror: (() => boolean) | undefined;
export function registerImageFlush(flush: () => Promise<void>, pending?: () => boolean) {
  flushMirror = flush;
  pendingMirror = pending;
}
export function hasPendingImageWrites(): boolean {
  return pendingMirror?.() ?? false;
}
export async function flushImageMirror() {
  await flushMirror?.();
}

// 网页和桌面一次性导入共享旧库的打开方式。迁移只读，不删除旧库或图片。
export const IMAGE_STORE = 'img';
let dbp: Promise<IDBDatabase> | null = null;
export function openImageDb(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('drpg-images', 1);
    let blocked = false;
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IMAGE_STORE)) req.result.createObjectStore(IMAGE_STORE);
    };
    req.onsuccess = () => {
      const d = req.result;
      if (blocked) { d.close(); return; }
      d.onversionchange = () => { d.close(); dbp = null; };
      d.onclose = () => { dbp = null; };
      resolve(d);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => {
      blocked = true;
      reject(new Error('图片库正被其他窗口占用，请先关闭后重试。'));
    };
  }).catch(error => {
    dbp = null;
    throw error;
  });
  return dbp;
}

function readLegacy<T>(db: IDBDatabase, read: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE, 'readonly');
    const req = read(tx.objectStore(IMAGE_STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('旧图片库读取失败。'));
  });
}

export async function prepareImages(): Promise<void> {
  if (!isDesktop() || await sqlite<boolean>({ op: 'images', action: 'ready' })) return;
  const db = await openImageDb();
  const keys = await readLegacy(db, store => store.getAllKeys());
  await sqlite({ op: 'images', action: 'begin' });
  for (const key of keys) {
    const value = await readLegacy(db, store => store.get(key));
    if (typeof key !== 'string' || typeof value !== 'string') throw new Error('旧图片库存在无法读取的记录，已停止迁移。');
    await sqlite({ op: 'images', action: 'stage', payload: [key, value] });
  }
  await sqlite({ op: 'images', action: 'finish', payload: keys.length });
}

export function imageMeta() {
  return sqlite<[string, number][]>({ op: 'images', action: 'meta' });
}

export function readImage(key: string) {
  return sqlite<string | undefined>({ op: 'images', action: 'get', payload: key });
}

// 店铺、名册等多个 store 会同时发起初始化读取。共享进行中的读取，但不常驻第二份图库。
let loading: Promise<Record<string, string>> | undefined;
export function readImages(): Promise<Record<string, string>> {
  if (!loading) {
    loading = (async () => {
      const result: Record<string, string> = Object.create(null);
      for (const [key] of await imageMeta()) {
        const value = await readImage(key);
        if (value !== undefined) result[key] = value;
      }
      return result;
    })().finally(() => { loading = undefined; });
  }
  return loading;
}

let suspended = false;
export function suspendImageWrites(value: boolean) { suspended = value; }
export function imageWritesSuspended() { return suspended; }

export async function editImages(put: [string, string][], remove: string[], clear = false): Promise<void> {
  if (suspended || (!clear && !put.length && !remove.length)) return;
  try {
    await sqlite({ op: 'images', action: clear ? 'clear' : 'edit', payload: { put, remove } });
  } catch (error) {
    reportStorageFailure(error);
    throw error;
  }
}
