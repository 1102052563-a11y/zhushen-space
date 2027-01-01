import { useRef, useState } from 'react'
import { ITEM_GRADES, useItems, type InventoryItem as Item, type SocketedGem as Gem } from '../store/itemStore'
import { useNpc } from '../store/npcStore'
import { jewelBlock,jewelPlans } from '../systems/jewel'
import { roughAttrs,roughGrades } from '../systems/jewelRough'
import { exactGemPool,GEM_SLOTS,mountPrice } from '../systems/gemEngine'
import { quoteJewelWork,commitJewelWork,jewelCeiling,type JewelOrder,type JewelQuote } from '../systems/jewelWork'
import { isGear,label,setText } from '../systems/jewelWorkCommon'
import { facetName,faceNames } from '../systems/jewelWorkMount'
import type { JewelPlan,JewelProps } from '../systems/jewelTypes'

type Execute=JewelProps['run']
type Change=(data:Partial<JewelOrder>)=>void
const describe=(g:Gem)=>[g.name,g.statText,g.jewel?.facet&&facetName(g),g.jewelTray==='guard'?'护托':g.jewelTray?'快拆托':'',
  g.jewelArray&&'挡潮',g.jewel?.uid?.slice(-6)].filter(Boolean).join(' · ')

function Check({o,run,text='预览工单'}:{o:JewelOrder;run:Execute;text?:string}){
 const [q,set]=useState<JewelQuote|string>()
 const show=useRef(false)
 const money=useItems(st=>st.currency.乐园币)
 function inspect(){
  try{show.current=true;set(quoteJewelWork(o))}catch(e){set(e instanceof Error?e.message:String(e))}
 }
 if(!q||typeof q==='string'||JSON.stringify(q.order)!==JSON.stringify(o))return <div>
  <button onClick={inspect}>{text}</button>
  {typeof q==='string'&&<div className="jw-warn" role="alert">{q}</div>}
 </div>
 return <section className="jw-card jw-order" ref={el=>{
   if(el&&show.current){show.current=false;el.scrollIntoView({block:'nearest'})}
  }} aria-live="polite" style={{flexBasis:'100%'}}>
  <div className="jw-title">{q.title}</div>
  {q.rows.map((row,i)=><div key={i} className="jw-muted">{row}</div>)}
  <div className="jw-ok">{q.detail}</div>
  {q.loss&&<div className="jw-warn">{q.loss}</div>}
  <div className="jw-line">
   {!q.preview&&<button className="jw-primary" disabled={money<q.cost} onClick={()=>{
    set(undefined)
    run(()=>commitJewelWork(q))
   }}>{money<q.cost?'余额不足':'确认办理'} · {q.cost.toLocaleString()} 乐园币</button>}
   <button onClick={()=>set(undefined)}>{q.preview?'收起':'取消'}</button>
  </div>
 </section>
}

function Pick({title,options,value,change}:{title:string;options:[string,string][];value?:string;change:(id:string)=>void}){
 return <label style={{display:'grid',gap:4,minWidth:0}}><span className="jw-muted">{title}</span>
  <select style={{width:'100%',minWidth:0,textOverflow:'ellipsis'}} value={value??''} onChange={e=>change(e.target.value)}>
   {!options.some(([id])=>id===value)&&<option value="">{options.length?'请选择':'暂无可选实物'}</option>}
   {options.map(([id,description],i)=><option key={id+i} value={id}>{description}</option>)}
  </select>
 </label>
}

function Supplies({run}:{run:Execute}){
 const [grade,setGrade]=useState('蓝色')
 const [attr,setAttr]=useState('生命')
 return <details className="jw-card">
  <summary>工会购料 · 原石与晶脂</summary>
  <div className="jw-grid">
   <Pick title="原石品级" options={roughGrades.slice(0,jewelCeiling()).map(v=>[v,v])} value={grade} change={setGrade}/>
   <Pick title="单项属性" value={attr} options={roughAttrs.map(v=>[v,v])} change={setAttr}/>
  </div>
  <div className="jw-muted">工会原石取区间中值。生命、基础攻击、智力原石分别带生命、火焰、幽邃亲和。</div>
  <div className="jw-line">
   <Check run={run} o={{action:'buy',grade,attr}} text="原石报价"/>
   <Check run={run} o={{action:'buy',mode:'medium'}} text="晶脂报价"/>
  </div>
 </details>
}

function BodyPick({gear,id,select,title='选择装备'}:{gear:Item[];id?:string;select:(id:string)=>void;title?:string}){
 return <Pick title={title} value={id} options={gear.map(x=>[x.id,setText(x)+(x.equipped?' · 已穿戴':'')])} change={select}/>
}

function Clip({s,gear,run}:{s:JewelProps['s'];gear:Item[];run:Execute}){
 const held=s.work?.clip
 const [target,set]=useState(held?.body)
 if(!held)return null
 return <section className="jw-card">
  <div className="jw-title">封存夹 · {describe(held.gem)}</div>
  <div className="jw-muted">预付 {held.paid} 乐园币，夹内不生效。{s.pause&&'暂停期间仅可原路归位或补差回包。'}</div>
  <BodyPick gear={s.pause?gear.filter(g=>g.id===held.body):gear} id={target} select={set} title="归位至"/>
  <div className="jw-line">
   <Check run={run} o={{action:'unclip',target}} text="转入空孔"/>
   <Check run={run} o={{action:'return'}} text="补差回包"/>
  </div>
 </section>
}

function Seats({o,patch,gear,effect}:{o:JewelOrder;patch:Change;gear:Item[];effect:string}){
 const npcs=useNpc(x=>x.npcs)
 const people:[string,string][]=Object.values(npcs).filter(x=>!x.isDead&&x.id!=='B1'&&x.name).map(x=>[x.id,x.name+' · '+x.id])
 const rows=gear.flatMap(it=>(it.gems??[]).map((g,slot)=>({g,body:it.id,slot,title:it.name+'〔'+it.id+'〕 孔 '+(slot+1)+' · '+describe(g)})))
 const places=o.placements??[]
 const qty=places.length
 const seq=o.sequence??places.map((_,i)=>effect==='m4b'?(i+1)%qty:i)
 function count(n:number){
  patch({placements:Array.from({length:n},(_,i)=>places[i]??{body:'',slot:0}),sequence:undefined})
 }
 return <>
  {effect.startsWith('m5')&&<Pick title="装配单" options={[['travel','随行'],['shore','留守']]} value={o.layout}
   change={v=>patch({layout:v as JewelOrder['layout']})}/>}
  {effect==='m5b'?<Pick title="接收星图的学徒" value={o.student} options={people} change={student=>patch({student})}/>:<>
   {effect==='m4'&&<>
    <div className="jw-muted">第一孔指定生命主石，其余两孔各用同件防具的不灭壁垒宝石。主石须有磨量或护身切面。</div>
    <Pick title="指定出战同伴" options={people} value={o.ally} change={ally=>patch({ally})}/>
   </>}
   {effect==='m5'&&<Pick title="计划孔数" options={[2,3,4,5,6].map(n=>[String(n),n+' 孔'])} value={String(qty)} change={v=>count(Number(v))}/>}
   {effect!=='m4'&&<div className="jw-muted">先选目标孔，再将各孔中的宝石分配给目标。每枚原石仅用一次。</div>}
   {places.map((pos,i)=><div key={i} className="jw-grid">
    <Pick title={'目标 '+(i+1)} value={String(rows.findIndex(r=>r.body===pos.body&&r.slot===pos.slot))}
     options={rows.map((r,j)=>[String(j),r.title])} change={v=>{
      const row=rows[Number(v)]
      if(row)patch({placements:places.map((r,j)=>i===j?{body:row.body,slot:row.slot}:r)})
     }}/>
    {effect!=='m4'&&<Pick title="装入哪颗" options={places.map((r,j)=>{
     const at=rows.find(x=>x.body===r.body&&x.slot===r.slot)
     return [String(j),'原位 '+(j+1)+(at?' · '+at.g.name:'')]
    })} value={String(seq[i])} change={v=>patch({sequence:seq.map((x,j)=>j===i?Number(v):x)})}/>}
   </div>)}
  </>}
 </>
}

function Slots({gear,o,patch,run,actions}:{gear:Item[];o:JewelOrder;patch:Change;run:Execute;actions:boolean}){
 const [attr,set]=useState('')
 const chosen=gear.find(x=>x.id===o.body)
 const g=chosen?.gems?.[o.slot??0]
 const source={body:o.body,slot:o.slot??0}
 return <>
  <Pick title="现有孔位" value={String(o.slot??0)} options={(chosen?.gems??[]).map((x,i)=>[String(i),'孔 '+(i+1)+' · '+describe(x)])}
   change={v=>patch({slot:Number(v)})}/>
  {actions&&<div className="jw-line">
   <Check run={run} o={{action:'drill',body:o.body}} text="扩孔"/>
   {g&&<>
    <Check run={run} o={{action:'safe',...source}} text={'无损取出 · '+mountPrice(g).toLocaleString()}/>
    <Check run={run} o={{action:'remove',...source}} text="普通剥离"/>
    {g.jewel?.facet&&!g.jewel.fixed&&g.jewel.effect!=='m4'&&<Check run={run} o={{action:'switch',...source,
     face:g.jewel.face==='normal'?g.jewel.facet:'normal'}} text={'切换至'+(g.jewel.face==='normal'?faceNames[g.jewel.facet]:'常态')}/>}
    {g.jewel?.effect==='c5'&&!g.jewel.restricted&&g.attr==='生命'&&<Check run={run} o={{action:'switch',...source,
     face:g.jewel.facet==='guard'?'lamp':'guard'}} text={g.jewel.facet==='guard'?'切换至隐灯':'切换至护身'}/>}
    {g.jewelArray&&<Check run={run} o={{action:'releaseArray',...source}} text="解除挡潮"/>}
   </>}
  </div>}
  {actions&&g?.jewel?.effect==='s5'&&<div className="jw-card">
   <div className="jw-title">回声母晶 · {g.jewel.sealed?'已定型':(g.jewel.echo?.length??0)+' / 3'}</div>
   <div className="jw-muted">{g.jewel.echo?.join('、')||'穿戴后参与实战、完成委托或复刻可记录回声。'}</div>
   {!g.jewel.sealed&&<><Pick title="永久定型" options={exactGemPool(g.tier,g.slot).map(x=>[x.attr,x.attr===g.attr?'保留现状':x.attr])}
    value={attr||g.attr} change={set}/><Check run={run} o={{action:'echo',...source,mode:attr?'turn':'keep',attr}} text="核对回声"/></>}
  </div>}
 </>
}

function Sheet({p,gear,items,run,seed,mount}:{p:JewelPlan;gear:Item[];items:Item[];run:Execute;seed?:string;mount:boolean}){
 const e=p.effect
 const [o,update]=useState<JewelOrder>(()=>{
  const first=gear.find(x=>x.id===seed)??gear.find(x=>!x.equipped)
  return {action:'make',plan:p.id,body:first?.id,slot:0,stones:seed&&items.some(x=>x.id===seed&&!isGear(x))?[seed]:[],
   layout:'travel',placements:Array.from({length:e==='m5'?2:3},()=>({body:'',slot:0}))}
 })
 const patch:Change=d=>update(prev=>({...prev,...d}))
 const positions=/^m[45]/.test(e)
 const inPlace=e.startsWith('s4')
 const raw=e.startsWith('c1')
 const slots=e[0]==='s'?(/^s1|^s3b|^s4/.test(e)?2:3):e.startsWith('c4')?2:/^c|^m1$|^m2/.test(e)?1:0
 const pool=items.filter(it=>raw?it.jewel?.kind==='rough':it.category==='宝石')
 return <>
  {((mount&&!positions)||inPlace)&&<>
   <BodyPick gear={gear} id={o.body} select={body=>patch({body,slot:0})}/>
   <Slots gear={gear} o={o} patch={patch} run={run} actions={mount}/>
   {e==='m3'&&<BodyPick gear={gear.filter(x=>x.id!==o.body)} id={o.target} select={target=>patch({target})} title="目标装备"/>}
  </>}
  {positions&&<Seats o={o} patch={patch} effect={e} gear={gear}/>}
  {Array.from({length:slots},(_,i)=>{
   const resin=e.startsWith('c4')&&i===1
   const list=resin?items.filter(x=>x.category==='材料'&&x.name==='晶脂'):pool
   const id=o.stones?.[i]
   const it=list.find(x=>x.id===id)
   return <div key={i}>
    <Pick title={resin?'晶脂':raw?'选入原石':inPlace?'辅石 '+(i+1):i?'辅石 '+i:'主石'} value={id}
     options={list.map(x=>[x.id,label(x)+' · '+(x.effect||'')+' ×'+x.quantity])}
     change={v=>{const stones=[...(o.stones??[])];stones[i]=v;patch({stones})}}/>
    {it&&<div className="jw-muted">{[it.gemSlot,it.effect,it.jewel?.affinity,it.jewel&&'剩余磨量 '+(it.jewel.margin??0),
     it.jewel?.design,it.jewel?.anonymous?'匿名':it.jewel?.author,it.jewel?.color,it.jewel?.uid].filter(Boolean).join(' · ')}</div>}
   </div>
  })}
  {e==='c1'&&<Pick title="切法" value={o.mode??'raw'} options={[['raw','顺纹 · 留磨量'],['cross','过裂 · 取高值']]}
   change={v=>patch({mode:v as JewelOrder['mode']})}/>}
  {['c3','c5'].includes(e)&&!p.facet&&<Pick title="特殊面" value={o.face??'auto'} options={[['auto','依主石选择护身或开缝'],['guard','护身'],['pierce','开缝'],['lamp','隐灯']]}
   change={v=>patch({face:v==='auto'?undefined:v as JewelOrder['face']})}/>}
  {p.facet&&<div>图纸指定切面 · {faceNames[p.facet]}</div>}
  {(e.startsWith('s1')||e==='s2b')&&<Pick title="指定部位" options={GEM_SLOTS.map(x=>[x,x])} value={o.priority} change={v=>patch({priority:v as JewelOrder['priority']})}/>}
  {(inPlace||e==='s2')&&<Pick title="催化方式" value={o.mode??'raw'} options={[['raw','保留主方向'],inPlace?['cross','暗金跨档换相']:['three','三灯合一 · 生命 / 基础防御 / 体质']]}
   change={v=>patch({mode:v as JewelOrder['mode']})}/>}
  <Check run={run} o={o} text={'核价 · '+p.name}/>
 </>
}

function Saved({s,run}:PickProps){
 return <>{(['travel','shore','order'] as const).map(k=>{
  const a=s.work?.[k]
  if(!a)return null
  return <section className="jw-card" key={k}>
   <div className="jw-title">{a.name} · {a.author}</div>
   {a.seats.map(x=><div key={x.uid} className="jw-muted">{x.label} ← {x.uid}</div>)}
   <div className="jw-line">
    <Check run={run} o={k==='order'?{action:'scatter'}:{action:'recall',layout:k}} text="逐孔核价"/>
    {k!=='order'&&<Check run={run} o={{action:'discard',layout:k}} text="撤下此单"/>}
   </div>
  </section>
 })}{s.work?.gift&&<div className="jw-muted">已移交「{s.work.gift.name}」星图 · {s.work.gift.student}</div>}</>
}
type PickProps={s:JewelProps['s'];run:Execute}
export function JewelWorkshop({s,run,planId,tab,usePlan:selectPlan,seed}:JewelProps){
 const items=useItems(st=>st.items)
 const gear=items.filter(isGear)
 const mount=tab==='镶拆'
 const list=jewelPlans(s).filter(x=>x.effect.startsWith('m')===mount)
 const p=list.find(x=>x.id===planId)??list.find(x=>s.learned[x.id]>=40)??list[0]
 const reason=jewelBlock(s,p)||(s.learned[p.id]>=40?'':'请先验收此图，再办理工单')
 return <>
  {mount&&<Clip s={s} run={run} gear={gear}/>}
  {s.pause?<div className="jw-muted">暂停中，封存物仍可取回。</div>:<>
   {!mount&&<Supplies run={run}/>}
   <section className="jw-card">
    <Pick title={'工艺图 · 当前可加工至'+ITEM_GRADES[jewelCeiling()-1]} value={p.id} change={selectPlan}
     options={list.map(x=>[x.id,(s.learned[x.id]>=40?'✓ ':'')+x.name+' · '+x.materials])}/>
    <div className="jw-muted">{p.description} {p.limit}</div>
    {reason&&<div className="jw-warn">{reason}</div>}
    {mount&&<div className="jw-muted">镶拆与移位前请卸下装备。切面可在穿戴时调整。</div>}
    <Sheet key={p.id+'/'+seed+'/'+s.revision} p={p} gear={gear} items={items} run={run} seed={seed} mount={mount}/>
   </section>
   {mount&&<Saved s={s} run={run}/>}
  </>}
 </>
}
