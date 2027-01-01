import { useState } from 'react'
import type { BattleState } from '../store/combatStore'
import { roamCapacity, roamLineLabel, roamMoves, roamName, roamWater } from '../systems/roamCombat'
import { roamCurrent } from '../systems/roamCombatRuntime'

const inputClass='bg-slate-950/90 min-w-0 max-w-full border border-teal-800 rounded px-1.5 py-1 text-xs text-teal-50'
export function RoamCombatPanel({battle:b,send}:{battle:BattleState;send:(target:string,cmd:string)=>void}){
  const [foe,setFoe]=useState('')
  const [friend,setFriend]=useState('B1')
  const [anchor,setAnchor]=useState(0)
  const [first,setFirst]=useState(false)
  const [keepNew,setNew]=useState(!!b.roam?.keepNew)
  const [choice,setChoice]=useState('')
  const f=b.roam
  if(!f||!roamCurrent(b))return null
  const members=Object.values(b.participants).filter(p=>!p.left&&p.curHp>0)
  const enemies=members.filter(c=>c.side==='enemy'),allies=members.filter(c=>c.side==='player')
  const enemy=enemies.find(p=>p.id===foe)?.id??enemies[0]?.id
  if(!enemy)return null
  const ally=allies.find(p=>p.id===friend)?.id??'B1'
  const line=f.lines.find(l=>l.id===anchor)?.id??f.lines[0]?.id??0
  const moves=roamMoves(b,{enemy,ally,line,first,keepNew})
  const selected=moves.find(m=>m.name===choice)??moves.find(m=>!m.reason)??moves[0]
  const p=f.proof,s=f.site,w=roamWater(b)
  const hazard=f.tags[enemy]??[]
  const options=(items:typeof members)=>items.map(c=><option key={c.id} value={c.id}>{roamName(b,c.id)}</option>)
  return <details className="rounded-lg border border-teal-700/60 bg-teal-950/40 text-xs mb-2">
    <summary className="cursor-pointer px-2.5 py-2 text-teal-100">
      漫游猎人 · 锚 {f.lines.length}/{roamCapacity(f)} · {p?
        '确证 '+roamName(b,p.source)+' / '+p.event+' · 余 '+(p.end-f.actions)+' 手':'尚无确证'}
    </summary>
    <div className="px-2.5 pb-2.5 space-y-2 text-slate-300">
      {f.nodes.includes('E1')&&<div className="text-teal-200">
        {w.dual?'双源齐备':w.abyss?'仅见深渊源':w.element?'仅见元素源':'尚无核实来源'}{s&&' · 偏差 '+s.bias+' · 承接槽 '+s.slots+
          (s.pulseFired?(s.intercepted?' · 已拦截':' · 脉冲已过'):' · 第'+(s.delay?4:3)+'轮末脉冲'+
          (f.route==='balance'&&f.stage>=8?(s.pulse>0?' +1':' −1'):''))}
      </div>}
      <div className="flex flex-wrap gap-2 items-center">
        <label>对手 <select className={inputClass} value={enemy} onChange={e=>setFoe(e.target.value)}>{options(enemies)}</select></label>
        {f.nodes.includes('B3')&&<label>保护 <select className={inputClass} value={ally} onChange={e=>setFriend(e.target.value)}>{options(allies)}</select></label>}
        {f.nodes.includes('G1')&&<span>{f.verified.includes(enemy)?'已验源':'见证 '+(f.observations[enemy]?.length??0)+'/2'}</span>}
      </div>
      {hazard.includes('剪绳')&&<p className="text-amber-200">对手防御时会拆线。</p>}
      {hazard.includes('拖离')&&<p className="text-amber-200">对手的直击可拖离一人。</p>}
      {f.tether&&<p className="text-amber-200">{roamName(b,f.tether.target)} 被拖离，直击威力 −25%，本手可救援。</p>}
      {f.memory&&<p>余痕 · 上次落空的预判为{f.memory}。</p>}
      {f.lines.length>0&&<label className="flex items-center gap-1">
        选锚<select className={inputClass+' flex-1'} value={line} onChange={e=>setAnchor(Number(e.target.value))}>
          {f.lines.map((l,i)=><option value={l.id} key={l.id}>{i+1} · {roamLineLabel(b,l)}</option>)}
        </select>
      </label>}
      <div className="flex flex-wrap gap-3">
        {roamCapacity(f)>1&&<label><input type="checkbox" checked={first} onChange={e=>setFirst(e.target.checked)}/> 新线优先</label>}
        <label><input type="checkbox" checked={keepNew} onChange={e=>setNew(e.target.checked)}/> 确证留新</label>
        <span>{f.paidAt===b.round?'本轮已兑现':'每轮可兑现一条'}</span>
      </div>
      {selected&&<>
        <div className="flex items-center gap-2">
          <select className={inputClass+' flex-1'} aria-label="漫游招式" value={selected.name} onChange={e=>setChoice(e.target.value)}>
            {moves.map(m=><option key={m.name} value={m.name}>{m.name} · {m.cost} EP {m.power?'×'+m.power:''}{m.reason?'（'+m.reason+'）':''}</option>)}
          </select>
          <button type="button" className="px-3 py-1 rounded bg-teal-700 text-white hover:bg-teal-600 disabled:opacity-40 shrink-0"
            disabled={!!selected.reason} onClick={()=>send(enemy,selected.id)}>出手</button>
        </div>
        <p>{selected.description}。{selected.reason&&<span className="text-amber-300">{selected.reason}。</span>}</p>
      </>}
      <p className="text-slate-400 leading-relaxed">每招用一手。押对手下一次有效行动，改目标或两轮末未应验即收线。确证只保留一份，用掉或两手后失效。</p>
    </div>
  </details>
}
