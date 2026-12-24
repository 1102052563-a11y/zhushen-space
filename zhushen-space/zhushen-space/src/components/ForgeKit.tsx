import type { ReactNode } from 'react';
import { navigationGlyphs } from './navigationGlyphs';
import type { PanelId } from '../systems/panelNavigation';
import GameGlyph from './GameGlyph';
import './ForgeKit.css';

// 与导航图标使用相同线宽。装备位使用不同剪影，缩到手机三列时仍能辨认。
const slots: Record<string, string> = {
  'armor:head': 'M4 12a8 9 0 0 1 16 0v6l-5 3v-7l4-3H5l4 3v7l-5-3ZM12 3v6',
  'armor:shoulder': 'M3 14Q6 3 13 4q6 1 8 8l-5 6H5ZM5 18l-1 3h12v-3M8 10l6-3',
  'armor:inner': 'M5 4l4-1q3 8 6 0l4 1-1 4 2 3-3 3 1 7H6l1-7-3-3 2-3ZM8 16h8',
  'armor:lower': 'M6 3h12l2 18h-6l-2-11-2 11H4ZM6 7h12',
  'armor:feet': 'M5 4h10v6q0 3 4 4l2 2v4H3V8ZM4 8h11M3 17h18M13 11l-3 2',
  'armor:arms': 'M5 5l7-2 7 2-2 13-5 3-5-3ZM7 14l5 3 5-3M6 8l6 2 6-2',
  'armor:hands': 'M6 18l-3-8 2-1 3 3V5q1.5-3 3 0V3q1.5-2 3 0v2q1.5-3 3 0v2q2-2 3 0l-2 11H6ZM6 18v3h12v-3M11 5v4m3-4v4m3-2v3',
  'armor:belt': 'M2 8h7v8H2ZM15 8h7v8h-7ZM9 6h6v12H9ZM15 12h-3',
  'armor:upper': navigationGlyphs.outfitWorkshop!,
  accessory: 'M8 6l2-3h4l2 3-4 4ZM7 8a7 7 0 1 0 10 0',
  treasure: 'M2 8l5-5h10l5 5-10 13ZM2 8h20M10 3 8 8l4 13 4-13-2-5',
  vehicle: 'M2 13h20l-5 6H7ZM11 13V3l8 8h-8M8 6l-4 5h4ZM7 22h10',
  weapon: navigationGlyphs.equip!,
};

export function ForgeIcon({ id, slot, size = 21 }: { id?: PanelId; slot?: string; size?: number }) {
  const d = slot ? slots[slot] ?? slots[slot.split(':')[0]] : id && navigationGlyphs[id];
  return <svg className="forge-icon" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
    <path d={d ?? slots.treasure} />
  </svg>;
}

export function ForgeEmpty({ id, heading, children, compact }: { id: PanelId; heading: ReactNode; children?: ReactNode; compact?: boolean }) {
  return <div className={'forge-empty' + (compact ? ' forge-compact' : '')}>
    <span className="forge-emblem"><ForgeIcon id={id} size={compact ? 19 : 26} /></span>
    <strong>{heading}</strong>
    {children && <div>{children}</div>}
  </div>;
}

export function ForgeSearch({ value, onChange, label }: { value: string; onChange: (s: string) => void; label: string }) {
  return <label className="forge-search">
    <GameGlyph name="search" size={16} />
    <input type="search" aria-label={label} placeholder={label} value={value} onChange={e => onChange(e.target.value)} />
  </label>;
}
