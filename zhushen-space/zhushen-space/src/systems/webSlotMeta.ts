import type { SaveSlot, SlotMeta } from './saveManager';
import { cachedSlotDate } from './webSlotDates';

// 只索引存档原有字段。IndexedDB 在写入同一事务内维护键，跨窗口或导入工具修改时也会同步更新。
const SUMMARY = 'slotSummary';
const fields = ['id', 'createdAt', 'updatedAt', 'name', 'appVersion', 'preview.turn', 'preview.playerName',
  'preview.location', 'preview.lastText', 'tipMsgId'];

export function createSlotIndexes(store: IDBObjectStore) {
  if (!store.indexNames.contains(SUMMARY)) store.createIndex(SUMMARY, fields);
}

export function summaryFromKey(key: IDBValidKey): SlotMeta | undefined {
  if (!Array.isArray(key) || key.length !== fields.length) return;
  const [id, createdAt, updatedAt, name, appVersion, turn, playerName, location, lastText, tipMsgId] = key;
  if (typeof id !== 'string' || typeof createdAt !== 'number' || typeof updatedAt !== 'number' ||
      typeof name !== 'string' || typeof appVersion !== 'string' || typeof turn !== 'number' ||
      typeof playerName !== 'string' || typeof location !== 'string' || typeof lastText !== 'string' ||
      typeof tipMsgId !== 'number') return;
  return { id, name, appVersion, createdAt, updatedAt, preview: { turn, playerName, location, lastText }, tipMsgId };
}

// 只在事务成功后发布结果。游标逐步请求中的错误会中止整个事务，不能把半份列表展示为空档。
function query<T>(db: IDBDatabase, run: (store: IDBObjectStore, result: (value: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('slots', 'readonly');
    let value: T;
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(tx.error ?? new Error('存档列表读取已中止。'));
    run(tx.objectStore('slots'), result => { value = result; });
  });
}

export function readSlotSummaries(db: IDBDatabase, accept: (id: string) => boolean): Promise<SlotMeta[]> {
  return query(db, (store, done) => {
    const all = store.getAllKeys();
    const summaries = new Map<string, SlotMeta>();
    // 缺字段的旧档不会进入复合索引。逐个补读所选类别的缺项，避免同时持有多份大档。
    function fill() {
      const missing = all.result.filter((id): id is string => typeof id === 'string' && accept(id) && !summaries.has(id));
      let i = 0;
      function next() {
        if (i === missing.length) {
          done(all.result.flatMap(id => typeof id === 'string' ? summaries.get(id) ?? [] : []));
          return;
        }
        const id = missing[i++];
        const req = store.get(id);
        req.onsuccess = () => {
          if (req.result?.id === id) {
            const { data, __undoCleanup, ...meta } = req.result;
            void data; void __undoCleanup;
            summaries.set(id, meta);
          }
          next();
        };
      }
      next();
    }
    if (!store.indexNames?.contains(SUMMARY)) {
      all.onsuccess = fill;
      return;
    }
    const cursor = store.index(SUMMARY).openKeyCursor();
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) {
        fill();
        return;
      }
      if (typeof item.primaryKey === 'string' && accept(item.primaryKey)) {
        const summary = summaryFromKey(item.key);
        if (summary && summary.id === item.primaryKey) summaries.set(summary.id, summary);
      }
      item.continue();
    };
  });
}

export function readSlotDate(db: IDBDatabase, id: string): Promise<Pick<SlotMeta, 'createdAt'> | undefined> {
  return query(db, (store, done) => {
    function legacy() {
      const req = store.get(id);
      req.onsuccess = () => done(req.result && { createdAt: req.result.createdAt });
    }
    if (!store.indexNames?.contains(SUMMARY)) return legacy();
    const index = store.index(SUMMARY);
    const range = (prefix: IDBValidKey[]) => IDBKeyRange.bound(prefix, [...prefix, []], false, true);
    const lookup = () => {
      const req = index.openKeyCursor(range([id]));
      req.onsuccess = () => {
        const found = req.result && summaryFromKey(req.result.key);
        if (found) done({ createdAt: found.createdAt });
        else legacy();
      };
    };
    // BroadcastChannel 只提供提示。即便通知迟到或外部工具直接覆盖，也以本次事务中的键为准。
    const hint = cachedSlotDate(id);
    if (hint == null) return lookup();
    const check = index.getKey(range([id, hint]));
    check.onsuccess = () => check.result === id ? done({ createdAt: hint }) : lookup();
  });
}

type Edit = { name: string; updatedAt?: number };

/** 原位改打包槽的顶层字段。正文、共享历史块、内嵌回退点及所有图片引用保持原样。 */
export function editSlotMeta(store: IDBObjectStore, id: string, edit: Edit) {
  const req = store.get(id);
  req.onsuccess = () => {
    const slot = req.result as SaveSlot | undefined;
    if (!slot) return;
    slot.name = edit.name;
    if (edit.updatedAt !== undefined) slot.updatedAt = edit.updatedAt;
    store.put(slot);
  };
  return req;
}
