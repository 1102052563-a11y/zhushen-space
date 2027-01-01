import type { BattleState, Combatant, CombatStatBlock } from '../store/combatStore'
import { exactGemPool } from './gemEngine'
import { gradeToNum, type InventoryItem, type SocketedGem } from '../store/itemStore'
import { isBrokenDurability } from './mvu/itemLifecycle'

interface Facet {
 uid:string
 name:string
 delta:number
 ally?:string
}
export interface JewelKit {
 guard?:Facet
 pierce?:Facet
 echoes?:string[]
}
export interface JewelFight extends JewelKit {
 guarded?:boolean
 waiting:boolean
 opened?:boolean
 facts:{kind:'护身'|'挡潮'|'开缝';detail:string}[]
}

// 仅读已选切面的实物。本体词条已经在换面时重算，不能再把常驻数值叠加一遍。
function readFace(g:SocketedGem,gear:InventoryItem):Facet|undefined{
 const z=g.jewel
 if(z?.kind!=='stone'||!z.uid||!z.normal||!['c3','c5','m4'].includes(z.effect)||(z.face!==z.facet&&!(z.effect==='c5'&&!z.restricted&&z.face==='guard')))return
 if(z.face!=='guard'&&z.face!=='pierce')return
 const guard=z.face==='guard',key=guard?'生命':'基础攻击'
 if(gear.category!==(guard?'防具':'武器')||g.attr!==key||!z.normal.startsWith(key+'+'))return
 const n=Number(z.normal.slice(key.length+1))
 const tier=gradeToNum(g.tier), def=exactGemPool(g.tier).find(d=>d.attr===key)
 if(!def||tier>8||tier<1||g.slot!==def.slot||n<Number(def.gen(tier,()=>0).split('+')[1])||n>Number(def.gen(tier,()=>.999999).split('+')[1]))return
 if(!Number.isSafeInteger(n)||n<=0||n>(guard?320:48)||z.normal!==key+'+'+n)return
 const paid=Math.floor(n*.8)
 if(z.delta!==n-paid||g.statText!==key+'+'+paid)return
 let ally:string|undefined
 const a=g.jewelArray
 if(a?.active&&guard&&a.units?.[0]===z.uid&&a.units.length===3&&new Set(a.units).size===3&&
    a.ally&&a.ally!=='B1'&&a.units.every(id=>id&&gear.gems?.some(x=>x.jewel?.uid===id)))ally=a.ally
 if(z.effect==='m4'&&!ally)return
 return {uid:z.uid,name:g.name,delta:z.delta,ally}
}
export function jewelKit(gear:InventoryItem[]):{jewelKit?:JewelKit}{
 const kit:JewelKit={}
 const ids=new Map<string,number>()
 for(const it of gear)for(const g of it.gems??[]){
   const uid=g.jewel?.uid
   if(uid)ids.set(uid,(ids.get(uid)??0)+1)
 }
 for(const it of gear){
  if(!it.equipped||it.quantity!==1||isBrokenDurability(it.durability))continue
  for(const g of it.gems??[]){
   const z=g.jewel
   if(!z||z.kind!=='stone'||!z.uid||ids.get(z.uid)!==1)continue
   if(z.effect==='s5'&&!z.sealed)(kit.echoes??=[]).push(z.uid)
   const f=readFace(g,it)
   if(!f)continue
   if(z.face==='guard'&&(!kit.guard||f.ally))kit.guard=f
   else if(z.face==='pierce'&&!kit.pierce)kit.pierce=f
  }
 }
 return kit.guard||kit.pierce||kit.echoes?.length?{jewelKit:kit}:{}
}
export function jewelStart(b:CombatStatBlock):{jewel?:JewelFight}{
 return b.jewelKit?{jewel:{...b.jewelKit,waiting:true,facts:[]}}:{}
}
function available(b:BattleState){
 const owner=b.participants.B1
 return !b.raid&&owner&&owner.side==='player'&&owner.curHp>0&&!owner.left&&
 !Object.keys(b.participants).some(k=>k.startsWith('MP_'))?owner.jewel:undefined
}
export function jewelMitigate(b:BattleState,target:Combatant,hp:number,single:boolean,logs:string[]){
 const fight=available(b),f=fight?.guard
 if(!fight||!f||fight.guarded||target.side!=='player'||target.id!==(f.ally??'B1')||
    target.curHp<=0||target.left||hp<=0||(f.ally&&!single))return hp
 const max=b.initialState[target.id]?.maxHp
 if(!max||hp*5<max)return hp
 const saved=Math.min(f.delta,hp,Math.floor(max*(f.ally?4:5)/100))
 if(!(saved>0))return hp
 const kind=f.ally?'挡潮':'护身'
 const detail=f.name+' · '+kind+'为'+b.initialState[target.id].name+'抵去 '+saved+'，直击余伤 '+hp+' → '+(hp-saved)
 fight.guarded=true;fight.facts.push({kind,detail});logs.push('【宝石】'+detail+'。')
 return hp-saved
}
export function jewelPierce(b:BattleState,actor:Combatant,target:Combatant,absorbed:number,logs:string[]){
 const fight=available(b),f=fight?.pierce
 if(!fight||!f||!fight.waiting||fight.opened||actor.id!=='B1'||target.side!=='enemy'||target.curHp<=0||
    target.left||!(absorbed>0&&target.curShield>0))return 0
 const cut=Math.min(f.delta*2,target.curShield)
 target.curShield-=cut
 const detail=f.name+' · 开缝额外削去 '+cut+' 盾，余盾 '+target.curShield
 fight.opened=true;fight.facts.push({kind:'开缝',detail});logs.push('【宝石】'+detail+'。')
 return cut
}
