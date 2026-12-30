import { create } from 'zustand';
import { currentApiSignal } from './apiChat';
import { captureBackground, onCancelBackground } from './backgroundTasks';
import { generateCodexTask, type CodexResult, type CodexTask } from './worldCodex';

export type { CodexTask, CodexResult };

export interface Job {
  task: CodexTask;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  chars?: number;
  sources?: number;
  error?: string;
}

type Save = (task: CodexTask, result: CodexResult) => void;
interface CodexJobs {
  jobs: Record<string, Job>;
  start: (tasks: CodexTask[], save: Save) => void;
  cancel: (id?: string) => void;
  reset: () => void;
}

interface Pending {
  task: CodexTask;
  save: Save;
  controller?: AbortController;
}

/** 全局 API 节流之外再为百科限流。面板关闭后仍可继续，停止全部、读档或开新局时丢弃旧结果。 */
export const useCodexJobs = create<CodexJobs>((set, get) => {
  const pending = new Map<string, Pending>();
  let running = 0;
  let stop: AbortSignal | undefined;
  const stopAll = () => get().cancel();
  const detach = () => {
    if (pending.size) return;
    stop?.removeEventListener('abort', stopAll);
    stop = undefined;
  };
  const update = (id: string, patch: Partial<Job>) => set(s => ({
    jobs: { ...s.jobs, [id]: { ...s.jobs[id], ...patch } },
  }));

  async function run(item: Pending) {
    const { task, save } = item;
    const { id } = task;
    const controller = item.controller = new AbortController();
    const current = () => pending.get(id) === item && !controller.signal.aborted;
    running++;
    try {
      update(id, { status: 'running', chars: 0 });
      if (!current()) return;
      let last = -Infinity;
      const result = await generateCodexTask(task, controller.signal, chars => {
        const now = Date.now();
        if (!current() || now - last < 150) return;
        last = now;
        update(id, { chars });
      });
      if (!current()) return;
      save(task, result);
      if (!current()) return;
      pending.delete(id);
      update(id, { status: 'done', chars: result.content.length, sources: result.sources?.length || 0 });
    } catch (error) {
      if (!current()) return;
      pending.delete(id);
      if (error instanceof Error && error.name === 'AbortError') update(id, { status: 'cancelled' });
      else update(id, {
        status: 'failed',
        error: error instanceof Error ? error.message.slice(0, 280) : '本栏生成失败，请重试',
      });
    } finally {
      running--;
      detach();
      pump();
    }
  }

  function pump() {
    for (const item of pending.values()) {
      if (running >= 2) return;
      if (!item.controller) void run(item);
    }
  }

  return {
    jobs: {},
    start(tasks, save) {
      if (!captureBackground()() || currentApiSignal().aborted) return;
      const jobs = { ...get().jobs };
      for (const source of tasks) {
        if (pending.has(source.id)) continue;
        const task = { ...source };
        jobs[task.id] = { task, status: 'queued' };
        pending.set(task.id, { task, save });
      }
      if (!pending.size) return;
      if (!stop) {
        stop = currentApiSignal();
        stop.addEventListener('abort', stopAll, { once: true });
      }
      set({ jobs });
      pump();
    },
    cancel(id) {
      const jobs = { ...get().jobs };
      for (const [key, item] of pending) {
        if (id !== undefined && key !== id) continue;
        pending.delete(key);
        item.controller?.abort();
        jobs[key] = { ...jobs[key], status: 'cancelled' };
      }
      detach();
      set({ jobs });
    },
    reset() {
      get().cancel();
      set({ jobs: {} });
    },
  };
});

onCancelBackground(() => useCodexJobs.getState().reset());
