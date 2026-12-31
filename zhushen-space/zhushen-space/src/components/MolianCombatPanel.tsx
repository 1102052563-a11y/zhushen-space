import { useState } from 'react'
import type { BattleState, Combatant } from '../store/combatStore'
import { prepareMolianPlan } from '../systems/combatPower'
import { MOLIAN_PREFIX, edgeAction, molianMoves, molianOptions, molianStatus, noBlood, secure, type MolianPlan } from '../systems/molianCombat'
import { MOLIAN_ROUTES } from '../systems/molianCatalog'
import './MolianCombatPanel.css'

type Props = {
  battle: BattleState
  actor: Combatant
  target?: string
  silenced: boolean
  cast:(targets:string[], skill:string) => void
  rehearse?:(patch:Partial<MolianPlan>) => void
}

// 选择只写准备计划。动作费用、实际命中目标和斩杀判定由回合结算复核。
export function MolianCombatPanel({ battle, actor, target, silenced, cast, rehearse }: Props) {
  const [selected, choose] = useState('')
  const [aim, setAim] = useState('')
  const m = actor.molian
  if (!m) return null
  const moves = molianMoves(battle, actor)
  const move = moves.find(v => v.name === selected) ?? moves[0]
  if (!move) return null
  const allies = move.target === 'ally'
  const self = move.target === 'self'
  const targets = battle.order.filter(id => {
    const t = battle.participants[id]
    return t.curHp > 0 && !t.left && id !== actor.id && (t.side === actor.side) === allies
  })
  const pick = self ? actor.id : [aim, target, m.main, targets.length === 1 ? targets[0] : undefined]
    .find((id):id is string => !!id && targets.includes(id))
  const victim = pick ? battle.participants[pick] : undefined
  const base = pick ? battle.initialState[pick] : undefined
  const name = base?.name || pick
  const command = molianMoves(battle, actor, victim).find(v => v.name === move.name)
  const options = molianOptions(battle, actor, move.name)
  const route = MOLIAN_ROUTES.find(v => v.id === m.s.route)
  const status = molianStatus(battle,actor)
  const modify = rehearse ?? ((patch:Partial<MolianPlan>) => prepareMolianPlan(battle,actor.id,patch))
  if (!command) return null
  const locked = command.locked || (!pick ? '请选择目标' : silenced && command.cost ? '沉默中' : '')
  const threshold = victim && base && move.target === 'enemy' && (m.s.route === 'dance' || m.s.observation === 'dance') ?
    (victim.curHp*5 > base.maxHp*4 ? '高于 80%' : victim.curHp*5 === base.maxHp*4 ? '恰好 80%' : '低于 80%') : ''
  const attempt = () => {
    if (!pick || locked) return
    if (command.warning && !window.confirm([
      command.name+' → '+name+'　·　'+command.cost+' EP',command.note,command.warning,'确认执行本次行动？',
    ].join('\n'))) return
    cast([pick], MOLIAN_PREFIX + command.name)
  }
  return <section className="cb-molian" aria-label="魔镰">
    <details open={rehearse ? true : undefined}>
      <summary>
        <b>魔镰{route ? ' · '+route.name : ''}　</b>
        {status.map((v,i) => <span key={i}>{v}</span>)}
        <strong>招式与应对</strong>
      </summary>
      <div className="mln-actions">
        <div className="mln-controls">
          <select aria-label="魔镰招式" value={move.name} onChange={e => {
            const next = moves.find(v => v.name===e.target.value)
            if (move.target !== next?.target) setAim('')
            choose(e.target.value)
          }}>
            {moves.map(v => <option key={v.name} value={v.name}>{v.name}</option>)}
          </select>
          {!self && <select aria-label="魔镰目标" value={pick || ''} onChange={e => setAim(e.target.value)}>
            {!pick && <option value="">{targets.length ? '请选择目标' : '无可用目标'}</option>}
            {targets.map(id => <option key={id} value={id}>{battle.initialState[id].name}{id===m.main?' · 主钩':''}{id===m.sub?' · 副钩':''}</option>)}
          </select>}
        </div>
        {victim && base && <p className="mln-hp">
          {[name, '生命 '+victim.curHp+'/'+base.maxHp, threshold, victim.curShield>0 && '护盾 '+victim.curShield,
            edgeAction(command.name) && m.s.nodes.includes('A3') && (noBlood(battle,victim) || victim.raidArmorDamage!==undefined ? '不可取样'
              : m.plan.eye==='以血开眼' ? '开眼放弃取样'
              : m.sample===pick && command.name==='回割' && m.s.nodes.includes('B3') && !m.drain ? '消耗现有血样'
              : victim.curShield>0 ? '破盾见血后可取样' : '实刃见血可取样'),
            !self && secure(battle,victim) && '受保护'].filter(Boolean).join('　·　')}
        </p>}
        {!!options.length && <div className="mln-mods">{options.map(o => {
          const value = o.choices.includes(m.plan[o.key]) ? m.plan[o.key] : o.choices[0]
          return <label key={o.key} data-changed={value!==o.choices[0]}>{o.label}
            <select value={value} aria-label={'魔镰 · '+o.label} onChange={e => modify({[o.key]:e.target.value})}>
              {o.choices.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
        })}</div>}
        {options.filter(o => o.note && m.plan[o.key] !== o.choices[0] && o.choices.includes(m.plan[o.key]))
          .map(o => <p className="mln-hp" key={o.key}>{o.note}</p>)}
        <div aria-live="polite">
          <p>{command.note}</p>
          {command.warning && <p className="mln-warning">{command.warning}</p>}
          {locked && <p className="mln-warning">{locked}</p>}
        </div>
        <button className="mln-cast" type="button" onClick={attempt} disabled={!!locked}>
          {command.warning ? '查看并确认' : '施展'} · {command.name}　{command.cost} EP
        </button>
      </div>
    </details>
  </section>
}
