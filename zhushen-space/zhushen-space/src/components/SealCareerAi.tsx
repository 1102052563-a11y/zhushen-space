import {useEffect,useRef,useState} from 'react'
import {useSettings} from '../store/settingsStore'
import {useItems} from '../store/itemStore'
import {sealBase,sealTier} from '../systems/seal'
import {SEAL_KITS,SEAL_ROUTES,sealKitChoices,sealVariation} from '../systems/sealCatalog'
import {discardSealDraft,drawSeal,generateSeal,sealBlueprints,openSealDraft,type SealBatch} from '../systems/sealAi'
import {sealCareerAct} from '../systems/sealCareer'
import {RecipeAiSettingsPanel} from './RecipeAiSettings'
import {sealComponent} from '../systems/sealWorkParts'
import type {SealKit,SealState} from '../systems/sealTypes'

export function SealCareerAi({s,initial,go}:{s:SealState;initial:string;go:(id?:string)=>void}){
 const settings=useSettings(x=>x.recipeAi),items=useItems(x=>x.items)
 const stock=items.filter(i=>sealComponent(i))
 const options=sealBlueprints()
 const qualified=sealTier()>=2&&[0,1,2,3].every(i=>s.exams.includes(i))
 const on=!!s.career?.ai
 const old=s.prints.find(p=>p.id===initial)
 const [parent,setParent]=useState(old?.id??'')
 const [effect,change]=useState(old?.effect||options.find(p=>p.id===initial)?.id||options[0]?.id||'')
 const p=options.find(t=>t.id===effect)??options[0]
 const [kit,setKit]=useState<SealKit>(old?.kit??'standard')
 const [title,setName]=useState(''),[shape,setShape]=useState(old?.shape??''),[intent,setIntent]=useState(old?.intent??'')
 const [ids,setIds]=useState<string[]>([])
 const [locked,setLocked]=useState(true)
 const [manualKit,setFixed]=useState(true)
 const [batch,setBatch]=useState<SealBatch>()
 const [pending,setPending]=useState(false)
 const [trials,setTrials]=useState<Record<number,ReturnType<SealBatch['test']>>>({})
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
   if(!ai){setBatch(drawSeal({name:title,shape,kit,effect:p.id},intent,parent));return}
   const abort=new AbortController()
   controller.current=abort;setPending(true)
   const b=await generateSeal({title,shape,intent,parent,effect:locked?p.id:undefined,kit:manualKit?kit:undefined,stockIds:ids},abort.signal)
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
 return <div className="seal-stack">
  <div className="seal-row"><h3>自创术式</h3><span className="seal-muted">只保存图纸，制造时另行核价</span></div>
  {!qualified&&<p className="seal-warn">达到专家并完成前四项实作后，可使用已验母图自创。研读、作图与入册不消耗材料。</p>}
  <div className="seal-grid">
   <section className="seal-card seal-stack">
    <fieldset disabled={pending||!qualified} className="seal-stack" onChangeCapture={clear}>
     {s.prints.length>0&&<label>图纸版本<select value={parent} onChange={e=>select(e.target.value)}>
      <option value="">起新稿</option>{s.prints.map(a=><option key={a.id} value={a.id}>修订 · {a.name} v{a.version}</option>)}
     </select></label>}
     <div className="seal-grid">
      <label>已验母图<select disabled={!p} value={p?.id??''} onChange={e=>{change(e.target.value);setKit('standard')}}>
       {!p&&<option value="">请先验收图纸</option>}
       {options.map(t=><option key={t.id} value={t.id}>{SEAL_ROUTES[t.branch]} · {t.name}</option>)}
      </select></label>
      <label>变化<select value={kit} onChange={e=>setKit(e.target.value as SealKit)}>
       {(p?sealKitChoices(p.id):['standard' as const]).map(k=><option key={k} value={k}>{SEAL_KITS[k]}</option>)}
      </select></label>
     </div>
     <label>作品名<input value={title} placeholder="例如 雾渡无声扣" maxLength={40} onChange={e=>setName(e.target.value)}/></label>
     <label>构想和用途<textarea rows={3} maxLength={400} placeholder="要解决什么问题？有什么条件必须保留？" value={intent} onChange={e=>setIntent(e.target.value)}/></label>
     <label>外形<input value={shape} placeholder="腕带内沿镶有一条灰色铜线" maxLength={120} onChange={e=>setShape(e.target.value)}/></label>
    </fieldset>
    {p?<div className="seal-muted">{sealVariation(p,kit).description}。{sealVariation(p,kit).limit}。<br/>按当前选件预计需要 {p.materials}。</div>:<button onClick={()=>go()}>去图册验收第一张图</button>}
    <button className="seal-main" disabled={!qualified||!p||pending} onClick={()=>void start(false)}>离线手绘试稿</button>
   </section>
   <section className="seal-card seal-stack">
    <h3>AI 自创封印术</h3>
    <label><input role="switch" type="checkbox" checked={on} onChange={e=>{clear();try{setMsg(sealCareerAct(s.revision,{type:'ai',enabled:e.target.checked}))}catch(err){error(err)}}}/> 允许本角色使用 AI 自创封印术</label>
    <details><summary>共用配方设置 · {settings.enabled?'已开':'已关'}</summary><RecipeAiSettingsPanel compact seal/></details>
    <p className="seal-muted">沿用共用 AI 配方设置，只在点击生成时请求，可能产生接口费用。不填写真实身份、合同或受托信息。填写的术名和外形会锁定，留空可由 AI 构思。{title.trim()?'指定术名只出 1 份。':'本次最多 '+settings.count+' 份。'}</p>
    <fieldset className="seal-stack" disabled={pending||!qualified||!settings.enabled||!on} onChangeCapture={clear}>
     <label><input type="checkbox" checked={locked} onChange={e=>setLocked(e.target.checked)}/> 锁定已验母图</label>
     <label><input type="checkbox" checked={manualKit} onChange={e=>setFixed(e.target.checked)}/> 锁定变化</label>
     {settings.inventory?<details><summary>仅参考下列勾选材料 · 已选 {ids.length}</summary>
      <p className="seal-muted">只提交种类、品级和数量，不提交物品名和编号。</p>
      {!stock.length&&<p>没有可用的封印材料，仍可制图。</p>}
      {stock.map(i=><label key={i.id}><input type="checkbox" disabled={ids.length>=24&&!ids.includes(i.id)} checked={ids.includes(i.id)} onChange={e=>setIds(e.target.checked?[...ids,i.id]:ids.filter(x=>x!==i.id))}/> {sealComponent(i)} · {i.gradeDesc} ×{i.quantity}</label>)}
     </details>:<p className="seal-muted">不读取库存。可在 AI 配方生成设置中开启材料参考。</p>}
     <button disabled={!p} onClick={()=>void start(true)}>生成候选术式</button>
    </fieldset>
    {!settings.enabled&&<p>共用 AI 配方生成已关闭。可直接手绘，或在设置里开启后返回。</p>}
    {pending&&<button onClick={()=>controller.current?.abort()}>正在制图 · 取消</button>}
    {prior&&<p>从「{prior.name}」另存第 {prior.version+1} 版，旧封具和原图均保留。</p>}
    {!!s.drafts?.length&&<h4>草稿箱</h4>}
    {s.drafts?.map((draft,i)=><div className="seal-row" key={i}>
     <button disabled={pending} onClick={()=>{try{clear();setBatch(openSealDraft(i))}catch(e){error(e)}}}>{draft.design.name} · 继续验图</button>
     <button disabled={pending} onClick={()=>{try{clear();setMsg(discardSealDraft(i,s.revision))}catch(e){error(e)}}}>丢弃</button>
    </div>)}
   </section>
  </div>
  {msg&&<p role="status" className="seal-warn">{msg}</p>}
  {batch?.skipped.map((n,i)=><p key={i}>略过一稿 · {n}</p>)}
  {batch?.drafts.map((d,i)=>{
   const base=sealBase(d.effect)!,actual=sealVariation(base,d.kit)
   return <article key={i} className="seal-card seal-stack">
    <h3>{d.name} · {base.name} / {SEAL_KITS[d.kit]}</h3>
    <p>{d.shape}</p><p>{actual.description}。{actual.limit}。</p>
    <p className="seal-muted">用料 · {base.materials}。依据正式工单付费，验图不发成品。</p>
    {trials[i]&&<p role="status">{trials[i].normal}<br/>{trials[i].blocked}</p>}
    <div className="seal-row">
     <button onClick={()=>{try{setTrials({...trials,[i]:batch.test(i)})}catch(e){error(e)}}}>验证正例、过载与错靶</button>
     <button disabled={!trials[i]} className="seal-main" onClick={()=>save(i,false)}>验收入册</button>
     <button onClick={()=>save(i,true)}>暂存</button>
     <button onClick={()=>{clear();setName(d.name);setShape(d.shape);change(d.effect);setKit(d.kit);setLocked(true);setFixed(true)}}>带回改稿</button>
    </div>
   </article>
  })}
 </div>
}
