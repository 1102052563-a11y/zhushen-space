import { useState } from 'react'
import type { BattleState, Combatant } from '../store/combatStore'
import type { DaomoReport } from '../systems/daomo'
import { prepareMiefaPlan } from '../systems/combatPower'
import { daomoEscorts, daomoMoves } from '../systems/daomoCombat'
import { MIEFA_PREFIX } from '../systems/miefaCombatActions'
import './DaomoCombatPanel.css'

type Props = {
  battle: BattleState
  actor: Combatant
  target?: string
  cast:(targets:string[], skill:string, authorization?:string) => void
}

function combatName(b:BattleState,id:string) {
  const escort=b.participants.B1?.miefa?.daomo?.escort
  const name=b.initialState[id]?.name
  if(!name)return id===escort?.targetId?escort.name:id===escort?.secondId?escort.secondName:id
  return Object.keys(b.initialState).some(k=>k!==id&&b.initialState[k]?.name===name)?name+' · '+id:name
}

export function DaomoDebrief({battle,report:r}:{battle:BattleState;report:DaomoReport}) {
  if(!r.actions.length&&!r.trialId)return null
  return <details className="dm-debrief">
    <summary>刀魔战报 · {r.actions.length} 手{r.crossed?' · 已越线':''}</summary>
    {r.stopped && <p>临界主动回鞘</p>}
    {r.targetId && <p>{combatName(battle,r.targetId)} · {r.protected?.includes(r.targetId)?'已挡拦截':'未挡拦截'} · {r.safe?'安全':'未保全'} · {r.escaped?'已主动撤离':'未主动撤离'}</p>}
    {r.actions.map((a,i)=><p key={i}>{[
      '第 '+a.step+' 手 '+a.name,a.enemy&&combatName(battle,a.enemy),
      a.beneficiary&&'守护 '+combatName(battle,a.beneficiary),a.success?'生效':'未生效',
      a.cost?'招式 '+a.cost+' EP':'',a.before+' → '+a.after+'%',a.authorized&&'本人确认越线',
    ].filter(Boolean).join(' · ')}</p>)}
  </details>
}

export function DaomoCombatPanel({battle, actor, target, cast}: Props) {
  const [selected, choose] = useState('')
  const [aim, point] = useState('')
  // 授权只存在于当前面板。准备计划的任何更改都会替换 battle，使旧授权失效。
  const [consent, confirm] = useState<{battle:BattleState; token:string}>()
  const m = actor.miefa, d = m?.daomo
  if (!m || !d) return null
  const { report:r, plan } = m
  const enemies = battle.order.filter(id => {
    const v = battle.participants[id]
    return v && !v.left && v.curHp > 0 && v.side !== actor.side
  })
  const pick = [aim, d.target, target, enemies[0]].find(id => !!id && enemies.includes(id))
  const display = (id:string) => combatName(battle,id)
  // 回鞘、守关等动作以本人为施技对象，不能用敌方编号试算授权。
  const moves = [
    ...daomoMoves(battle,actor,actor).filter(v=>v.target==='self'),
    ...daomoMoves(battle,actor,pick ? battle.participants[pick] : undefined).filter(v=>v.target==='enemy'),
  ]
  const crossing = (after:number) => r.corruption <= 70 && after > 70
  const safe = moves.filter(v=>!crossing(v.daomo!.corruption))
  const risk = moves.filter(v=>crossing(v.daomo!.corruption))
  const move = moves.find(v=>v.name===selected) ?? safe.find(v=>!v.locked) ?? safe[0] ?? moves[0]
  const next = move?.daomo
  if (!next) return <p>刀魔 · 刀魔化 {r.corruption}% · 点亮握刀与借刃后可出刀。</p>
  const escorts = next.protect ? daomoEscorts(battle,actor) : []
  const escort = escorts.find(e=>e.id===next.beneficiary)
  const who = move.target === 'self' ? actor.id : pick
  const dangerous = crossing(next.corruption)
  const locked = move.locked || !who && '请选择对手' || next.protect && !escort && '没有可护送的目标'
    || dangerous && !next.authorization && '本手不能越线，请先收势'
  const authorized = consent?.battle === battle && consent.token === next.authorization
  const attempt = () => {
    if (locked || !who || dangerous && !authorized) return
    confirm(undefined)
    cast([who],MIEFA_PREFIX+move.name,dangerous ? next.authorization : undefined)
  }
  const choices = (group:typeof moves) => group.map(v=>
    <option key={v.name} value={v.name}>{v.name} · {v.cost} EP{v.locked ? ' · 受限' : ''}</option>)
  return <>
    {d.warning && <strong role="status">{d.warning}</strong>}
    <details className="dm-hand" onToggle={e=>{if(!e.currentTarget.open) confirm(undefined)}}>
    <summary>
      <span>刀魔 · {d.residual ? '余势' : d.layers+' 层势'}{d.target && ' · '+display(d.target)}</span>
      <span className={dangerous?'mf-alert':''}>刀魔化 {r.corruption} → {next.corruption}%</span>
      <span>心核 {r.heart} → {next.heart}</span>
    </summary>
    <div className="mf-row">
      <select aria-label="刀魔招式" value={move.name} onChange={e=>{confirm(undefined);choose(e.target.value)}}>
        {!!safe.length && <optgroup label={r.corruption>70?'刀魔招式':'线内行动'}>{choices(safe)}</optgroup>}
        {!!risk.length && <optgroup label="越过 70% · 不可逆">{choices(risk)}</optgroup>}
      </select>
      {move.target!=='self' && <label>对手
        <select aria-label="刀魔目标" value={pick??''} onChange={e=>{confirm(undefined);point(e.target.value)}}>
          {!enemies.length && <option value="">无可用目标</option>}
          {enemies.map(id=><option key={id} value={id}>{display(id)}</option>)}
        </select></label>}
      {next.protect && <label>守护
        <select aria-label="守护对象" value={escort?.id??''} onChange={e=>{
          confirm(undefined)
          prepareMiefaPlan(battle,actor.id,{escort:e.target.value})
        }}>
          {!escort && <option value="">{escorts.length?'请重新选择':'无可用目标'}</option>}
          {escorts.map(e=><option key={e.id} value={e.id}>{e.id===actor.id?e.name:display(e.id)}</option>)}
        </select></label>}
    </div>
    <div aria-live="polite">
      <p>{move.note}</p>
      {move.name==='开路·最后一人' && d.escort && <p>共同护送　{[d.escort.name,d.escort.secondName].filter(Boolean).join('、')}</p>}
      {next.stop && !locked && <b>本手可主动停刀，争取「知其止」见证。</b>}
      <p>法力 {actor.curEp} → {next.ep}　·　武技 +{next.gain}　·　{next.release?'先收魔影':'魔影 +'+next.shadow}</p>
      {locked && <strong>{locked}</strong>}
    </div>
    {dangerous && <div className="dm-risk">
      <strong>越线不可逆 · {r.corruption}% → {next.corruption}%</strong>
      <p>即使落空也要付费。此后休整不会降低刀魔化，{d.awake?'永久失去清醒能力':'永久失去长期清醒资格'}。可改招或收起魔影后重新核算。</p>
      {!locked && <label><input type="checkbox" checked={authorized}
        onChange={e=>confirm(e.target.checked ? {battle,token:next.authorization} : undefined)}/>
        仅允许本手「{move.name}」越线</label>}
    </div>}
    <div className="mf-row">
      {dangerous && plan.heart==='魔影' && <button type="button" onClick={()=>{
        confirm(undefined)
        prepareMiefaPlan(battle,actor.id,{heart:'收势',consent:false})
      }}>收起魔影</button>}
      <button type="button" className="mf-cast" disabled={!!locked || dangerous && !authorized} onClick={attempt}>
        {dangerous?'确认越线 · ':''}{move.name} · 主行动
      </button>
    </div>
    </details>
  </>
}
