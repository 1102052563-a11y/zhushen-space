import { useState, useRef } from 'react'
import { useCharacters, SUBPROF_TIERS, nameEq } from '../store/characterStore'
import { useSubProfTree, subProfMastery } from '../store/subProfTreeStore'
import { useCombat } from '../store/combatStore'
import { useItems, type InventoryItem } from '../store/itemStore'
import { enchantActive,enchantJob,enchantDraft,enchantPlans,etDetails,etBlock,etMaterials,etBase,
  enchantTier,enchantTransaction,enrollEnchant,studyEt,type StudyAction } from '../systems/enchant'
import { etCapacity,etChannels,etLoad,etSub,quoteEnchant,commitEnchant,type EtOrder,type EtQuote } from '../systems/enchantWork'
import { EnchantAiDesk } from './EnchantAiDesk'
import { EnchantCareer } from './EnchantCareer'
import { ENCHANT_PLANS } from '../systems/enchantCatalog'
import type { EnchantPlan,EnchantMark } from '../systems/enchantTypes'
import './EnchantDesk.css'

const tabs=['课程','图谱','工坊','装备','AI 自创','师承','委托','传世','履历'] as const
type Tab=typeof tabs[number]
const channels={rune:'器纹',foil:'印箔',seal:'符契',packet:'封装'}
const schools={q:'器纹师',n:'赋能师',f:'符契师'}
const names={guard:'守势',rescue:'救急',ice:'水冰',fire:'火',rain:'雨檐'}
const short=(id:string)=>id.length>10?'…'+id.slice(-9):id
const gearLabel=(i:InventoryItem)=>i.name+' +'+(i.enhanceLevel||0)+' · '+i.gradeDesc+' · '+short(i.id)+(i.equipped?' · 已穿戴':'')
const branches=Object.entries(schools)
function effect(m:EnchantMark){
 return [m.mode&&names[m.mode],m.delegate&&'受托人 '+m.delegate,m.stored&&'已存'+names[m.stored],
   m.effect.startsWith('q')&&!['q3b','q4b'].includes(m.effect)?'长效':'可用 '+m.charges+' · 预留 '+m.held,m.used&&'已离场'].filter(Boolean).join(' · ')
}
export function EnchantInfo({item}:{item:InventoryItem}){
 const e=item.enchant
 if(!e)return null
 return <div className="et-info">{[...etChannels,'packet' as const].map(k=>{
  const m=e[k]
  return m?<section key={k}><strong>{channels[k]} · {m.name} {m.active?' · 已选':''}</strong>
   <p>{etDetails({...m,reserve:m.preset})}</p><small>{effect(m)}　{m.author} · 修订 {m.revision}</small>
  </section>:null
 })}</div>
}

type Props={back:()=>void;close:()=>void;fromWorkshop?:boolean;initialItemId?:string}
export function EnchantDesk({back,close,fromWorkshop=false,initialItemId}:Props){
 useSubProfTree(st=>st.progress.B1)
 useCharacters(st=>st.characters.B1)
 const items=useItems(st=>st.items), coins=useItems(st=>st.currency.乐园币)
 const fighting=useCombat(st=>st.battle.active)
 const start=items.find(it=>it.id===initialItemId)
 const [tab,setTab]=useState<Tab>(initialItemId?'装备':fromWorkshop?'工坊':'课程')
 const [school,setSchool]=useState('')
 const [query,setQuery]=useState('')
 const [planId,setPlan]=useState('')
 const [body,setBody]=useState(start?.enchant?.packet?'':initialItemId||'')
 const [source,setSource]=useState('')
 const [packet,setPacket]=useState(start?.enchant?.packet?start.id:'')
 const [mode,setMode]=useState<EtOrder['action']>(start?.enchant?.packet?'install':'inscribe')
 const [count,setCount]=useState(1),[reserve,setReserve]=useState(1)
 const [lining,setLining]=useState(false),[swap,setSwap]=useState(false)
 const [delegate,setDelegate]=useState('祁岑')
 const [quote,setQuote]=useState<EtQuote>()
 const [notice,setNotice]=useState(''),[error,setError]=useState(false)
 const [confirm,setConfirm]=useState(false)
 const area=useRef<HTMLDivElement>(null)
 const s=enchantDraft(),mastery=subProfMastery('附魔'),active=enchantActive(),job=enchantJob()
 const full=active&&!s.pause, plans=enchantPlans(s),certified=plans.filter(p=>s.learned[p.id]>=40)
 const p=certified.find(p=>p.id===planId)??certified[0]
 const target=items.find(i=>i.id===body)
 const packets=items.filter(i=>i.enchant?.packet)
 const ready=packets.find(i=>i.id===packet)??packets[0]
 const stock=items.filter(i=>['武器','防具','饰品'].includes(i.category))
 const goto=(next:Tab)=>{
   setTab(next);setQuote(undefined);setNotice('');setError(false)
   if(area.current)area.current.scrollTop=0
 }
 function run(fn:()=>string){
  try{setNotice(fn());setError(false)}
  catch(e){setNotice(e instanceof Error?e.message:'操作失败，请重新核对');setError(true)}
 }
 const study=(plan:EnchantPlan,action:StudyAction)=>run(()=>studyEt(plan.id,action,s.revision))
 const pick=(plan:EnchantPlan)=>{
  setPlan(plan.id);setSwap(false);setSource('');setCount(1);setReserve(1)
  setMode('inscribe');goto('工坊')
 }
 function ask(o:EtOrder){
  run(()=>{setQuote(quoteEnchant(o));if(area.current)area.current.scrollTop=0;return ''})
 }
 const pause=()=>run(()=>enchantTransaction(s.pause?'恢复研习':'暂停研习',d=>{
  d.pause=!d.pause;return d.pause?'研习与接单暂停，已制作物仍有效。':'已恢复附魔研习。'
 },s.revision))
 function book(){
  const subset=plans.filter(x=>(!school||x.effect.startsWith(school))&&(!query||x.name.includes(query)||x.description.includes(query)))
  return <>
   <div className="et-line"><b>研究时段 {s.slots}/2</b><small>新的一天补满，无日历时每五轮补满。每图一组正反样。</small></div>
   {s.research&&<div className="et-card"><div className="et-line">正在试刻《{plans.find(x=>x.id===s.research?.id)?.name}》
    <button onClick={()=>{setQuery('');setSchool('')}}>定位试样</button>
    <button onClick={()=>run(()=>studyEt(s.research!.id,'stop',s.revision))}>退回试样</button></div></div>}
   <div className="et-line"><select aria-label="图纸分支" value={school} onChange={e=>setSchool(e.target.value)}><option value="">全部分支</option>
    {branches.map(([k,n])=><option key={k} value={k}>{n}</option>)}</select>
    <input placeholder="搜图名、用途" value={query} onChange={e=>setQuery(e.target.value.trim())}/><small>{subset.length} 张</small></div>
   <div className="et-grid">{subset.sort((a,b)=>Number(s.research?.id===b.id)-Number(s.research?.id===a.id)||Number(b.id!==b.effect)-Number(a.id!==a.effect)||a.tier-b.tier).map(plan=>{
    const n=s.learned[plan.id]||0,known=s.known.includes(plan.id),blocked=etBlock(s,plan),trial=s.research?.id===plan.id
    const legacy=job?.recipes.some(r=>!r.enchantId&&nameEq(r.name,plan.name))
    const custom=plan.id!==plan.effect
    const extra=!plan.id.endsWith('b')&&s.known.some(id=>id!=='n1'&&id.length===2&&etBase(id)?.tier===plan.tier)
    return <article key={plan.id} className={'et-card'+(trial?' is-trial':'')}>
     <small>{SUBPROF_TIERS[plan.tier]} · {plan.slot} · 承载 {etLoad(plan.effect)} · {custom?'自创':plan.id.endsWith('b')?'改图':'主图'}</small>
     <h4>{plan.name} <em>{trial?'试样 20/40':n?'已定型 '+n+'/100':known?'待试刻':''}</em></h4>
     {custom&&<p>原型 · {etBase(plan.effect)?.name}　{plan.description}</p>}
     <p>{etDetails(plan)}</p><small>{etMaterials(plan)}</small>
     {blocked?<p className="et-warn">{blocked}</p>:<div className="et-line">
      {!known?<><button onClick={()=>study(plan,'claim')}>{extra?'旁支练习 · 1 时段':'领取教案'}</button>
       {legacy&&<button onClick={()=>study(plan,'restore')}>对照旧图</button>}</>:n>=40?<><button className="et-primary" onClick={()=>pick(plan)}>按图制作</button>
       {n<100&&<button disabled={!!s.practice?.[plan.id]||!s.slots} onClick={()=>study(plan,'practice')}>封签练习 · 1 时段</button>}</>:trial?
       <><p>反样 · {plan.effect[0]==='q'?'更换不合格载体，应停笔':plan.effect[0]==='n'?'已带元素的技能不得用格':'未受托的对象不能核销'}。合格后收录。</p>
        <button className="et-primary" onClick={()=>study(plan,'verify')}>对照试验并验收</button></>:<button disabled={!!s.research||!s.slots} onClick={()=>study(plan,'sample')}>试刻正样 · 1 时段</button>}
      </div>}
    </article>
   })}</div>
   {!subset.length&&<p>没有匹配的图纸，请换个关键词。</p>}
  </>
 }
 function work(equipment:boolean){
  const install=equipment||mode==='install',packaging=!install&&mode==='package'
  const current=install?ready?.enchant?.packet:p
  const proto=current&&etBase(current.effect)
  const options=equipment?stock:stock.filter(i=>i.category===proto?.slot)
  const sourceNeeded=mode==='transfer'&&!equipment||proto?.id.startsWith('f3')&&!packaging
  return <>
   {!equipment&&<div className="et-line">{(['inscribe','package','transfer'] as const).map((key,i)=>
    <button key={key} aria-pressed={mode===key} onClick={()=>{setMode(key);setSource('')}}>{['按图附魔','制作印箔','转写器纹'][i]}</button>)}
    <button onClick={()=>goto('装备')}>装配成品</button></div>}
   {!equipment&&<div className="et-card">
    <h4>选一张已定型图纸</h4>
    {p?<><select aria-label="选择已验收图纸" value={p.id} onChange={e=>{setPlan(e.target.value);setSwap(false);setSource('')}}>
     {certified.map(x=><option key={x.id} value={x.id}>{x.name} · {x.slot} · {s.learned[x.id]}/100</option>)}</select>
     <p>{etDetails(p)}</p><small>{etMaterials(p)}</small>
     {etSub(p)&&enchantTier()>=1&&<label><input type="checkbox" checked={swap} onChange={e=>setSwap(e.target.checked)}/> 同系替料 · {etSub(p)?.from} → {etSub(p)?.to}</label>}
     {packaging&&<label>制作份数<select value={count} onChange={e=>setCount(+e.target.value)}>{Array.from({length:8},(_,i)=><option key={i+1}>{i+1}</option>)}</select></label>}</>:
     <p>请先到图谱领取教案，完成试刻和对照。{fromWorkshop?'原有自由铭刻仍在合成工坊。':''}</p>}
    <button onClick={()=>goto('图谱')}>去图谱</button>
   </div>}
   {!packaging&&<section className="et-card"><h4>装备本体</h4><select aria-label="选择装备本体" value={options.some(i=>i.id===body)?body:''} onChange={e=>setBody(e.target.value)}>
    <option value="">选择{equipment?'装备':proto?.slot} · {options.length} 件</option>
    {options.map(i=><option key={i.id} value={i.id}>{gearLabel(i)}</option>)}
   </select>
   {target&&options.includes(target)&&<>
    <small>编号 {target.id} · 耐久 {target.durability||'未记录'} · 承载 {etCapacity(target)<0?'待验':etCapacity(target)}
     {target.smith?' · 外印 '+target.smith.maker:''}</small>
    {target.equipped&&<p>已穿戴，可切换出战项。请先卸下再制作或装配。</p>}
    {etCapacity(target)<0&&<button onClick={()=>ask({action:'inspect',body})}>无损验材</button>}
    <EnchantInfo item={target}/>
    {etChannels.map(k=>{
     const m=target.enchant?.[k]
     return m?<div className="et-line" key={k}><b>{m.name}</b>
      <button onClick={()=>ask({action:'toggle',body,channel:k})}>{m.active?'暂停出战':'设为出战'}</button>
      {m.mode&&<button onClick={()=>ask({action:'switch',body,channel:k})}>切换模式</button>}
      {m.effect==='f3b'&&m.charges>0&&<button onClick={()=>ask({action:'return',body,channel:k})}>归还封格</button>}
      <button onClick={()=>ask({action:'remove',body,channel:k})}>{k==='rune'?'退纹':'卸下'}</button></div>:null
    })}
   </>}</section>}
   {equipment&&<div className="et-card"><h4>封装成品 · {packets.length} 份</h4>
    {!ready?<p>在工坊制作印箔或使用已获赠的封装件。</p>:<>
     <select aria-label="选择成品" value={ready.id} onChange={e=>setPacket(e.target.value)}>{packets.map(i=><option key={i.id} value={i.id}>{i.name} · {short(i.id)}</option>)}</select>
     <EnchantInfo item={ready}/></>}
   </div>}
   {proto&&current&&<div className="et-card">
    {sourceNeeded&&<label>{!install&&mode==='transfer'?'原器纹装备':'转出一格霜或火的武器'}<select value={source} onChange={e=>setSource(e.target.value)}>
     <option value="">选择来源</option>{stock.filter(i=>!!i.enchant).map(i=><option key={i.id} value={i.id}>{gearLabel(i)}</option>)}</select></label>}
    {!packaging&&<>
     {proto.id==='n1'&&(install?ready?.enchant?.packet?.preset:p?.reserve)==null&&<label>给渡船预留<select value={reserve} onChange={e=>setReserve(+e.target.value)}><option value={0}>不保留 · 战斗 2 格</option><option value={1}>留 1 格 · 战斗 1 格</option><option value={2}>全留给机关</option></select></label>}
     {proto.id.startsWith('n')&&<><p>出战的印箔入场后战斗格离场作废。预留格只供委托使用。</p>
      <label><input type="checkbox" checked={lining} onChange={e=>setLining(e.target.checked)}/> 频繁重附时用衬片代替耐久消耗</label></>}
     {(proto.id.startsWith('f3')||proto.id==='q4b')&&<label>受托人<input maxLength={20} value={delegate} onChange={e=>setDelegate(e.target.value)}/></label>}
    </>}
    <button className="et-primary" disabled={fighting} onClick={()=>ask({action:install?'install':mode,plan:p?.id,packet:ready?.id,body,count:packaging?count:1,
      donor:source,from:source,lining,delegate,reserve,substitute:!install&&swap})}>预览工单</button>
   </div>}
  </>
 }
 const canEnroll=!fromWorkshop&&!active
 return <div data-sheet-veil="" className="et-veil" onClick={e=>e.stopPropagation()}>
  <div data-sheet="SubProfession" role="dialog" aria-modal="true" aria-label="附魔工坊" className="et-desk">
   <header data-sheet-head=""><button onClick={back}>‹ 返回</button><div><h3>附魔工坊</h3>
    <small>{active?mastery.tier+' · '+mastery.spent+' 熟练':'未登记'}　{coins.toLocaleString()} 乐园币</small></div>
    <button data-sheet-close="" aria-label="关闭" onClick={close}>✕</button></header>
   {active&&<nav>{tabs.map(t=><button key={t} disabled={!full&&t!=='装备'&&t!=='履历'} aria-pressed={tab===t} onClick={()=>{if(t==='工坊'&&mode==='install')setMode('inscribe');goto(t)}}>{t}</button>)}</nav>}
   {notice&&<div role="status" className={'et-alert'+(error?' et-warn':'')}>{notice}<button onClick={()=>setNotice('')}>收起</button></div>}
   <div ref={area} className="et-scroll">
    {canEnroll?<><div className="et-banner"><small>秘纹星图　／　自愿研习</small><h2>渡船靠岸前，留最后一道霜。</h2>
     <p>给钩刀两格寒气。两次都用在战斗，还是为水闸留一次？</p></div>
     <div className="et-grid">{branches.map(([id,n])=><div className="et-card" key={id}><h4>{n}</h4><p>{ENCHANT_PLANS.filter(x=>x.id.startsWith(id)&&x.id.length===2).map(x=>x.name).join(' → ')}</p></div>)}</div>
     <div className="et-card"><h4>登记前核对</h4><p>已有熟练 {mastery.spent} · 原有图纸 {job?.recipes.length??0} 张。保留旧树、旧图与已投入点数。可单修或兼修，不强制使用 AI。</p>
      {confirm?<><p>将为本角色免费开启附魔课程和专属委托，不会开启 AI 或修改现有装备。</p>
       <div className="et-line"><button disabled={fighting} className="et-primary" onClick={()=>run(enrollEnchant)}>确认登记</button>
        <button onClick={()=>setConfirm(false)}>暂不加入</button></div></>:<button className="et-primary" disabled={fighting} onClick={()=>setConfirm(true)}>登记附魔学徒</button>}
     </div></>:<>
     {s.pause&&active&&<div className="et-card">研习已暂停。{fromWorkshop?'可在副职业界面恢复。':<button onClick={pause}>恢复研习</button>}</div>}
     {quote?<div className="et-card is-trial"><small>工单核对 · 确认后结算</small><h4>{quote.title}</h4><p>{quote.kept}</p>
      <p>{quote.detail}</p><p className="et-warn">移除与损耗 · {quote.loss}</p>{quote.rows.map((r,i)=><p key={i}>{r}</p>)}
      <b>实付 {quote.cost.toLocaleString()} 乐园币</b>
      <div className="et-line"><button onClick={()=>setQuote(undefined)}>返回修改</button><button className="et-primary" disabled={fighting||coins<quote.cost}
       onClick={()=>{setQuote(undefined);run(()=>commitEnchant(quote))}}>{coins<quote.cost?'乐园币不足':'确认工单'}</button></div></div>:
     !active||tab==='装备'?work(true):tab==='履历'?<>
       <div className="et-card">实作 {s.exams.length}/10 · 宗师作品 {s.masters.length}/3 · 定型 {certified.length} 张
        {!fromWorkshop&&!s.pause&&<button onClick={pause}>暂停研习</button>}</div>
       {s.notes.map((n,i)=><p className="et-card" key={i}>{n}</p>)}</>:
     !full?null:tab==='图谱'?book():tab==='工坊'?work(false):tab==='AI 自创'?<EnchantAiDesk/>:<EnchantCareer tab={tab} close={close}/>}
    </>}
   </div>
  </div>
 </div>
}
