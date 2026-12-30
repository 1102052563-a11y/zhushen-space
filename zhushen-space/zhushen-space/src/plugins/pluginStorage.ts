// The script library alone can exceed the origin's localStorage quota. Keep the
// small startup switch synchronous, and commit global + per-chat data together.
export const pluginPrefix = 'lunhui.plugins.v1.';
const storeName = 'settings';
let opening: Promise<IDBDatabase> | undefined;

function database() {
  if (!opening) opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('lunhui-plugins', 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onblocked = () => {
      blocked = true;
      reject(Error('插件数据库被占用，请关闭其他窗口后重试。'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = db.onclose = () => { db.close(); opening = undefined; };
      resolve(db);
    };
  }).catch(error => { opening = undefined; throw error; });
  return opening;
}

async function transaction(mode: IDBTransactionMode, run: (store: IDBObjectStore) => void) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error('插件存储事务已中止。'));
    try { run(tx.objectStore(storeName)); }
    catch (error) { tx.abort(); reject(error); }
  });
}

// Failed writes remain readable for this session and are retried on the next
// flush. A previous commit must never discard a newer edit to the same key.
const pending = new Map<string, object>();
const legacy = new Map<string, string>();
let tail = Promise.resolve();

async function commit() {
  if (!pending.size) return;
  const batch = new Map(pending);
  if (typeof indexedDB === 'undefined') {
    for (const [key, value] of batch) localStorage.setItem(pluginPrefix + key, JSON.stringify(value));
  } else {
    await transaction('readwrite', store => {
      for (const [key, value] of batch) store.put(value, key);
    });
    for (const key of batch.keys()) {
      if (!legacy.has(key)) continue;
      try {
        if (localStorage.getItem(pluginPrefix + key) === legacy.get(key)) localStorage.removeItem(pluginPrefix + key);
      } catch { /* IndexedDB already has the committed copy. */ }
      legacy.delete(key);
    }
  }
  for (const [key, value] of batch) if (pending.get(key) === value) pending.delete(key);
}

export function flushPluginStorage() {
  const writing = tail.then(commit);
  tail = writing.catch(() => {});
  return writing;
}

export function savePluginState(chatId: string, local: object, saved: object) {
  pending.set('global', local);
  if (chatId) pending.set('chat.' + chatId, saved);
  return flushPluginStorage();
}

export async function loadPluginState(chatId: string) {
  await tail;
  const chatKey = 'chat.' + chatId;
  const values = new Map<string, object>();
  if (typeof indexedDB !== 'undefined') {
    await transaction('readonly', store => {
      for (const key of chatId ? ['global', chatKey] : ['global']) {
        const read = store.get(key);
        read.onsuccess = () => { if (read.result !== undefined) values.set(key, read.result); };
      }
    });
  }
  function get(key: string) {
    const value = pending.get(key) ?? values.get(key);
    if (value !== undefined) return value;
    const raw = localStorage.getItem(pluginPrefix + key);
    if (!raw) return {};
    if (typeof indexedDB !== 'undefined') legacy.set(key, raw);
    return JSON.parse(raw);
  }
  return { local: get('global'), saved: chatId ? get(chatKey) : {} };
}
