import {useState} from 'react'
import type {BattleState} from '../store/combatStore'
import {localSeal, sealMoves, sealOrderIssue, sealHazards, sealMargin, SEAL_ORDER} from '../systems/sealCombat'

export function SealCombat({battle:b,send}:{battle:BattleState;send:(id:string,cmd:string)=>void}){
 const [key,setKey]=useState(''),[dest,setDest]=useState('')
 const f=localSeal(b)
 if(!f)return null
 const e=f.escort,hazards=sealHazards(b),moves=sealMoves(b)
 const act=moves.find(v=>v.key===key)??moves[0]
 const command=SEAL_ORDER+(act?.key??'')
 const issue=(id:string)=>sealOrderIssue(b,'B1','item',[id],command)
 const targets=(act?.enemy||act?.tag)?b.order.filter(id=>b.participants[id]?.side==='enemy'&&b.participants[id].curHp>0&&!b.participants[id].left):['B1']
 const to=targets.includes(dest)?dest:targets.find(id=>!issue(id))??targets[0]??''
 const why=issue(to)
 const remain=e?sealMargin(e)+(f.thread?1:0):undefined
 return <details open={!!f.story||remain!==undefined&&remain<=2||undefined} className="rounded border border-emerald-800/50 bg-emerald-950/30 p-2 text-xs text-emerald-100 space-y-2">
   <summary className="break-words cursor-pointer font-medium">施印 · {f.name} · 印材 {f.charges}/2{e&&' · 护送余量 '+remain}{b.training?' · 训练不扣料':''}</summary>
   {e&&<p className={(remain??0)<=2?'text-amber-200':''}>{e.name} · 侵蚀 {e.erosion} · 裂损 {e.damage}/3
     {(remain??0)<0?' · 已破封，战后隔离':remain===0?' · 已渗漏，下一次冲击前请应急处理':''}
     {f.thread&&' · 灵影线临时托住 1 点，至下次行动'}</p>}
   {!!hazards.length&&<p className="text-amber-200">轮末威胁 · {hazards.map(h=>b.initialState[h.id].name+' · '+h.tag+(h.amount?' −'+h.amount:'')).join(' / ')}。先击倒来源可阻止该项。</p>}
   {f.story==='船'&&!f.lastRound&&<p>第一个轮末将消耗 1 次委托行动，整场仅计一次。</p>}
   {f.patch&&<p>护胆裙待命 · 至下次本人行动</p>}
   {f.personal&&<p>一人庭待命 · 仅保护本人一次，至下次本人行动</p>}
   {f.stop&&<p>{f.stop.tag} · 拦截一次至第 {f.stop.last} 轮末</p>}
   {f.shelter&&<p>守夜庭 · 余锚 {f.shelter.left}</p>}
   {act?<><div className="flex flex-wrap gap-1.5">
    {moves.map(v=><button type="button" key={v.key} aria-pressed={v===act} onClick={()=>{setKey(v.key);setDest('')}} className={'min-h-9 rounded px-2 '+(v===act?'bg-emerald-200 text-emerald-950':'bg-emerald-900 text-emerald-100')}>{v.label}</button>)}
    </div><p>{act.detail} · 印材 {act.cost} · 占本次行动</p>
    <div className="flex flex-wrap items-center gap-2">
     {(act.tag||act.enemy)&&<select aria-label="封印战术目标" value={to} onChange={ev=>setDest(ev.target.value)} className="min-h-9 min-w-0 max-w-full flex-1 rounded bg-slate-950 px-2">
      {targets.map(id=><option key={id} value={id}>{b.initialState[id].name} · {f.marks[id]?.join('/')||'无外部节点'}</option>)}
     </select>}
     <button type="button" className="min-h-10 rounded bg-emerald-800 px-3 text-white disabled:opacity-40" disabled={!!why} onClick={()=>send(to,command)}>施印 · {act.label}</button>
     {why&&<span className="text-amber-200">{why}</span>}
    </div></>:<p>本次仅护送。战前请在工坊另选一具空闲封具出战。</p>}
   {f.facts.length>0&&<p aria-live="polite">{f.facts.at(-1)}</p>}
 </details>
}
