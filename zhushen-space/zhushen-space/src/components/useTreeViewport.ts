import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TreeDef } from '../store/skillTreeStore';
import { treeBounds } from '../systems/skillTree';

// 编辑器使用实际像素作为 100%，大树也能直接读出名称。全图只缩放视图，不改变节点坐标。
export function useTreeViewport(tree?: TreeDef, selected?: string) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const anchor = useRef<{ x: number; y: number; left: number; top: number }>();
  const prev = useRef<{ tree: string; selected?: string; zoom: number }>();

  const zoomAt = useCallback((value: number, event?: WheelEvent) => {
    const el = scrollRef.current;
    const svg = el?.querySelector('svg');
    if (!el || !svg || value === zoom) return;
    const box = el.getBoundingClientRect();
    const image = svg.getBoundingClientRect();
    const left = event ? event.clientX - box.left : el.clientWidth / 2;
    const top = event ? event.clientY - box.top : el.clientHeight / 2;
    anchor.current = {
      x: (box.left + left - image.left) / zoom, y: (box.top + top - image.top) / zoom, left, top,
    };
    setZoom(value);
  }, [zoom]);

  function fit() {
    const el = scrollRef.current;
    if (!el || !tree) return;
    const { w, h } = treeBounds(tree);
    zoomAt(Math.min(1, (el.clientWidth - 2) / w, (el.clientHeight - 2) / h));
  }

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const next = zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12);
      zoomAt(Math.min(3, Math.max(Math.min(zoom, .1), +next.toFixed(3))), event);
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [tree?.id, zoom, zoomAt]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const before = prev.current;
    if (!el || !tree) { prev.current = undefined; return; }
    prev.current = { tree: tree.id, selected, zoom };
    const location = anchor.current;
    anchor.current = undefined;
    if (location && before?.zoom !== zoom) {
      el.scrollLeft = location.x * zoom - location.left;
      el.scrollTop = location.y * zoom - location.top;
    } else if (before?.tree !== tree.id || (selected && before.selected !== selected)) {
      const focus = tree.nodes.find(n => n.id === selected) ?? tree.nodes.find(n => !n.prereqs?.length) ?? tree.nodes[0];
      const { w, h } = treeBounds(tree);
      el.scrollLeft = (focus?.x ?? w / 2) * zoom - el.clientWidth / 2;
      el.scrollTop = (focus?.y ?? h / 2) * zoom - el.clientHeight / 2;
    }
  }, [tree, selected, zoom]);

  return { scrollRef, zoom, zoomAt, fit };
}
