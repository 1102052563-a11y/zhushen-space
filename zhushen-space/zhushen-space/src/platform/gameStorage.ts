import { isDesktop } from './index';
import { gameStorageKeys } from './storageKeys';
import { reportStorageFailure, sqlite, type Changes } from './sqlite';

const managed = new Set(gameStorageKeys);
const values = new Map<string, string>();
const dirty = new Map<string, string | null>();
const webPending = new Map<string, string | null>();
let webSuspended = false;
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
  flushWebGameWrites();
  clearTimeout(timer);
  timer = undefined;
  while (dirty.size || writing) {
    writing ??= commitPending().finally(() => { writing = undefined; });
    await writing;
  }
}

export function hasPendingGameWrites(): boolean {
  return dirty.size > 0 || !!writing || webPending.size > 0;
}

// 直写路径（如玩家血蓝、交易托管）也可能由上层捕获异常。保留失败键的最新值，
// 防止下一次快照误取旧值并报告成功。网页读档的恢复日志使用独立的同步写入路径。
function writeWeb(key: string, value: string | null) {
  if (webSuspended && managed.has(key)) return;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    webPending.delete(key);
  } catch (error) {
    if (managed.has(key)) {
      const first = !webPending.has(key);
      webPending.set(key, value);
      if (first) reportStorageFailure(error);
    }
    throw error;
  }
}

export function flushWebGameWrites() {
  for (const [key, value] of webPending) writeWeb(key, value);
}

export function suspendWebGameWrites(suspended: boolean) {
  webSuspended = suspended;
}

/** 读档用独立事务提交快照。提交后继续冻结，原页重放时由调用方显式恢复写入。 */
export async function commitGameRestore(changes: Changes, commit: (filtered: Changes) => Promise<void>) {
  if (frozen) throw new Error('正在读档，请稍候');
  frozen = true;
  try {
    await flushGameStorage();
    const filtered = Object.fromEntries(Object.entries(changes).filter(([key]) => managed.has(key)));
    await commit(filtered);
    for (const [key, value] of Object.entries(filtered)) {
      if (value === null) values.delete(key);
      else values.set(key, value);
    }
  } catch (error) {
    frozen = false;
    throw error;
  }
}

export function resumeGameStorage() {
  frozen = false;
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
  getItem(key) {
    if (native(key)) return values.get(key) ?? null;
    return webPending.has(key) ? webPending.get(key)! : localStorage.getItem(key);
  },
  setItem(key, value) {
    if (native(key)) write(key, String(value));
    else writeWeb(key, String(value));
  },
  removeItem(key) {
    if (native(key)) write(key, null);
    else writeWeb(key, null);
  },
  clear() {
    if (!isDesktop()) {
      if (webSuspended) return;
      localStorage.clear();
      webPending.clear();
      return;
    }
    for (const key of values.keys()) write(key, null);
  },
};
