// 桌面端独立 JSON 资料库，网页保留 IndexedDB。内置项每次从 public/presets 重载。
import { isDesktop } from '../platform';
import { gameStorage } from '../platform/gameStorage';
import { reportStorageFailure, sqlite } from '../platform/sqlite';
import { openLegacyDb } from './saveDb';

const DB_NAME = 'drpg-wb';
const STORE = 'kv';
const KEY = 'books';

export interface WbBlob {
  worldBooks: any[];
  textWorldBooks: any[];
  textPresets: any[];
}

type LibraryFiles = Record<keyof WbBlob, Record<string, string>>;
interface LibrarySnapshot {
  path: string;
  issues: string[];
  data: WbBlob;
  files: LibraryFiles;
}

const kinds = ['worldBooks', 'textWorldBooks', 'textPresets'] as const;
let current: LibrarySnapshot | undefined;
let pending: WbBlob | undefined;
let writing: Promise<void> | undefined;
let reloading: Promise<WbBlob> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function library<T>(action: string, payload?: WbBlob) {
  return sqlite<T>({ op: 'library', action, payload });
}

export function personalLibrary(state: Partial<WbBlob>): WbBlob {
  const personal = (items: any[] = []) => items.filter((v) => !v.builtin);
  return {
    worldBooks: personal(state.worldBooks),
    textWorldBooks: personal(state.textWorldBooks),
    textPresets: personal(state.textPresets),
  };
}

async function legacyLibrary(): Promise<WbBlob> {
  const db = await openLegacyDb(DB_NAME);
  let data: WbBlob | undefined;
  if (db) {
    try {
      data = await new Promise<WbBlob | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const get = tx.objectStore(STORE).get(KEY);
        tx.oncomplete = () => resolve(get.result);
        tx.onabort = () => reject(tx.error ?? new Error('旧资料库读取失败'));
      });
    } finally { db.close(); }
  }
  // 更早版本仍把自定义资料保存在设置中；必须在业务 store 的 partialize 清空这些字段前捕获。
  if (data === undefined) {
    const raw = gameStorage.getItem('drpg-settings');
    data = raw ? JSON.parse(raw).state : undefined;
  } else data = checkedLibrary(data);
  const result = personalLibrary(data ?? {});
  // 旧导入器以毫秒创建 id，同一毫秒的不同条目不能在新库互相覆盖。
  for (const kind of kinds) {
    const ids = new Set<string>();
    result[kind] = result[kind].map((item, index) => {
      const base = typeof item.id === 'string' && item.id ? item.id : `legacy-${kind}-${index}`;
      let id = base;
      for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
      ids.add(id);
      return id === item.id ? item : { ...item, id };
    });
  }
  return result;
}

/** 游戏状态镜像预载完成后、App 导入前调用。初始化失败不写迁移标记，可重试。 */
export async function prepareLibrary(): Promise<void> {
  if (!isDesktop()) return;
  if (!await library<boolean>('ready')) await library('initialize', await legacyLibrary());
  current = await library<LibrarySnapshot>('load');
}

export function libraryInfo() {
  if (!current) throw new Error('本地资料库尚未载入');
  return current;
}

export function openLibraryFolder() {
  return library<void>('open');
}

/** 用户明确选择从文件重新载入后，才允许丢弃之前冲突的内存修改。 */
export function reloadLibrary(): Promise<WbBlob> {
  if (reloading) return reloading;
  clearTimeout(timer);
  // 读盘会接受外部版本并更新哈希。先摘掉旧快照，避免关闭或备份恰好在此期间把它排到读盘之后。
  const previous = pending;
  pending = undefined;
  reloading = (async () => {
    await writing?.catch(() => {});
    try {
      current = await library<LibrarySnapshot>('load');
      pending = undefined;
      return current.data;
    } catch (error) {
      pending = previous ?? pending;
      throw error;
    }
  })().finally(() => { reloading = undefined; });
  return reloading;
}

async function savePending() {
  const snapshot = isDesktop() ? libraryInfo() : undefined;
  while (pending) {
    const data = pending;
    pending = undefined;
    try {
      if (snapshot) {
        snapshot.files = await library<LibraryFiles>('save', data);
        snapshot.data = data;
      } else {
        await webRequest('readwrite', store => store.put(data, KEY));
      }
    } catch (error) {
      pending ??= data;
      throw error;
    }
  }
}

export function hasPendingLibraryWrites(): boolean {
  return !!(pending || writing || reloading);
}

/** 关闭、重载及完整备份前，强制提交尚在防抖窗口内的修改。 */
export async function flushLibrary(): Promise<void> {
  clearTimeout(timer);
  while (hasPendingLibraryWrites()) {
    if (reloading) {
      await reloading;
      continue;
    }
    writing ??= savePending().finally(() => { writing = undefined; });
    await writing;
  }
}

export function scheduleWb(data: WbBlob) {
  clearTimeout(timer);
  if (reloading) return;
  pending = data;
  timer = setTimeout(() => { void flushLibrary().catch(reportStorageFailure); }, 800);
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    let blocked = false;
    req.onblocked = () => {
      blocked = true;
      reject(new Error('个人资料库被其他页面占用，请关闭其他游戏标签页后重试。'));
    };
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => {
      if (blocked) return req.result.close();
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}

// 请求成功后事务仍有可能回滚。只有整笔事务完成，才可放行启动或报告保存成功。
async function webRequest<T>(mode: IDBTransactionMode, execute: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = execute(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error('个人资料库事务已取消'));
      tx.onerror = () => reject(tx.error ?? request.error ?? new Error('个人资料库读写失败'));
    });
  } finally { db.close(); }
}

// 允许只有部分分类的旧版本。结构损坏不能被解释为新用户的空库。
function checkedLibrary(value: unknown): WbBlob {
  const data = value as Partial<WbBlob>;
  if (!data || typeof data !== 'object' || !kinds.some(key => key in data)) {
    throw new Error('个人资料库格式不正确，已停止自动写入。');
  }
  for (const key of kinds) {
    if (!(key in data)) continue;
    const items = data[key];
    if (!Array.isArray(items) || items.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
      throw new Error('个人资料库分类格式不正确，已停止自动写入。');
    }
  }
  return { worldBooks: data.worldBooks ?? [], textWorldBooks: data.textWorldBooks ?? [], textPresets: data.textPresets ?? [] };
}

export async function loadWb(): Promise<WbBlob | null> {
  if (isDesktop()) return checkedLibrary(libraryInfo().data);
  const data: unknown = await webRequest('readonly', store => store.get(KEY));
  return data === undefined ? null : checkedLibrary(data);
}

/** 仅在网页首次迁移时执行。读取后若已有其他标签页先写入，拒绝覆盖，重试时重新读取。 */
export async function migrateWebLibrary(data: WbBlob): Promise<void> {
  await webRequest('readwrite', store => store.add(data, KEY));
}

export async function saveWb(data: WbBlob): Promise<void> {
  if (reloading) throw new Error('正在重新载入资料，请稍后重试。');
  pending = personalLibrary(data);
  return flushLibrary();
}

export async function clearWb(): Promise<void> {
  if (isDesktop()) return saveWb(personalLibrary({}));
  await flushLibrary();
  await webRequest('readwrite', store => store.delete(KEY));
}
