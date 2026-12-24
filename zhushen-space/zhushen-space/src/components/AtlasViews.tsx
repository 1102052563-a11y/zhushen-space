import type { ReactNode } from 'react';
import { navigationGlyphs } from './navigationGlyphs';
import GameGlyph from './GameGlyph';

type SymbolId = keyof typeof navigationGlyphs;

export function AtlasSigil({ id }: { id: SymbolId }) {
  return <span className="atlas-sigil" aria-hidden="true">
    <svg viewBox="0 0 88 72" fill="none" stroke="currentColor">
      <path opacity=".3" d="M0 36h18l26-26 26 26h18M0 36h18l26 26 26-26h18M17 34l2 2-2 2-2-2zM71 34l2 2-2 2-2-2z" />
      <circle cx="44" cy="36" r="26" opacity=".44"/>
      <path d="M23 16q18-19 42 0M23 56q18 19 42 0" opacity=".65" strokeDasharray="2 3" />
      <path transform="translate(28 20) scale(1.333)" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.35" d={navigationGlyphs[id]} />
    </svg>
  </span>;
}

export function AtlasEmpty({ id, title, children, action }: {
  id: SymbolId; title: string; children?: ReactNode; action?: ReactNode;
}) {
  return <div className="atlas-empty">
    <AtlasSigil id={id} />
    <h3>{title}</h3>
    {children && <div className="atlas-note">{children}</div>}
    {action}
  </div>;
}

export function ContactSearch({ query, onChange, onScene, count }: {
  query: string; onChange: (v: string) => void; onScene: number; count: number;
}) {
  return <div className="atlas-filter">
    <label>
      <GameGlyph name="search" />
      <input type="search" aria-label="搜索姓名、身份或编号" placeholder="姓名、身份或编号" value={query} onChange={e => onChange(e.target.value)} />
    </label>
    <span>在场 {onScene} / {count}</span>
  </div>;
}
