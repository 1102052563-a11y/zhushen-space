import { useEffect, useState } from 'react';
import { captureBackground, onCancelBackground } from './backgroundTasks';

export type WorldJob = 'list' | 'profession' | 'card' | 'record' | 'summary' | 'chaos' | 'offset';
export type WorldRequest = ReturnType<typeof captureBackground>;
type Active = Partial<Record<WorldJob, number | string>>;

/** 按用途取代旧请求。取消只释放本次的标志，忽略取消信号的接口也不能再提交结果。 */
export function createWorldRequests(changed: (active: Active) => void = () => {}) {
  const jobs = new Map<WorldJob, { owner: number | string; controller: AbortController }>();
  const notify = () => changed(Object.fromEntries(Array.from(jobs, ([key, value]) => [key, value.owner])));
  function cancel(key: WorldJob, owner?: number | string) {
    const old = jobs.get(key);
    if (!old || (owner != null && old.owner !== owner)) return;
    jobs.delete(key);
    old.controller.abort();
    notify();
  }
  function reset() {
    const old = [...jobs.values()];
    jobs.clear();
    old.forEach(job => job.controller.abort());
    if (old.length) notify();
  }
  async function run<T>(key: WorldJob, owner: number | string, work: (live: WorldRequest) => Promise<T>) {
    const previous = jobs.get(key);
    const job = { owner, controller: new AbortController() };
    jobs.set(key, job);
    previous?.controller.abort();
    const live = captureBackground(job.controller.signal);
    notify();
    try {
      if (!live()) return;
      const result = await work(live);
      if (live() && jobs.get(key) === job) return result;
    } catch (error) {
      if (live() && jobs.get(key) === job) throw error;
    } finally {
      if (jobs.get(key) === job) { jobs.delete(key); notify(); }
    }
  }
  return { run, cancel, reset, running: (key: WorldJob, owner: number | string) => jobs.get(key)?.owner === owner };
}
export type WorldRequests = ReturnType<typeof createWorldRequests>;

export function useWorldRequests() {
  const [active, setActive] = useState<Active>({});
  const [jobs] = useState(() => createWorldRequests(setActive));
  useEffect(() => {
    const unsubscribe = onCancelBackground(jobs.reset);
    return () => { unsubscribe(); jobs.reset(); };
  }, [jobs]);
  return { jobs, active };
}
