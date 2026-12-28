import { lazy, Suspense, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ForgeItem } from './catalog';

const Atlas = lazy(() => import('./Atlas'));
export type AtlasOrigin = {kind?: 'gear' | 'tier' | 'bio'; item?: ForgeItem; level?: number};

export function AtlasButton(props: AtlasOrigin) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="rs-atlas-trigger shrink-0 rounded border border-edge px-2 py-1 text-xs text-god hover:bg-white/5"
      aria-haspopup="dialog" onClick={e => { e.stopPropagation(); setOpen(true); }}>
      特效图鉴
    </button>
    {open && createPortal(<Suspense fallback={null}>
      <Atlas {...props} close={() => setOpen(false)}/>
    </Suspense>, document.body)}
  </>;
}
