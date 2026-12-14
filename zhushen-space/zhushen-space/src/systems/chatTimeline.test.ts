import { describe, expect, it } from 'vitest';
import { Virtualizer } from '@tanstack/react-virtual';
import {
  adjustAfterJump, findFloor, floorIndex, indexTimeline, orderMessages, recentStart, timelineIds, timelineRange,
  type FloorSearchCache, type TimelineMessage,
} from './chatTimeline';
import { markStreamPreview } from './streamPreview';

const rows = [2, 6, 12, 21, 33].map((id, i) => ({
  id, role: i % 2 ? 'user' : 'assistant', content: i % 2 ? '星图 Map' : '剧情',
}));

describe('长对话导航', () => {
  it('按 id 排序后再取最近楼层，0 表示展示全部，正文更新复用旧索引', () => {
    const shuffled = [rows[4], ...rows.slice(0, 4)];
    expect(orderMessages(shuffled)).toEqual(rows);
    expect(shuffled[0].id).toBe(33);
    expect(orderMessages(rows)).toBe(rows);
    expect([0, 3, 99].map(limit => recentStart(rows.length, limit))).toEqual([0, 2, 0]);
    const ids = timelineIds(rows, []);
    expect(timelineIds([...rows.slice(0, 4), { ...rows[4], content: '生成中' }], ids)).toBe(ids);
    expect(timelineIds(rows.slice(1), ids)).toEqual([6, 12, 21, 33]);
  });

  it('楼层按当前位置从 1 计数，不把稀疏消息 id 当作楼层', () => {
    expect(findFloor(rows, '  #2  ')).toBe(1);
    expect(findFloor(rows, '5')).toBe(4);
    for (const q of ['6', '0', '#0', '从未出现', ' ']) expect(findFloor(rows, q)).toBe(-1);
    expect(findFloor([], '1')).toBe(-1);
  });

  it('按关键词双向循环，默认先定位最新一处', () => {
    expect(findFloor(rows, 'MAP')).toBe(3);
    expect(findFloor(rows, '星图', 3)).toBe(1);
    expect(findFloor(rows, '星图', 1)).toBe(3);
    expect(findFloor(rows, '星图', 3, 1)).toBe(1);
    expect(findFloor(rows, 'map', -1, 1)).toBe(1);
  });

  it('一万楼末楼预览共享索引，过程中跳过多帧仍然读取最新正文', () => {
    const all = Array.from({ length: 10_000 }, (_, i) => ({ id: 2 * i + 1, role: 'assistant', content: '正文' }));
    const first = indexTimeline(all);
    const update = (before: typeof all, content: string) =>
      markStreamPreview(before, [...before.slice(0, -1), { ...before[before.length - 1], content }]);
    const latest = update(update(all, '第一帧'), '第二帧');
    const next = indexTimeline(latest, first.index);
    expect(next.index).toBe(first.index);
    expect(next.rows.at(-1)?.content).toBe('第二帧');
    expect(floorIndex(next.index.ids, 19_999)).toBe(9999);
    expect(floorIndex(next.index.ids, 19_998)).toBe(-1);
    expect(floorIndex([], 1)).toBe(-1);
    expect(floorIndex([1, 3, 3, 3, 7], 3)).toBe(1);
    const removed = indexTimeline(all.slice(1), next.index);
    expect(removed.index.ids[0]).toBe(3);
    expect(floorIndex(removed.index.ids, 1)).toBe(-1);
  });

  it('联机乱序时仍按 id 排序，同长度中间换楼不误用原索引', () => {
    const shuffled = [rows[1], rows[2], rows[0]];
    const prior = indexTimeline(shuffled);
    const preview = markStreamPreview(shuffled, [rows[1], rows[2], { ...rows[0], content: '写入中' }]);
    const next = indexTimeline(preview, prior.index);
    expect(next.rows.map(r => r.id)).toEqual([2, 6, 12]);
    expect(next.rows[0].content).toBe('写入中');
    const changed = indexTimeline([rows[0], { ...rows[1], id: 3 }, rows[2]], next.index);
    expect(changed.index.ids).toEqual([2, 3, 12]);
  });

  it('重复搜索仅复查可能更新的末楼，新的预览、查询或旧楼编辑均能正确命中', () => {
    const cache: FloorSearchCache = {};
    let reads = 0;
    const history: TimelineMessage[] = Array.from({ length: 10_000 }, (_, i) => ({
      id: i, role: 'assistant', get content() { reads++; return i === 0 ? '唯一目标' : '正文'; },
    }));
    expect(findFloor(history, '目标', -1, -1, cache)).toBe(0);
    expect(reads).toBe(10_000);
    reads = 0;
    expect(findFloor(history, '目标', 0, 1, cache)).toBe(0);
    expect(reads).toBe(1);
    const last = { id: 9999, role: 'assistant', content: '新的目标' };
    const next = markStreamPreview(history, [...history.slice(0, -1), last]);
    expect(findFloor(next, '目标', 0, -1, cache)).toBe(9999);
    expect(findFloor(next, '新', 9999, 1, cache)).toBe(9999);
    const edited = next.slice();
    edited[4] = { id: 4, role: 'assistant', content: '新正文' };
    expect(findFloor(edited, '新', 9999, 1, cache)).toBe(4);
    expect(findFloor(edited, '#10000', 9999, 1, cache)).toBe(9999);
    expect(cache.hits?.byteLength).toBe(10_000);
  });

  it('混合大小写和 Unicode 查询保留原有小写匹配规则', () => {
    const cache: FloorSearchCache = {};
    const mixed = [{ ...rows[0], content: 'K 一句话 İstanbul 甲乙，12。' }];
    for (const q of ['k', 'I', 'i̇stanbul', '甲乙，12。', '甲乙', '  一句话 İ  ']) {
      expect(findFloor(mixed, q, -1, 1, cache)).toBe(0);
    }
    expect(findFloor(mixed, 'istanbul', -1, 1, cache)).toBe(-1);
  });

  it('滚动时只额外挂载一份正在编辑的楼层，删楼后忽略无效下标', () => {
    const range = { startIndex: 40, endIndex: 41, count: 50, overscan: 2 };
    const middle = [38, 39, 40, 41, 42, 43];
    expect(timelineRange(range, 7)).toEqual([7, ...middle]);
    expect(timelineRange(range, 47)).toEqual([...middle, 47]);
    expect(timelineRange(range, 41)).toEqual(middle);
    expect(timelineRange(range, 50)).toEqual(middle);
  });

  it('5000 楼初始只渲染末尾几楼，插图撑高后总高度同步更新', () => {
    const list = new Virtualizer<HTMLElement, HTMLElement>({
      count: 5001, estimateSize: () => 200, overscan: 2,
      initialRect: { width: 720, height: 600 },
      initialOffset: instance => Math.max(0, instance.getTotalSize() - 600),
      getScrollElement: () => null, anchorTo: 'end',
      rangeExtractor: range => timelineRange(range, -1),
      scrollToFn: () => {}, observeElementOffset: () => {}, observeElementRect: () => {},
    });
    const tail = list.getVirtualItems();
    expect(tail.at(-1)?.index).toBe(5000);
    expect(tail.length).toBeLessThanOrEqual(7);
    const before = list.getTotalSize();
    list.resizeItem(4999, 930);
    expect(list.getTotalSize() - before).toBe(730);
    expect(list.getVirtualItems().length).toBeLessThanOrEqual(7);
    expect(list.scrollOffset).toBe(list.getTotalSize() - 600);
    // 模拟连续流式增长，在底部跟随，回看旧楼后保持原阅读位置。
    list.resizeItem(4999, 1070);
    expect(list.scrollOffset).toBe(list.getTotalSize() - 600);
    list.scrollOffset = 2000;
    expect(list.getVirtualItems().some(item => item.index === 10)).toBe(true);
    list.resizeItem(4999, 1400);
    expect(list.scrollOffset).toBe(2000);

    // 向上定位后，上一楼附件从占位图变为小图，目标楼开头仍应停在视口顶部。
    list.scrollDirection = 'backward';
    list.shouldAdjustScrollPositionOnItemSizeChange = adjustAfterJump;
    list.resizeItem(9, 224);
    list.resizeItem(9, 176);
    expect(list.scrollOffset).toBe(1976);
    list.resizeItem(10, 404);
    expect(list.scrollOffset).toBe(1976);
  });
});
