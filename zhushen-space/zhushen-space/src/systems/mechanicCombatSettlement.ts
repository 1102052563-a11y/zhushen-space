import type { BattleState } from '../store/combatStore'
import { useItems } from '../store/itemStore'
import { mechState, mechTransaction } from './mechanic'
import { localMechanic, mechPresent } from './mechanicCombat'

// 正式战斗和撤退均在 finishCombat 结算事务内落单。训练、预览和重播不改变任何实物。
export function settleMechanicBattle(b:BattleState){
  const f=localMechanic(b)
  if(!f?.used||!b.battleId||b.training)return ''
  const receipt=b.battleId+'/'+f.uid
  const st=mechState()
  if(!st||st.receipts.includes(receipt))return ''
  const item=mechPresent(f)
  if(!item?.mechanic)return '出勤机、挂载或工号已变动，不覆盖新件'
  const m=structuredClone(item.mechanic)
  if(!Number.isInteger(f.power)||f.power<0||f.power>m.power||!Number.isInteger(f.condition)||f.condition<0||f.condition>m.condition)
    return '机况或电量异常，原件未改'
  return mechTransaction('战后检修',s=>{
    const summary=f.name+' · '+b.context.location+' · 耗电 '+(m.power-f.power)+'，剩余 '+f.power+'，机况 '+f.condition+'/3'
    m.power=f.power
    if(m.parts)m.parts.cell.power=f.power
    m.condition=f.condition
    if(f.diagnosed)m.waiveDiagnosis=true
    const end=f.pending?'预付的'+f.pending.type+'未触发，电量不返还':''
    const note=[summary,...f.facts.slice(-5),end].filter(Boolean).join('。')
    m.history=[...(m.history??[]).slice(-29),note]
    useItems.getState().updateItem(item.id,{mechanic:m})
    const saved=useItems.getState().items.find(it=>it.id===f.item)?.mechanic
    if(JSON.stringify(saved)!==JSON.stringify(m))throw Error('出勤机写回未完成，已回滚本次结算')
    s.receipts=[receipt,...s.receipts].slice(0,128)
    return note
  },st.revision)
}
