/* ── 本地文件夹存档（桌面端由 Rust 管理应用专属目录，网页沿用 File System Access API）──
   把存档写到用户**选定的真实磁盘文件夹**，不受浏览器对 IndexedDB 的「整源淘汰」影响
   （文件在磁盘上，浏览器清存储也删不掉）——这是抗「存档被浏览器清掉」的根治备份。

   - 仅桌面版 Chromium（Chrome/Edge/Opera）支持 showDirectoryPicker；
     手机浏览器 / Firefox / Safari 不支持 → isFolderBackupSupported()=false，调用方回退到云存档/导出。
   - 目录句柄(FileSystemDirectoryHandle)可结构化克隆进 IndexedDB 持久化（跨刷新免重选）；
     即便这个小库也被淘汰，重选一次文件夹即可，磁盘上已写出的存档文件不会丢。
   - 权限：恢复句柄后权限可能回落到 'prompt'，需在**用户手势**内 requestPermission 才能写；
     每回合自动备份不在手势内 → 只用已 'granted' 的权限，未授权则跳过（面板里引导点一下重新授权）。
   FSA 的若干方法不在标准 TS DOM lib 里 → 用 any 兜，避免类型报错（构建本就跳过 tsc）。*/

import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from '../platform';

const DB = 'drpg-fsa';
const STORE = 'kv';
const HANDLE_KEY = 'dirHandle';
const ENABLED_KEY = 'autoEnabled';
const DESKTOP_ENABLED_KEY = 'zhushen-native-backup-enabled';
const MAX_BACKUP_BYTES = 256 * 1024 * 1024;

/** 自动备份固定文件名（每回合覆盖同一个，保持文件夹整洁；不含图、体积小）。 */
export const FOLDER_AUTOSAVE_FILE = '主神空间-自动备份.json';

// 桌面端只传文件名。二进制 IPC 避免对含图片的长存档再次转义或展开为数字数组。
let lastWrite = Promise.resolve();
let autoError = '';
export function lastAutoBackupError(): string { return autoError; }
// 展开正文图片或脱敏也可能在写文件之前失败，面板同样需要能显示原因。
export function noteAutoBackupError(error: unknown) {
  autoError = error instanceof Error ? error.message : String(error);
}

function writeDesktopFile(name: string, text: string): Promise<void> {
  const task = lastWrite.then(async () => {
    const tooLarge = '单个备份上限为 256 MiB，请先清理图片或选择不含图的存档';
    if (text.length > MAX_BACKUP_BYTES) throw new Error(tooLarge);
    const bytes = new TextEncoder().encode(text);
    if (bytes.byteLength > MAX_BACKUP_BYTES) throw new Error(tooLarge);
    await invoke('write_backup', bytes, { headers: { 'x-save-name': encodeURIComponent(name) } });
    if (name === FOLDER_AUTOSAVE_FILE) autoError = '';
  });
  // 串行写入，先前的失败要报告给调用者，也要允许新备份继续执行。
  lastWrite = task.catch((e) => {
    if (name === FOLDER_AUTOSAVE_FILE) noteAutoBackupError(e);
  });
  return task;
}

export async function getBackupDirectoryName(): Promise<string | null> {
  if (isDesktop()) return invoke<string>('backup_directory');
  return (await getFolderHandle())?.name ?? null;
}

export async function openBackupDirectory(): Promise<void> {
  if (isDesktop()) await invoke('open_backup_directory');
}

function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    q.onsuccess = () => res(q.result as T);
    q.onerror = () => rej(q.error);
  });
}
async function idbSet(key: string, val: any): Promise<void> {
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction(STORE, 'readwrite').objectStore(STORE).put(val, key);
    q.onsuccess = () => res();
    q.onerror = () => rej(q.error);
  });
}
async function idbDel(key: string): Promise<void> {
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(key);
    q.onsuccess = () => res();
    q.onerror = () => rej(q.error);
  });
}

export function isFolderBackupSupported(): boolean {
  return isDesktop() || (typeof window !== 'undefined' && 'showDirectoryPicker' in window);
}

let cachedHandle: any = null;

/** 取当前已选文件夹句柄（内存缓存优先，否则从 IndexedDB 恢复）。未选过则 null。 */
export async function getFolderHandle(): Promise<any> {
  if (cachedHandle) return cachedHandle;
  try { cachedHandle = (await idbGet<any>(HANDLE_KEY)) || null; } catch { cachedHandle = null; }
  return cachedHandle;
}

/** 让用户选一个文件夹（须用户手势）。选完即记住句柄，返回文件夹名。 */
export async function pickFolder(): Promise<string> {
  const h = await (window as any).showDirectoryPicker({ mode: 'readwrite', id: 'zhushen-saves' });
  cachedHandle = h;
  try { await idbSet(HANDLE_KEY, h); } catch { /* 句柄存不进库也不影响本会话写入 */ }
  return h.name;
}

/** 忘记文件夹（只清句柄，**不删磁盘上的文件**）。 */
export async function forgetFolder(): Promise<void> {
  cachedHandle = null;
  try { await idbDel(HANDLE_KEY); } catch { /* */ }
}

export async function folderAutoEnabled(): Promise<boolean> {
  if (isDesktop()) return localStorage.getItem(DESKTOP_ENABLED_KEY) === '1';
  try { return (await idbGet<boolean>(ENABLED_KEY)) === true; } catch { return false; }
}
export async function setFolderAutoEnabled(v: boolean): Promise<void> {
  if (isDesktop()) return localStorage.setItem(DESKTOP_ENABLED_KEY, v ? '1' : '0');
  try { await idbSet(ENABLED_KEY, v); } catch { /* */ }
}

/** 查询/申请文件夹读写权限。request=true 会弹权限（**必须在用户手势内调用**，否则浏览器拒绝）。 */
export async function checkPermission(request: boolean): Promise<'granted' | 'prompt' | 'denied' | 'none'> {
  if (isDesktop()) return 'granted'; // 只用应用专属目录，真实写入错误由 Rust 返回。
  const h = await getFolderHandle();
  if (!h) return 'none';
  try {
    const opts: any = { mode: 'readwrite' };
    let p: string = await h.queryPermission(opts);
    if (p !== 'granted' && request) p = await h.requestPermission(opts);
    return (p as any) || 'prompt';
  } catch { return 'denied'; }
}

/** 把文本写进文件夹里的某个文件（存在则覆盖）。 */
export async function writeFile(name: string, text: string): Promise<void> {
  if (isDesktop()) return writeDesktopFile(name, text);
  const h = await getFolderHandle();
  if (!h) throw new Error('未选择文件夹');
  const fh = await h.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
}

/** 列出文件夹里的 .json 文件名（按名倒序：带时间戳的新档在前）。 */
export async function listJsonFiles(): Promise<string[]> {
  if (isDesktop()) return invoke<string[]>('list_backups');
  const h = await getFolderHandle();
  if (!h) return [];
  const names: string[] = [];
  for await (const [name, entry] of (h as any).entries()) {
    if (entry?.kind === 'file' && typeof name === 'string' && name.toLowerCase().endsWith('.json')) names.push(name);
  }
  return names.sort().reverse();
}

/** 读取文件夹里某个文件的文本内容。 */
export async function readJsonFile(name: string): Promise<string> {
  if (isDesktop()) {
    const bytes = await invoke<ArrayBuffer>('read_backup', { name });
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  const h = await getFolderHandle();
  if (!h) throw new Error('未选择文件夹');
  const fh = await h.getFileHandle(name);
  const f = await fh.getFile();
  return await f.text();
}
