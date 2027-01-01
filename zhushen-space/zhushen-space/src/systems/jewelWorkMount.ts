import { gradeToNum, socketsOf, MAX_SOCKETS } from '../store/itemStore'
import { gemFromItem, mountPrice, drillCost, drillRate, safeRemoveCost, SHATTER_CHANCE, itemFromGem } from './gemEngine'
import { addProduct } from './manufacturingCommon'
import { splitEquipmentUnit } from './equipmentSettlement'
import { settleGemDrill, saveMounts } from './gemSettlement'
import { facetStat } from './jewelWorkCut'
import { at,body,charge,counts,fee,fits,label,mark,material,setText,stock,stone,tier,
 type Run,type Task,type Gem,type Item } from './jewelWorkCommon'
import type { JewelFacet } from './jewelTypes'

function without(it:Item,i:number){return it.gems!.filter((_,j)=>i!==j)}
function free(g:Gem){return {...g,jewelTray:undefined,jewelArray:undefined}}
function restore(g:Gem){
 const z=g.jewel
 if(!z||!z.normal||!z.facet)throw Error('切面原数缺失')
 return {...g,statText:facetStat(itemFromGem(g),false),jewel:{...z,face:'normal' as const},jewelArray:undefined}
}

/** 选入同类攻防面时先列明会回退的穿戴石；不能悄悄修改已锁定的装备。 */
export function switchFace(t:Task):Run{
 const {o,q}=t
 const source=body(t,o.body,true)
 const g=at(source,o.slot),z=g.jewel
 if(!z?.facet||z.kind!=='stone'||z.fixed||!o.face||o.face===z.face||
   (o.face!=='normal'&&o.face!==z.facet&&!(z.effect==='c5'&&!z.restricted&&g.attr==='生命'&&(o.face==='lamp'||o.face==='guard'))))throw Error('该石不支持切换到指定面')
 const face=o.face
 const jewel={...z,face,facet:face==='normal'?z.facet:face}
 const next:Gem={...g,jewel,statText:facetStat({...itemFromGem(g),jewel},face!=='normal'),jewelArray:undefined}
 const others:Item[]=source.equipped&&face!=='normal'&&face!=='lamp'?stock().filter(it=>
  it.id!==source.id&&it.equipped&&it.gems?.some(v=>v.jewel?.face===face)).map(it=>body(t,it.id,true)):[]
 const edits:[Item,Gem[]][]=[source,...others].map(it=>[it,it.gems!.map((v,i)=>{
  if(it.id===source.id&&i===o.slot)return next
  if(face==='guard'||face==='pierce'){
   if(v.jewel?.face===face){
    q.rows.push(label(it)+' · '+v.name+' → 常态')
    return restore(v)
   }
  }
  return v
 })])
 q.title='切面 · '+label(source)+' 孔 '+(o.slot!+1)
 q.detail=g.name+' · '+g.statText+' → '+next.statText+'，'+({normal:'常态',guard:'护身',pierce:'开缝',lamp:'隐灯'}[face])+
  (q.rows.length?'。'+q.rows.join('；'):'')
 q.loss=g.jewelArray?'原挡潮配列解除':'离战切换，无额外消耗'
 return ()=>{for(const [it,gems] of edits) saveMounts(splitEquipmentUnit(it),gems)}
}
export function drill(t:Task):Run{
 const it=body(t)
 const n=socketsOf(it)
 if(n>=MAX_SOCKETS)throw Error('已达六孔上限')
 t.q.title=(t.p?'纸上排孔':'打孔')+' · '+setText(it)
 const cost=drillCost(n)
 t.q.loss='失败照扣 '+cost+' 乐园币，不损宝石'
 t.q.detail='第 '+(n+1)+' 孔成功率 '+Math.round(drillRate(n)*100)+'% · 只尝试一次'
 if(t.p){t.q.preview=true;t.q.detail+='。纸上预览不扣费，不写入孔位，实际需 '+cost+' 乐园币'}
 else{
  t.q.cost=cost
  t.q.rows.push('沿用强化面板打孔费 '+cost+' 乐园币')
 }
 return ()=>settleGemDrill(it)?'打孔成功，现有 '+(n+1)+' 孔':'打孔失败，孔数不变'
}

export function mount(t:Task):Run{
 const {p,q}=t
 const it=body(t),input=stone(t)
 const gem=gemFromItem(input)
 fits(it,gem)
 const code=p!.effect
 if(code==='m2')charge(t,'随件护托预付',fee(gem.tier,.25))
 if(code==='m2b')charge(t,'快拆预付',safeRemoveCost(gem.tier))
 const custom=input.tags?.includes('自定义')||input.acquisition==='自定义'
 if(custom)t.ignoreProgress=true
 q.detail=setText(it)+' → 孔 '+((it.gems?.length??0)+1)+' · '+gem.name+' '+gem.statText
 q.loss='从背包取出一枚装入本件，不发副本'
 if(code==='m2')q.rows.push('本次装配拆回 '+fee(gem.tier,.30)+' 乐园币，仅限一次')
 if(code==='m2b')q.rows.push('预付后可在灯匠委托转入灯座或在本工坊无损取回一次')
 if(custom)q.rows.push('自由作品保留原效，不计职业制作')
 t.inputs.push(material(input))
 counts(t,[[it,[...(it.gems??[]),gem]]])
 return ()=>{
  if(!gem.jewel&&!custom)gem.jewel=mark(t,[input.id])
  if(code==='m2'||code==='m2b')gem.jewelTray=code==='m2'?'guard':'quick'
  saveMounts(splitEquipmentUnit(it),[...(it.gems??[]),gem])
 }
}
export function removal(t:Task):Run{
 const {q,o}=t,source=body(t)
 const gem=at(source,o.slot)
 const safe=o.action==='safe'
 const rate=mountPrice(gem)
 q.title=(safe?'无损取出':'普通剥离')+' · '+label(source)
 q.detail='孔 '+(o.slot!+1)+' · '+gem.name+' · '+gem.statText
 const gems=without(source,o.slot!)
 counts(t,[[source,gems]])
 if(safe)charge(t,gem.jewelTray?'护托结清':'里德无损',rate)
 q.loss=(safe?'完整回包':'碎石率 '+Math.round(SHATTER_CHANCE*100)+'%，碎裂不补发')+(gem.jewelTray?'，本次护托失效':'')
 return ()=>{
  const shattered=!safe&&Math.random()<SHATTER_CHANCE
  saveMounts(splitEquipmentUnit(source),gems)
  if(!shattered)addProduct({...itemFromGem(gem),acquisition:safe?'无损剥离':'普通剥离'})
  return shattered?'宝石碎裂，装备保留':'原石完整回包'
 }
}

export function transfer(t:Task):Run{
 const {s,o,p,q}=t,origin=body(t)
 const stone=at(origin,o.slot)
 const n=tier(t,stone.tier)
 if(n>10||stone.original?.tags?.some(v=>/传承|唯一|任务|专属/.test(v)))throw Error('仅限史诗及以下普通石，其他请走里德无损')
 if(stone.original?.tags?.includes('自定义'))t.ignoreProgress=true
 const clip=p!.effect==='m3b'
 if(clip&&s.work?.clip)throw Error('封存夹已占用，请先归还或转入其他装备')
 const destination=clip?undefined:body(t,o.target)
 if(destination?.id===origin.id)throw Error('请选择另一件目标装备')
 const g=free(stone)
 const removals=without(origin,o.slot!)
 const additions=[...(destination?.gems??[]),g]
 const edits:[Item,Gem[]][]=[[origin,removals]]
 if(destination){fits(destination,g);edits.push([destination,additions])}
 counts(t,edits)
 charge(t,'工会转镶凭据',fee(g.tier,.55))
 q.detail=label(origin)+' 孔 '+(o.slot!+1)+' · '+g.name+' → '+(destination?setText(destination):'单格封存夹')
 q.loss='原孔移除，护托失效'+(clip?' · 夹内不计属性，回包补 '+(safeRemoveCost(g.tier)-q.cost)+' 乐园币':' · 不另发背包物品')
 return ()=>{
  for(const [it,gems] of edits)saveMounts(splitEquipmentUnit(it),gems)
  if(clip)(s.work??={}).clip={gem:g,body:origin.id,paid:q.cost}
 }
}
export function releaseClip(t:Task):Run{
 const {s,o,q}=t
 const held=s.work?.clip
 if(!held)throw Error('封存夹为空')
 const g=held.gem
 const dest=o.action==='return'?undefined:body(t,o.target)
 if(g.jewel?.uid&&stock().some(it=>it.jewel?.uid===g.jewel?.uid||it.gems?.some(v=>v.jewel?.uid===g.jewel?.uid)))
  throw Error('发现重复的工艺编号，请核对实物')
 q.title=dest?'夹具归位':'取回封存'
 q.detail=g.name+' · '+g.statText+' → '+(dest?setText(dest):'背包')
 q.loss='消耗封存夹内原物，不重复发放'
 const gems=[...(dest?.gems??[]),g]
 if(dest){
  if(s.pause&&dest.id!==held.body)throw Error('暂停时只能原路归位或回包')
  fits(dest,g)
  counts(t,[[dest,gems]])
 }else charge(t,'补足无损差价',safeRemoveCost(g.tier)-held.paid)
 return ()=>{
  if(dest)saveMounts(splitEquipmentUnit(dest),gems)
  else addProduct(itemFromGem(g))
  delete s.work!.clip
 }
}

export const faceNames:Record<JewelFacet|'normal',string>={normal:'常态',pierce:'开缝',guard:'护身',lamp:'隐灯'}
export const facetName=(g:Gem)=>faceNames[g.jewel?.face??'normal']
export const canMove=(g:Gem)=>gradeToNum(g.tier)<=10
