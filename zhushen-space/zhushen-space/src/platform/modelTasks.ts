import { isDesktop } from './index';
import { TASK_HISTORY_LIMIT, TASK_LOG_KEY, categories, decodeTaskLog, encodeTaskLog } from './modelTaskLog';

export { TASK_HISTORY_LIMIT };

/** 仅记录任务类别、时间和结果。队列不保存提示词、模型地址、请求体或凭据。 */
export type ModelKind = 'narrative' | 'agent' | 'background' | 'auxiliary';
export type TransportStage = 'authorizing' | 'queued' | 'running';
type ActiveStage = TransportStage | 'receiving';
type Result = 'completed' | 'cancelled' | 'failed' | 'paused';
export type TaskStatus = ActiveStage | Result | 'interrupted';
export interface TaskSummary {
  id: number;
  kind: ModelKind;
  category?: string;
  stage: TaskStatus;
  /** Unix 毫秒。若任务中断，endedAt 表示最后一次记录时间。 */
  createdAt: number;
  endedAt?: number;
  /** 以下相对时间只用于计算同一任务内的时差。 */
  created: number;
  started?: number;
  firstByte?: number;
  ended?: number;
  attempts: number;
  cancellable: boolean;
}

let nextId = 0;
const live = new Map<number, TaskSummary>();
const cancels = new Map<number, () => void>();
const history: TaskSummary[] = [];
const listeners = new Set<() => void>();
let snapshot: readonly TaskSummary[] = [];
let loaded = false;
let desktop = false;
let available = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastWrite = -Infinity;

function load() {
  if (loaded) return;
  loaded = true;
  desktop = isDesktop();
  if (!desktop) return;
  try {
    history.push(...decodeTaskLog(localStorage.getItem(TASK_LOG_KEY)));
    nextId = Math.max(0, ...history.map(t => t.id));
    snapshot = [...history];
    available = true;
  } catch { /* Web Storage 被禁用时使用当前会话内存。 */ }
  if (typeof window !== 'undefined') {
    window.addEventListener?.('lunhui:close', flushPending);
    window.addEventListener?.('pagehide', flushPending);
  }
}

function flush() {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  lastWrite = performance.now();
  try {
    if (!history.length && !live.size) localStorage.removeItem(TASK_LOG_KEY);
    else localStorage.setItem(TASK_LOG_KEY, encodeTaskLog([...Array.from(live.values()).reverse(), ...history]));
    available = true;
  } catch { available = false; }
}

function flushPending() {
  if (timer === undefined && !live.size) return;
  const previous = available;
  flush();
  if (previous !== available) notify();
}

function notify() {
  snapshot = [...live.values(), ...history];
  for (const listener of listeners) listener();
}

/** 首次入队即记录，短时间内的重试、并发和阶段切换合并写入。 */
function publish(immediate = false) {
  if (desktop) {
    const delay = lastWrite + 250 - performance.now();
    if (immediate || delay <= 0) flush();
    else if (timer === undefined) timer = setTimeout(flushPending, delay);
  }
  notify();
}

export const modelTasks = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  snapshot() {
    load();
    return snapshot;
  },
  persistenceAvailable() {
    load();
    return available;
  },
  exportHistory(rows?: readonly TaskSummary[]) {
    load();
    const selected = rows && new Set(rows.map(t => t.id));
    return encodeTaskLog(selected ? history.filter(t => selected.has(t.id)) : history, true);
  },
  cancel(id: number) {
    const cancel = cancels.get(id);
    if (cancel) {
      cancels.delete(id);
      cancel();
    }
  },
  clearHistory() {
    load();
    history.length = 0;
    publish(true);
  },
};

export function beginModelTask(kind: ModelKind, cancel?: () => void, label?: string) {
  load();
  const id = ++nextId;
  const category = categories.find(item => label?.includes(item));
  let summary: TaskSummary = { id, kind, category, stage: 'queued', createdAt: Date.now(), created: performance.now(), attempts: 0, cancellable: !!cancel };
  live.set(id, summary);
  if (cancel) cancels.set(id, cancel);
  publish();

  function update(patch: Partial<TaskSummary>) {
    if (!live.has(id)) return;
    summary = { ...summary, ...patch };
    live.set(id, summary);
    publish();
  }
  return {
    id,
    attempt() {
      update({ attempts: summary.attempts + 1, stage: 'authorizing' });
    },
    stage(stage: ActiveStage) {
      if (summary.stage === stage) return;
      const now = performance.now();
      update({ stage,
        started: summary.started ?? (stage === 'running' || stage === 'receiving' ? now : undefined),
        firstByte: summary.firstByte ?? (stage === 'receiving' ? now : undefined),
      });
    },
    finish(stage: Result) {
      if (!live.delete(id)) return;
      cancels.delete(id);
      const ended = performance.now();
      const endedAt = summary.createdAt + Math.round(ended - summary.created);
      history.unshift({ ...summary, ended, endedAt, cancellable: false, stage });
      if (history.length > (desktop ? TASK_HISTORY_LIMIT : 12)) history.pop();
      publish();
    },
  } as const;
}
export type ModelTask = ReturnType<typeof beginModelTask>;
