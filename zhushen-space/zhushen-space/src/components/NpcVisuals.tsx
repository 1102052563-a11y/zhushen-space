import { useState } from 'react';
import type { NpcRecord } from '../store/npcStore';
import './NpcVisuals.css';

const icons = {
  npc: 'M4 4h16v16H4zM2 8h4m-4 8h4m9-6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm-7 7c0-4 9-4 9 0',
  pet: 'M5 16c0-2 4-7 7-7s7 5 7 7c0 6-5 3-7 3s-7 3-7-3ZM12 2l2 3-2 2-2-2zM3 7l3 1 1 3-3-1zm18 0-3 1-1 3 3-1z',
  graph: 'M12 3l3 3-3 3-3-3zM5 14l3 3-3 3-3-3zm14 0 3 3-3 3-3-3zM10 8l-4 6m8-6 4 6M8 17h8',
  heart: 'M12 20 4 12C-1 5 8 1 12 7c4-6 13-2 8 5z',
  store: 'M3 4h18v4H3zm2 4v12h14V8m-9 4h4',
  star: 'M12 2l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z',
  restore: 'M4 12a8 8 0 1 1 3 6M3 7v6h6m3 2V8m-3 3 3-3 3 3',
  edit: 'M4 16 17 3l4 4L8 20l-5 1zm10-10 4 4',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  eye: 'M2 12C7 3 17 3 22 12 17 21 7 21 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  grow: 'M12 21v-7C4 14 3 10 3 6c6 0 9 3 9 8 0-6 2-10 9-10 0 5-3 9-9 10',
  locked: 'M5 10h14v11H5zm3 0V7a4 4 0 1 1 8 0v3m-4 4v3',
  quote: 'M4 16v-4c0-5 4-6 6-6M4 13h6v5H4zm10 3v-4c0-5 4-6 6-6m-6 7h6v5h-6z',
};
export function NpcGlyph({ name, size = 17 }: { name: keyof typeof icons; size?: number }) {
  return <svg width={size} height={size} stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round"
    fill="none" aria-hidden="true" viewBox="0 0 24 24"><path d={icons[name]}/></svg>;
}

export function NpcFace({ npc }: { npc: NpcRecord }) {
  const [broken, setBroken] = useState('');
  return <span className="nr-face" aria-hidden="true">
    {npc.avatar && broken !== npc.avatar
      ? <img loading="lazy" src={npc.avatar} alt="" onError={() => setBroken(npc.avatar!)} />
      : <span>{Array.from((npc.name || npc.id).trim())[0]}</span>}
  </span>;
}

export function NpcFavor({ value }: { value: number }) {
  const points = Number.isFinite(value) ? value : 0;
  return <span className="nr-favor" data-negative={points < 0}>
    <NpcGlyph name="heart" size={14} />好感 <b>{points > 0 ? '+' : ''}{points}</b>
    <span className="nr-track" aria-hidden="true">
      <i style={{ width: Math.min(100, Math.abs(points)) / 2 + '%' }} />
    </span>
  </span>;
}
