import { captureBackground } from './backgroundTasks';
import type { ImageResult } from './storyImagePrompts';

type Current = ReturnType<typeof captureBackground>;
interface Job {
  label: string;
  floor?: number;
  progress: string;
  stop(): void;
}

export interface ImageStatus {
  log(message: string): void;
  busy(value: boolean): void;
  failed(value: boolean): void;
  stories?(ids: ReadonlySet<number>): void;
}

/** 正文、肖像、装备可以并行。只有最后一个任务结束才解锁，取消或旧请求的 finally 不能解锁新任务。 */
export function createImageProgress(ui: ImageStatus) {
  const jobs = new Map<string, Job>();
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let completed: { label: string; result: ImageResult }[] = [];

  function render() {
    clearTimeout(timer);
    if (jobs.size) {
      const labels = new Map<string, string[]>();
      jobs.forEach(({ label, progress }) => labels.set(label, [...(labels.get(label) ?? []), progress]));
      ui.log(Array.from(labels, ([label, values]) => label + (values.length > 1 ? `进行中（${values.length}）` : values[0])).join(' · '));
      return;
    }
    ui.busy(false);
    if (!completed.length) { ui.log(''); return; }
    const ok = completed.reduce((n, job) => n + job.result.ok, 0);
    const total = completed.reduce((n, job) => n + job.result.total, 0);
    const reason = completed.find(job => job.result.error)?.result.error;
    const failed = ok < total;
    ui.failed(failed);
    const label = Array.from(new Set(completed.map(job => job.label))).join('、');
    ui.log(total ? `${failed ? '⚠' : '✓'} ${label}${failed ? (ok ? '部分失败' : '失败') : '完成'}（${ok}/${total}）` +
      (reason ? ' ' + reason : '') : reason || '');
    timer = setTimeout(() => ui.log(''), 8000);
  }

  async function run(key: string, label: string, work: (current: Current, progress: (text: string) => void) => Promise<ImageResult>,
    source = captureBackground(), floor?: number): Promise<boolean> {
    if (!source() || jobs.has(key)) return false;
    const epoch = generation;
    const current = Object.assign(() => epoch === generation && source(), { signal: source.signal });
    function refreshStories() {
      if (floor != null) ui.stories?.(new Set(Array.from(jobs.values()).flatMap(job => job.floor == null ? [] : [job.floor])));
    }
    function stop() {
      source.signal.removeEventListener('abort', stop);
      if (jobs.get(key) !== job) return;
      jobs.delete(key);
      refreshStories();
      render();
    }
    const job: Job = { label, floor, progress: '生成中…', stop };
    if (!jobs.size) { completed = []; ui.busy(true); }
    jobs.set(key, job);
    refreshStories();
    source.signal.addEventListener('abort', stop, { once: true });
    render();
    try {
      const result = await work(current, text => {
        if (current() && jobs.get(key) === job) { job.progress = text; render(); }
      });
      if (!current()) return false;
      completed.push({ label, result });
      return result.ok > 0;
    } catch (error) {
      if (current()) {
        const reason = (error instanceof Error ? error.message : String(error)).slice(0, 80);
        completed.push({ label, result: { ok: 0, total: 1, error: reason } });
      }
      return false;
    } finally { stop(); }
  }

  function reset(silent = false) {
    generation++;
    const active = [...jobs.values()];
    jobs.clear();
    active.forEach(job => job.stop());
    clearTimeout(timer);
    completed = [];
    if (!silent) { ui.log(''); ui.busy(false); ui.stories?.(new Set()); }
  }
  return {
    reset, run, has: (key: string) => jobs.has(key), idle: () => !jobs.size,
    hasFloor: (id: number) => Array.from(jobs.values()).some(job => job.floor === id),
  };
}
