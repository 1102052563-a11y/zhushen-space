import { gradeToNum, type GemSlotKind } from '../store/itemStore'
import { exactGem, exactGemPool, gemFromItem, itemFromGem, nextGrade, safeRemoveCost, stabilizerCost } from './gemEngine'
import { addProduct, validateMaterials } from './manufacturingCommon'
import { saveMounts } from './gemSettlement'
import { splitEquipmentUnit } from './equipmentSettlement'
import { polish } from './jewelWorkCut'
import { at, body, charge, counts, fee, fitName, fits, label, mark, material, ordinary, stone, tier,
 type Item,type Product, type Run, type Task } from './jewelWorkCommon'

export const transmute:Record<string,string>={
 '基础攻击':'护甲穿透','基础防御':'伤害减免','力量':'暴击伤害','敏捷':'暴击率',
}

function target(grade:string,attr:string){
 const d=exactGemPool(grade).find(d=>d.attr===attr)
 if(!d)throw Error('目标属性在新档不存在，不自动改抽。暗金可改用「越阶换相」或「守旧合磨」')
 const n=gradeToNum(grade)
 return {attr,slot:d.slot,interval:d.gen(n,()=>0)+' 至 '+d.gen(n,()=>.999999)}
}

function trial(t:Task,items:Item[]):Run{
 validateMaterials(items.map(material),false)
 const [a,b]=items
 const unknown=items.some(it=>it.tags?.includes('自定义')||!exactGemPool(it.gradeDesc).some(d=>d.attr===it.gemAttr))
 const grade=nextGrade(a.gradeDesc)
 const def=exactGemPool(grade).find(d=>d.attr===a.gemAttr)
 const reason=a.gradeDesc!==b.gradeDesc?'品级不同':grade===a.gradeDesc||a.gradeDesc==='永恒'?'已达上限':!def?'升档后失去原词条':
   t.o.priority&&def.slot!=='通用'&&def.slot!==t.o.priority?'部位不合':''
 const status=reason?'相斥':unknown?'未知，停止试合':'相容'
 charge(t,'试纸',fee(a.gradeDesc,.08))
 t.q.detail=status+(reason?' · '+reason:'')+'。两枚原物均保留，不产出宝石'
 if(t.p!.effect==='s1'&&!reason&&!unknown)t.q.rows.push('加入第三枚同档后可试 '+grade+' · '+def!.slot+' · '+def!.attr)
 if(unknown)t.ignoreProgress=true
 return ()=>{}
}

export function fusion(t:Task):Run{
 const {o,p,q}=t,code=p!.effect
 const inPlace=code.startsWith('s4')
 const pair=code.startsWith('s1')||code==='s3b'
 const gear=inPlace?body(t):undefined
 const anchor=gear&&at(gear,o.slot)
 const inputs=Array.from({length:pair||anchor?2:3},(_,i)=>stone(t,i))
 if(code.startsWith('s1'))return trial(t,inputs)
 const all:Product[]=anchor?[itemFromGem(anchor),...inputs]:inputs
 const [first]=all,from=first.gradeDesc
 const n=tier(t,from)
 for(const x of all){
  ordinary(x)
  if(x.gradeDesc!==from)throw Error('投入的宝石必须处于同一品级')
 }
 if(gear&&anchor)q.rows.unshift(label(gear)+' · 孔 '+(o.slot!+1)+' · '+anchor.name+' · '+anchor.statText)
 t.inputs.push(...inputs.map(material))
 if(code==='s3b'){
  if(!first.gemAttr||first.gemAttr!==all[1].gemAttr)throw Error('守旧合磨需要同档同属宝石')
  return polish(t,inputs[0])
 }
 if(n>=14)throw Error('已达职业升品上限，保留原物')
 const grade=nextGrade(from)
 tier(t,grade)
 let attr=first.gemAttr??''
 let slot:GemSlotKind|undefined
 const same=all.every(x=>x.gemAttr===attr)
 const across=from==='暗金'&&!exactGemPool(grade).some(d=>d.attr===attr)
 if(code==='s2b'){
  slot=o.priority
  if(!slot||!exactGemPool(grade,slot).length)throw Error('请选择目标部位')
  charge(t,'定座费',fee(from,.12))
 }else if(o.mode==='three'&&code==='s2'){
  if(n>7||!['生命','基础防御','体质'].every(a=>all.some(it=>it.gemAttr===a&&it.gemSlot===target(from,a).slot)))
   throw Error('三灯合一限白至金色，需要同档的生命、基础防御、体质各一')
  attr='生命'
  charge(t,'具名稳定剂',stabilizerCost(from))
 }else if(code==='s3'||(across&&inPlace&&o.mode==='cross')){
  if(!across||!Object.hasOwn(transmute,attr))throw Error('仅暗金的基础攻击、基础防御、力量、敏捷支持换相')
  q.rows.push('原方向 '+attr+' → '+transmute[attr])
  attr=transmute[attr]
  charge(t,'换相稳定剂',stabilizerCost(from))
  charge(t,'换相工费',fee(from,.12))
 }else{
  if(!same)charge(t,'定向稳定剂',stabilizerCost(from))
  else q.rows.push('三同属免稳定剂')
 }
 const locked=slot?undefined:target(grade,attr)
 const pool=exactGemPool(grade,slot)
 const fixed=code==='s5b'
 const median=(a:string)=>exactGem(grade,a,()=>.5).item
 const sample=locked?median(attr):undefined
 q.detail=grade+' · '+(locked?locked.slot+' '+(fixed?sample!.effect:locked.interval)+' · 套属按目标属性重算':
  slot+' · 随机一项 '+pool.map(d=>d.attr).join('、'))
 q.loss='三颗原石耗尽，仅产出一枚新宝石，不继承旧副属性、切面、护托或回声'
 if(gear&&sample){
  const preview=gemFromItem({...sample,id:'preview',addedAt:0})
  fits(gear,preview,false)
  charge(t,'原位工费',fee(from,.18))
  if(code==='s4b'){
   charge(t,'留座拆合 · 无损取出',safeRemoveCost(grade))
   q.detail+='。原孔留空，成石进背包'
  }else q.detail+='。在原孔落石，背包不另发'
  counts(t,[[gear,gear.gems!.flatMap((g,i)=>i!==o.slot?[g]:code==='s4'?[preview]:[])]])
 }
 if(code==='s5')q.detail+='。佩戴参与三类不同事件后可定型一次'
 if(fixed)q.detail+='。中值永久定型'
 return ()=>{
  const a=locked?attr:pool[Math.floor(Math.random()*pool.length)].attr
  const item=fixed?median(a):exactGem(grade,a).item
  const sources=inputs.map(it=>it.jewel?.uid??it.id)
  if(anchor)sources.unshift(anchor.jewel?.uid??gear!.id+'#'+o.slot)
  const z=mark(t,sources)
  if(code.startsWith('s5')){
   z.echo=[];z.sealed=fixed;z.margin=0
   item.name=p!.name
  }
  item.name=fitName(t,o.mode==='three'&&code==='s2'?'三灯合一':item.name)
  item.jewel=z
  item.acquisition='宝石工坊'
  if(gear){
   const g=gemFromItem({...item,id:z.uid,addedAt:0})
   const row=gear.gems!.flatMap((old,i)=>i!==o.slot?[old]:code==='s4'?[g]:[])
   saveMounts(splitEquipmentUnit(gear),row)
  }
  if(!gear||code==='s4b') addProduct(item)
  return '得到 '+item.name+' · '+item.effect
 }
}
export function echoEnd(t:Task):Run{
 const gear=body(t),g=at(gear,t.o.slot),z=g.jewel
 if(z?.effect!=='s5'||z.sealed||new Set(z.echo??[]).size<3)throw Error('请选择已积满三类回声且未定型的母晶')
 const attr=t.o.mode==='turn'?t.o.attr??'':g.attr
 if(attr!==g.attr&&(!exactGemPool(g.tier,g.slot).some(d=>d.attr===attr)))throw Error('只能换成同部位合法属性')
 const item=exactGem(g.tier,attr,()=>.5).item
 const next=attr===g.attr?{...g}:gemFromItem({...item,id:g.gemId,addedAt:0})
 next.name=g.name
 next.jewel={...z,sealed:true}
 fits(gear,next,false)
 t.q.title='回声定型 · '+label(gear)
 t.q.detail=g.statText+' → '+next.statText+'。'+z.echo!.join('、')
 t.q.loss='回声母晶永久定型，不能再次选择'
 const gems=gear.gems!.map((x,i)=>i===t.o.slot?next:x)
 counts(t,[[gear,gems]])
 return ()=>saveMounts(splitEquipmentUnit(gear),gems)
}
