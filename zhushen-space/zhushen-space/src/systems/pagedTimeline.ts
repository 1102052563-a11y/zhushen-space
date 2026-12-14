import type { MessageWindow, WindowQuery } from './messageWindow';

export type PageRequest = { kind: 'previous' | 'next' | 'jump'; query: WindowQuery; target?: number };

const end = (page: MessageWindow) => page.start + page.rows.length;
const maxPages = 3;

// start、first 和 last 都是全局、从零开始的序号，不是消息 id。只能丢弃视口外的页。
export function adjacentPage(pages: MessageWindow[], first: number, last: number, minimum: number): PageRequest | undefined {
  const head = pages[0].start;
  const stop = end(pages[pages.length - 1]);
  const room = pages.length < maxPages;
  // 若必须淘汰另一侧，淘汰后那一侧的余量必须仍大于本次触发预取的余量。
  // 单楼超过 1 MiB 时一页可能只有一楼，单看距边界的距离会反复请求前后两页。
  const before = first - head;
  const after = stop - 1 - last;
  if (before < 5 && head > minimum && (room || before < pages[pages.length - 1].start - 1 - last)) {
    return { kind: 'previous', query: { end: head } };
  }
  if (after < 5 && stop < pages[0].total && (room || after < first - end(pages[0]))) {
    return { kind: 'next', query: { start: stop } };
  }
}

// 只有连续的相邻页能拼接。页大小受字节预算约束，不能假设页长固定或主键连续。
export function joinPage(pages: MessageWindow[], page: MessageWindow, kind: PageRequest['kind']) {
  if (!page.rows.length || page.version !== pages[0].version || page.total !== pages[0].total) {
    throw new Error('对话版本或楼层数发生变化，请重新读取。');
  }
  if (kind === 'jump') return [page];
  const before = kind === 'previous';
  const left = before ? page : pages[pages.length - 1];
  const right = before ? pages[0] : page;
  if (end(left) !== right.start || left.rows[left.rows.length - 1].id >= right.rows[0].id) {
    throw new Error('对话分页顺序异常，已停止翻页。');
  }
  return before ? [page, ...pages].slice(0, maxPages) : [...pages, page].slice(-maxPages);
}

export function findPage(term: string, total: number, from: number | undefined, backward: boolean): PageRequest | undefined {
  const value = term.trim();
  if (!value) return;
  if (/^#?\d+$/.test(value)) {
    const floor = Number(value.replace(/^#/, ''));
    if (floor < 1 || floor > total) return;
    return { kind: 'jump', query: { start: floor - 1 } };
  }
  return { kind: 'jump', query: { query: value, backward, from } };
}
