import { Virtualizer } from '@tanstack/react-virtual';
import { describe, expect, it } from 'vitest';
import type { MessageWindow } from '../systems/messageWindow';
import { findPage, type PageRequest } from '../systems/pagedTimeline';
import { draftRows, followTrimmedAppend, loadedJump, pruneTimelineSizes, visiblePageRows } from './timelineWindow';

function pageAt(start: number, count: number): MessageWindow {
  return {
    version: 'v1', total: 10_000, start,
    rows: Array.from({ length: count }, (_, index) => ({
      id: (start + index) * 3 + 11, role: 'assistant', content: '正文',
    })),
  };
}

describe('时间线测量和桌面分页复用', () => {
  it('万楼裁头后先追加行动再追加回复，只在原先仍贴底时跟随，主动上滑保留阅读位置', () => {
    const history = Array.from({ length: 10_000 }, (_, i) => i + 1);
    const action = [...history, 10_001];
    const reply = [...action, 10_002];
    const bottom = { scrollTop: 1000, scrollHeight: 1700, clientHeight: 700 };
    for (const limit of [1, 3, 12]) {
      expect(followTrimmedAppend(history, action, action.length - limit, bottom)).toBe(true);
      expect(followTrimmedAppend(action, reply, reply.length - limit, { ...bottom, scrollTop: 999.5 })).toBe(true);
      expect(followTrimmedAppend(action, reply, reply.length - limit, { ...bottom, scrollTop: 975 })).toBe(false);
      expect(followTrimmedAppend(history, reply, reply.length - limit, { ...bottom, scrollTop: 200 })).toBe(false);
      expect(followTrimmedAppend(history, reply, reply.length - limit, bottom)).toBe(true);
    }
    expect(followTrimmedAppend(history, action, 0, bottom)).toBe(false);
    expect(followTrimmedAppend(history, history, 9997, bottom)).toBe(false);
    expect(followTrimmedAppend(reply, history, 9997, bottom)).toBe(false);
    expect(followTrimmedAppend(history, [...history.slice(0, -1), 20_000, 20_001], 9998, bottom)).toBe(false);
  });

  it('实际虚拟列表连续一万楼，最近三楼与末栏不累积过期高度', () => {
    const defaults = {
      count: 4, estimateSize: () => 200, overscan: 2, initialRect: { width: 720, height: 600 },
      getScrollElement: () => null, anchorTo: 'end' as const, scrollToFn: () => {},
      observeElementOffset: () => {}, observeElementRect: () => {},
    };
    const before = new Virtualizer<HTMLElement, HTMLElement>(defaults);
    const after = new Virtualizer<HTMLElement, HTMLElement>(defaults);
    const ids: number[] = [0, 1];
    let previous: string | undefined;
    let peak = 0;
    for (let id = 2; id < 10_000; id++) {
      ids.push(id);
      const start = ids.length - 3;
      const tail = 'tail-' + id;
      const getItemKey = (i: number) => i === 3 ? tail : ids[start + i];
      for (const list of [before, after]) {
        list.setOptions({ ...defaults, getItemKey });
        list.getVirtualItems();
        for (let i = 0; i <= 3; i++) list.resizeItem(i, 180 + i);
      }
      pruneTimelineSizes(after.itemSizeCache, ids, start, previous, tail);
      peak = Math.max(peak, after.itemSizeCache.size);
      previous = tail;
    }
    expect(before.itemSizeCache.size).toBe(19_998);
    expect(peak).toBe(4);
    expect([...after.itemSizeCache.keys()]).toEqual([9997, 9998, 9999, 'tail-9999']);
    expect(after.getTotalSize()).toBe(before.getTotalSize());
    expect(after.getVirtualItems()).toEqual(before.getVirtualItems());
    pruneTimelineSizes(after.itemSizeCache, [], 0, previous, 'tail-undefined');
    expect(after.itemSizeCache.size).toBe(0);
  });

  it('长历史窗口未超预算时不扫描已测量高度，收起历史后保留仍在窗口内的稀疏 id', () => {
    class CountingMap extends Map<string | number | bigint, number> {
      scans = 0;
      override keys() { this.scans++; return super.keys(); }
    }
    const cache = new CountingMap([[3, 80], [15, 120], [22, 220], [31, 350], ['tail-31', 80]]);
    pruneTimelineSizes(cache, [3, 15, 22, 31, 40], 0, 'tail-31', 'tail-40');
    expect(cache.scans).toBe(0);
    expect(cache.has('tail-31')).toBe(false);
    pruneTimelineSizes(cache, [3, 15, 22, 31, 40], 3, 'tail-40', 'tail-40');
    expect([...cache]).toEqual([[31, 350]]);
  });

  it('搜索已载入楼号、收藏 id、相邻页与初始定位时复用现有窗口，关键词及窗口外仍查询原生端', () => {
    const pages = [pageAt(82, 9), pageAt(91, 1), pageAt(92, 50)];
    const jump = (query: PageRequest['query']) => loadedJump(pages, { kind: 'jump', query });
    expect(jump({ start: 82 })).toBe(82);
    expect(jump({ end: 91 })).toBe(82);
    expect(jump({ id: pages[1].rows[0].id })).toBe(91);
    expect(jump({ id: pages[1].rows[0].id - 1 })).toBeUndefined();
    expect(loadedJump(pages, findPage('#142', 10_000, undefined, false)!)).toBe(141);
    expect(loadedJump(pages, { kind: 'jump', query: { end: 91 }, target: 90 })).toBe(90);
    expect(jump({ start: 142 })).toBeUndefined();
    expect(jump({ end: 82 })).toBeUndefined();
    expect(jump({ query: '正文', backward: true })).toBeUndefined();
    expect(loadedJump(pages, { kind: 'previous', query: { end: 91 } })).toBeUndefined();
    expect(loadedJump([pageAt(0, 1)], { kind: 'jump', query: { id: 11 } })).toBe(0);
    expect(loadedJump([pageAt(0, 0)], { kind: 'jump', query: { id: 11 } })).toBeUndefined();
  });

  it('不等长页、隐藏前缀与整页展示保持原来的条目顺序和内容', () => {
    const pages = [pageAt(0, 3), pageAt(3, 96), pageAt(99, 1)];
    expect(visiblePageRows([pages[1]], 3)).toBe(pages[1].rows);
    for (const group of [pages, pages.slice(1), pages.slice(2)]) {
      const all = group.flatMap(page => page.rows);
      for (let i = 0; i <= all.length; i++) {
        const rows = visiblePageRows(group, group[0].start + i);
        expect(rows).toEqual(all.slice(i));
        expect(rows[0]).toBe(all[i]);
      }
    }
  });

  it('编辑短文和上万行正文时，文本框高度仍与按换行拆分时一致', () => {
    for (const text of ['', '短文', '多行\r\n内容\n', ...Array.from({ length: 30 }, (_, n) => '\n'.repeat(n)), '长文\n'.repeat(10_000)]) {
      for (const [min, max] of [[3, 20], [6, 28]]) {
        expect(draftRows(text, min, max)).toBe(Math.min(max, Math.max(min, text.split('\n').length + 1)));
      }
    }
  });
});
