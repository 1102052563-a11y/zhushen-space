import { isDesktop } from './index';
import { gameStorageKeys } from './storageKeys';
import { reportStorageFailure, sqlite, type Changes } from './sqlite';

const managed = new Set(gameStorageKeys);
const values = new Map<string, string>();
const dirty = new Map<string, string | null>();
let loaded = false;
let frozen = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let writing: Promise<void> | undefined;

export function hydrateGameStorage(states: Record<string, string>) {
  if (loaded) throw new Error('游戏状态已载入');
  for (const [key, value] of Object.entries(states)) {
    if (managed.has(key)) values.set(key, value);
  }
  loaded = true;
}

function native(key: string) {
  if (!isDesktop() || !managed.has(key)) return false;
  if (!loaded) throw new Error('请等待 SQLite 游戏状态载入');
  return true;
}

function write(key: string, value: string | null) {
  if (frozen || (values.get(key) ?? null) === value) return;
  if (value === null) values.delete(key);
  else values.set(key, value);
  dirty.set(key, value);
  if (!timer && !writing) {
    timer = setTimeout(() => { void flushGameStorage().catch(reportStorageFailure); }, 50);
  }
}

// 失败的批次留在内存里；同时发生的更新优先级更高，避免重试把新值盖掉。
async function commitPending() {
  while (dirty.size) {
    const changes = Object.fromEntries(dirty);
    dirty.clear();
    try { await sqlite({ op: 'statePatch', changes }); }
    catch (error) {
      for (const [key, value] of Object.entries(changes)) if (!dirty.has(key)) dirty.set(key, value);
      throw error;
    }
  }
}

export async function flushGameStorage(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  while (dirty.size || writing) {
    writing ??= commitPending().finally(() => { writing = undefined; });
    await writing;
  }
}

export function hasPendingGameWrites(): boolean {
  return dirty.size > 0 || !!writing;
}

/** 读档用独立事务提交快照。成功后直接重载，旧页面不再接受任何实时状态写入。 */
export async function commitGameRestore(changes: Changes, commit: (filtered: Changes) => Promise<void>) {
  if (frozen) throw new Error('正在读档，请稍候');
  frozen = true;
  try {
    await flushGameStorage();
    const filtered = Object.fromEntries(Object.entries(changes).filter(([key]) => managed.has(key)));
    await commit(filtered);
  } catch (error) {
    frozen = false;
    throw error;
  }
}

function keys() {
  const all = [...values.keys()];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key !== null && !managed.has(key)) all.push(key);
  }
  return all;
}

/** Zustand 同步读取内存镜像。浏览器和不属于游戏状态的会话标记仍由 Web Storage 管理。 */
export const gameStorage: Storage = {
  get length() { return isDesktop() ? keys().length : localStorage.length; },
  key(index) { return isDesktop() ? keys()[index] ?? null : localStorage.key(index); },
  getItem(key) { return native(key) ? values.get(key) ?? null : localStorage.getItem(key); },
  setItem(key, value) {
    if (native(key)) write(key, String(value));
    else localStorage.setItem(key, value);
  },
  removeItem(key) {
    if (native(key)) write(key, null);
    else localStorage.removeItem(key);
  },
  clear() {
    if (!isDesktop()) return localStorage.clear();
    for (const key of values.keys()) write(key, null);
  },
};
