import type { ChatMessage } from '../systems/chatMessage';
import { floorIndex } from '../systems/chatTimeline';
import type { MessageWindow } from '../systems/messageWindow';
import type { PageRequest } from '../systems/pagedTimeline';

// 固定窗口裁掉首楼时，旧末栏也会被替换。虚拟列表因而无法仅凭剩余键识别这次追加。
// 仅在更新前确实贴底时补跟随，容许浏览器将 scrollHeight、clientHeight 舍入为整数。
export function followTrimmedAppend(previous: number[] | undefined, ids: number[], start: number,
  viewport: Pick<HTMLElement, 'scrollTop' | 'clientHeight' | 'scrollHeight'> | null) {
  if (!viewport || !previous?.length || start === 0 || previous.length >= ids.length ||
      previous.at(-1) !== ids[previous.length - 1]) return false;
  return viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 1;
}

/** 虚拟列表按键缓存高度。末栏必须随最新 id 换键以触发跟随，但旧键不会复用。 */
export function pruneTimelineSizes(sizes: Map<number | string | bigint, number>, ids: number[], start: number,
  previousTail: string | undefined, tail: string) {
  if (previousTail !== undefined && previousTail !== tail) sizes.delete(previousTail);
  if (!ids.length) { sizes.clear(); return; }
  // 完整历史追加消息时只需删旧末栏，不能每回合遍历一万楼。超过当前窗口预算时再清除失效测量。
  if (sizes.size <= ids.length - start + 1) return;
  for (const key of sizes.keys()) {
    if (typeof key === 'number' && floorIndex(ids, key) < start) sizes.delete(key);
  }
}

/** 常见情况只有一个末页，保持原数组引用。多页时只复制一次可见部分，不展开被折叠的楼层。 */
export function visiblePageRows(pages: MessageWindow[], start: number): ChatMessage[] {
  if (pages.length === 1) return start === pages[0].start ? pages[0].rows : pages[0].rows.slice(start - pages[0].start);
  const rows: ChatMessage[] = [];
  for (const page of pages) {
    for (let i = Math.max(0, start - page.start); i < page.rows.length; i++) rows.push(page.rows[i]);
  }
  return rows;
}

/** 命中已载入页时保留整个连续窗口。关键词的方向、循环和全局次序仍由 SQLite 判定。 */
export function loadedJump(pages: MessageWindow[], job: PageRequest): number | undefined {
  if (job.kind !== 'jump' || job.query.query !== undefined) return;
  const { id, start, end } = job.query;
  for (const page of pages) {
    if (!page.rows.length) continue;
    const limit = page.start + page.rows.length;
    if (id != null) {
      if (id < page.rows[0].id || id > page.rows[page.rows.length - 1].id) continue;
      const index = page.rows.findIndex(row => row.id === id);
      return index < 0 ? undefined : page.start + index;
    }
    const floor = job.target ?? start;
    if (floor != null) {
      if (floor >= page.start && floor < limit) return floor;
    } else if (end === limit) return page.start;
  }
}

// 编辑长文时只数到文本框行数上限，不对整篇正文按回车切出临时字符串。
export function draftRows(text: string, minimum: number, maximum: number) {
  let lines = 2;
  for (let from = 0; lines < maximum; lines++) {
    const next = text.indexOf('\n', from);
    if (next < 0) break;
    from = next + 1;
  }
  return Math.max(minimum, lines);
}
