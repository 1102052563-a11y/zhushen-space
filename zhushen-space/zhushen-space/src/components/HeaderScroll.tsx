import { useLayoutEffect, useRef, type ReactNode } from 'react';

const PIXELS_PER_SECOND = 24;
const END_PAUSE = 1500;
const MANUAL_PAUSE = 3000;

/** 沿用原生滚动条，手动拖动、触摸惯性和自动播放共用同一个阅读位置。 */
export function HeaderScroll({ className, children }: {
  className: 'hdr-weather' | 'hdr-clocks';
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const events = new AbortController();
    const options = { signal: events.signal, passive: true };
    let timer = 0, frame = 0;
    let hovering = false, touching = false;
    let written = el.scrollLeft;

    function stop() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    }
    function schedule(delay = END_PAUSE) {
      stop();
      if (document.hidden || reduced.matches || hovering || touching || el.scrollWidth <= el.clientWidth) return;
      timer = window.setTimeout(play, delay);
    }
    function play() {
      const end = el.scrollWidth - el.clientWidth;
      if (end <= 0) return;
      const from = el.scrollLeft;
      if (from > 0 && from >= end - 1) {
        el.scrollLeft = written = 0;
        schedule();
        return;
      }
      const start = performance.now();
      function advance(now: number) {
        const next = from + Math.max(0, now - start) * PIXELS_PER_SECOND / 1000;
        el.scrollLeft = Math.min(next, end);
        // 保存浏览器按设备像素取整后的位置，避免把自己的 scroll 事件当成手势。
        written = el.scrollLeft;
        if (next < end) frame = requestAnimationFrame(advance);
        else schedule();
      }
      frame = requestAnimationFrame(advance);
    }
    function restart() { schedule(); }
    function release() { touching = false; schedule(MANUAL_PAUSE); }
    el.addEventListener('pointerenter', e => {
      if (e.pointerType === 'mouse') { hovering = true; stop(); }
    }, options);
    el.addEventListener('pointerleave', e => {
      if (e.pointerType === 'mouse') { hovering = false; schedule(); }
    }, options);
    el.addEventListener('touchstart', () => { touching = true; stop(); }, options);
    el.addEventListener('touchend', release, options);
    el.addEventListener('touchcancel', release, options);
    el.addEventListener('scroll', () => {
      if (el.scrollLeft !== written) schedule(MANUAL_PAUSE);
    }, options);
    reduced.addEventListener('change', restart, options);
    document.addEventListener('visibilitychange', restart, options);
    const resize = new ResizeObserver(restart);
    resize.observe(el);
    return () => { stop(); resize.disconnect(); events.abort(); };
  }, []);
  return <span className={'hdr-sub hdr-scroll ' + className} ref={ref}>{children}</span>;
}
