import { useGemSets } from '../store/gemSetStore'
import { useNpc } from '../store/npcStore'
import { setForGem } from './gemSets'
import { itemFromGem,safeRemoveCost,stripGemEffect } from './gemEngine'
import { materialFingerprint } from './manufacturingCommon'
import { saveMounts } from './gemSettlement'
import { at,body,charge,counts,fee,fits,label,ordinary,single,tier,
 type Gem,type Item,type Run,type Task } from './jewelWorkCommon'
import { facetStat } from './jewelWorkCut'
import type { JewelLayout } from './jewelWorkTypes'

function companion(id?:string){
 const npc=id&&useNpc.getState().npcs[id]
 if(!npc||!npc.name||npc.isDead||npc.id==='B1'||npc.id!==id)throw Error('请从尚在世的角色中指定一位')
 return npc
}

function read(t:Task,choices:{body:string;slot:number}[]){
 if(choices.length<2||choices.length>6)throw Error('请选择 2 至 6 个实际孔位')
 const now=choices.map(x=>{
  if(!x.body)throw Error('请补全装备编号')
  const it=body(t,x.body)
  if(it.quantity!==1)throw Error('计划只接受单件装备')
  const g=at(it,x.slot)
  ordinary(itemFromGem(g))
  tier(t,g.tier)
  if(g.jewel?.kind!=='stone'||!g.jewel.uid)throw Error('请先用软托试镶登记此孔的实际宝石')
  const stamp=materialFingerprint({...it,effect:stripGemEffect(it.effect),gems:undefined})
  return {...x,g,it,uid:g.jewel.uid,label:label(it)+' · 孔 '+(x.slot+1),stamp}
 })
 if(new Set(now.map(r=>r.uid)).size!==now.length)throw Error('一颗宝石只能占一个计划位')
 return now
}

function shield(t:Task,now:ReturnType<typeof read>):Run{
 if(now.length!==3||new Set(now.map(r=>r.body)).size!==1)throw Error('请在同一件防具上选三枚已登记的宝石')
 const ally=companion(t.o.ally),[{it,g,slot}]=now
 if(it.category!=='防具'||g.attr!=='生命'||g.slot!=='防具'||tier(t,g.tier)>8)
  throw Error('第一孔请放入暗金及以下的生命防具石')
 if(it.gems?.some((x,i)=>x.jewelArray||i!==slot&&x.jewel?.face==='guard'))throw Error('请先解除原配列或切回其他护身面的常态')
 const sets=useGemSets.getState().sets
 if(!sets.some(z=>z.key==='bulwark')||now.slice(1).some(({g:x})=>
  (x.set&&sets.some(z=>z.key===x.set)?x.set:setForGem(x.attr,sets))!=='bulwark'))
  throw Error('后两孔需要不灭壁垒套属的宝石')
 const base=itemFromGem(g)
 const z={...g.jewel!}
 if(!z.facet){
  if(z.margin!==1||z.fixed||z.echo)throw Error('主石无磨量，请改用护身切面石')
  const n=single(base).value
  z.normal=g.statText
  z.facet='guard'
  z.effect='m4'
  z.delta=n-Math.floor(n*.8)
 }else if(z.facet!=='guard'||!['c3','c5'].includes(z.effect))throw Error('主石切面不符')
 z.face='guard'
 const target=facetStat({...base,jewel:z},true)
 const array={units:now.map(x=>x.uid),ally:ally.id,active:true}
 const next=it.gems!.map((x,i)=>i!==slot?x:{...g,statText:target,jewel:z,jewelArray:array})
 t.q.detail='挡潮 · '+ally.name+' 出战时首个重创单体直击抵消至多 '+z.delta+'，不超过同伴生命上限的 4%'
 t.q.loss=g.statText+' → '+target+'，替代自身护身。配列拆散失效'
 t.q.rows.push(...now.map(x=>x.label+' · '+x.g.name))
 return ()=>saveMounts(it,next)
}

function key(t:Task){
 const k=t.o.layout
 if(k!=='travel'&&k!=='shore')throw Error('请选择随行或留守装配单')
 return k
}
function plan(t:Task):Run{
 const {s,o,p,q}=t
 const now=read(t,o.placements??[])
 if(p!.effect==='m4')return shield(t,now)
 const scatter=p!.effect==='m4b'
 if(scatter&&(now.length!==3||new Set(now.map(x=>x.body)).size!==3))throw Error('散列托需要来自三件不同装备的三个孔')
 const k=scatter?'order':key(t)
 const name=scatter?'散列托':k==='travel'?'随行':'留守'
 const source=o.sequence??now.map((_,i)=>scatter?(i+1)%now.length:i)
 if(source.length!==now.length||new Set(source).size!==now.length||source.some(i=>!Number.isInteger(i)||!now[i]))
  throw Error('请为每个目标安排唯一的一颗原石')
 const seats=now.map(({body,label,slot,it,stamp},i)=>{
  const {uid,g}=now[source[i]]
  fits(it,g,false)
  q.rows.push(label+' ← '+g.name+' '+g.statText+' · '+uid)
  return {body,label,slot,stamp,uid}
 })
 if(!scatter){
  const other=k==='travel'?s.work?.shore:s.work?.travel
  const same=(x:JewelLayout)=>x.seats.length===seats.length&&seats.every(r=>x.seats.some(a=>a.body===r.body&&a.slot===r.slot)&&x.seats.some(a=>a.uid===r.uid))
  if(other&&!same(other))throw Error('随行与留守须使用同一批孔位与实物，请先撤下旧单')
  if(s.work?.gift&&same(s.work.gift))throw Error('这一组装配单已移交学徒，无法再次登记快捷换装')
 }
 const entry:JewelLayout={name,author:t.author,seats}
 q.detail='记录「'+name+'」 · '+t.author+'，共 '+seats.length+' 孔'
 q.loss=(s.work?.[k]?'覆盖同名装配单。':'')+'本次只保存顺序，执行时逐孔计费'
 return ()=>{(s.work??={})[k]=entry}
}

function recall(t:Task):Run{
 const {s,o,q}=t
 const layout=s.work?.[o.action==='scatter'?'order':key(t)]
 if(!layout)throw Error('请先保存装配单')
 const now=read(t,layout.seats)
 const edits=new Map<Item,Gem[]>()
 if(new Set(layout.seats.map(x=>x.uid)).size!==now.length)throw Error('装配单编号冲突')
 let n=0
 for(const [i,row] of now.entries()){
  const goal=layout.seats[i]
  const from=now.find(r=>r.uid===goal.uid)
  if(row.stamp!==goal.stamp||!from)throw Error('装备或孔内原石发生变化，请重新登记整单')
  if(row.uid===goal.uid)continue
  const {it,slot}=row,{g}=from
  fits(it,g,false)
  if(!edits.has(it))edits.set(it,[...it.gems!])
  edits.get(it)![slot]={...g,jewelTray:undefined,jewelArray:undefined}
  const cost=tier(t,g.tier)<=10?fee(g.tier,.55):safeRemoveCost(g.tier)
  charge(t,row.label+' · '+row.g.name+' → '+g.name,cost)
  n++
 }
 q.title=layout.name+' · 整单换座'
 q.detail=n?'核对 '+now.length+' 孔，移动 '+n+' 枚原石':'已与装配单一致'
 q.loss='移位解除随件护托和相关配列，其余孔原样保留'
 if(!n)q.preview=true
 counts(t,[...edits])
 return ()=>{for(const [it,gems] of edits)saveMounts(it,gems)}
}

export function layout(t:Task):Run{
 const {o,q,s}=t
 if(o.action==='releaseArray'){
  const it=body(t),g=at(it,o.slot)
  if(!g.jewelArray)throw Error('请选配列主石')
  q.title='解除挡潮 · '+label(it)
  q.detail=g.name+(g.jewel?.effect==='m4'?' 恢复常态':' 恢复自身护持')
  q.loss='同伴不再受配列保护'
  return ()=>saveMounts(it,it.gems!.map((x,i)=>i===o.slot?{...x,jewelArray:undefined}:x))
 }
 if(o.action==='discard'||t.p?.effect==='m5b'){
  const k=key(t),entry=s.work?.[k]
  if(!entry)throw Error('本装配单尚未登记')
  if(o.action==='discard'){
   q.title='撤下装配单'
   q.detail=entry.name
   q.loss='仅清除这张装配单，装备和宝石原位保留'
   return ()=>{delete s.work![k]}
  }
  const student=companion(o.student)
  if(s.work?.gift)throw Error('本期星图已有学徒受领')
  const now=read(t,entry.seats)
  if(entry.seats.some((x,i)=>now[i].stamp!==x.stamp||!now.some(r=>r.uid===x.uid)))throw Error('原件缺失或有变，不能移交')
  q.detail=entry.name+'星图 → '+student.name+' · 学徒自行备石备装'
  q.loss='永久取消本单快捷换装，不移交实物'
  return ()=>{s.work!.gift={...entry,student:student.id};delete s.work![k]}
 }
 return o.action==='make'?plan(t):recall(t)
}
