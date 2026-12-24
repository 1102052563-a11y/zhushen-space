import { memo, useRef, useState } from 'react';

const pageSize = 16_384;

// 相邻页共用同一个边界，避免拆开表情的代理对及 CRLF。
function boundary(text: string, page: number) {
  const i = page * pageSize;
  const code = text.charCodeAt(i);
  const prev = text.charCodeAt(i - 1);
  const pair = code >= 0xdc00 && code <= 0xdfff && prev >= 0xd800 && prev <= 0xdbff;
  return pair || (code === 10 && prev === 13) ? i - 1 : i;
}

export function previewPage(text: string, page: number) {
  return text.slice(boundary(text, page), boundary(text, page + 1));
}

/** 长文本默认只布局一页，展开全文或调试台复制时仍可获取完整内容。 */
export const PreviewText = memo(function PreviewText({ text }: { text: string }) {
  const [page, setPage] = useState(0);
  const toolbar = useRef<HTMLDivElement>(null);
  const pages = Math.ceil(text.length / pageSize);
  const current = Math.min(page, pages - 1);
  const full = current < 0 || pages <= 1;
  function show(index: number) {
    setPage(index);
    toolbar.current?.parentElement?.scrollTo(0, 0);
  }

  return <>
    {pages > 1 && <div ref={toolbar} className="sticky top-0 z-10 flex flex-wrap gap-2 items-center bg-void text-[11px] text-god font-mono [&>button]:py-1.5">
      {!full && <>
        <button type="button" className="disabled:opacity-40" disabled={current === 0} onClick={() => show(current - 1)}>上一页</button>
        <span className="text-dim" aria-live="polite">{current + 1} / {pages}</span>
        <button type="button" className="disabled:opacity-40" disabled={current + 1 === pages} onClick={() => show(current + 1)}>下一页</button>
      </>}
      <button type="button" onClick={() => show(full ? 0 : -1)}>{full ? '分页查看' : '显示全文'}</button>
    </div>}
    <pre className="text-[11px] font-mono text-slate-300 whitespace-pre-wrap break-all">{full ? text : previewPage(text, current)}</pre>
  </>;
});
