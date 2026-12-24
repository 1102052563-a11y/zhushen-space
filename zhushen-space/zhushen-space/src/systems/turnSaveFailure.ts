import { textHash } from './turnFingerprint';
import type { ChatMessage } from './chatMessage';

interface FailedSave {
  turn: number;
  messageId: number;
  fingerprint: string;
  action?: string;
  snapshotId?: string;
}

export interface FailureStore {
  read: () => string | null;
  write: (value: string | null) => void;
}

const KEY = 'drpg-turn-save-failure-v1';

// 在途和失败的存档共用重试标记，不能随存档导入。配额不足时尽量让同一标签页刷新后还能恢复。
export const browserFailureStore: FailureStore = {
  read() {
    try {
      const value = localStorage.getItem(KEY);
      if (value) return value;
    } catch { /* 隐私模式 */ }
    try { return sessionStorage.getItem(KEY); } catch { return null; }
  },
  write(value) {
    if (value === null) {
      try { localStorage.removeItem(KEY); } catch { /* 隐私模式 */ }
      try { sessionStorage.removeItem(KEY); } catch { /* 隐私模式 */ }
      return;
    }
    try { localStorage.setItem(KEY, value); }
    catch {
      try { sessionStorage.setItem(KEY, value); }
      catch { console.warn('[Save] 无法记录自动存档失败状态，刷新页面会丢失重试提示'); return; }
      // 重试时可能首次拿到快照号。避免旧标记在刷新后覆盖这次补齐的编号。
      try { localStorage.removeItem(KEY); } catch { /* 隐私模式 */ }
      return;
    }
    try { sessionStorage.removeItem(KEY); } catch { /* 隐私模式 */ }
  },
};

export function saveFingerprint(turn: number, last?: ChatMessage, snapshotId?: string, previous?: ChatMessage): FailedSave | undefined {
  if (!Number.isSafeInteger(turn) || turn < 0 || !last || !Number.isSafeInteger(last.id)
    || last.role !== 'assistant' || last.narrativeDraft || typeof last.content !== 'string' || !last.content.trim()) return;
  // 不同分支可能在同一楼收到相同的短答复。保留相邻行动的指纹，不记录提示词和正文。
  const action = previous?.role === 'user' ? textHash(previous.id + '\n' + (previous.raw ?? previous.content)) : undefined;
  return { turn, messageId: last.id, fingerprint: textHash(last.content), action, snapshotId };
}

export function readSaveFailure(value: string) {
  try {
    const saved = JSON.parse(value) as Partial<FailedSave>;
    if (saved.action !== undefined && typeof saved.action !== 'string') return;
    if (saved.snapshotId !== undefined && (typeof saved.snapshotId !== 'string' || !/^autosnap_\d+$/.test(saved.snapshotId))) return;
    return saved;
  } catch { /* 忽略旧版或不完整的标记 */ }
}

export function matchFailure(value: string, turn: number, last?: ChatMessage, previous?: ChatMessage) {
  const saved = readSaveFailure(value);
  if (!saved || saved.turn !== turn || saved.messageId !== last?.id) return;
  const current = saveFingerprint(turn, last, undefined, previous);
  if (!current || saved.fingerprint !== current.fingerprint) return;
  if (saved.action !== undefined && saved.action !== current.action) return;
  return { ...current, snapshotId: saved.snapshotId };
}
