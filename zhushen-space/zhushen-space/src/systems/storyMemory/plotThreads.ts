import type { PlotThread, StoryMemory } from './types';

const statuses = new Set(['open', 'active', 'uncertain', 'done']);
const key = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** 每次仅带入同世界尚未完成的条目。状态变化记录归属小总结，回退时可反向修正。 */
export function threadCandidates(m: StoryMemory, world: string) {
  const sources = new Map(m.small.map(s => [s.id, s.world]));
  return m.threads.filter(t => t.status !== 'done' && (!sources.get(t.source) || sources.get(t.source) === world)).slice(-32);
}

function changeStatus(t: PlotThread, status: PlotThread['status'], source: string): PlotThread {
  if (t.status === status) return t;
  const history = t.history ?? [{ source: t.source, status: t.status }];
  const prior = history.at(-1)?.source === source ? history.slice(0, -1) : history;
  return { ...t, status, history: [...prior, { source, status }] };
}

export function applyThreadChanges(m: StoryMemory, source: string, world: string, candidates: PlotThread[], changes: unknown[]) {
  const ids = new Set<string>();
  const byId = new Map(candidates.map(t => [t.id, t]));
  const sources = new Map(m.small.map(s => [s.id, s.world]));
  const threads = [...m.threads];
  const occupied = new Set(threads.map(t => t.id));
  let nextThread = m.nextThread;
  for (const raw of changes) {
    if (!raw || typeof raw !== 'object') continue;
    const c = raw as Record<string, unknown>;
    if (typeof c.status !== 'string' || !statuses.has(c.status)) continue;
    const status = c.status as PlotThread['status'];
    if (c.id != null && c.id !== '') {
      // 模型只能修改本次看到的条目。请求期间玩家修正的伏笔以新值为准。
      if (typeof c.id !== 'string' || ids.has(c.id)) continue;
      const old = byId.get(c.id);
      const i = old ? threads.indexOf(old) : -1;
      if (i < 0) continue;
      threads[i] = changeStatus(threads[i], status, source);
      ids.add(c.id);
      continue;
    }
    if (status === 'done' || typeof c.text !== 'string' || !c.text.trim()) continue;
    const text = c.text.trim().slice(0, 240);
    const duplicate = threads.find(t => key(t.text) === key(text)
      && (!sources.get(t.source) || sources.get(t.source) === world));
    if (duplicate) {
      if (duplicate.status !== 'done') ids.add(duplicate.id);
      continue;
    }
    let id: string;
    do { id = 'F' + String(nextThread++).padStart(4, '0'); } while (occupied.has(id));
    occupied.add(id);
    ids.add(id);
    threads.push({ id, text, status, source });
  }
  return { threads, nextThread, threadIds: [...ids] };
}

export function editThread(m: StoryMemory, id: string, patch: Partial<Pick<PlotThread, 'text' | 'status'>>): StoryMemory {
  const original = m.threads.find(t => t.id === id);
  if (!original) throw Error('未找到这条伏笔');
  const text = (patch.text ?? original.text).trim();
  const status = patch.status ?? original.status;
  if (!text || !statuses.has(status)) throw Error('请检查伏笔内容和状态');
  const updated = changeStatus({ ...original, text }, status, m.small.at(-1)?.id ?? original.source);
  return { ...m, threads: m.threads.map(t => t === original ? updated : t) };
}

export function rewindThreads(threads: PlotThread[], removed: Set<string>): PlotThread[] {
  return threads.filter(t => !removed.has(t.source)).map(t => {
    if (!t.history?.some(h => removed.has(h.source))) return t;
    const history = t.history.filter(h => !removed.has(h.source));
    return { ...t, status: history.at(-1)?.status ?? 'uncertain', history };
  });
}
