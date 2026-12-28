import { textHash } from '../turnFingerprint';
import type { StoryConfig, StoryMemory, StorySummary, StoryTurn, PlotThread } from './types';
import { applyThreadChanges, rewindThreads, threadCandidates } from './plotThreads';
import { parseSummaryReply } from './prompts';
export { summaryPrompt } from './prompts';
export { editThread } from './plotThreads';

type Scope = {
  id: string; from: number; to: number; world: string; previous?: StorySummary; threads: PlotThread[];
};
export type SummaryPlan = Scope & (
  | { kind: 'small'; rows: StoryTurn[]; trackThreads?: boolean }
  | { kind: 'large'; children: StorySummary[] }
);

export function recordTurn(m: StoryMemory, t: StoryTurn): StoryMemory {
  if (!Number.isSafeInteger(t.turn) || t.turn <= m.turn || !t.text.trim()) return m;
  return { ...m, turn: t.turn, lastRowId: t.rowId, pending: [...m.pending, t] };
}

/** 归档关系只由已提交的大总结声明。请求失败、回退删除父级时，小总结自然回到活动窗口。 */
export function unarchivedSmall(m: StoryMemory): StorySummary[] {
  const grouped = new Set(m.large.flatMap(s => s.children ?? []));
  return m.small.filter(s => !s.legacy && !grouped.has(s.id));
}

function nextId(m: StoryMemory, kind: SummaryPlan['kind']) {
  let n = kind === 'small' ? m.nextSmall : m.nextLarge;
  const prefix = kind === 'small' ? 'S' : 'L';
  let id: string;
  do { id = prefix + String(n++).padStart(4, '0'); } while (m[kind].some(s => s.id === id));
  return id;
}

export function nextSmall(m: StoryMemory, cfg: StoryConfig, force = false): SummaryPlan | undefined {
  if ((!cfg.autoSummary && !force) || !m.pending.length) return;
  const first = m.pending[0];
  // 重试只取最早的一批。切换世界或暂停自动总结形成的断点，都不能压进同一段。
  const boundary = m.pending.findIndex((t, i) => t.world !== first.world || t.turn !== first.turn + i);
  if (!force && boundary < 0 && m.pending.length < cfg.smallEvery) return;
  const rows = m.pending.slice(0, boundary < 0 ? cfg.smallEvery : Math.min(boundary, cfg.smallEvery));
  if (!rows.length) return;
  return { kind: 'small', id: nextId(m, 'small'), from: first.turn, to: rows[rows.length - 1].turn,
    world: first.world, rows, trackThreads: cfg.trackThreads,
    threads: cfg.trackThreads === false ? [] : threadCandidates(m, first.world) };
}

function largePlan(m: StoryMemory, id: string, children: StorySummary[], previous?: StorySummary): SummaryPlan {
  const worlds = [...new Set(children.map(s => s.world).filter(Boolean))];
  const related = new Set(children.flatMap(s => s.threadIds));
  const threads = m.threads.filter(t => related.has(t.id));
  return { kind: 'large', id, from: children[0].from, to: children[children.length - 1].to,
    world: worlds.join('、'), children, threads, previous };
}

export function nextLarge(m: StoryMemory, cfg: StoryConfig, force = false): SummaryPlan | undefined {
  if ((!cfg.autoSummary && !force) || m.small.length < cfg.largeEvery) return;
  const children = unarchivedSmall(m).slice(0, cfg.largeEvery);
  if (children.length !== cfg.largeEvery) return;
  return largePlan(m, nextId(m, 'large'), children);
}

export function regeneratePlan(m: StoryMemory, id: string, rows: StoryTurn[] = []): SummaryPlan {
  const small = m.small.find(s => s.id === id);
  if (small) {
    if (!small.rowIds.length) throw Error('这条小总结缺少对应的原文编号，可手动编辑');
    const source = small.rowIds.map((rowId, i) => {
      const row = rows.find(r => r.rowId === rowId && r.turn === small.from + i);
      if (!row?.text.trim()) throw Error('找不到完整的原文，已保留原小总结');
      return row;
    });
    return { kind: 'small', id, from: small.from, to: small.to, world: small.world, previous: small,
      threads: [], rows: source };
  }
  const large = m.large.find(s => s.id === id);
  if (!large?.children?.length) throw Error('这条总结缺少对应的小总结，可手动编辑');
  const children = large.children.map(childId => {
    const child = m.small.find(s => s.id === childId);
    if (!child) throw Error('缺少组成这条大总结的小总结，已保留原大总结');
    return child;
  });
  return largePlan(m, id, children, large);
}

function checkSource(m: StoryMemory, plan: SummaryPlan) {
  const changed = Error('对应的剧情记录已变化，本次总结已舍弃');
  if (plan.previous) {
    if (!m[plan.kind].includes(plan.previous)) throw changed;
  } else if (nextId(m, plan.kind) !== plan.id) throw changed;
  if (plan.kind === 'large') {
    const source = plan.previous ? m.small : unarchivedSmall(m);
    if (plan.children.some((s, i) => plan.previous ? !source.includes(s) : source[i] !== s)) throw changed;
  } else if (!plan.previous) {
    for (const [i, a] of plan.rows.entries()) {
      const b = m.pending[i];
      if (!b || a.turn !== b.turn || a.rowId !== b.rowId || a.world !== b.world || a.text !== b.text || a.input !== b.input) throw changed;
    }
  }
}

function replace(m: StoryMemory, s: StorySummary, kind: SummaryPlan['kind']): StoryMemory {
  const large = m.large.map(old => {
    if (kind === 'large' && old.id === s.id) return s;
    return kind === 'small' && old.children?.includes(s.id) ? { ...old, stale: true } : old;
  });
  const small = kind === 'small' ? m.small.map(old => old.id === s.id ? s : old) : m.small;
  return { ...m, small, large };
}

export function applySummary(m: StoryMemory, plan: SummaryPlan, reply: string, shared = false): StoryMemory {
  checkSource(m, plan);
  const { threads: changes, ...body } = parseSummaryReply(reply, shared);
  const { id, world, from, to, previous } = plan;
  const updated = { ...m, error: undefined, failedBatch: undefined, retryTurn: undefined };
  if (previous) {
    // 重写历史文本不重放当时的状态变动，后续发展和玩家对伏笔的修正保持不变。
    return replace(updated, { ...previous, ...body, stale: false }, plan.kind);
  }
  const next = Number(id.slice(1)) + 1;
  const common = { id, world, from, to, ...body };
  if (plan.kind === 'large') {
    const children = plan.children.map(s => s.id);
    const rowIds = plan.children.flatMap(s => s.rowIds);
    const threadIds = [...new Set(plan.children.flatMap(s => s.threadIds))];
    return { ...updated, nextLarge: next, large: [...m.large, { ...common, children, rowIds, threadIds }] };
  }
  // 即使模型忽略了关闭跟踪的指令，也只提交小总结正文。
  const { threads, nextThread, threadIds } = applyThreadChanges(m, id, world, plan.threads, plan.trackThreads === false ? [] : changes);
  const rowIds = plan.rows.map(t => t.rowId);
  const rowHashes = plan.rows.map(t => textHash(t.text));
  return { ...updated, nextSmall: next, small: [...m.small, { ...common, rowIds, rowHashes, threadIds }], threads, nextThread,
    pending: m.pending.slice(plan.rows.length) };
}

export function editSummary(m: StoryMemory, id: string, patch: Partial<Pick<StorySummary, 'title' | 'text' | 'characters' | 'items'>>): StoryMemory {
  const kind = m.small.some(s => s.id === id) ? 'small' : 'large';
  const old = m[kind].find(s => s.id === id);
  if (!old) throw Error('未找到这条剧情总结');
  const title = (patch.title ?? old.title).trim();
  const text = (patch.text ?? old.text).trim();
  if (!text || !title) throw Error('标题和内容不能为空');
  return replace(m, { ...old, title, text, characters: patch.characters ?? old.characters,
    items: patch.items ?? old.items, stale: false }, kind);
}

/** 正常回退由存档恢复。无快照时只回收已确认的旧原文，不能因为摘要跨越截断点而留下未来剧情。 */
export function reconcileStory(m: StoryMemory, maxRowId: number, rows: StoryTurn[]): StoryMemory {
  const removed = new Set<string>();
  const recover: StoryTurn[] = [];
  const small = m.small.filter(s => {
    if (!s.rowIds.some(id => id > maxRowId)) return true;
    removed.add(s.id);
    s.rowIds.forEach((id, i) => {
      if (id > maxRowId) return;
      const row = rows.find(r => r.rowId === id && r.text.trim());
      if (row) recover.push({ ...row, turn: s.from + i, world: s.world });
    });
    return false;
  });
  const large = m.large.filter(s => {
    if (!s.children?.some(id => removed.has(id)) && !s.rowIds.some(id => id > maxRowId)) return true;
    removed.add(s.id);
    return false;
  });
  const pending = [...recover, ...m.pending.filter(t => t.rowId <= maxRowId)];
  if (!removed.size && pending.length === m.pending.length && m.lastRowId <= maxRowId) return m;
  const latest = small.at(-1);
  const turn = pending.at(-1)?.turn ?? latest?.to ?? 0;
  const lastRowId = pending.at(-1)?.rowId ?? latest?.rowIds.at(-1) ?? 0;
  return { ...m, small, large, pending, turn, lastRowId, threads: rewindThreads(m.threads, removed), error: undefined, failedBatch: undefined, retryTurn: undefined };
}
