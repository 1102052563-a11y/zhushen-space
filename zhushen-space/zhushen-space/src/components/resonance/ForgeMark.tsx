import { type CSSProperties, memo } from 'react';
import { useSettings } from '../../store/settingsStore';
import { forgeLevel, forgeTone, identify, type ForgeItem } from './catalog';
import './ForgeMark.css';

function MarkSide({glyph,level}:{glyph:string;level:number}){
  return <svg viewBox="0 0 24 30" aria-hidden="true" fill="currentColor">
    <g transform={'translate(12 14) scale('+(.47+.021*(level-4))+')'}>
      <path d={glyph} fill="none" stroke="var(--rs-soft)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/>
    </g>
    {level>=7&&<path d="M2 19 13 24 23 23 14 26Z"/>}
    {level>=10&&<path d="M1 10 8 3 16 1 8 5Z"/>}
    {level>=13&&<path d="M2 24 12 27 21 26 13 29Z M2 5 4 6 2 8 0 6Z"/>}
    {level===16&&<path d="M14 4 21 0 19 5Z M23 19 24 23 19 23Z"/>}
  </svg>;
}

export const ForgeMark=memo(function ForgeMark({item,compact=false}:{item:ForgeItem;compact?:boolean}){
  const fx=useSettings(s=>s.holoCardFx);
  const n=forgeLevel(item.enhanceLevel);
  if(!n)return null;
  const m=identify(item);
  const wing=fx&&n>=4&&<MarkSide glyph={m?.glyph??'M0-11 9 0 0 11-9 0Z'} level={n}/>;
  return <span className="rs-mark" data-compact={compact} data-lit={fx} data-max={n===16}
    style={{'--rs-color':forgeTone(m,n)} as CSSProperties}
    title={'强化 +'+n+(m?' · '+m.title:'')} aria-label={'强化 +'+n}>
    {wing}<b>+{n}{fx&&n<=3&&<i>{'◆'.repeat(n)}</i>}</b>{wing}
  </span>;
});
