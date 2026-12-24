import type { MessageState } from './webChatStorage';
import { BLOCK } from './webHistoryIndex';

// 仅限本页的单楼改字。只保留来源、可复用的边界和改过的块号，绝不把它当作回退点或分支共享声明。
interface Edits {
  origin: string;
  source: string;
  limit: number;
  changed: ReadonlySet<number>;
}
let edits: Edits | undefined;

export function noteHistoryEdit(previous: MessageState, origin: string, index: number) {
  const prior = edits?.origin === previous.origin ? edits : undefined;
  const sealed = Math.floor((previous.total - BLOCK) / BLOCK) * BLOCK;
  // 读入分支只能沿用读档当时已经确认的前缀，不能接上该分支后来新增的剧情。
  const source = prior?.source ?? previous.inherited?.origin ?? previous.origin;
  const limit = Math.min(sealed, prior?.limit ?? previous.inherited?.count ?? sealed);
  if (limit < BLOCK || limit % BLOCK || !Number.isSafeInteger(index) || index < 0 || index >= previous.total) {
    edits = undefined;
    return;
  }
  const changed = new Set(prior?.changed);
  if (index < limit) changed.add(Math.floor(index / BLOCK) * BLOCK);
  // 大量零散改写时，直接走完整快照比维护越来越多的小区间更合适。
  edits = changed.size <= 64 && changed.size * BLOCK < limit ? { origin, source, limit, changed } : undefined;
}

export function historyEdits(origin: string) {
  return edits?.origin === origin ? edits : undefined;
}

export function archivedEdits(origin: string) {
  if (edits?.origin === origin) edits = undefined;
}

/** 收集没被编辑触及的连续区间，按实际楼序计算，主键可以跳号。 */
export function reusableRanges(plan: Edits, count: number) {
  const end = Math.min(plan.limit, count);
  const ranges: [number, number][] = [];
  let start = 0;
  for (const base of [...plan.changed].sort((a, b) => a - b)) {
    if (base >= end) break;
    if (base > start) ranges.push([start, base]);
    start = base + BLOCK;
  }
  if (start < end) ranges.push([start, end]);
  return ranges;
}
