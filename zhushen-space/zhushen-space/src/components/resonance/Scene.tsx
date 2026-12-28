import { useEffect, useRef, type CSSProperties } from 'react';
import { TIERS } from '../../systems/derivedStats';
import { BIO_TIER_NAMES } from '../../systems/bioStrength';
import { relicProps } from '../itemEffects/relicProps';
import { RelicArt } from '../itemEffects/RelicArt';
import { ranks } from '../equipmentLooks/ranks';
import type { SceneProps } from './Resonance';
import { forgeLevel, forgeTone, identify, type Motif } from './catalog';
import { tierColor, bioColor, tierEffect, bioEffect } from './palette';
import { painter } from './engine.js';
import './Scene.css';

function useScene(kind:SceneProps['kind'],level:number,motif:Motif|undefined,color:string,paused:boolean){
  const ref=useRef<HTMLCanvasElement>(null);
  const clock=useRef(0);
  const frame=useRef<ReturnType<typeof painter>>();
  useEffect(()=>{
    const canvas=ref.current;
    const ctx=canvas?.getContext('2d',{alpha:false});
    if(!ctx||level<0)return;
    frame.current=painter(ctx,kind,level,motif,color);
    clock.current=0;
    frame.current(1.1);
    return ()=>{frame.current=undefined};
  },[kind,level,motif,color]);
  useEffect(()=>{
    const canvas=ref.current;
    if(paused||!canvas||!frame.current)return;
    const pref=matchMedia('(prefers-reduced-motion: reduce)');
    let visible=false, last=0, id=0;
    const animate=(now:number)=>{
      if(!last||now-last>=32){
        clock.current+=last?Math.min(.08,(now-last)/1000):0;
        last=now;
        frame.current?.(clock.current);
      }
      id=requestAnimationFrame(animate);
    };
    const sync=()=>{
      cancelAnimationFrame(id);last=0;
      if(!pref.matches&&!document.hidden&&visible)id=requestAnimationFrame(animate);
    };
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()});
    observer.observe(canvas);
    document.addEventListener('visibilitychange',sync);
    pref.addEventListener('change',sync);
    return ()=>{
      observer.disconnect();cancelAnimationFrame(id);
      document.removeEventListener('visibilitychange',sync);
      pref.removeEventListener('change',sync);
    };
  },[paused,level,kind,motif]);
  return ref;
}

export default function Scene(props:SceneProps){
  const {kind,paused=false,item}=props;
  const motif=item&&identify(item);
  const n=props.kind==='gear'?forgeLevel(props.level??props.item.enhanceLevel):props.level;
  const color=kind==='gear'?forgeTone(motif,n):kind==='tier'?tierColor[n]:bioColor[n];
  const label=kind==='gear'?'+'+n:kind==='tier'?TIERS[n-1]:'T'+n+' · '+BIO_TIER_NAMES[n];
  const title=kind==='gear'?(n?motif?.title??'淬炼辉光':'未强化'):kind==='tier'?tierEffect[n]:bioEffect[n];
  const ref=useScene(kind,color?n:-1,motif,color,paused);
  if(!color||!label)return null;
  const relic=item&&relicProps(item);
  const grade=ranks[relic?.grade??0];
  return <div className="rs-stage" data-kind={kind} data-preview={!!props.preview} data-paused={paused}
    role="img" aria-label={[item?.name,label,title].filter(Boolean).join(' · ')}
    style={{'--rs-color':color,'--relic-color':grade.tone,'--relic-edge':grade.edge} as CSSProperties}>
    <div className="rs-visual">
      <canvas ref={ref} aria-hidden="true" width={720} height={752}/>
      {relic&&<div className="rs-focus" style={{width:(43+n/2)+'%'}}><RelicArt {...relic}/></div>}
    </div>
    <div className="rs-caption"><b>{label}</b><span>{title}</span></div>
  </div>;
}
