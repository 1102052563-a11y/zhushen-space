import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { useTimelineViewport } from './useTimelineViewport';
import { useVirtualizer, type Range } from '@tanstack/react-virtual';
import { adjustAfterJump, recentStart, timelineRange } from '../systems/chatTimeline';
import type { ChatMessage } from '../systems/chatMessage';
import { readMessageWindow, type MessageWindow } from '../systems/messageWindow';
import { prepareVisibleHistory } from '../systems/webHistoryPreparation';
import { adjacentPage, findPage, joinPage, type PageRequest } from '../systems/pagedTimeline';
import type { ChatNavigation } from './ChatTimeline';
import { loadedJump, visiblePageRows } from './timelineWindow';
import { TimelineHit, type TextHit } from './TimelineHit';

interface Props {
  tail: MessageWindow;
  limit: number;
  editing: number | null;
  navigation: Ref<ChatNavigation>;
  renderRow(message: ChatMessage, last: boolean): ReactNode;
  children: ReactNode;
  onExpand(id?: number): void;
}

const button = 'shrink-0 rounded border border-edge bg-panel px-2 py-1 text-xs text-dim hover:border-god/60 hover:text-god disabled:opacity-40';
const estimate = () => 200;

// 编辑时已暂停导航和预取。末页在后台写回或重新分页，不应重建正在编辑的阅读器。
// 提交或取消后再切换到新版本，过期窗口始终不参与读写。
export default function PagedTimeline(props: Props) {
  const { tail, limit, editing } = props;
  const visible = useRef({ tail, limit });
  useLayoutEffect(() => {
    if (editing == null) visible.current = { tail, limit };
  }, [tail, limit, editing]);
  const page = editing == null ? { tail, limit } : visible.current;
  return <Reader key={page.tail.version + ':' + page.limit} {...props} {...page} />;
}

function Reader({ tail, limit, editing, navigation, renderRow, children, onExpand }: Props) {
  useEffect(() => prepareVisibleHistory(tail.version), [tail.version]);
  const viewport = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState([tail]);
  const [pending, setPending] = useState<PageRequest | undefined>(() =>
    tail.focusId == null ? undefined : { kind: 'jump', query: { id: tail.focusId } });
  const [failed, setFailed] = useState<PageRequest>();
  const [notice, setNotice] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [term, setTerm] = useState('');
  const [hit, setHit] = useState<TextHit>();
  const found = useRef<number>();
  const [destination, setDestination] = useState<{ floor: number | null } | undefined>({ floor: null });
  const [highlight, setHighlight] = useState<number | null>(null);

  const { total, version } = tail;
  const minimum = browsing ? 0 : recentStart(total, limit);
  const start = Math.max(minimum, pages[0].start);
  const rows = useMemo(() => visiblePageRows(pages, start), [pages, start]);
  const hasTail = start + rows.length === total;
  useTimelineViewport(viewport, hasTail && !browsing && !pending && !destination && editing === null);
  const editIndex = useMemo(() => editing == null ? -1 : rows.findIndex(row => row.id === editing), [editing, rows]);
  const rangeExtractor = useCallback((range: Range) => timelineRange(range, editIndex), [editIndex]);
  const getItemKey = useCallback((index: number) => rows[index]?.id ?? 'tail', [rows]);
  const list = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length + Number(hasTail), rangeExtractor,
    getScrollElement: () => viewport.current, getItemKey, estimateSize: estimate,
    initialRect: { width: 720, height: 600 },
    initialOffset: instance => Math.max(0, instance.getTotalSize() - 600),
    overscan: 2, gap: 16, paddingStart: 16, paddingEnd: 16,
    // 使用消息主键保留视口锚点，追加旧档的下一页时不要跟随到页末。
    anchorTo: 'end', followOnAppend: false,
    directDomUpdates: true, directDomUpdatesMode: 'position',
  });
  const items = list.getVirtualItems();
  const first = start + Math.min(rows.length - 1, list.range?.startIndex ?? 0);
  const last = start + Math.min(rows.length - 1, list.range?.endIndex ?? 0);
  const currentPage = pages.find(p => first >= p.start && first < p.start + p.rows.length) ?? pages[0];
  const nextStart = currentPage.start + currentPage.rows.length;
  const wantedEdge = useRef<PageRequest['kind']>();
  useLayoutEffect(() => {
    wantedEdge.current = adjacentPage(pages, first, last, minimum)?.kind;
  }, [pages, first, last, minimum]);

  const request = useCallback((job?: PageRequest) => {
    setHit(undefined);
    setPending(job);
    setFailed(undefined);
    setNotice('');
  }, []);
  useImperativeHandle(navigation, () => ({
    jumpToMessage(id) {
      if (editing != null) return false;
      request({ kind: 'jump', query: { id } });
      return true;
    },
  }), [request, editing]);

  // 只有最后一次意图可以提交。换查询、回最新或卸载时废弃在途读取，迟到的结果不能覆盖新页。
  useLayoutEffect(() => {
    if (!pending) return;
    if (editing != null) { setPending(undefined); return; }
    const loaded = loadedJump(pages, pending);
    if (loaded != null) {
      setBrowsing(true);
      setDestination({ floor: loaded });
      setPending(undefined);
      return;
    }
    let cancelled = false;
    const { kind, query, target } = pending;
    function obsolete() {
      if (cancelled) return true;
      // 拖到另一端以后，先前边界的预取不能再淘汰当前可见的页面。
      if (kind === 'jump' || wantedEdge.current === kind) return false;
      setPending(undefined);
      return true;
    }
    void readMessageWindow({ ...query, expected: version }).then(page => {
      if (obsolete()) return;
      if (kind === 'jump' && !page.rows.length) {
        setNotice(query.id != null ? '当前对话中找不到这一楼，可在收藏中阅读全文。' : '找不到匹配的正文或楼层。');
      } else {
        const next = joinPage(pages, page, kind);
        if (kind === 'jump') {
          if (query.query) {
            found.current = page.match ?? undefined;
            const floor = page.match ?? page.start;
            const row = page.rows[floor - page.start];
            if (row) setHit({ floor: floor + 1, term: query.query, content: row.content });
          }
          setBrowsing(true);
          setDestination({ floor: target ?? page.match ?? page.start });
        }
        setPages(next);
      }
      setPending(undefined);
    }).catch(error => {
      if (obsolete()) return;
      setNotice('读取对话失败。' + (error instanceof Error ? error.message : String(error)));
      setFailed(pending);
      setPending(undefined);
    });
    return () => { cancelled = true; };
  }, [pending, pages, version, editing]);

  // 快速拖动滚动条时只预测最后抵达的边界。覆盖预算之外的旧页会在新页到达时释放。
  useEffect(() => {
    if (editing != null || pending || failed || destination) return;
    const next = adjacentPage(pages, first, last, minimum);
    if (!next) return;
    const timer = setTimeout(() => setPending(old => old ?? next), 75);
    return () => clearTimeout(timer);
  }, [pages, first, last, minimum, pending, failed, destination, editing]);

  useLayoutEffect(() => {
    // 旧页不再参与测量，防止反复翻阅让虚拟列表的高度记录持续积累。
    const visibleKeys = new Set(rows.map(row => row.id));
    for (const key of list.itemSizeCache.keys()) {
      if (typeof key === 'number' && !visibleKeys.has(key)) list.itemSizeCache.delete(key);
    }
  }, [list, rows]);
  useLayoutEffect(() => {
    if (!destination) return;
    const { floor } = destination;
    if (floor === null) list.scrollToEnd({ behavior: 'instant' });
    else list.scrollToIndex(floor - start, { align: 'start', behavior: 'instant' });
    setHighlight(floor);
    setDestination(undefined);
  }, [destination, start, list]);
  useLayoutEffect(() => {
    if (highlight === null) return;
    list.shouldAdjustScrollPositionOnItemSizeChange = adjustAfterJump;
    const timer = setTimeout(() => setHighlight(null), 2000);
    return () => {
      clearTimeout(timer);
      list.shouldAdjustScrollPositionOnItemSizeChange = undefined;
    };
  }, [list, highlight]);

  function older() {
    const floor = minimum - 1;
    if (floor < tail.start) {
      request({ kind: 'jump', query: { end: minimum }, target: floor });
    } else {
      request();
      setBrowsing(true);
      setDestination({ floor });
    }
  }
  function latest() {
    request();
    setBrowsing(false);
    setPages([tail]);
    setTerm('');
    found.current = undefined;
    setDestination({ floor: null });
  }
  function search(backward: boolean) {
    const job = findPage(term, total, found.current, backward);
    request(job);
    if (!job) setNotice('请输入 1 到 ' + total + ' 之间的楼层号。');
  }

  const number = /^#?\d+$/.test(term.trim());
  return (
    <div className="h-full mx-auto max-w-4xl flex flex-col min-h-0 w-full">
      <fieldset disabled={editing != null} aria-label="对话历史" className="min-w-0 shrink-0 px-3 max-sm:px-1.5 py-1.5 flex flex-wrap items-center gap-1.5 text-xs font-mono border-b border-x border-edge bg-panel/80">
        {minimum > 0 ? (
          <button type="button" className={button + ' text-god'} title="按需读取更早的楼层，不改变模型上下文" onClick={older}>查看历史<span className="max-sm:hidden"> · {minimum} 楼</span></button>
        ) : (
          <div className="flex items-center gap-1.5">
            <button type="button" className={button} disabled={!currentPage.start} aria-label="上一页"
              onClick={() => request({ kind: 'jump', query: { end: currentPage.start } })}>‹</button>
            <span className="shrink-0 tabular-nums text-dim" title="首个可见楼层 / 总楼层，滚动时自动翻页">{first + 1} / {total} 楼</span>
            <button type="button" className={button} disabled={nextStart >= total} aria-label="下一页"
              onClick={() => request({ kind: 'jump', query: { start: nextStart } })}>›</button>
          </div>
        )}
        <button type="button" className={button} title="将本次对话的全部楼层载入内存" onClick={() => onExpand(rows[first - start]?.id)}>载入全部</button>
        <div className="ml-auto flex min-w-0 gap-1.5 items-center max-sm:w-full">
          <input type="search" aria-label="搜索正文或跳到楼层" placeholder="搜索正文或楼层号" value={term}
            onChange={e => {
              setTerm(e.target.value);
              setHit(undefined);
              found.current = undefined;
              if (pending?.kind === 'jump' || failed?.kind === 'jump') request();
              if (!failed) setNotice('');
            }}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && term.trim()) {
                e.preventDefault();
                search(!e.shiftKey);
              }
            }}
            className="min-w-0 w-44 max-sm:flex-1 text-xs bg-void/80 border border-edge rounded px-2 py-1 text-slate-200 focus:border-god/60 outline-none" />
          {term.trim() && <button type="button" className={button} title="查找上一处或跳转到指定楼层" onClick={() => search(true)}>{number ? '跳转' : '上一处'}</button>}
          {term.trim() && !number && <button type="button" className={button} title="查找下一处" onClick={() => search(false)}>下一处</button>}
          <button type="button" className={button} onClick={latest} title="回到最新消息并恢复显示范围">最新 ↓</button>
        </div>
      </fieldset>
      {pending?.kind === 'jump' && <div role="status" className="text-xs text-dim py-1 px-3">正在定位楼层…</div>}
      {notice && <div role="status" className="text-xs py-1 px-3 text-amber-300 bg-panel break-words">
        {notice}
        {failed && <button type="button" className={button + ' ml-2'} onClick={() => request(failed)}>重试</button>}
      </div>}
      <TimelineHit hit={hit} viewport={viewport} />
      <div id="chat" ref={viewport} className="flex-1 min-h-0 overflow-y-auto px-6 max-lg:px-3 border-x border-edge"
        style={{ overflowAnchor: 'none', scrollBehavior: 'auto' }}>
        <div className="relative w-full" ref={list.containerRef}>
          {items.map(item => {
            const row = rows[item.index];
            const floor = start + item.index;
            return (
              <div key={item.key} ref={list.measureElement} data-index={item.index}
                data-floor={row ? floor + 1 : undefined}
                className={'absolute left-0 w-full flow-root min-h-px' +
                  (row && floor === highlight ? ' rounded-lg ring-2 ring-god/70 ring-offset-4 ring-offset-void' : '')}>
                {row ? renderRow(row, floor === total - 1) : <div className="space-y-4">{children}</div>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
