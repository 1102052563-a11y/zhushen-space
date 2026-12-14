import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from './index';

export type Changes = Record<string, string | null>;
export interface StorageInfo {
  path: string;
  version: number;
  migrated: boolean;
  slots: number;
  messages: number;
  hasPendingTurn?: boolean;
  archive: number;
  states: number;
}

export type SqlRequest =
  | { op: 'factVectors'; action: import('../systems/factVectorStore').FactVectorAction }
  | { op: 'agent'; action: import('../systems/agent/agentCheckpoint').CheckpointAction; expected?: string }
  | { op: 'agentHistoryOpen'; anchorId: number; lastId: number; length: number; expected?: string; digest?: string }
  | { op: 'agentHistoryPage'; session: string; start: number; limit: number }
  | { op: 'narrative'; action: import('../systems/narrativeCheckpoint').NarrativeAction; expected?: string }
  | { op: 'images' | 'library'; action: string; payload?: unknown }
  | { op: 'fullList' | 'fullBackup' | 'openResources' }
  | { op: 'fullRestore'; name: string }
  | { op: 'info'; startup?: boolean }
  | { op: 'states' | 'trimCaches' | 'migrationBegin' | 'migrationRollback' | 'slotKeys' | 'slotMeta' | 'slotAll' }
  | { op: 'storyImage'; token: string }
  | { op: 'storyImages'; tokens: string[] }
  | { op: 'messages'; deferImages?: boolean }
  | { op: 'branchWindow'; expected: string; limit: number; end?: number; parentId?: number }
  | ({ op: 'messageWindow'; limit: number } & import('../systems/messageWindow').WindowQuery)
  | { op: 'archive' }
  | { op: 'migrationSlot' | 'slotPut'; slot: unknown }
  | { op: 'slotPutLive'; slot: unknown; expected: string; embedUndo: boolean }
  | { op: 'slotUndoHead' }
  | { op: 'slotRestoreHead'; id: string }
  | { op: 'slotEditMeta'; id: string; name?: string; updatedAt?: number; pinned?: boolean }
  | { op: 'restoreSlot'; id: string; token: string; changes: Changes; expected?: string }
  | { op: 'restoreUndo'; changes: Changes; token: string; expected?: string }
  | { op: 'migrationCommit'; slots: number; messages: unknown[]; archive: unknown[]; states: Changes }
  | { op: 'statePatch'; changes: Changes }
  | { op: 'slotAddMany'; slots: readonly unknown[] }
  | { op: 'slotGet'; id: string; deferImages?: boolean }
  | { op: 'slotHasChat' | 'slotDelete'; id: string }
  | { op: 'messagesPatch'; put: unknown[]; remove: number[]; compactImages?: boolean }
  | { op: 'messagesPatchTail'; expected: string; firstId: number; put: unknown[]; remove: number[]; compactImages?: boolean }
  | { op: 'messageEdit'; expected: string; id: number; content: string }
  | { op: 'messagesReplace'; messages: unknown[] }
  | { op: 'archiveAppend' | 'archiveReplace'; entries: unknown[] }
  | { op: 'restore'; changes: Changes; messages: unknown[]; archive?: unknown[]; images?: Record<string,string>; undo?: unknown; keepUndo: boolean };

type HistoryCursor = { start: string; changes: number; external: number };
type HistoryPage = { rows: unknown[]; next: HistoryCursor | null };

async function exchange(request: SqlRequest & { cursor?: HistoryCursor }) {
  const body = new TextEncoder().encode(JSON.stringify(request));
  const reply = await invoke<ArrayBuffer>('storage_request', body);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(reply));
}

// 一整次载入占用同一个队列位置。每页分别解码并释放传输缓冲，直到成功才返回完整数组。
async function history(request: Extract<SqlRequest, { op: 'messages' | 'archive' }>): Promise<unknown[]> {
  const all: unknown[] = [];
  let cursor: HistoryCursor | undefined;
  for (;;) {
    const { rows, next }: HistoryPage = await exchange({ ...request, cursor });
    if (!Array.isArray(rows)) throw new Error('本机对话分页格式无效');
    for (const row of rows) all.push(row);
    if (next === null) return all;
    if (!rows.length || typeof next?.start !== 'string' || (cursor && BigInt(next.start) <= BigInt(cursor.start))) {
      throw new Error('本机对话分页顺序异常，已停止载入');
    }
    cursor = next;
  }
}

// 同一个 WebView 的调用有序进出。前一个请求失败时，排队的回滚和重试仍能执行。
let tail = Promise.resolve();
export function sqlite<T = void>(request: SqlRequest): Promise<T> {
  if (!isDesktop()) return Promise.reject(new Error('当前环境没有桌面数据库'));
  const result = tail.then(async () => {
    try {
      const value = request.op === 'messages' || request.op === 'archive'
        ? await history(request) : await exchange(request);
      return (value === null && request.op !== 'slotGet' && request.op !== 'slotUndoHead'
        && request.op !== 'slotRestoreHead' ? undefined : value) as T;
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  });
  tail = result.then(() => {}, () => {});
  return result;
}

export async function drainSqlite() {
  let pending;
  do { pending = tail; await pending; } while (pending !== tail);
}

export function reportStorageFailure(error: unknown) {
  if (isDesktop()) window.dispatchEvent(new CustomEvent('lunhui:storage-error', { detail: String(error) }));
  else console.warn('[存储]', error);
}
