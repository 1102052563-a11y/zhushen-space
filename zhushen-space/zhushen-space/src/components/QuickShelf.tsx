import { useEffect, useRef, useState, type ReactNode } from 'react';
import GameGlyph from './GameGlyph';

/** 仅在用户主动展开时覆盖正文。按钮、内容和浮窗的焦点在同一组内。 */
export default function QuickShelf({ icon, name, count, children }: {
  icon: 'shield' | 'user' | 'bag'; name: string; count: number; children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      setOpen(false);
      root.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return <div className="quick-shelf" ref={root}>
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <GameGlyph name={icon} size={15} />{name}<b>{count}</b><GameGlyph name="down" size={13} />
    </button>
    {open && <div className="shelf-popover" onClick={event => {
      if ((event.target as Element).closest('[data-open-detail]')) setOpen(false);
    }}>{children}</div>}
  </div>;
}
