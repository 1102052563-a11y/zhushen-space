import type { ReactNode } from 'react';
import type { PanelId } from '../systems/panelNavigation';
import { navigationGlyphs } from './navigationGlyphs';

const extra: Partial<Record<PanelId, string>> = {
  enhance: 'm7 4 3-2 9 9-3 3Zm5 6L3 19l2 2 9-9M14 20h7',
  skillUp: 'm5 12 7-7 7 7m-14 7 7-7 7 7',
  joy: 'M12 21 4 13Q-2 6 6 3q4-1 6 3 2-4 6-3 8 3 2 10Z',
  revar: 'M4 13a8 8 0 0 1 14-6l2 2M20 4v5h-5M20 11A8 8 0 0 1 6 17l-2-2M4 20v-5h5',
  history: 'M4 11a8 8 0 1 1 2 6M2 6v5h5M12 7v5l3 2',
};

export function PanelMark({ id, compact }: { id: PanelId; compact?: boolean }) {
  return <span className={compact ? 'pc-icon' : 'pc-mark'} aria-hidden="true">
    <svg viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" width="20" height="20">
      <path d={navigationGlyphs[id] ?? extra[id] ?? 'M12 2 22 12 12 22 2 12ZM12 8 16 12 12 16 8 12Z'} />
    </svg>
  </span>;
}

export function SheetHeading({ id, name, subtitle, children, onClose }: {
  id: PanelId; name: string; subtitle?: ReactNode; children?: ReactNode; onClose: () => void;
}) {
  return <header data-sheet-head="" className="pc-heading">
    <PanelMark id={id} />
    <div className="pc-title"><h2>{name}</h2>{subtitle && <p>{subtitle}</p>}</div>
    {children}
    <button type="button" data-sheet-close="" title="关闭" onClick={onClose}>✕</button>
  </header>;
}

export function SheetEmpty({ id, name, children }: { id: PanelId; name: string; children?: ReactNode }) {
  return <div className="pc-empty">
    <PanelMark id={id} />
    <strong>{name}</strong>
    {children && <div>{children}</div>}
  </div>;
}
