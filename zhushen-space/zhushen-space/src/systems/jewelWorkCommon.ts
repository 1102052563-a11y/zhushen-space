import { gradeToNum, ITEM_GRADES, socketsOf, useItems, type InventoryItem as Item, type GemSlotKind, type SocketedGem as Gem } from '../store/itemStore'
import { useGemSets } from '../store/gemSetStore'
import { useCraft } from '../store/craftStore'
import { useEnhance } from '../store/enhanceStore'
import { useSkillTree } from '../store/skillTreeStore'
import { collectSetCounts } from './gemSets'
import { exactGemPool, gemEffectBlocks, gemFitsSlot, itemFromGem } from './gemEngine'
import { assertEquipmentCurrent, splitEquipmentUnit } from './equipmentSettlement'
import { isMaterialAvailable,materialFingerprint, type Material } from './manufacturingCommon'
import { saveMounts } from './gemSettlement'
import { nextJewelId } from './jewelRough'
import type { JewelMark } from './jewelWorkTypes'
import type { JewelFacet,JewelPlan,JewelState } from './jewelTypes'
import { isBrokenDurability } from './mvu/itemLifecycle'

export type {Item,Gem}
export type Product=Omit<Item,'id'|'addedAt'>
export type JewelOrder={
 action:'make'|'buy'|'safe'|'remove'|'drill'|'return'|'unclip'|'switch'|'echo'|'recall'|'discard'|'scatter'|'releaseArray'
 plan?:string
 stones?:string[]
 body?:string
 slot?:number
 target?:string
 grade?:string
 attr?:string
 mode?:'cross'|'three'|'raw'|'medium'|'keep'|'turn'
 face?:'normal'|JewelFacet
 priority?:GemSlotKind
 placements?:{body:string;slot:number}[]
 sequence?:number[]
 layout?:'travel'|'shore'
 ally?:string
 student?:string
}
export type JewelQuote={
 order:JewelOrder;title:string;detail:string;loss:string;cost:number;rows:string[];preview?:boolean
}
export type Task={
 s:JewelState;o:JewelOrder;p?:JewelPlan
 q:JewelQuote;inputs:Material[];max:number;author:string;proof:string[]
 checked:Set<string>;ignoreProgress?:boolean
}
export type Run=()=>string|void

export const stock=()=>useItems.getState().items
export const label=(it:Item)=>it.name+'〔'+it.id+'〕 · '+it.gradeDesc
export const isGear=(it:Item)=>['武器','防具','饰品'].includes(it.category)
export function fee(grade:string,rate:number){
 const raw=150*Math.pow(1.9,gradeToNum(grade))*rate
 return raw>=10000?Math.round(raw/100)*100:raw>=1000?Math.round(raw/10)*10:Math.max(1,Math.round(raw))
}
export function charge(t:Task,what:string,cost:number){
 if(!Number.isSafeInteger(cost)||cost<0)throw Error('工费异常')
 t.q.cost+=cost
 t.q.rows.push(what+' · '+cost.toLocaleString('zh-CN')+' 乐园币')
}
export function tier(t:Task,grade:string){
 const n=gradeToNum(grade)
 if(!ITEM_GRADES.some(g=>g===grade))throw Error('工艺品级不明，旧件仍可用原镶拆入口')
 if(n>t.max)throw Error('当前工艺上限为'+ITEM_GRADES[t.max-1]+'，不能加工「'+grade+'」')
 return n
}
function unique(t:Task,uid?:string){
 if(!uid)return
 const n=stock().reduce((n,it)=>n+(it.jewel?.uid===uid?it.quantity:0)+(it.gems?.filter(g=>g.jewel?.uid===uid)?.length??0),0)
 if(n+Number(t.s.career?.lamp?.loan?.jewel?.uid===uid)+(t.s.work?.clip?.gem.jewel?.uid===uid?1:0)!==1)throw Error('工艺编号重复，无法核对原物')
}
export function check(t:Task,id?:string,worn=false){
 const all=stock().filter(i=>id&&i.id===id)
 if(all.length!==1)throw Error('请选择明确的实物，编号不能重复')
 const it=all[0]
 if(!isMaterialAvailable(it,worn)||it.tags?.some(x=>/^(借件|封签样|封签练料|教学样品|寄存|托管|专属绑定|剧情绑定|任务专属|不可分解|已上架)$/.test(x))||
  useEnhance.getState().session?.itemId===id||useCraft.getState().session.inputs.some(x=>x.itemId===id))throw Error('请先卸下、解锁并核对物品。借件、在制品和寄存物不能使用')
 if(it.id===useSkillTree.getState().progress.B1?.miefa?.weapon||it.craft?.corrupted)throw Error('传承武器或已封闭的装备不能加工')
 if(!t.checked.has(it.id)){
  t.checked.add(it.id)
  unique(t,it.jewel?.uid)
  for(const g of it.gems??[])unique(t,g.jewel?.uid)
  t.proof.push(JSON.stringify([it.id,it.quantity,materialFingerprint(it)]))
 }
 return it
}
export function body(t:Task,id=t.o.body,worn=false){
 const it=check(t,id,worn)
 assertEquipmentCurrent(it)
 if(!isGear(it)||!Number.isSafeInteger(socketsOf(it))||socketsOf(it)<(it.gems?.length??0)||
    (it.gems!=null&&!Array.isArray(it.gems)))throw Error('装备类别或孔位异常')
 if(!it.gems?.length&&gemEffectBlocks(it.effect).length)throw Error('旧装备仅有加成文字，不能凭文字覆盖或退还实物')
 if(isBrokenDurability(it.durability)&&!['safe','remove'].includes(t.o.action))throw Error('破损装备请先修复')
 if(it.quantity>1&&(it.enchant||it.smith))throw Error('带有署名的装备堆请先核对单件')
 return it
}
export function at(it:Item,index?:number){
 if(index==null||!Number.isSafeInteger(index)||!it.gems?.[index])throw Error('请选择现有的宝石孔')
 const g=it.gems[index]
 itemFromGem(g)
 return g
}
export function fits(it:Item,g:Gem,adding=true){
 if(adding&&(it.gems?.length??0)>=socketsOf(it))throw Error('目标没有空孔，请先打孔或取下宝石')
 if(!gemFitsSlot(it.category,g.slot))throw Error('请改选能镶嵌到'+it.category+'的宝石')
}
export function material(it:Item):Material{
 return {itemId:it.id,gradeDesc:it.gradeDesc,name:it.name,category:it.category,qty:1,itemFingerprint:materialFingerprint(it)}
}
export function stone(t:Task,i=0,raw=false){
 const it=check(t,t.o.stones?.[i])
 if(raw?(it.category!=='材料'||it.jewel?.kind!=='rough'):(it.category!=='宝石'||it.jewel&&it.jewel.kind!=='stone'))throw Error(raw?'请选有工会记录的原石':'请选择一枚成石')
 tier(t,it.gradeDesc)
 if(it.gems?.length||it.smith||it.enchant||it.alchemy||it.molianBinding)throw Error('多重工艺物品无法作为普通宝石投入')
 t.q.rows.push(label(it)+' ×1 · '+it.effect)
 return it
}
export function ordinary(it:Product){
 if(it.tags?.some(t=>/自定义|传承|唯一|剧情|绑定|任务/.test(t))||it.acquisition==='自定义'||
   /断魂影之石|狩环|星界宝石|灵魂宝石/.test(it.name)||it.jewel?.fixed&&it.jewel?.anonymous)
  throw Error('自定义、传承和特殊作品可以原样镶拆，不能作为本次加工的原料')
 if(!it.jewel&&!it.gemAttr)throw Error('未知属性不能作为本次加工的原料')
}
export function single(it:Product){
 ordinary(it)
 const attr=it.gemAttr
 const def=exactGemPool(it.gradeDesc).find(d=>d.attr===attr)
 const found=/^([^+]+)\+(\d+)$/.exec(it.effect??'')
 if(!def||!found||found[1]!==attr||(it.gemSlot??'通用')!==def.slot||it.numeric||it.condBonus||
  it.activeEffect||it.effectDetail||it.affix)throw Error('仅能处理部位匹配且可核验的单项整数石')
 const n=gradeToNum(it.gradeDesc)
 const lo=Number(def.gen(n,()=>0).split('+')[1]),hi=Number(def.gen(n,()=>.999999).split('+')[1])
 const value=+found[2]
 if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||value<lo||value>hi)throw Error('数值不在可核验区间')
 return {attr:def.attr,value,lo,hi}
}
export function copyStone(it:Item):Product{
 const {id:_id,addedAt:_date,...rest}=it
 return {...rest,quantity:1,equipped:false}
}
export function mark(t:Task,source:string[],kind:JewelMark['kind']='stone',before?:JewelMark):JewelMark{
 const p=t.p
 const draft=t.s.prints.find(x=>x.id===p?.id)
 return {
  uid:before?.uid??nextJewelId(),author:before?.kind==='stone'?before.author:t.author,kind,source:source.slice(0,6),
  effect:p?.effect??'stone',plan:p?.id,design:p?.name,version:draft?.version??1,color:p?.color,
  margin:kind==='stone'?1:undefined,line:before?.line,affinity:before?.affinity,
 }
}
export function fitName(t:Task,fallback:string){
 return t.p&&t.p.id!==t.p.effect?t.p.name:fallback
}
export function setText(it:Item){
 return label(it)+' · 已占 '+(it.gems?.length??0)+'/'+socketsOf(it)+' 孔'
}
export function affix(t:Task,equip:Item,index:number,other:Gem){
 const gems=equip.gems!.map((g,i)=>index===i?other:g)
 counts(t,[[equip,gems]])
 return ()=>saveMounts(splitEquipmentUnit(equip),gems)
}
/** 对比“若穿上这批装备”，不把临时穿戴写入背包。 */
export function counts(t:Task,edits:[Item,Gem[]][]){
 const sets=useGemSets.getState().sets
 const others=stock().filter(it=>it.equipped&&!edits.some(([old])=>it.id===old.id||old.equipSlot&&old.equipSlot===it.equipSlot))
 const before=collectSetCounts([...others,...edits.map(([old])=>({gems:old.gems}))],sets)
 const after=collectSetCounts([...others,...edits.map(([,gems])=>({gems}))],sets)
 const rows:string[]=[]
 for(const def of sets){
  const x=before[def.key]||0,y=after[def.key]||0
  if(x===y)continue
  rows.push(def.name+' '+x+'→'+y+' 件'+def.tiers.filter(t=>(t.need<=x)!==(t.need<=y)).map(t=>(x<y?' · 获得 ':' · 失去 ')+t.bonus).join(''))
 }
 t.q.rows.push('按选定装备共同穿戴估算 · '+(rows.join('；')||'套装件数不变'))
}
