import { useRef, useState, type ReactNode } from 'react'
import { useItems, ITEM_GRADES, gradeToNum, type InventoryItem as Item } from '../store/itemStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { SUBPROF_TIERS, useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useCraft } from '../store/craftStore'
import { isMaterialAvailable } from '../systems/materialStock'
import { mechActive, mechBlock, mechDraft, mechPlans, mechTier } from '../systems/mechanic'
import { MECH_PLANS, MECH_ROUTES, mechLimits } from '../systems/mechanicCatalog'
import type { MechPlan, MechKit, MechState } from '../systems/mechanicTypes'
import { componentNames, kitName, mechComponent, mechReadyIssue, mountKind } from '../systems/mechanicWorkParts'
import { commitMechWork, mechCeiling, quoteMechWork, workNeeds, mechOps, type MechOrder, type MechQuote } from '../systems/mechanicWork'

type Btn=(o:MechOrder,label?:string,accent?:boolean)=>ReactNode
type Props={s:MechState;items:Item[];btn:Btn}
type Choice=[string,string]
const err=(e:unknown)=>e instanceof Error?e.message:String(e)
const label=(i:Item)=>i.name+'〔'+i.id+'〕 · '+i.gradeDesc
const id=(key?:string)=>key?.slice(-8)
const color={warn:'#efc886',ok:'#84e4c7'}

function Select({name,value,options,update}:{name:string;value?:string;options:Choice[];update:(v:string)=>void}){
 return <label style={{display:'grid',gap:4,minWidth:0}}><span className="mech-note">{name}</span>
  <select value={value??''} onChange={e=>update(e.target.value)} style={{minWidth:0,width:'100%',textOverflow:'ellipsis'}}>
   {!options.some(x=>x[0]===value)&&<option value="">{options.length?'请选择':'暂无可选项'}</option>}
   {options.map(([key,text],i)=><option key={key+'-'+i} value={key}>{text}</option>)}
  </select>
 </label>
}
function Grade({value,set}:{value:string;set:(v:string)=>void}){
 return <Select name="工会供料品级" value={value} options={ITEM_GRADES.slice(0,mechCeiling()).map(x=>[x,x])} update={set}/>
}
function Buy({btn}:{btn:Btn}){
 const [grade,setGrade]=useState('白色')
 const [component,set]=useState<string>(componentNames[0])
 const [count,num]=useState('1')
 return <section className="mech-card mech-col">
  <b>工会标准件</b>
  <div className="mech-grid">
   <Grade value={grade} set={setGrade}/>
   <Select name="标准件" options={componentNames.map(x=>[x,x])} value={component} update={set}/>
   <Select name="数量" options={Array.from({length:20},(_,i)=>[String(i+1),String(i+1)])} value={count} update={num}/>
  </div>
  <div className="mech-note">标准动力芯按新造满电计价。机身和配件的最终品级以最弱用料为准。</div>
  {btn({action:'buy',grade,component,count:Number(count)},'核对采购单',true)}
 </section>
}
function Feed({items,btn,o,p}:{items:Item[];btn:Btn;o:MechOrder;p?:MechPlan}){
 const [picked,pick]=useState<string[]>([])
 const [grade,setGrade]=useState('白色')
 const req=workNeeds(o,p)
 const list=items.filter(i=>isMaterialAvailable(i)&&mechComponent(i)&&gradeToNum(i.gradeDesc)<=mechCeiling())
 const reserved=new Map<string,number>()
 const missing:string[]=[]
 const ids=req.map((component,n)=>{
  const key=picked[n]
  const i=list.find(x=>x.id===key&&mechComponent(x)===component)
  const qty=reserved.get(key)??0
  if(!i||qty>=i.quantity){missing.push(component);return ''}
  reserved.set(key,qty+1)
  return key
 })
 function fill(){
  const pool=new Map(list.map(x=>[x.id,x.quantity]))
  const sorted=list.slice().sort((a,b)=>gradeToNum(a.gradeDesc)-gradeToNum(b.gradeDesc))
  for(const [k,n] of reserved)pool.set(k,(pool.get(k)??0)-n)
  pick(req.map((c,n)=>{
   if(ids[n])return ids[n]
   const i=sorted.find(x=>mechComponent(x)===c&&(pool.get(x.id)??0)>0)
   if(!i)return ''
   pool.set(i.id,pool.get(i.id)!-1)
   return i.id
  }))
 }
 return <>
  <div className="mech-row"><b>逐件备料</b><button type="button" onClick={fill}>用库存补空位 · 低品优先</button></div>
  <div className="mech-grid">
   {req.map((c,n)=><Select key={n} name={(n+1)+' · '+c} value={ids[n]} options={list.filter(i=>mechComponent(i)===c)
    .map(i=>[i.id,label(i)+' ×'+i.quantity])}
    update={k=>{const next=ids.slice();next[n]=k;pick(next)}}/>)}
  </div>
  {missing.length>0?<div className="mech-col">
   <div className="mech-note">还有 {missing.length} 个位置未分配。可从库存选择，或按这些空位另购。不会自动购买或消耗。</div>
   <div className="mech-row"><Grade value={grade} set={setGrade}/>{btn({action:'buy',grade,bundle:missing},'核价 · 采购未分配件')}</div>
  </div>:btn({...o,materials:ids},'试机核价 · '+mechOps[o.action],true)}
 </>
}
function Build({s,items,btn,start}:{start?:string}&Props){
 const plans=mechPlans(s)
 const [mode,setMode]=useState<'make'|'head'|'pack'>('make')
 const [name,setName]=useState('')
 const [kit,setKit]=useState<MechKit>('cooling')
 const [selected,select]=useState(start??plans.find(x=>s.learned[x.id]>=40)?.id??'b1')
 const p=plans.find(x=>x.id===selected)??plans[0]
 const issue=mechBlock(s,p)||(!(s.learned[p.id]>=40)?'请在副职业图册完成试样和反例验收':'')
 const stats=mechLimits(p.tier,p.kit??'standard')
 const [shield,test]=useState(false)
 const heat=p.heat+(shield?2:0),power=stats.power-p.cost-(shield?1:0)
 return <section className="mech-card mech-col">
  <div className="mech-row">{(['make','head','pack'] as const).map((a,n)=><button key={a} className={a===mode?'mech-on':''}
   aria-pressed={a===mode} onClick={()=>setMode(a)} disabled={mechTier()<n}>{mechOps[a]}{mechTier()<n?' · '+SUBPROF_TIERS[n]:''}</button>)}</div>
  {mode==='pack'?<>
   <Select name="动力改装件" options={[['cooling','散热脊 · 电量上限 −1，热限 +1'],['battery','蓄电包 · 电量上限 +1，热限 −1']]}
    value={kit} update={v=>setKit(v as MechKit)}/>
   <Feed key={kit} items={items} btn={btn} o={{action:'pack',kit}}/>
  </>:<>
   <Select name="选择机械图纸" options={plans.map(x=>[x.id,[s.learned[x.id]>=40?'✓':'◇',MECH_ROUTES[x.branch],SUBPROF_TIERS[x.tier],x.name,
    x.id!==x.effect?'个人图':x.id.endsWith('b')?'研究改型':'主图'].join(' · ')])} value={p.id} update={v=>{select(v);setName('')}}/>
   <p>{p.description}。{p.limit}。</p>
   {mode==='make'&&<>
    <div className="mech-note">模拟 · {kitName[p.kit??'standard']} · 满电 {stats.power} / 热限 {stats.heat} · 执行消耗 {p.cost} 电，升 {p.heat} 热</div>
    <label className="mech-row"><input type="checkbox" checked={shield} onChange={e=>test(e.target.checked)}/>先护机一次</label>
    <div role="status" style={{color:heat>stats.heat||power<0?color.warn:color.ok}}>
     预计余电 {power}，热量 {heat} / {stats.heat} · {power<0?'供能不足':heat>stats.heat?'先用普通行动散热':'可以发动'}
    </div>
   </>}
   {issue?<div style={{color:color.warn}}>{issue}</div>:<>
    {mode==='make'&&<label className="mech-col"><span className="mech-note">铭牌名 · 可留空</span><input maxLength={40} placeholder={p.name} value={name} onChange={e=>setName(e.target.value)}/></label>}
    <Feed key={mode+p.id} items={items} btn={btn} o={{action:mode,plan:p.id,name}} p={p}/>
   </>}
  </>}
 </section>
}
function Hangar({s,items,btn,active}:{active:boolean}&Props){
 const machines=items.filter(i=>i.mechanic)
 const [key,choose]=useState('')
 const [gear,setGear]=useState('')
 const [part,setPart]=useState('')
 const i=machines.find(x=>x.id===key)??machines.find(x=>x.mechanic?.uid===s.deployed)??machines[0]
 const m=i?.mechanic
 if(!m)return <div className="mech-note">没有可用成机。先用验收过的图纸新造一台。</div>
 const ref=MECH_PLANS.find(x=>x.id===m.effect)
 const kind=mountKind(m.effect)
 const cap=mechLimits(m.tier,m.kit)
 const deployed=s.deployed===m.uid
 const station=m.stationed||s.stationed[m.uid]
 const issue=mechReadyIssue(i,items)
 const target=items.find(x=>x.id===m.mount)
 const next=MECH_PLANS.find(p=>p.id===m.branch+(m.tier+2))
 const upgrade=next&&(mechBlock(s,next)||(!(s.learned[next.id]>=40)?'需先验收图纸':''))
 const parts=items.filter(x=>x.mechPart)
 const selected=parts.find(x=>x.id===part)?.mechPart
 const machine=i.id
 return <>
  <section className="mech-card mech-col">
   <Select name="按工号选取机械" value={machine} options={machines.map(x=>[x.id,label(x)+' · '+id(x.mechanic?.uid)+(s.deployed===x.mechanic?.uid?' · 已出勤':'')])}
    update={v=>{choose(v);setPart('');setGear('')}}/>
   <div className="mech-row"><b>{i.name}</b><span>{MECH_ROUTES[m.branch]} · {SUBPROF_TIERS[m.tier]}</span><span>{kitName[m.kit]}</span></div>
   <div>电量 {m.power} / {cap.power}　热限 {cap.heat}　机况 {m.condition} / 3</div>
   <div className="mech-note">工作头 · {m.parts?.head.name??ref?.name} v{m.version??1}　{ref?.description}</div>
   <details><summary>工号、部件与维修簿</summary>
    <div>工号 {m.uid} · {m.maker} 制</div>
    {m.parts&&<div className="mech-note">工作头 {id(m.parts.head.uid)} · 动力芯 {id(m.parts.cell.uid)} {m.parts.pack&&' · 动力件 '+id(m.parts.pack.uid)}</div>}
    {m.history?.slice().reverse().map((x,n)=><div className="mech-note" key={n}>{x}</div>)}
   </details>
   {issue&&<div style={{color:color.warn}}>{station?'正在 '+station+' 驻站，请先交接':issue}</div>}
   {!station&&<>
    <div className="mech-row">
     {!deployed&&!issue&&btn({action:'deploy',machine},'安排出勤',true)}
     {m.power<cap.power&&btn({action:'charge',machine},'补满 '+(cap.power-m.power)+' 格')}
     {m.power+1<cap.power&&btn({action:'charge',machine,count:1},'补 1 格')}
     {(m.condition<3||m.waiveDiagnosis)&&btn({action:'repair',machine},m.waiveDiagnosis?'检修 · 免检查费':'检修')}
     {m.mount&&btn({action:'detach',machine},'卸挂 · '+(target?.name??m.mount))}
    </div>
    {kind&&!m.mount&&active&&<>
     <Select name={'外接改装 · 请选择未穿戴的'+kind} options={items.filter(x=>x.category===kind&&!x.equipped&&!x.mechMount)
      .map(x=>[x.id,label(x)+' · '+(x.requirement||'无附加需求')])} value={gear} update={setGear}/>
     {gear&&btn({action:'mount',machine,gear},'外接核价')}
    </>}
   </>}
  </section>
  {active&&!station&&!m.mount&&<>
   <section className="mech-card mech-col">
    <b>改装与回收</b>
    <div className="mech-note">制造配件后可在此换装。原部件按编号入库，能量溢出会在核价时提示。</div>
    {parts.length>0&&<>
     <Select name="库存配件" options={parts.map(x=>[x.id,label(x)+' · '+id(x.mechPart?.uid)+(x.mechPart?.kind==='cell'?' · 电 '+x.mechPart.power:'')])} value={part} update={setPart}/>
     {selected&&btn({action:'change',machine,part},'换件核价')}
    </>}
    <div className="mech-row">
     {m.kit!=='standard'&&btn({action:'standard',machine})}
     {!s.known.includes(m.effect)&&mechTier()>=2&&btn({action:'read',machine})}
     {btn({action:'salvage',machine},'拆解预览')}
    </div>
   </section>
   {next&&<details className="mech-card">
    <summary>升档至 {SUBPROF_TIERS[next.tier]} · {next.name}</summary>
    <p>{next.description}。原工号、旧机况和维修记录保留，原头与旧芯返回背包。</p>
    {upgrade?<div className="mech-note">{upgrade}</div>:<div className="mech-col"><Feed key={machine+next.id} items={items} btn={btn} o={{action:'upgrade',machine,plan:next.id}} p={next}/></div>}
   </details>}
  </>}
 </>
}
export function MechanicWork({initialPlan}:{initialPlan?:string}={}){
 const state=useSubProfTree(x=>x.progress.B1?.mechanic)
 useCharacters(x=>x.characters.B1)
 const items=useItems(x=>x.items)
 const money=useItems(x=>x.currency.乐园币)
 const locked=useCombat(x=>x.battle.active)||false
 const working=useCraft(x=>x.session.phase!=='idle')
 const s=state??mechDraft()
 const active=mechActive()&&!s.pause
 const [desk,show]=useState<'制造'|'机库与改装'|'购料'>(active?'制造':'机库与改装')
 const [notice,say]=useState('')
 const [quotes,set]=useState<MechQuote[]>([])
 const request=useRef(false)
 const double=!!s.career?.mentors?.['机械妹']
 const pane=active?desk:'机库与改装'
 const deployed=items.find(x=>x.mechanic?.uid===s.deployed&&s.deployed)
 const btn:Btn=(o,label,accent)=><button type="button" className={accent?'mech-main':''} disabled={locked||working}
  onClick={()=>{
   request.current=true
   try{
    const q=quoteMechWork(o)
    set(prev=>double?[q,...prev.filter(x=>JSON.stringify(x.order)!==JSON.stringify(q.order))].slice(0,2):[q])
    say('')
   }catch(e){set([]);say(err(e))}
  }}>{label??mechOps[o.action]}</button>
 return <div className="mech-col" onChangeCapture={()=>{if(!double&&quotes.length)set([])}}>
  {locked||working?<div style={{color:color.warn}}>请在战斗结束并结清合成在制单后办理工单。</div>:null}
  <div className="mech-row">
   {active&&(['制造','机库与改装','购料'] as const).map(x=><button key={x} aria-pressed={pane===x} className={pane===x?'mech-on':''}
     onClick={()=>{show(x);if(!double)set([]);say('')}}>{x}</button>)}
   <span className="mech-note">乐园币 {money.toLocaleString()} · 出勤 {deployed?deployed.name+'〔'+id(s.deployed)+'〕':'无'}</span>
   {s.deployed&&btn({action:'recall'})}
  </div>
  {!active&&<div className="mech-note">仅开放成品管理。新造和改装需到副职业界面主动登记并开启研习。</div>}
  {double&&<div className="mech-note">机械妹 · 双报价。可对比最近两份工单，结清一份后另一份失效。</div>}
  {pane==='制造'?<Build s={s} items={items} btn={btn} start={initialPlan}/>:pane==='购料'?<Buy btn={btn}/>:<Hangar s={s} items={items} btn={btn} active={active}/>}
  <div aria-live="polite" ref={el=>{if(el&&request.current){request.current=false;el.scrollIntoView?.({block:'nearest'})}}}>
   {notice&&<div className="mech-card" role="status">{notice}</div>}
   {quotes.length>0&&<div className="mech-grid">
    {quotes.map((q,n)=><section className="mech-card mech-col" style={{gap:6}} key={n}>
     <b>{q.title} · {q.cost.toLocaleString()} 乐园币</b>
     {q.rows.map((r,k)=><div key={k} className="mech-note">{r}</div>)}
     <div style={{color:color.ok}}>{q.detail}</div>
     {q.loss&&<div style={{color:color.warn}}>{q.loss}</div>}
     <div className="mech-row">
      <button className="mech-main" disabled={locked||working||money<q.cost} onClick={()=>{
       set([])
       try{say(commitMechWork(q))}catch(e){say(err(e))}
      }}>{money<q.cost?'乐园币不足':'确认'+q.title}</button>
      <button onClick={()=>set(prev=>prev.filter(x=>x!==q))}>取消</button>
     </div>
    </section>)}
   </div>}
  </div>
  {s.work?.copies?.length?<details className="mech-card"><summary>机油 · 原件留底</summary>{s.work.copies.slice().reverse().map((x,i)=><div key={i} className="mech-note">{x}</div>)}</details>:null}
  {s.work?.archive?.length?<details className="mech-card"><summary>已注销工号</summary>{s.work.archive.map((x,i)=><div key={i} className="mech-note">{x}</div>)}</details>:null}
 </div>
}
