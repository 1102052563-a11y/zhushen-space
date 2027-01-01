import {useEffect,useRef,useState} from 'react'
import {useSettings} from '../store/settingsStore'
import {useItems} from '../store/itemStore'
import {mechBase} from '../systems/mechanic'
import {MECH_KITS,MECH_ROUTES,mechLimits} from '../systems/mechanicCatalog'
import {discardMechDraft,drawMech,generateMech,mechBlueprints,mechEstimate,mechKitChoices,openMechDraft,type MechBatch} from '../systems/mechanicAi'
import {mechComponent} from '../systems/mechanicWorkParts'
import type {MechKit,MechState} from '../systems/mechanicTypes'

export function MechanicAiDesk({s,initial,go}:{s:MechState;initial:string;go:(id?:string)=>void}){
 const settings=useSettings(x=>x.recipeAi),items=useItems(x=>x.items)
 const stock=items.filter(i=>mechComponent(i))
 const options=mechBlueprints()
 const old=s.prints.find(p=>p.id===initial)
 const [parent,setParent]=useState(old?.id??'')
 const [effect,change]=useState(old?.effect||options.find(p=>p.id===initial)?.id||options[0]?.id||'')
 const p=options.find(t=>t.id===effect)??options[0]
 const [kit,setKit]=useState<MechKit>(old?.kit??'standard')
 const [title,setName]=useState(''),[shape,setShape]=useState(old?.shape??''),[intent,setIntent]=useState(old?.intent??'')
 const [ids,setIds]=useState<string[]>([])
 const [locked,setLocked]=useState(true)
 const [manualKit,setFixed]=useState(true)
 const [batch,setBatch]=useState<MechBatch>()
 const [pending,setPending]=useState(false)
 const [trials,setTrials]=useState<Record<number,ReturnType<MechBatch['test']>>>({})
 const [msg,setMsg]=useState('')
 const controller=useRef<AbortController>()
 useEffect(()=>()=>controller.current?.abort(),[])
 function clear(){setTrials({});setBatch(undefined);setMsg('')}
 function error(e:unknown){setMsg(e instanceof Error?e.message:'图纸未能写入')}
 function select(id:string){
  const prev=s.prints.find(d=>d.id===id)
  clear();setParent(id);setShape(prev?.shape??'');setIntent(prev?.intent??'');setName('')
  if(prev){change(prev.effect);setKit(prev.kit??'standard')}
 }
 async function start(ai:boolean){
  clear()
  try{
   if(!ai){setBatch(drawMech({name:title,shape,kit,effect:p.id},intent,parent));return}
   const abort=new AbortController()
   controller.current=abort;setPending(true)
   const b=await generateMech({title,shape,intent,parent,effect:locked?p.id:undefined,kit:manualKit?kit:undefined,stockIds:ids},abort.signal)
   if(!abort.signal.aborted)setBatch(b)
  }catch(e){error(e)}finally{setPending(false)}
 }
 function save(i:number,asDraft:boolean){
  try{
   if(!batch)return
   const note=batch.save(i,asDraft)
   clear();setMsg(note);setName('')
  }catch(e){error(e)}
 }
 const prior=s.prints.find(t=>t.id===parent)
 return <div className="mech-col">
  <div className="mech-row"><h3>个人制图台</h3><span className="mech-note">只保存图纸，制造时另行核价</span></div>
  <div className="mech-grid">
   <section className="mech-card mech-col">
    <fieldset disabled={pending} className="mech-col" onChangeCapture={clear}>
     {s.prints.length>0&&<label>图纸版本<select value={parent} onChange={e=>select(e.target.value)}>
      <option value="">起新稿</option>{s.prints.map(a=><option key={a.id} value={a.id}>修订 · {a.name} v{a.version}</option>)}
     </select></label>}
     <div className="mech-grid">
      <label>工作头<select disabled={!p} value={p?.id??''} onChange={e=>{change(e.target.value);setKit('standard')}}>
       {!p&&<option value="">请先验收图纸</option>}
       {options.map(t=><option key={t.id} value={t.id}>{MECH_ROUTES[t.branch]} · {t.name}</option>)}
      </select></label>
      <label>动力件<select value={kit} onChange={e=>setKit(e.target.value as MechKit)}>
       {(p?mechKitChoices(p):['standard' as const]).map(k=><option key={k} value={k}>{MECH_KITS[k]}</option>)}
      </select></label>
     </div>
     <label>作品名<input value={title} placeholder="例如 铁燕·听更" maxLength={40} onChange={e=>setName(e.target.value)}/></label>
     <label>构想和用途<textarea rows={3} maxLength={400} placeholder="要解决什么问题？有什么条件必须保留？" value={intent} onChange={e=>setIntent(e.target.value)}/></label>
     <label>外形<input value={shape} placeholder="青灰色尾羽，翼下有一枚小铜铃" maxLength={120} onChange={e=>setShape(e.target.value)}/></label>
    </fieldset>
    {p?<div className="mech-note">{p.description}。{p.limit}。<br/>按当前选件预计需要 {mechEstimate(p,kit)}。</div>:<button onClick={()=>go()}>去图册验收第一张图</button>}
    <button className="mech-main" disabled={!p||pending} onClick={()=>void start(false)}>手绘试稿</button>
   </section>
   <section className="mech-card mech-col">
    <h3>AI 自创机械</h3>
    <p className="mech-note">沿用共用 AI 配方设置。填写的机名和外形会锁定，留空可由 AI 构思。{title.trim()?'指定机名只出 1 份。':'本次最多 '+settings.count+' 份。'}</p>
    <fieldset className="mech-col" disabled={pending||!settings.enabled} onChangeCapture={clear}>
     <label><input type="checkbox" checked={locked} onChange={e=>setLocked(e.target.checked)}/> 锁定工作头</label>
     <label><input type="checkbox" checked={manualKit} onChange={e=>setFixed(e.target.checked)}/> 锁定动力件</label>
     {settings.inventory?<details><summary>仅参考下列勾选材料 · 已选 {ids.length}</summary>
      <p className="mech-note">只提交种类、品级和数量，不提交物品名和编号。</p>
      {!stock.length&&<p>没有可用的机械材料，仍可制图。</p>}
      {stock.map(i=><label key={i.id}><input type="checkbox" checked={ids.includes(i.id)} onChange={e=>setIds(e.target.checked?[...ids,i.id]:ids.filter(x=>x!==i.id))}/> {mechComponent(i)} · {i.gradeDesc} ×{i.quantity}</label>)}
     </details>:<p className="mech-note">不读取库存。可在 AI 配方生成设置中开启材料参考。</p>}
     <button disabled={!p} onClick={()=>void start(true)}>生成候选图纸</button>
    </fieldset>
    {!settings.enabled&&<p>共用 AI 配方生成已关闭。可直接手绘，或在设置里开启后返回。</p>}
    {pending&&<button onClick={()=>controller.current?.abort()}>正在制图 · 取消</button>}
    {prior&&<p>从「{prior.name}」另存第 {prior.version+1} 版，旧机和原图均保留。</p>}
    {!!s.drafts?.length&&<h4>草稿箱</h4>}
    {s.drafts?.map((draft,i)=><div className="mech-row" key={i}>
     <button disabled={pending} onClick={()=>{try{clear();setBatch(openMechDraft(i))}catch(e){error(e)}}}>{draft.design.name} · 继续试机</button>
     <button disabled={pending} onClick={()=>{try{clear();setMsg(discardMechDraft(i,s.revision))}catch(e){error(e)}}}>丢弃</button>
    </div>)}
   </section>
  </div>
  {msg&&<p role="status" className="mech-feedback">{msg}</p>}
  {batch?.skipped.map((n,i)=><p key={i}>略过一稿 · {n}</p>)}
  {batch?.drafts.map((d,i)=>{
   const base=mechBase(d.effect)!,limits=mechLimits(base.tier,d.kit)
   return <article key={i} className="mech-card mech-col">
    <h3>{d.name} · {base.name} / {MECH_KITS[d.kit]}</h3>
    <p>{d.shape}</p><p>{base.description}。{base.limit}。</p>
    <p className="mech-note">满电 {limits.power} · 热限 {limits.heat} · 每次耗 {base.cost} 电升 {base.heat} 热<br/>{mechEstimate(base,d.kit)}</p>
    {trials[i]&&<p role="status">{trials[i].normal}<br/>{trials[i].blocked}</p>}
    <div className="mech-row">
     <button onClick={()=>{try{setTrials({...trials,[i]:batch.test(i)})}catch(e){error(e)}}}>带载与断电试机</button>
     <button disabled={!trials[i]} className="mech-main" onClick={()=>save(i,false)}>验收入册</button>
     <button onClick={()=>save(i,true)}>暂存</button>
     <button onClick={()=>{clear();setName(d.name);setShape(d.shape);change(d.effect);setKit(d.kit);setLocked(true);setFixed(true)}}>带回改稿</button>
    </div>
   </article>
  })}
 </div>
}
