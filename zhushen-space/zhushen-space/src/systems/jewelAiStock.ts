import { gradeToNum, ITEM_GRADES, useItems, type InventoryItem } from '../store/itemStore'
import { useCraft } from '../store/craftStore'
import { useEnhance } from '../store/enhanceStore'
import { DEFAULT_GEM_SETS } from './gemSets'
import { GEM_SLOTS, exactGemPool, nextGrade } from './gemEngine'
import { jewelCeiling, quoteJewelWork } from './jewelWork'
import { isMaterialAvailable, materialFingerprint } from './materialStock'
import type { JewelFacet } from './jewelTypes'
import { jewelFacetChoices } from './jewelAiRules'

export const jewelGradeLimit=()=>ITEM_GRADES[jewelCeiling()-1]

// 只公开内置词汇。不能把自定义属性、套系名、效果、编号或鉴定履历透传给模型。
const attrs=new Set([...DEFAULT_GEM_SETS.flatMap(s=>s.members??[]),'真实防御','坚韧抗控','生命吸取','魔法寻宝','自然','活力','黑暗','火焰','幽邃','地脉'])
const kind=(it:InventoryItem)=>it.category==='宝石'&&(!it.jewel||it.jewel.kind==='stone')?'成石':
  it.category==='材料'&&it.jewel?.kind==='rough'?'原石':
  it.category==='材料'&&!it.jewel&&it.name==='晶脂'?'晶脂':undefined
function eligible(it:InventoryItem) {
  const type=kind(it)
  return type&&isMaterialAvailable(it)&&!it.gems?.length&&!it.smith&&!it.enchant&&!it.alchemy&&!it.molianBinding&&!it.craft?.corrupted&&
    !it.tags?.some(t=>/托管|封签样|封签练料|预约|借件|寄存|教学样品|专属|剧情绑定|不可分解|已上架|传承|唯一|自定义/.test(t))&&
    !useCraft.getState().session.inputs.some(x=>x.itemId===it.id)&&useEnhance.getState().session?.itemId!==it.id&&
    (type==='晶脂'||ITEM_GRADES.slice(0,jewelCeiling()).some(g=>it.gradeDesc===g))
}
export const jewelStockOptions=()=>useItems.getState().items.filter(eligible)

export function jewelStock(ids:string[]) {
  if(!ids.length||ids.length>4)throw Error('请手选一至三颗宝石或原石，可另选一份晶脂。也可关闭库存授权。')
  const counts=new Map<string,number>(),rows=useItems.getState().items
  const picks=ids.map(id=>{
    const found=rows.filter(it=>it.id===id)
    const qty=(counts.get(id)??0)+1
    counts.set(id,qty)
    if(found.length!==1||!eligible(found[0])||found[0].quantity<qty)throw Error('授权实物不足或不可用，请重新选料')
    return found[0]
  })
  const stones=picks.filter(it=>kind(it)!=='晶脂')
  const resin=picks.length-stones.length
  if(stones.length===0||stones.length>3||resin>1)throw Error('授权范围为一至三颗宝石或原石，晶脂最多一份')
  const summary=stones.map(it=>({
    kind:kind(it),grade:it.gradeDesc,attr:it.gemAttr&&attrs.has(it.gemAttr)?it.gemAttr:'未核定',
    slot:it.gemSlot&&GEM_SLOTS.includes(it.gemSlot)?it.gemSlot:'通用',
    set:DEFAULT_GEM_SETS.find(s=>s.key===it.gemSet)?.name,
  }))
  // 在本地复用正式工单核价。没有装备授权时，不推测孔内主石、装备和实际拆换费。
  const ordered=[...stones,...picks.filter(it=>kind(it)==='晶脂')].map(it=>it.id)
  function estimate(effect:string,face?:JewelFacet){
    if(effect.startsWith('m')||effect.startsWith('s4'))return '孔位、原孔内主石与费用须到工坊单独复核。'
    const priority=effect==='s2b'?exactGemPool(nextGrade(stones[0].gradeDesc))[0]?.slot:undefined
    const q=quoteJewelWork({action:'make',plan:effect,stones:ordered,face,priority})
    return [q.detail,q.loss,'试算 '+q.cost+' 乐园币'].filter(Boolean).join(' · ')
  }
  function fits(effect:string) {
    const n=stones.length,first=stones[0],base=effect.slice(0,2)
    if(resin!==Number(base==='c4'))return false
    if(stones.some(it=>kind(it)!==(base==='c1'?'原石':'成石')))return false
    if(effect.startsWith('m'))return n===1&&['m1','m2','m2b'].includes(effect)
    if(base==='s4')return n===2&&first.gradeDesc===stones[1].gradeDesc&&gradeToNum(first.gradeDesc)<jewelCeiling()
    if(n!==(base==='s1'||effect==='s3b'?2:effect.startsWith('s')?3:1))return false
    const allowed=facets(effect)
    if(jewelFacetChoices(effect).length&&!allowed.length)return false
    try{estimate(effect,allowed[0]);return true}catch{return false}
  }
  function facets(effect:string):JewelFacet[]{
    const it=stones[0]
    return jewelFacetChoices(effect).filter(f=>f==='pierce'
      ?it.gemSlot==='武器'&&it.gemAttr==='基础攻击'
      :it.gemSlot==='防具'&&it.gemAttr==='生命')
  }
  return {fits,facets,estimate,summary:{stones:summary,resin},
    // 材料校验值仅留本地，改稿和验收前都要重查。
    stamp:JSON.stringify(picks.map(it=>[it.id,it.quantity,materialFingerprint(it)]))}
}
