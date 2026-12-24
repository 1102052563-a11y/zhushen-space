import { RankMetal } from './RankEffects';
import type { Field } from './ranks';
import { useId, type CSSProperties, type ReactNode } from 'react';
import type { Look } from './types';
import { Aura } from './Aura';
import { Arcane } from './Arcane';
import { Rogue } from './Rogue';
import { Vanguard } from './Vanguard';
import { Warrior } from './Warrior';

type Part = {
  label: string;
  tone: string;
  worn: boolean;
  locked: boolean;
  grade:number;
};
interface LiveFigure {
  peak:number;
  count?:number;
  field:Field;
  part(key: string): Part;
  hover(key?: string): void;
  open(key: string): void;
  active?: string;
}
const mirror = (piece: ReactNode) => <>{piece}<g transform="translate(308 0) scale(-1 1)">{piece}</g></>;
const art = {
  warrior: Warrior, paladin: Vanguard, berserker: Vanguard, lancer: Vanguard,
  mage: Arcane, spellblade: Arcane, oracle: Arcane, summoner: Arcane,
  assassin: Rogue, gunner: Rogue, ranger: Rogue, ronin: Rogue,
};

// 图鉴复用实装轮廓，缩略图仅使用造型本色，不复制装备或绑定槽位事件。
export function FigureArt({ look, live, portrait }: { look: Look; live?: LiveFigure; portrait?: boolean }) {
  const id = useId().replace(/:/g, '');
  const Outfit = art[look.id];
  function plate(key: string, piece: ReactNode) {
    if (!live) {
      const accent = /head|belt|shoulder|off1/.test(key) ? 'var(--eq-flare)' : 'var(--eq-aura)';
      return <g className="eq-mini-part" style={{ color: accent }}>{piece}</g>;
    }
    const { label, tone, worn, locked, grade } = live.part(key);
    const alloy = id+'-'+key.replace(':','-');
    return <g className="eq-plate" style={{'--eq-tone': tone, '--eq-alloy':'url(#'+alloy+')'} as CSSProperties}
      data-part={key} data-grade={grade} data-worn={worn} data-lit={live.active === key} data-locked={locked}
      onPointerEnter={() => live.hover(key)} onPointerLeave={() => live.hover(undefined)}
      onClick={() => { if (!locked) live.open(key); }}>
      <title>{label}</title>
      <RankMetal id={alloy} grade={grade} field={live.field}/>
      {piece}
    </g>;
  }
  return <svg viewBox={portrait ? '70 -2 168 161' : '0 0 308 464'} className={portrait ? 'eq-style-portrait' : live ? 'eq-sentinel' : 'eq-miniature'} aria-hidden="true">
    <defs>
      <linearGradient id={id+'-shine'} x1="0" x2=".85" y1="0" y2=".5">
        <stop stopColor="#fff" stopOpacity=".48" />
        <stop offset=".55" stopColor="#fff" stopOpacity=".12" />
        <stop offset=".58" stopColor="#fff" stopOpacity=".02" />
        <stop offset="1" stopColor="#fff" stopOpacity=".29" />
      </linearGradient>
    </defs>
    {live ? <Aura id={id} look={look} grade={live.peak} count={live.count ?? 1} field={live.field}/> : !portrait && <g stroke="var(--eq-aura)" fill="none" opacity=".42">
      <circle cx="154" cy="163" r="137" strokeWidth="2" />
      <circle cx="154" cy="163" r="145" strokeWidth="6" strokeDasharray="2 10" />
      <ellipse cx="154" cy="435" rx="136" ry="16" strokeWidth="4"/>
    </g>}
    <g className="eq-form" style={{ '--eq-shine': 'url(#'+id+'-shine)' } as CSSProperties}>
      <Outfit look={look.id} variant={look.variant} plate={plate} pair={mirror} />
    </g>
  </svg>;
}
