import type {BattleState, Side} from '../store/combatStore'
import { sealActive, sealState, sealTransaction } from './seal'
import { sealEscort, sealEscortSettle, writeDevice } from './sealCustody'
import { localSeal, sealPresent, sealMargin } from './sealCombat'
import { settleFerry } from './sealStory'

// 预演和撤销只改战斗快照。战后与工坊同一事务，一张护送单只认本场快照对应的实物。
export function settleSealBattle(b:BattleState,victor:Side|null){
 const f=localSeal(b),s=sealState()
 if(!f||!b.battleId||b.training||!s||s.pause||!sealActive())return ''
 const receipt='封战/'+b.battleId+'/'+f.uid
 if(s.receipts.includes(receipt))return ''
 const changed=f.escort&&(f.initial?.erosion!==f.escort.erosion||f.initial.damage!==f.escort.damage||f.leak)
 if(!f.story&&!f.actions.length&&!changed)return ''
 if(s.revision!==f.revision)return '保管记录已更改，不覆盖新单'
 const item=f.actions.length?sealPresent(f):undefined
 if(f.actions.length&&!item?.seal)return '战术封具或工号变更，未覆盖实物'
 if(f.escort&&!f.story&&JSON.stringify(sealEscort(s))!==JSON.stringify(f.initial))return '护送单变更，未覆盖实物'
 if(!Number.isInteger(f.charges)||f.charges<0||f.charges>f.start||new Set(f.actions).size!==f.actions.length||
    f.start-f.charges!==f.actions.reduce((n,x)=>n+Number(x.split('/')[3]),0))return '装填或行动记录异常，原件未改'
 return sealTransaction('战后交割',draft=>{
   const notes:string[]=[]
   if(item?.seal){
     const d=structuredClone(item.seal)
     d.charges=f.charges
     if(f.applied)d.witness='战斗 · '+b.battleId
     const usage=f.name+' · 耗印材 '+(f.start-f.charges)+'，余 '+f.charges
     writeDevice(f.item,d,usage)
     notes.push(usage)
   }
   if(f.shade)draft.flags.push('外泄残迹·'+b.battleId)
   if(f.residue)draft.flags.push('封源留证·'+b.battleId)
   if(f.escort){
     if(f.story)notes.push(settleFerry(draft,f.story,sealMargin(f.escort),f.escort.erosion,f.escort.damage,
        !!f.lastRound,!b.retreat&&victor==='player',!!f.leak))
     else if(changed){
       notes.push(sealEscortSettle(draft,f.escort.id,f.escort.erosion,f.escort.damage))
       if(f.leak&&draft.work?.holds[f.escort.id])draft.work.holds[f.escort.id].leaked=true
     }
   }
   draft.receipts=[receipt,...draft.receipts].slice(0,256)
   return [...notes,...f.facts.slice(-4),f.stop||f.brace||f.shelter||f.patch||f.personal?'未触发防护到期，预付不退':''].filter(Boolean).join('。')
 },s.revision)
}
