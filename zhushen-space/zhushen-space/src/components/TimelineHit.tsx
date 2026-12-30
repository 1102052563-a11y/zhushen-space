import { revealSearchHit } from './readingFeedback';
import { useEffect, type RefObject } from 'react';
import { hitExcerpt } from '../systems/storyExcerpt';

export type TextHit = { floor: number; term: string; content: string };

/** 跨越强调、对白等行内标签时仍能定位。Range 不改正文 DOM，不影响复制、朗读与楼层编辑。 */
function findText(container: Element, term: string) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; at: number }[] = [];
  let content = '';
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.parentElement?.closest('script,style,button,[hidden],[aria-hidden="true"]')) continue;
    nodes.push({ node, at: content.length });
    content += node.data;
  }
  const start = content.toLowerCase().indexOf(term.toLowerCase());
  if (start < 0) return;
  const end = start + term.length;
  const head = nodes.find(r => r.at + r.node.length > start);
  const tail = nodes.find(r => r.at + r.node.length >= end);
  if (!head || !tail) return;
  const range = document.createRange();
  range.setStart(head.node, start - head.at);
  range.setEnd(tail.node, end - tail.at);
  return range;
}

export function TimelineHit({ hit, viewport }: { hit?: TextHit; viewport: RefObject<HTMLDivElement> }) {
  useEffect(() => {
    const el = viewport.current;
    if (!hit || !el) return;
    revealSearchHit();
    const key = 'story-search';
    let frame = 0, attempts = 0, stable = 0;
    let range: Range | undefined;
    const move = () => {
      // 先由虚拟列表加载楼层，等高度稳定后再把该行移入视野。
      if (!range?.startContainer.isConnected) {
        const body = el.querySelector('[data-floor="' + hit.floor + '"] .mes_text');
        if (body) range = findText(body, hit.term);
        if (range && typeof Highlight !== 'undefined' && globalThis.CSS?.highlights) {
          CSS.highlights.set(key, new Highlight(range));
        }
      }
      const rect = range?.getBoundingClientRect();
      if (rect?.height) {
        const delta = rect.top - el.getBoundingClientRect().top - el.clientHeight * 0.35;
        if (Math.abs(delta) > 2) { el.scrollTop += delta; stable = 0; }
        else stable++;
      }
      if (++attempts < 36 && stable < 4) frame = requestAnimationFrame(move);
    };
    const cancel = () => cancelAnimationFrame(frame);
    frame = requestAnimationFrame(move);
    el.addEventListener('wheel', cancel);
    el.addEventListener('pointerdown', cancel);
    return () => {
      cancel();
      el.removeEventListener('wheel', cancel);
      el.removeEventListener('pointerdown', cancel);
      globalThis.CSS?.highlights?.delete(key);
    };
  }, [hit, viewport]);
  if (!hit) return null;
  const excerpt = hitExcerpt(hit.content, hit.term);
  return (
    <div role="status" data-search-hit="" className="shrink-0 max-h-20 overflow-y-auto text-xs px-3 py-2 border-b border-edge bg-panel text-slate-200 leading-relaxed break-words">
      <span className="text-god mr-2">{hit.floor} 楼</span>
      {excerpt ? <>{excerpt.prefix}<mark className="bg-amber-200 text-slate-950 rounded-sm px-0.5">{excerpt.match}</mark>{excerpt.suffix}</>
        : '关键词位于折叠内容或原始格式中。'}
    </div>
  );
}
