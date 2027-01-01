import { useState } from 'react'
import { useItems } from '../store/itemStore'
import { useNpc } from '../store/npcStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { useCombat } from '../store/combatStore'
import type { RoamState } from '../systems/roam'
import { journeyPick, journeyView, type JourneyTab } from '../systems/roamJourney'

export function RoamJourneyPane({ s, notify, tab }: { s: RoamState; notify: (t: string) => void; tab: JourneyTab }) {
  useItems(x => x.items)
  useNpc(x => x.npcs)
  useWorldRecord(x => x.records)
  const fighting = useCombat(x => x.battle.active)
  const [pending, setPending] = useState<{ token: string; id: string }>()
  const v = journeyView(s, tab)
  const chosen = pending?.token === v.token && v.choices.find(c => c.id === pending.id && !c.blocked)
  const submit = (id: string) => {
    setPending(undefined)
    try { notify(journeyPick(s.revision, tab, id, v.token)) }
    catch (error) { notify(error instanceof Error ? error.message : '请重新核对委托。') }
  }
  return <div className="rh-stack">
    <div className="rh-card rh-stack" aria-live="polite">
      <div className="rh-row"><strong>{v.title}</strong><span className="rh-note">{v.place}</span></div>
      {v.lines.map(line => <div key={line} className="rh-note">{line}</div>)}
      {v.warning && <div className="rh-warn">{v.warning}</div>}
      {fighting && <div className="rh-warn">战斗进行中，委托操作暂停。</div>}
    </div>
    {chosen ? <div className="rh-card rh-stack">
      <strong>{chosen.label}</strong><div>{chosen.tip}</div>
      <div className="rh-row">
        <button type="button" onClick={() => setPending(undefined)}>返回</button>
        <button className="rh-main" type="button" disabled={fighting} onClick={() => submit(chosen.id)}>确认 · {chosen.label}</button>
      </div>
    </div> : <div className="rh-grid">
      {v.choices.map(c => <div key={c.id} className="rh-card rh-stack">
        <button type="button" disabled={!!c.blocked || fighting} onClick={() => c.confirm
          ? setPending({ token: v.token, id: c.id }) : submit(c.id)}>{c.label}</button>
        <div className="rh-note">{c.tip}</div>
        {c.blocked && <div className="rh-warn">{c.blocked}</div>}
      </div>)}
    </div>}
  </div>
}
