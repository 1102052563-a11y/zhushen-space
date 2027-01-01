import type { BattleState } from '../store/combatStore'
import { jewelActive, jewelDraft, saveJewel } from './jewel'
import { signalJewelEcho } from './jewelWorkEcho'

/** 写回放在战斗事务内。预览、回退、训练和重复结算不得写背包。 */
export function settleJewelBattle(b:BattleState){
 const player=b.participants.B1, fight=player?.jewel
 if(!fight||!b.battleId||b.training||b.raid||Object.keys(b.participants).some(id=>id.startsWith('MP_')))return ''
 const lines=fight.facts.map(f=>f.detail)
 const events=new Set<string>(fight.facts.map(f=>f.kind==='开缝'?'削盾':'守住一击'))
 if(fight.echoes?.length&&!b.retreat&&player.curHp>0&&
    Object.values(b.participants).some(p=>p.side==='enemy'&&p.curHp<=0))events.add('击退强敌')
 const s=jewelActive()?jewelDraft():undefined
 if(s?.receipts.includes(b.battleId))return ''
 if(s&&!s.pause)for(const uid of new Set(fight.echoes??[])){
  for(const kind of events)if(signalJewelEcho(kind,uid))lines.push('回声母晶记下「'+kind+'」')
 }
 if(!lines.length)return ''
 const note=lines.join('，')
 if(s&&!s.pause){
   s.receipts=[...s.receipts,b.battleId].slice(-80)
   s.flags=[...new Set([...s.flags,...fight.facts.map(f=>'实战:'+f.kind)])]
   saveJewel(s,'实战 · '+note)
 }
 return note
}
