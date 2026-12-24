import type { ArchivedMsg, StoredMsg } from './chatDb';
import type { RestoreJournal } from './webRestore';
import type { UndoCleanup } from './saveDb';
import { CHAT_IMAGES, IMAGE_DB_VERSION, JOURNAL, STORE, clearWebMessages, putWebMessage, webChatTables } from './webChatImages';

export { JOURNAL, STORE };

export const DB_NAME = 'drpg-chat';
export const ARCHIVE = 'archive';
export const PENDING = 'pending';
export const MESSAGE_STATE = 'message-state';

// 读档只借用当时已核对的封存部分。新进度永远有自己的 origin，不能沿原分支继续写块。
export interface ArchivePrefix { origin: string; count: number }
export interface MessageState { version: string; origin: string; total: number; inherited?: ArchivePrefix }

// 版本与正文处于同一笔事务。即使库被删除后重建，也不能让旧页面沿用已失效的历史前缀。
export function recordMessages(tx: IDBTransaction, total: number, origin?: string, inherited?: ArchivePrefix): MessageState {
  const version = crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
  const state = { version, origin: origin ?? version, total, ...(inherited && { inherited }) };
  tx.objectStore(JOURNAL).put(state, MESSAGE_STATE);
  return state;
}

let dbPromise: Promise<IDBDatabase> | null = null;
export function db(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, IMAGE_DB_VERSION);
    let blocked = false;
    req.onupgradeneeded = () => {
      // 旧楼仍可直接读取，等下一次改动该楼才拆图。升级本身不扫描历史。
      const d = req.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(ARCHIVE)) d.createObjectStore(ARCHIVE, { keyPath: 'seq', autoIncrement: true });
      if (!d.objectStoreNames.contains(JOURNAL)) d.createObjectStore(JOURNAL);
      if (!d.objectStoreNames.contains(CHAT_IMAGES)) d.createObjectStore(CHAT_IMAGES);
      if (!d.objectStoreNames.contains('messageSearch')) d.createObjectStore('messageSearch');
    };
    req.onblocked = () => {
      blocked = true;
      reject(new Error('其他页面仍占用对话库，请关闭其他游戏标签页后重试。'));
    };
    req.onsuccess = () => {
      const d = req.result;
      if (blocked) return d.close();
      d.onversionchange = () => { d.close(); dbPromise = null; };
      d.onclose = () => { dbPromise = null; };
      resolve(d);
    };
    req.onerror = () => reject(req.error);
  }).catch(error => {
    dbPromise = null;
    throw error;
  });
  return dbPromise;
}

export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('对话数据库事务已取消'));
  });
}

export async function pendingRestore(): Promise<RestoreJournal | undefined> {
  const tx = (await db()).transaction(JOURNAL, 'readonly');
  const req = tx.objectStore(JOURNAL).get(PENDING);
  await txDone(tx);
  return req.result;
}

export type ChatVersion = Pick<MessageState, 'version' | 'total'>;

// 核对与写入共用事务。其他标签页即使在恢复档落盘时切换进度，也不能清除它的新回合。
function guardVersion(tx: IDBTransaction, expected: ChatVersion, current: () => boolean) {
  const state = tx.objectStore(JOURNAL).get(MESSAGE_STATE);
  state.onsuccess = () => {
    if (!current() || state.result?.version !== expected.version || state.result?.total !== expected.total) tx.abort();
  };
}

export async function beginRestore(journal: RestoreJournal): Promise<void> {
  const tx = (await db()).transaction(JOURNAL, 'readwrite');
  // add 防止第二次读档覆盖尚未恢复的原始值。
  tx.objectStore(JOURNAL).add(journal, PENDING);
  await txDone(tx);
}

export async function cancelRestore(cleaned?: UndoCleanup): Promise<void> {
  const tx = (await db()).transaction(JOURNAL, 'readwrite');
  const store = tx.objectStore(JOURNAL);
  if (!cleaned) store.delete(PENDING);
  else {
    // 不支持 navigator.locks 的环境可能有另一个窗口先完成了清理。
    const req = store.get(PENDING);
    req.onsuccess = () => {
      if (req.result?.cleanupUndo?.token === cleaned.token) store.delete(PENDING);
    };
  }
  await txDone(tx);
}

type ClearCommit = { expected: ChatVersion; current: () => boolean; cleanupUndo?: UndoCleanup };

/** 读档时删除撤销日志。清空时将旧回退点的清理凭据与空对话一同提交，失败时两者均不改变。 */
export async function finishRestore(messages: StoredMsg[], archive?: ArchivedMsg[], inherited?: ArchivePrefix, clear?: ClearCommit): Promise<void> {
  const database = await db();
  const tables = webChatTables(database);
  if (archive) tables.push(ARCHIVE);
  const hasSearch = database.objectStoreNames.contains('messageSearch');
  if (hasSearch) tables.push('messageSearch');
  const tx = database.transaction(tables, 'readwrite');
  try {
    const journal = tx.objectStore(JOURNAL);
    if (clear) {
      guardVersion(tx, clear.expected, clear.current);
      journal.add({ states: {}, cleanupUndo: clear.cleanupUndo } satisfies RestoreJournal, PENDING);
    }
    const rows = tx.objectStore(STORE);
    clearWebMessages(rows);
    if (hasSearch) tx.objectStore('messageSearch').clear();
    for (const message of messages) putWebMessage(rows, message, true);
    if (archive) {
      const history = tx.objectStore(ARCHIVE);
      history.clear();
      for (const { role, content, world } of archive) history.put({ role, content, world: world || '' });
    }
    recordMessages(tx, messages.length, undefined, inherited);
    if (!clear?.cleanupUndo) journal.delete(PENDING);
  } catch (error) {
    tx.abort();
    throw error;
  }
  await txDone(tx);
}
