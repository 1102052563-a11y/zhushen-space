import { useId, useRef, useState } from 'react'
import type { PlayerAttrs } from '../store/playerStore'
import { DossierIcon } from './DossierIcon'

type Stat = keyof PlayerAttrs
type Row = { key: Stat; label: string; total: number; original: number }
type Props = {
  rows: Row[]; active: Stat | null; onToggle: (stat:Stat)=>void; real:boolean
}
const pt = (i:number,r:number) => {
  const rad = i*Math.PI/3
  return [+(r*Math.sin(rad)).toFixed(3),+(-r*Math.cos(rad)).toFixed(3)]
}
const polygon = (r:number) => Array.from({length:6},(_,i)=>pt(i,r).join(',')).join(' ')
const radius = 82
const ticks = Array.from({length:60},(_,i)=>{
  const outer = pt(i/10,94)
  const inner = pt(i/10,i%10===0?85:i%5===0?88:92)
  return 'M'+inner.join(' ')+'L'+outer.join(' ')
}).join(' ')
const comparison = (max:number) => {
  const unit=10**Math.floor(Math.log10(max))
  const step = max<=10? 1 : unit/2
  return Math.ceil(max/step)*step
}

export function SixAxes({rows,active,onToggle,real}:Props){
  const token=useId().replace(/:/g,'')
  const host=useRef<HTMLDivElement>(null)
  const [point,setPoint]=useState<Stat|null>(null)
  const scale=comparison(Math.max(1,...rows.map(x=>x.total)))
  const vertices=rows.map(({total},i)=>pt(i,Math.max(0,total)/scale*radius))
  const pick=point??active
  function toggle(key:Stat){
    onToggle(key)
    if(active!==key)requestAnimationFrame(()=>{
      const card=host.current?.closest('.dossier-attributes')?.querySelector('[data-breakdown]')
      if(card)card.scrollIntoView({block:'nearest',behavior:'instant'})
    })
  }
  const name=(real?'真实':'基础')+'属性'
  const caption=name+'对比图，外圈刻度 '+scale+'，按当前六项最高值取整。'
  return <div className="lh-axes" ref={host} role="group" aria-label={caption} data-real={real}
    onMouseLeave={()=>setPoint(null)} onBlur={()=>setPoint(null)}>
    <svg className="lh-radar" aria-hidden="true" viewBox="-100 -100 200 200" fill="none">
      <title>{caption}</title>
      <defs>
        <linearGradient id={token+'-edge'} x1="0" y1="0" x2=".18" y2="1">
          <stop stopColor="var(--axis-tip)"/><stop offset=".62" stopColor="var(--axis-main)"/>
          <stop offset="1" stopColor="var(--axis-main)"/>
        </linearGradient>
        <linearGradient id={token+'-core'} x1="0" y1="0" x2=".23" y2="1">
          <stop stopColor="var(--axis-main)" stopOpacity=".61"/><stop offset="1" stopColor="var(--axis-main)" stopOpacity=".08"/>
        </linearGradient>
      </defs>
      <path d={ticks} stroke="var(--axis-tip)" strokeOpacity=".48" strokeWidth=".95"/>
      <circle r="90" stroke="var(--axis-tip)" strokeOpacity=".13" strokeWidth=".65"/>
      {[1,.75,.5,.25].map(r=><polygon key={r} className="lh-web" points={polygon(r*radius)}
        strokeWidth={r===1?1.1:.8} strokeOpacity={r===1?.54:.25}/>)}
      {rows.map(({key},i)=><path key={key} d={'M0 0L'+pt(i,radius).join(' ')} className="lh-ray" data-on={pick===key}/>)}
      <polygon className="lh-area" points={vertices.map(v=>v.join(',')).join(' ')}
        fill={'url(#'+token+'-core)'} stroke={'url(#'+token+'-edge)'} strokeWidth="2" strokeLinejoin="round"/>
      <path d="M0-4 4 0 0 4-4 0Z" stroke="var(--axis-tip)" fill="var(--axis-ground)" strokeWidth=".95"/>
      {rows.map(({key},i)=>{
        const [x,y]=vertices[i]
        return <g key={key} data-key={key} className="lh-mark" data-on={pick===key} transform={'translate('+x+' '+y+')'}>
          <circle r="8" fill="none" stroke="var(--axis-tip)" strokeWidth="1"/>
          <path d="M0-4.5 4.5 0 0 4.5 -4.5 0Z" fill="var(--axis-tip)" stroke="var(--axis-ground)" strokeWidth="1.4"/>
        </g>
      })}
      {rows.map(({key,label,total},i)=>
        <path key={'pick-'+key} data-slice={key} fill="transparent" pointerEvents="all"
          d={'M0 0L'+pt(i-.5,94).join(' ')+' A94 94 0 0 1 '+pt(i+.5,94).join(' ')+'Z'}
          onMouseEnter={()=>setPoint(key)} onMouseLeave={()=>setPoint(null)} onClick={()=>{setPoint(null);toggle(key)}}>
          <title>{label+' '+total+' · 查看构成'}</title>
        </path>
      )}
    </svg>
    {rows.map(({key,label,total,original},i)=>{
      const delta=+(total-original).toFixed(3)
      const shown=String(total)
      const deltaText=delta?(delta>0?'+':'')+delta:''
      const title=(real?'真实':'')+label+' '+shown+(deltaText?'（净变化 '+deltaText+'）':'')+'，查看构成'
      return <button type="button" className="lh-axis" data-key={key} key={key} data-dir={i}
        data-on={key===pick} aria-expanded={active===key} title={title} aria-label={title}
        onMouseEnter={()=>setPoint(key)} onMouseLeave={()=>setPoint(null)}
        onFocus={e=>{if(e.target.matches(':focus-visible'))setPoint(key)}}
        onClick={()=>toggle(key)}>
        <span>{label}</span>
        <strong data-length={shown.length>5?'wide':shown.length>3?'long':'normal'}>{shown}</strong>
        {deltaText&&<small className={delta>0?'lh-plus':'lh-minus'}>{deltaText}</small>}
      </button>
    })}
  </div>
}

type HeaderProps = {
  real:boolean; canSwitch:boolean; available:number; pending:number; editing:boolean
  otherPending:number; otherAvailable:number; onFlip:()=>void; onEdit:()=>void
}
export function AxisHeader({real,canSwitch,available,pending,otherPending,otherAvailable,editing,onFlip,onEdit}:HeaderProps){
  const other=real?'基础属性':'真实属性'
  return <div className="lh-stat-heading">
    <div className="dossier-title"><DossierIcon name="stats"/>{real?'真实属性':'基础属性'}</div>
    {canSwitch&&<button type="button" onClick={onFlip} className="lh-swap"
      title={'切换到'+other+'，可用点数 '+otherAvailable} aria-label={'切换到'+other}>
      {real?'基础':'真实'}{(otherPending>0||otherAvailable>0)&&<i/>}
    </button>}
    {(available>0||pending>0)&&<button type="button" aria-expanded={editing} onClick={onEdit} className="lh-invest"
      title={real ? "真实属性点：四阶起由任务结算或升级发放，点「+」暂存，确认后每点真实属性 +1" : "属性点：任务结算或升级发放，点「+」暂存，确认后消耗"}
      aria-label={(editing?'收起加点':'展开加点')+'，剩余'+available+'点，暂存'+pending+'点'}>
      <span>{editing?'收起':'加点'}</span><b>{pending&&!editing?'待确认':editing?'余 '+available:available}</b>
      <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true"><path d="M1 4 5 8 9 4" fill="none" stroke="currentColor" strokeWidth="1.3"/></svg>
    </button>}
  </div>
}
