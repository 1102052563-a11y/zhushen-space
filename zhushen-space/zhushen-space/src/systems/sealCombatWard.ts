import type {BattleState} from '../store/combatStore'
import type {CombatEffect} from './combatTags'

// 一人庭在毒、灼通过命中和免疫检查后、写入目标前拦截。原有层数、直接伤害和所有其他角色不变。
export function sealWardReady(b:BattleState,from:string,to:string,e:CombatEffect){
 return !!(to==='B1'&&b.seal?.personal&&b.seal.effect==='c5b'&&b.participants.B1?.side==='player'&&
   !b.raid&&!b.context.arena&&!Object.keys(b.participants).some(k=>k.startsWith('MP_'))&&
   b.participants[from]?.side==='enemy'&&e.removable!==false&&(e.tag==='poison'||e.tag==='burn'))
}
export function wardSealStatus(b:BattleState,from:string,to:string,e:CombatEffect,lines:string[]){
 if(!b.seal||!sealWardReady(b,from,to,e))return false
 const msg='一人庭 · 已隔绝本人一次'+(e.tag==='poison'?'中毒':'灼烧')+'，值守结束。'
 delete b.seal.personal
 b.seal.applied=true
 b.seal.facts=[...b.seal.facts,msg].slice(-16)
 lines.push('【封印】'+msg)
 return true
}
