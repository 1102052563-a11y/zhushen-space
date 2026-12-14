import { defaultRangeExtractor, type Range } from '@tanstack/react-virtual';
import { streamPrefixToken } from './streamPreview';

export interface TimelineMessage {
  id: number;
  role: string;
  content: string;
}

/** 先排序再决定最近 N 楼。正常的尾部更新无需复制和重排整段历史。 */
export function orderMessages<T extends TimelineMessage>(rows: T[]): T[] {
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].id < rows[i - 1].id) return [...rows].sort((a, b) => a.id - b.id);
  }
  return rows;
}

export function recentStart(length: number, limit: number): number {
  return limit >= 1 ? Math.max(0, length - Math.floor(limit)) : 0;
}

// 键稳定时沿用原数组，正文流的每次增量无需使虚拟列表的全部测量失效。
export function timelineIds(rows: TimelineMessage[], previous: number[]) {
  return rows.length === previous.length && rows.every((m, i) => m.id === previous[i])
    ? previous : rows.map(m => m.id);
}

export interface TimelineIndex {
  ids: number[];
  prefix?: object;
}

/** 只有明确标为同一末楼预览的有序列表才复用索引。普通编辑、删楼、联机乱序仍检查全部 id。 */
export function indexTimeline<T extends TimelineMessage>(messages: T[], previous?: TimelineIndex) {
  const prefix = streamPrefixToken(messages);
  if (previous?.prefix === prefix && previous.ids.length === messages.length &&
      previous.ids.at(-1) === messages.at(-1)?.id) {
    return { rows: messages, index: previous };
  }
  const rows = orderMessages(messages);
  const ids = timelineIds(rows, previous?.ids ?? []);
  return { rows, index: { ids, prefix: rows === messages ? prefix : undefined } };
}

/** 楼层编号可稀疏，升序列表中取第一个对应位置。 */
export function floorIndex(ids: readonly number[], id: number) {
  let lo = 0, hi = ids.length;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (ids[mid] < id) lo = mid + 1;
    else hi = mid;
  }
  return ids[lo] === id ? lo : -1;
}

/** 正在编辑的楼层保留唯一的文本框实例和草稿，即使它已经滚出视口。 */
export function timelineRange(range: Range, editing: number) {
  const indices = defaultRangeExtractor(range);
  if (editing >= 0 && editing < range.count && !indices.includes(editing)) {
    if (editing < indices[0]) indices.unshift(editing);
    else indices.push(editing);
  }
  return indices;
}

// 跳转时，目标上方的占位图换成实图可能改变高度。只补偿完全位于视口上方的行。
export function adjustAfterJump(item: { end: number }, _delta: number, list: { scrollOffset: number | null }) {
  return item.end <= (list.scrollOffset ?? 0);
}

/** 仅为最近一次查询按需记住每楼是否命中，不缓存正文或其小写副本。 */
export interface FloorSearchCache {
  query?: string;
  prefix?: object;
  hits?: Uint8Array;
}

/** 可输入从 1 开始的楼层序号。文字查找只匹配实际显示的正文，在首尾循环。 */
export function findFloor(rows: TimelineMessage[], input: string, from = -1, direction: 1 | -1 = -1, cache?: FloorSearchCache): number {
  const value = input.trim().toLowerCase();
  if (!value || !rows.length) return -1;
  if (/^#?\d+$/.test(value)) {
    const floor = Number(value.replace(/^#/, ''));
    return floor > 0 && floor <= rows.length ? floor - 1 : -1;
  }
  let hits: Uint8Array | undefined;
  if (cache) {
    const prefix = streamPrefixToken(rows);
    if (prefix !== cache.prefix || value !== cache.query || rows.length !== cache.hits?.length) {
      cache.query = value;
      cache.prefix = prefix;
      cache.hits = new Uint8Array(rows.length);
    }
    hits = cache.hits;
    // 同一前缀下末楼仍可能在生成中。每次搜索都读取它的当前文本。
    hits[rows.length - 1] = 0;
  }
  // 汉字、数字和常用中文标点无大小写变化，避免逐楼转换整段正文。
  const literal = /^[\p{Script=Han}\d\s，。！？、]+$/u.test(value);
  let index = from < 0 ? (direction === 1 ? -1 : rows.length) : from;
  for (let n = 0; n < rows.length; n++) {
    index = (index + direction + rows.length) % rows.length;
    if (hits?.[index] === 1) continue;
    if (hits?.[index] === 2) return index;
    const content = String(rows[index].content ?? '');
    const found = (literal ? content : content.toLowerCase()).includes(value);
    if (hits) hits[index] = found ? 2 : 1;
    if (found) return index;
  }
  return -1;
}
