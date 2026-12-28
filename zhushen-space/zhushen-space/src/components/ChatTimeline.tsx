import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { useVirtualizer, type Range } from '@tanstack/react-virtual';
import {
  adjustAfterJump, findFloor, floorIndex, indexTimeline, recentStart, timelineRange,
  type FloorSearchCache, type TimelineIndex, type TimelineMessage,
} from '../systems/chatTimeline';
import { followTrimmedAppend, pruneTimelineSizes } from './timelineWindow';
import { useTimelineViewport } from './useTimelineViewport';
import { TimelineHit, type TextHit } from './TimelineHit';

export interface ChatNavigation {
  jumpToMessage(id: number): boolean;
}

interface Props<T extends TimelineMessage> {
  messages: T[];
  tailOffset?: number;
  limit: number;
  editing: number | null;
  navigation: Ref<ChatNavigation>;
  renderRow(message: T, last: boolean): ReactNode;
  children: ReactNode;
}

const button = 'shrink-0 rounded border border-edge bg-panel px-2 py-1 text-xs text-dim hover:border-god/60 hover:text-god disabled:opacity-40';
const estimate = () => 200;

export default function ChatTimeline<T extends TimelineMessage>({ messages, tailOffset = 0, limit, editing, navigation, renderRow, children }: Props<T>) {
  const viewport = useRef<HTMLDivElement>(null);
  const lastIndex = useRef<TimelineIndex>();
  const { rows, index } = useMemo(() => indexTimeline(messages, lastIndex.current), [messages]);
  const { ids } = index;
  useLayoutEffect(() => { lastIndex.current = index; }, [index]);
  const [browsing, setBrowsing] = useState(false);
  const [destination, setDestination] = useState<{ id: number | null }>();
  const [highlight, setHighlight] = useState<number | null>(null);
  const [term, setTerm] = useState('');
  const [hit, setHit] = useState<TextHit>();
  const [miss, setMiss] = useState(false);
  const found = useRef<number | null>(null);
  const searchCache = useRef<FloorSearchCache>({});

  const count = rows.length;
  const recent = recentStart(count, limit);
  const editIndex = editing === null ? -1 : floorIndex(ids, editing);
  const start = browsing ? 0 : editIndex < 0 ? recent : Math.min(editIndex, recent);
  const visibleCount = count - start;
  // 此时 DOM 仍是上次提交的窗口。等虚拟列表把新高度写回后，再按原来的阅读位置决定是否跟随。
  const followTrim = editing === null && !destination &&
    followTrimmedAppend(lastIndex.current?.ids, ids, start, viewport.current);
  const tailKey = 'tail-' + ids[count - 1];
  const getItemKey = useCallback((i: number) =>
    i === visibleCount ? tailKey : ids[start + i], [ids, tailKey, start, visibleCount]);
  const rangeExtractor = useCallback((range: Range) => timelineRange(range, editIndex - start), [editIndex, start]);

  // 把楼层信息、错误和生成指示也纳入测量，避免图片或尾栏增高把最后一行挤出视口。
  const list = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: count ? visibleCount + 1 : 0,
    getScrollElement: () => viewport.current,
    getItemKey, rangeExtractor, estimateSize: estimate,
    initialRect: { width: 720, height: 600 },
    initialOffset: instance => Math.max(0, instance.getTotalSize() - 600),
    overscan: 2, gap: 16, paddingStart: 16, paddingEnd: 16,
    anchorTo: 'end', followOnAppend: 'instant', scrollEndThreshold: 80,
    // 由虚拟列表直接写入高度与 top。图片加载、末楼变高时，可见区没变就无需重渲整张列表。
    directDomUpdates: true, directDomUpdatesMode: 'position',
  });

  const previousTail = useRef<string>();
  useLayoutEffect(() => {
    pruneTimelineSizes(list.itemSizeCache, ids, start, previousTail.current, tailKey);
    previousTail.current = tailKey;
    if (followTrim) list.scrollToEnd({ behavior: 'instant' });
  }, [list, ids, start, tailKey, followTrim]);

  const go = useCallback((id: number) => {
    if (floorIndex(ids, id) < 0) return false;
    setHit(undefined);
    setBrowsing(true);
    setMiss(false);
    setDestination({ id });
    return true;
  }, [ids]);
  useImperativeHandle(navigation, () => ({ jumpToMessage: go }), [go]);

  const hasRows = count > 0;
  useTimelineViewport(viewport, hasRows && !browsing && !destination && editing === null);
  useLayoutEffect(() => {
    if (hasRows) list.scrollToEnd({ behavior: 'instant' });
    else {
      setBrowsing(false);
      setHighlight(null);
      setTerm('');
      setHit(undefined);
      setMiss(false);
      found.current = null;
      searchCache.current = {};
    }
  }, [hasRows, list]);

  // 等展开后的完整索引生效再定位，未挂载的收藏楼层也可以跳转。
  useLayoutEffect(() => {
    if (!destination) return;
    const { id } = destination;
    if (id === null) {
      list.scrollToEnd({ behavior: 'instant' });
    } else {
      const index = floorIndex(ids, id) - start;
      if (index >= 0) list.scrollToIndex(index, { align: 'start', behavior: 'instant' });
    }
    setHighlight(id);
    setDestination(undefined);
  }, [destination, ids, start, list]);

  // 大跨度向上跳转也会产生向上滚动事件。高亮期间补偿目标上方后到的图片尺寸变化。
  useLayoutEffect(() => {
    if (highlight === null) return;
    list.shouldAdjustScrollPositionOnItemSizeChange = adjustAfterJump;
    return () => { list.shouldAdjustScrollPositionOnItemSizeChange = undefined; };
  }, [highlight, list]);

  useEffect(() => {
    if (highlight === null) return;
    const timer = setTimeout(() => setHighlight(null), 2000);
    return () => clearTimeout(timer);
  }, [highlight]);

  function latest() {
    setBrowsing(false);
    setHit(undefined);
    setTerm('');
    setMiss(false);
    found.current = null;
    searchCache.current = {};
    setDestination({ id: null });
  }
  function search(direction: 1 | -1) {
    const from = found.current === null ? -1 : floorIndex(ids, found.current);
    const index = findFloor(rows, term, from, direction, searchCache.current);
    if (index < 0) { setHit(undefined); setMiss(true); return; }
    found.current = ids[index];
    go(ids[index]);
    const query = term.trim();
    if (!/^#?\d+$/.test(query)) setHit({ floor: index + 1, term: query, content: rows[index].content });
  }

  const items = list.getVirtualItems();
  const current = Math.min(count, start + (list.range?.startIndex ?? 0) + 1);
  const showNavigation = !tailOffset && (recent > 0 || count > 8);
  return (
    <div className="h-full mx-auto max-w-4xl flex flex-col min-h-0 w-full">
      {tailOffset > 0 && <div role="navigation" aria-label="本回合对话" className="shrink-0 px-3 max-sm:px-1.5 py-1.5 flex flex-wrap items-center gap-1.5 text-xs font-mono border border-edge bg-panel/80">
        <span className="tabular-nums text-dim">{tailOffset + current} / {tailOffset + count} 楼</span>
        {start > 0 && <button type="button" className={button + ' text-god'} onClick={() => go(ids[start - 1])}>查看最近 {count} 楼</button>}
        <span className="text-dim max-sm:hidden">本回合写入完成后可搜索全部历史</span>
        <button type="button" className={button + ' ml-auto'} onClick={latest}>最新 ↓</button>
      </div>}
      {showNavigation && <div role="navigation" aria-label="对话历史" className="shrink-0 px-3 max-sm:px-1.5 py-1.5 flex items-center gap-1.5 text-xs font-mono border-b border-x border-edge bg-panel/80">
        {start > 0
          ? <button type="button" className={button + ' text-god'} title="仅展开显示，保持模型上下文限制" onClick={() => go(ids[start - 1])}>查看历史<span className="max-sm:hidden"> · {start} 楼</span></button>
          : <span className="shrink-0 tabular-nums text-dim" title="当前首个可见楼层 / 对话总楼层">{current} / {count} 楼</span>}
        <input type="search" aria-label="搜索正文或跳到楼层" placeholder="搜索正文或楼层号" value={term}
          onChange={e => { setTerm(e.target.value); setHit(undefined); setMiss(false); found.current = null; searchCache.current = {}; }}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (term.trim()) search(e.shiftKey ? 1 : -1);
            }
          }}
          className="ml-auto min-w-0 w-44 text-xs bg-void/80 border border-edge rounded px-2 py-1 text-slate-200 focus:border-god/60 outline-none" />
        {term.trim() && <button type="button" className={button} title="查找上一处或跳转到指定楼层" onClick={() => search(-1)}>{/^#?\d+$/.test(term.trim()) ? '跳转' : '上一处'}</button>}
        {term.trim() && !/^#?\d+$/.test(term.trim()) && <button type="button" className={button} title="查找下一处" onClick={() => search(1)}>下一处</button>}
        <button type="button" className={button} onClick={latest} title="回到最新消息并恢复显示范围">最新 ↓</button>
      </div>}
      {miss && <div role="status" className="text-xs py-1 px-3 text-amber-300 bg-panel">找不到匹配的正文或楼层。当前共 {count} 楼。</div>}
      <TimelineHit hit={hit} viewport={viewport} />
      <div id="chat" ref={viewport} className="flex-1 min-h-0 overflow-y-auto px-6 max-lg:px-3 border-x border-edge"
        style={{ overflowAnchor: 'none', scrollBehavior: 'auto' }}>
        {!count ? <div className="h-full py-4 space-y-4">{children}</div> : (
          <div className="relative w-full" ref={list.containerRef}>
            {items.map(item => {
              const row = rows[start + item.index];
              return (
                <div key={item.key} ref={list.measureElement} data-index={item.index}
                  data-floor={row ? tailOffset + start + item.index + 1 : undefined}
                  className={'absolute left-0 w-full flow-root min-h-px' +
                    (row && row.id === highlight ? ' rounded-lg ring-2 ring-god/70 ring-offset-4 ring-offset-void' : '')}>
                  {row ? renderRow(row, start + item.index === count - 1) : <div className="space-y-4">{children}</div>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
