import { describe, expect, it } from 'vitest';
import type { MessageWindow } from './messageWindow';
import { adjacentPage, findPage, joinPage } from './pagedTimeline';

function windowAt(start: number, length: number, total = 10_000): MessageWindow {
  return {
    version: 'test', total, start,
    rows: Array.from({ length }, (_, index) => ({
      id: 17 + (start + index) * 3, content: '楼层 ' + (1 + start + index), role: 'assistant',
    })),
  };
}

describe('桌面分页导航', () => {
  it('折叠期间不预读隐藏楼层，查看历史后才允许请求上一页', () => {
    const tail = windowAt(9997, 3);
    expect(adjacentPage([tail], 9997, 9999, 9997)).toBeUndefined();
    expect(adjacentPage([tail], 9997, 9999, 0)).toEqual({ kind: 'previous', query: { end: 9997 } });
    expect(adjacentPage([windowAt(0, 96)], 0, 3, 0)).toBeUndefined();
    expect(adjacentPage([windowAt(9904, 96)], 9995, 9999, 0)).toBeUndefined();
  });

  it('读取方向由可见边缘决定，首尾之间不预取', () => {
    const pages = [windowAt(456, 40)];
    expect(adjacentPage(pages, 458, 462, 0)).toEqual({ kind: 'previous', query: { end: 456 } });
    expect(adjacentPage(pages, 470, 474, 0)).toBeUndefined();
    expect(adjacentPage(pages, 489, 492, 0)).toEqual({ kind: 'next', query: { start: 496 } });
  });

  it('字节预算下的极短页不来回驱逐仍在视口中的内容', () => {
    const pages = [windowAt(5, 1), windowAt(6, 1), windowAt(7, 1)];
    expect(adjacentPage(pages, 5, 7, 0)).toBeUndefined();
    expect(adjacentPage(pages, 5, 5, 0)?.kind).toBe('previous');
    expect(adjacentPage(pages, 6, 6, 0)).toBeUndefined();
    expect(adjacentPage(pages, 7, 7, 0)?.kind).toBe('next');
  });

  it('连续读到单楼页时视口不动就会停止，不会触发无限预取', () => {
    for (const [first, last] of [[50, 50], [50, 51], [50, 52]]) {
      let pages = [windowAt(first, 1 + last - first)];
      for (let i = 0; i < 8; i++) {
        const job = adjacentPage(pages, first, last, 0);
        if (!job) break;
        const start = job.query.start ?? job.query.end! - 1;
        pages = joinPage(pages, windowAt(start, 1), job.kind);
      }
      expect(adjacentPage(pages, first, last, 0)).toBeUndefined();
    }
  });

  it('任意短页组合预取后都保留整个视口，且不会立即反向淘汰新页', () => {
    const failures = [];
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) {
      const start = 100;
      const end = start + a + b + c;
      const pages = [windowAt(start, a), windowAt(start + a, b), windowAt(start + a + b, c)];
      for (let first = start; first < end; first++) for (let last = first; last < end; last++) {
        const request = adjacentPage(pages, first, last, 0);
        if (!request) continue;
        const next = joinPage(pages, windowAt(request.kind === 'previous' ? start - 1 : end, 1), request.kind);
        const again = adjacentPage(next, first, last, 0);
        if (first < next[0].start || last >= next[2].start + next[2].rows.length || (again && again.kind !== request.kind)) {
          failures.push({ a, b, c, first, last });
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('一万楼按不等长页面从头到尾再返回，保留至多三页且连续无遗漏', () => {
    let pages = [windowAt(0, 1)];
    let cursor = 1;
    while (cursor < 10_000) {
      const page = windowAt(cursor, Math.min(1 + cursor % 96, 10_000 - cursor));
      const next = joinPage(pages, page, 'next');
      expect(next.length).toBeLessThanOrEqual(3);
      expect(next).toContain(pages[pages.length - 1]);
      expect(next.at(-1)).toBe(page);
      pages = next;
      cursor += page.rows.length;
    }
    expect(pages.at(-1)?.rows.at(-1)?.content).toBe('楼层 10000');
    cursor = pages[0].start;
    while (cursor > 0) {
      const length = Math.min(1 + cursor % 79, cursor);
      const page = windowAt(cursor - length, length);
      const next = joinPage(pages, page, 'previous');
      expect(next.length).toBeLessThanOrEqual(3);
      expect(next[1]).toBe(pages[0]);
      expect(next[0]).toBe(page);
      pages = next;
      cursor -= length;
    }
    expect(pages[0].rows[0].content).toBe('楼层 1');
  });

  it('拒绝跨版本、总数变化、重叠、空页、乱序或缺失的相邻页', () => {
    const pages = [windowAt(50, 10)];
    const valid = windowAt(60, 5);
    for (const page of [
      { ...valid, version: 'new' }, { ...valid, total: 10001 }, windowAt(59, 12),
      windowAt(60, 0), windowAt(61, 6), { ...valid, rows: windowAt(59, 5).rows },
    ]) expect(() => joinPage(pages, page, 'next')).toThrow();
    expect(() => joinPage(pages, windowAt(40, 9), 'previous')).toThrow();
    expect(() => joinPage(pages, { ...valid, version: 'new' }, 'jump')).toThrow();
    expect(pages[0].rows.length).toBe(10);
  });

  it('跳转只保留命中页，离开查询位置后释放原页', () => {
    const jump = windowAt(122, 96);
    const pages = [windowAt(9904, 96)];
    expect(joinPage(pages, jump, 'jump')).toEqual([jump]);
  });

  it('楼层从 1 起算，拒绝零、越界及过长数字', () => {
    expect(findPage(' #0001 ', 10000, 42, false)?.query).toEqual({ start: 0 });
    expect(findPage('10000', 10000, 9, true)?.query).toEqual({ start: 9999 });
    for (const input of ['0', '#0', '#10001', '99999999999999999999', ' ']) {
      expect(findPage(input, 10000, undefined, false)).toBeUndefined();
    }
  });

  it('关键词传递上一次命中的全局序号及方向，保留中文和英文大小写', () => {
    expect(findPage('  寒冰 Aurora  ', 10_000, undefined, true)?.query).toEqual({ query: '寒冰 Aurora', backward: true });
    expect(findPage('  寒冰 Aurora  ', 10_000, 0, false)?.query).toEqual({ query: '寒冰 Aurora', from: 0, backward: false });
  });
});
