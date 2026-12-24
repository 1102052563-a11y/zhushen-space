import { useLayoutEffect, type RefObject } from 'react';

/** 同一组楼层不变时，虚拟列表处理行高变化，但输入框或窗口缩短也会挤走最后一行。
 * 只跟随已在底部的阅读位置。搜索、编辑和翻页由时间线自己定位。 */
export function useTimelineViewport(viewport: RefObject<HTMLDivElement>, enabled: boolean) {
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!enabled || !el || typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth, height = el.clientHeight;
    const atEnd = () => el.scrollHeight - el.clientHeight - el.scrollTop <= 4;
    let pinned = atEnd();
    let frame = 0;
    const onScroll = () => {
      if (!frame && el.clientWidth === width && el.clientHeight === height) pinned = atEnd();
    };
    const observer = new ResizeObserver(() => {
      if (width === el.clientWidth && height === el.clientHeight) return;
      width = el.clientWidth;
      height = el.clientHeight;
      if (!pinned || !height) return;
      cancelAnimationFrame(frame);
      // 等同一轮的行高测量结束，避免在 ResizeObserver 回调内触发布局循环。
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (pinned) el.scrollTop = el.scrollHeight;
      });
    });
    observer.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener('scroll', onScroll);
    };
  }, [viewport, enabled]);
}
