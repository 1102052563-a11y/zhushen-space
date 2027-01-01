import { useState } from 'react'
import type { BattleState } from '../store/combatStore'
import { localMechanic, mechanicChoices, mechOrderIssue } from '../systems/mechanicCombat'

type Props={battle:BattleState;send:(target:string,cmd:string)=>void;practice?:boolean}
export function MechanicCombat({battle:b,send,practice}:Props){
  const [choice,setChoice]=useState('')
  const [target,setTarget]=useState('')
  const f=localMechanic(b)
  if(!f)return null
  const rows=mechanicChoices(f),current=rows.find(o=>o.id===choice)??rows[0]
  if(!current)return null
  const alive=b.order.filter(id=>!b.participants[id].left&&b.participants[id].curHp>0)
  const ids=alive.filter(id=>current.role==='self'?id==='B1':b.participants[id].side===(current.role==='enemy'?'enemy':'player'))
  const issue=(id:string)=>mechOrderIssue(b,'B1','item',[id],current.id)
  const dest=ids.includes(target)?target:ids.find(id=>!issue(id))??ids[0]??''
  const reason=issue(dest)
  const warnings=alive.flatMap(id=>f.marks[id]?.filter(t=>['扫击','强扰动','松脱','击退'].includes(t)&&b.participants[id].side==='enemy')
    .map(t=>b.initialState[id].name+' · '+t)??[])
  return <details open={practice||undefined} className="space-y-2 rounded border border-sky-800/60 bg-sky-950/30 p-2 text-xs text-sky-100">
    <summary className="cursor-pointer break-words font-medium text-sky-200">机械 · {f.name}　电 {f.power}/{f.maxPower}　热 {f.heat}/{f.maxHeat}　机况 {f.condition}/3</summary>
    {warnings.length>0&&<div className="text-amber-200">机械威胁 · {warnings.join('、')}</div>}
    {f.pending&&<div>预付待命 · {f.pending.type} · {b.initialState[f.pending.target]?.name} · 余 {Math.max(0,f.pending.expires-f.steps)} 轮</div>}
    {f.pending?.type!=='护机'&&f.guard&&<div>护机中，挡一次机损</div>}
    <div className="flex flex-wrap gap-1.5">
      {rows.map(o=><button key={o.id} type="button" aria-pressed={o===current} onClick={()=>{setChoice(o.id);setTarget('')}}
        className={'min-h-9 rounded px-2 py-1 '+(o===current?'bg-sky-200 text-sky-950':'bg-sky-900 text-sky-100')}>{o.title}</button>)}
    </div>
    <p>{current.desc} · 耗 {current.cost} 电 / 升 {current.heat} 热</p>
    <div className="flex flex-wrap items-center gap-2">
      {current.role!=='self'&&<select aria-label="机械指令目标" className="min-h-9 min-w-0 max-w-full flex-1 rounded border border-sky-900 bg-slate-950 px-2 text-sky-100"
        value={dest} onChange={e=>setTarget(e.target.value)}>
        {ids.map(id=><option value={id} key={id}>{b.initialState[id].name} · HP {b.participants[id].curHp}</option>)}
      </select>}
      <button type="button" disabled={!!reason} onClick={()=>send(dest,current.id)}
        className="min-h-10 rounded bg-sky-700 px-3 py-1 text-white disabled:opacity-40">{practice?'试发':'发令'} · {current.title}</button>
      <span className={reason?'text-amber-200':'text-sky-200'}>{reason||'消耗本次行动'}</span>
    </div>
    {f.facts.length>0&&<p aria-live="polite">{f.facts.at(-1)}</p>}
  </details>
}
