import { useState } from 'react'
import { useItems, ITEM_GRADES } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { sealPlans, sealTier } from '../systems/seal'
import { SEAL_KITS, SEAL_ROUTES } from '../systems/sealCatalog'
import { quoteSealWork, commitSealWork, sealStock, sealCeiling, type SealOrder, type SealQuote } from '../systems/sealWork'
import { media, sealBoxes, components, sealRequirements, type SealBox, type Medium } from '../systems/sealWorkParts'
import type { SealState, SealDevice } from '../systems/sealTypes'
import { SealCustodyPane, SealCasePane } from './SealCustody'

type Propose=(o:SealOrder)=>void
const short=(key:string)=>key.slice(-8)
function MediumList(){
  return Object.entries(media).map(([v,label])=><option value={v} key={v}>{label}</option>)
}
function Materials({grade,setGrade,propose,missing}:{grade:string;setGrade:(g:string)=>void;propose:Propose;missing?:string[]}){
  const [part,setPart]=useState('印材'),[amount,setAmount]=useState(2)
  const items=useItems(x=>x.items)
  return <div className="seal-stack">
    <div className="seal-row">
      <label>材料品级 <select value={grade} onChange={e=>setGrade(e.target.value)}>
        {ITEM_GRADES.slice(0,sealCeiling()).map(g=><option key={g}>{g}</option>)}
      </select></label>
      {missing&&missing.length>0&&<button onClick={()=>propose({action:'buy',grade,components:missing})}>补购缺料 · {missing.length} 件</button>}
    </div>
    <details><summary>工会代购 · 自备件按同品级优先选用</summary>
      <div className="seal-row">
        <select aria-label="标准件" value={part} onChange={e=>setPart(e.target.value)}>
          {components.map(c=><option key={c} value={c}>{c} · 库存 {items.filter(i=>i.subType===c&&i.gradeDesc===grade).reduce((k,v)=>k+v.quantity,0)}</option>)}
        </select>
        <select aria-label="代购数量" value={amount} onChange={e=>setAmount(Number(e.target.value))}>{[1,2,3,4,5,10,20].map(n=><option key={n}>{n}</option>)}</select>
        <button onClick={()=>propose({action:'buy',grade,components:Array<string>(amount).fill(part)})}>代购核价</button>
      </div>
      <p className="seal-muted">印材用于装填、加固和补缝，封具外壳可修裂损。兼容有专门类型的合金板、稳定胶、纹路底板、观察片和换胆夹具。授权、任务物和专案替身不可购买。</p>
    </details>
  </div>
}
function Fabrication({s,propose,initial}:{s:SealState;propose:Propose;initial?:string}){
  useItems(x=>x.items)
  const plans=sealPlans(s).filter(p=>s.learned[p.id]>=40&&s.known.includes(p.id))
  const [key,setKey]=useState(initial),[grade,setGrade]=useState('白色')
  const p=plans.find(x=>x.id===key)??plans[0]
  const [box,setBox]=useState<SealBox>('tube'),[medium,setMedium]=useState<Medium>('wax'),[layers,setLayers]=useState(1)
  const boxes=(Object.keys(sealBoxes) as SealBox[]).filter(k=>sealBoxes[k].tier<=sealTier()&&(k!=='signed'||p?.tier===4)&&(k!=='double'||p?.tier>=2))
  const selected=boxes.includes(box)?box:boxes[0]
  const cap=sealBoxes[selected],count=Math.min(layers,cap.layers)
  const parts=p?sealRequirements(p,count):[]
  const stock=sealStock(parts,grade)
  return <article className="seal-card seal-stack">
    <h3>按图造器</h3>
    {s.career?.voucher&&!s.work?.redeemed&&<button className="seal-main" onClick={()=>propose({action:'voucher'})}>首单凭证 · 免费领取{SEAL_ROUTES[s.career.voucher]}入门材料</button>}
    {!p?<p>在图册里研读并验收第一张图，就能在此制作。课堂借用的试样不用花钱买。</p>:<>
    <label>已验图纸 <select value={p.id} onChange={e=>setKey(e.target.value)}>{plans.map(x=><option value={x.id} key={x.id}>{x.name} · {x.id}</option>)}</select></label>
    <p><span className="seal-tag">{SEAL_ROUTES[p.branch]} · {SEAL_KITS[p.kit??'standard']}</span> {p.description}。{p.limit}。</p>
    <div className="seal-row">
      <label>容器 <select value={selected} onChange={e=>setBox(e.target.value as SealBox)}>
        {boxes.map(k=><option key={k} value={k}>{sealBoxes[k].name}</option>)}
      </select></label>
      <label>媒介 <select value={medium} onChange={e=>setMedium(e.target.value as Medium)}><MediumList/></select></label>
      <label>有效层 <select value={count} onChange={e=>setLayers(Number(e.target.value))}>
        {Array.from({length:cap.layers},(_,k)=><option key={k}>{k+1}</option>)}
      </select></label>
    </div>
    <p className="seal-muted">底值 {cap.base} · 至多 {cap.layers} 层。{selected==='cabinet'?'固定工位，不可部署或转运。':selected==='signed'?'真品单封另需署名、晶砂、四层、满装及专案授权。':'每多一层另用一份印材，不重复主图效果。'}</p>
    <div className="seal-row">{[...new Set(parts)].map(c=>{
      const n=parts.filter(x=>x===c).length
      return <span className={stock.missing.includes(c)?'seal-warn':'seal-tag'} key={c}>{c} {n-stock.missing.filter(x=>x===c).length}/{n}</span>
    })}</div>
    <Materials {...{grade,setGrade,propose,missing:stock.missing}}/>
    <div className="seal-row">
      <button className="seal-main" disabled={!!stock.missing.length} onClick={()=>propose({action:'make',plan:p.id,box:selected,medium,layers:count,materials:stock.selected})}>新造核价</button>
      <span className="seal-muted">工单只交空具，战斗需另行装填。</span>
    </div>
    </>}
  </article>
}
function Service({d,id,s,grade,propose}:{d:SealDevice;id:string;s:SealState;grade:string;propose:Propose}){
  const [medium,set]=useState<Medium>('wax')
  const action=(action:SealOrder['action'])=>propose({action,device:id,medium,grade})
  if(s.pause)return <p>暂停期间仅可办理已有保管单。</p>
  if(s.work?.night?.uid===d.uid)return <p>专案占用中，请在隔离站办理交接。</p>
  if(d.hold)return <p>封存中，先完成保管交接才能调印或出战。</p>
  return <div className="seal-stack">
    <div className="seal-row">
      {d.charges<2&&<button onClick={()=>action('load')}>装填至 2 · 印材 ×{2-d.charges}</button>}
      {s.deployed===d.uid?<button onClick={()=>action('recall')}>撤下出战</button>:d.box!=='cabinet'&&<button className="seal-main" onClick={()=>action('deploy')}>安排出战</button>}
      {d.damage>0&&<button onClick={()=>action('repair')}>修壳 · 外壳 ×1</button>}
      {d.layers<sealBoxes[d.box as SealBox].layers&&<button onClick={()=>action('layer')}>加固 · 印材 ×1</button>}
    </div>
    <div className="seal-row"><label>换成 <select value={medium} onChange={e=>set(e.target.value as Medium)}><MediumList/></select></label>
      <button disabled={medium===d.medium} onClick={()=>action('tune')}>换衬 · 印材 ×1</button>
      {d.tier===4&&!d.signed&&<button onClick={()=>action('sign')}>宗师署名</button>}
    </div>
    {d.tier===4&&<p>{d.signed?'署名人 · '+d.signed:d.witness??'出战生效、交班见证或通过现场委托后可给本人的宗师作品署名。'}</p>}
  </div>
}
export function SealWorkPane({s,notify,initialPlan}:{s:SealState;notify:(msg:string)=>void;initialPlan?:string}){
  const items=useItems(x=>x.items),money=useItems(x=>x.currency.乐园币),combat=useCombat(x=>x.battle.active)
  const ds=items.filter(i=>!!i.seal),[device,set]=useState('')
  const selected=ds.find(i=>i.id===device)??ds[0],d=selected?.seal
  const [tab,open]=useState(s.pause?'保管簿':'造器')
  const [grade,setGrade]=useState('白色'),[q,setQ]=useState<SealQuote>()
  const [error,setError]=useState('')
  function propose(o:SealOrder){
    setError('')
    try{setQ(quoteSealWork(o))}
    catch(e){const message=e instanceof Error?e.message:'请核对工单';setError(message);notify(message)}
  }
  function confirm(ticket:SealQuote){
    setQ(undefined)
    try{
      const note=commitSealWork(ticket)
      if(ticket.order.action==='make'){
        const next=useItems.getState().items.find(i=>i.seal&&!items.some(old=>old.id===i.id))
        if(next)set(next.id)
        open('调印')
      }
      notify(note);setError('')
    }catch(e){const message=e instanceof Error?e.message:'工单已失效';setError(message);notify(message)}
  }
  const tabs=[...s.pause?[]:['造器','调印'],'保管簿','隔离站']
  const view=tabs.includes(tab)?tab:'保管簿'
  if(q)return <article className="seal-card seal-stack">
    <h3>确认工单 · {q.title}</h3>
    <p>{q.detail}</p>
    {q.rows.map((line,i)=><p key={i} className="seal-muted">{line}</p>)}
    {q.loss&&<p className="seal-warn">{q.loss}</p>}
    <div className="seal-row"><button onClick={()=>setQ(undefined)}>取消 · 不扣料</button>
      <button className="seal-main" disabled={combat||money<q.cost} onClick={()=>confirm(q)}>确认{q.title} · {q.cost.toLocaleString()} 币</button></div>
    {money<q.cost&&<p className="seal-warn">乐园币不足，请取消并核对库存。</p>}
    {combat&&<p className="seal-warn">战斗中不能提交工单。</p>}
  </article>
  return <div className="seal-stack">
    <div className="seal-row">{tabs.map(t=><button className={view===t?'seal-main':'seal-btn'} key={t} onClick={()=>{open(t);setError('')}}>{t}</button>)}</div>
    {error&&<p className="seal-warn" role="alert">{error}</p>}
    {view==='造器'&&<Fabrication {...{s,propose,initial:initialPlan}}/>}
    
    {view==='隔离站'&&<SealCasePane {...{s,propose}}/>}
    {(view==='调印'||view==='保管簿')&&<>
      <article className="seal-card seal-stack">
        <h3>{view} · {ds.length} 件</h3>
        {selected&&d?<><select aria-label="封具编号" value={selected.id} onChange={e=>set(e.target.value)}>
          {ds.map(i=><option key={i.id} value={i.id}>{i.name} · {short(i.seal!.uid)} {i.seal!.hold?'在押':i.seal!.uid===s.deployed?'出战':''}</option>)}
        </select>
        <p>底值 {sealBoxes[d.box as SealBox]?.base} · {media[d.medium as Medium]} · {d.layers} 层 · 裂损 {d.damage}/3 · 印材 {d.charges}/2</p>
        <details><summary>工号与履历</summary><p>{d.uid} · {d.plan} 第 {d.version} 版 · 制作者 {d.maker}</p>{d.history?.map((line,i)=><p className="seal-muted" key={i}>{line}</p>)}</details>
        {view==='调印'&&<Service key={selected.id} {...{d,id:selected.id,s,grade,propose}}/>}
        {view==='保管簿'&&<SealCustodyPane key={selected.id} {...{d,id:selected.id,s,grade,propose}}/>}
        </>:<p>暂无封具。请先验收图纸，在造器台制作第一只空匣。</p>}
      </article>
      {!s.pause&&<article className="seal-card"><Materials {...{grade,setGrade,propose}}/></article>}
      {view==='保管簿'&&s.work?.receipts?.length?<article className="seal-card"><h3>回执与署名</h3>{s.work.receipts.map((r,i)=><p key={i}>{r}</p>)}</article>:null}
    </>}
  </div>
}
