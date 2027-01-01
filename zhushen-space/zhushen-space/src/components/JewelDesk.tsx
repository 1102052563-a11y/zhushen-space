import { useRef, useState } from 'react'
import { SUBPROF_TIERS, nameEq, useCharacters } from '../store/characterStore'
import { JEWEL_PROF, subProfMastery, useSubProfTree } from '../store/subProfTreeStore'
import { useItems } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { useMisc } from '../store/miscStore'
import { enrollJewel, jewelActive, jewelJobs, jewelBase, jewelBlock, jewelDraft, jewelJob, jewelLegacy,
 jewelPlans, jewelState, jewelTransaction, studyJewel, type JewelStudy } from '../systems/jewel'
import type { JewelProps } from '../systems/jewelTypes'
import { JEWEL_EXAMS } from '../systems/jewelCareerLessons'
import { JewelCareerDesk } from './JewelCareerDesk'
import { JewelAiDesk } from './JewelAiDesk'
import { JewelWorkshop } from './JewelWorkshop'
import './JewelDesk.css'

const tabs=['课程','图谱','工坊','镶拆','AI 自创','师承','委托','传世','履历'] as const
type Tab=typeof tabs[number]
const routes=[
 ['c','切磨师','保留晶线还是过裂取值？切出护身、开缝和隐灯面，留下署名作品。','潮痕之眼'],
 ['s','催化师','先验相性，再选主石和部位。跨档换相，在实战和旅途中收集回声。','回声母晶'],
 ['m','镶嵌师','从预览空孔到保全转镶。排三石护住同伴，让两套装配共用实物。','归港星盘'],
]
function Gem({tone='c'}:{tone?:string}){
 return <svg width="34" height="32" viewBox="0 0 40 36" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true" className={'jw-gem jw-'+tone}>
  <path d="M2 13 11 3H29L38 13 20 33Z" fill="currentColor" opacity=".16"/>
  <path d="M2 13 11 3H29L38 13 20 33ZM2 13H38M11 3 13 13 20 33 27 13 29 3M13 13 20 3 27 13"/>
  <path d="M20 33 13 13H27Z" fill="currentColor" opacity=".5"/>
 </svg>
}

function Plans({s,planId,usePlan:choose,run}:JewelProps){
 const [branch,setBranch]=useState(''),[filter,setFilter]=useState(''),[search,setSearch]=useState('')
 const study=(id:string,how:JewelStudy)=>run(()=>studyJewel(id,how,s.revision))
 const shown=jewelPlans(s).filter(p=>(!branch||p.effect[0]===branch)&&(!filter||
   (filter==='已验收'?s.learned[p.id]>=40:filter==='可研究'?!(s.learned[p.id]>=40)&&!jewelBlock(s,p):
   filter==='自创'?p.id!==p.effect:p.id===p.effect&&p.effect.endsWith('b')===(filter==='改图')))&&
   [p.name,p.materials,p.description,p.id].join(' ').includes(search.trim()))
 const first=s.research||planId
 shown.sort((a,b)=>Number(b.id===first)-Number(a.id===first)||a.tier-b.tier||Number(a.id.endsWith('b'))-Number(b.id.endsWith('b')))
 return <>
  <div className="jw-card">
   <div className="jw-line">
    <button aria-pressed={!branch} onClick={()=>setBranch('')}>三脉</button>
    {routes.map(([id,name])=><button key={id} aria-pressed={branch===id} onClick={()=>setBranch(id)}>{name}</button>)}
    <select aria-label="图纸范围" value={filter} onChange={e=>setFilter(e.target.value)}>
     {['','可研究','已验收','主图','改图','自创'].map(k=><option key={k} value={k}>{k||'全部图纸'}</option>)}
    </select>
    <input aria-label="搜索图谱" placeholder="图名、材料或工艺" value={search} onChange={e=>setSearch(e.target.value)}/>
   </div>
   <p className="jw-muted">工会试样免费，不入背包。验收后熟练 40，可按图实作。主图达 70 或已验收且三星时开放改图。今日余 {s.slots} 次复练。</p>
   {s.research&&<div className="jw-line jw-warn">在研 · {jewelBase(s.research)?.name}
     <button onClick={()=>{setBranch('');setSearch('');setFilter('')}}>查看在研图</button>
     <button onClick={()=>study(s.research!,'stop')}>归还试样</button></div>}
  </div>
  {!shown.length&&<p className="jw-muted">没有符合条件的图纸。可以切回「全部图纸」查看门槛。</p>}
  <div className="jw-grid">{shown.map(p=>{
    const n=s.learned[p.id]||0, has=n>=40, own=p.id!==p.effect, known=s.known.includes(p.id)
    const reason=jewelBlock(s,p), old=jewelJob()?.recipes.find(r=>!r.jewelId&&nameEq(r.name,p.name))
    const type=own?'自创':p.id.endsWith('b')?'改图':'主图'
    return <section ref={el=>{if(el&&s.research===p.id)el.scrollIntoView({block:'nearest'})}} className={'jw-card'+(first===p.id?' jw-highlight':'')} key={p.id}>
     <div className="jw-line"><span className={'jw-'+p.effect[0]}>{routes.find(r=>r[0]===p.effect[0])?.[1]}</span>
       <span className="jw-badge">{SUBPROF_TIERS[p.tier]} · {type}</span>
       <span className="jw-muted">{n}/100</span></div>
     <div className="jw-title">{p.name}{own&&<small> · {jewelBase(p.effect)?.name}</small>}</div>
     <p>{p.description}</p><p className="jw-muted">所需 · {p.materials}</p>
     <div className="jw-muted">{p.limit}</div>
     {reason?<p className="jw-warn">{reason}</p>:has?<div className="jw-line">
      <button className="jw-primary" onClick={()=>choose(p.id)}>按图制作</button>
      {!own&&n<100&&<button disabled={!s.slots||!!s.practice?.[p.id]} onClick={()=>study(p.id,'practice')}>{s.practice?.[p.id]?'今日已练':'试样复练'}</button>}
      <span className="jw-muted">实作 {s.made[p.id]||0}</span></div>:
      own?<p className="jw-warn">请到 AI 自创复核设计</p>:
      s.research===p.id?<div className="jw-card">
        <p>反例核对 · 哪一份要求必须退件？</p>
        <div className="jw-line">{jewelPlans(s).filter(row=>row.id===row.effect&&row.effect.slice(0,2)===p.effect.slice(0,2)).map(row=>
         <button key={row.id} onClick={()=>row.id!==p.id?study(p.id,'verify'):run(()=>{throw Error('这份要求可以照办。核对主图与改图的区别，选出应退回的另一单。')})}>
          {row.description}</button>)}</div>
      </div>:<div className="jw-line">
       {known?<button className="jw-primary" disabled={!!s.research} onClick={()=>study(p.id,'sample')}>试做封签正样</button>:
        <button onClick={()=>study(p.id,old?'restore':'claim')}>{old?'对照旧图':'领取图纸'}</button>}
       {old&&<small>保留旧图 · 验收继承 {old.progress||0}</small>}
      </div>}
    </section>
  })}</div>
 </>
}

type Props={back:()=>void;close:()=>void;fromWorkshop?:boolean;initialItemId?:string}
export function JewelDesk({back,close,fromWorkshop=false,initialItemId}:Props){
 useSubProfTree(st=>st.progress.B1)
 useCharacters(st=>st.characters.B1)
 useMisc(st=>st.turnCount)
 const items=useItems(st=>st.items),coins=useItems(st=>st.currency.乐园币)
 const fighting=useCombat(st=>st.battle.active)
 const seed=items.find(it=>it.id===initialItemId)
 const [tab,setTab]=useState<Tab>(seed&&['防具','武器','饰品'].includes(seed.category)?'镶拆':fromWorkshop?'工坊':'课程')
 const [planId,setPlan]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState(false)
 const [confirm,setConfirm]=useState(false)
 const [trial,setTrial]=useState<number>()
 const area=useRef<HTMLDivElement>(null)
 const s=jewelDraft(),m=subProfMastery(JEWEL_PROF),active=jewelActive(),legacy=!active&&jewelLegacy()
 const full=active&&!s.pause
 const go=(next:Tab)=>{
  setTab(next);setNotice('');setError(false)
  if(area.current)area.current.scrollTop=0
 }
 function run(fn:()=>string){
  try{setNotice(fn());setError(false)}
  catch(e){setNotice(e instanceof Error?e.message:'未能完成，请核对工单');setError(true)}
 }
 const choose=(id:string)=>{
  setPlan(id)
  const plan=jewelPlans(jewelDraft()).find(x=>x.id===id)
  go((jewelState()?.learned[id]??0)<40?'图谱':plan?.effect.startsWith('m')?'镶拆':'工坊')
 }
 const props={s,run,usePlan:choose,planId,seed:seed?.id,tab,close}
 const pause=()=>run(()=>jewelTransaction(s.pause?'恢复研习':'暂停研习',d=>{
   d.pause=!d.pause
   return d.pause?'已暂停研习，保留进度与成品。':'研习已恢复。'
 },s.revision))
 return <div className="jw-veil" data-sheet-veil="" onClick={e=>{if(e.target===e.currentTarget)back()}}>
  <div className="jw-root" data-sheet="Jewel" role="dialog" aria-modal="true" aria-label="宝石工坊">
   <header data-sheet-head="">
    <button onClick={back} aria-label="返回">‹ 返回</button>
    <div className="jw-heading"><strong data-sheet-title="">{fromWorkshop?'宝石工坊':'宝石师'}</strong>
     <small>{active?(s.pause?'暂停研习':m.tier+' · '+m.spent+' 熟练'):'职业预览'}</small></div>
    <div className="jw-coins">{coins.toLocaleString()} 币</div>
    <button data-sheet-close="" aria-label="关闭" onClick={close}>✕</button>
   </header>
   {active&&<nav>{tabs.map(v=><button key={v} disabled={!full&&!['履历','委托','镶拆'].includes(v)} aria-pressed={tab===v} onClick={()=>go(v)}>{v}</button>)}</nav>}
   {notice&&<div className={'jw-notice '+(error?'jw-warn':'jw-ok')} role="status"><span>{notice}</span><button aria-label="收起消息" onClick={()=>setNotice('')}>✕</button></div>}
   <main ref={area}>
   {!active?<><div className="jw-intro">
    <Gem/><h2>三脉同修，一石一印</h2>
    <p>从识石起步，沿任意一脉进修至宗师。可兼修、可暂停，原有镶嵌所照常营业。</p>
   </div>
   <div className="jw-grid jw-routes">{routes.map(([id,name,text,master])=>
    <article key={id} className="jw-card"><Gem tone={id}/><h3>{name}</h3><p>{text}</p><div className={'jw-'+id}>传世 · {master}</div></article>
   )}</div>
   <div className="jw-card">
    <details><summary>免费试课 · 识别裂纹</summary>
     <p>{JEWEL_EXAMS[0].sample}</p><p className="jw-muted">{JEWEL_EXAMS[0].clue}</p>
     <div className="jw-line">{JEWEL_EXAMS[0].choices.map((text,i)=><button key={text} onClick={()=>setTrial(i)}>{text}</button>)}</div>
     {trial!==undefined&&<p className={trial===JEWEL_EXAMS[0].correct?'jw-ok':'jw-warn'}>
       {trial===JEWEL_EXAMS[0].correct?JEWEL_EXAMS[0].pass:'检查是否还保留了整石和余磨量，再选一次。'} 试课不登记、不消耗材料。</p>}
    </details>
    {legacy&&<div className="jw-muted">旧档记录 · {jewelJobs().map(j=>j.name+' '+j.tier+' '+(j.progress||0)+'%').join('、')}</div>}
    {legacy&&<p className="jw-ok">可补选 · 保留原有{legacy.tier}档与 {legacy.recipes.length} 张旧图。同名职业合并，取最高进度，不重复加点。</p>}
    <p className="jw-muted">默认关闭。仅本人在副职业界面确认后登记，免费领取三张入门图。研习不依赖 AI，不改已有装备、宝石和其他职业。</p>
    {fromWorkshop?<p>请返回副职业界面登记。</p>:confirm?<div className="jw-line">
     <span>开启本角色的宝石工艺与委托剧情？</span>
     <button className="jw-primary" disabled={fighting} onClick={()=>run(enrollJewel)}>{legacy?'确认补选':'确认登记'}</button>
     <button onClick={()=>setConfirm(false)}>暂不加入</button>
    </div>:<button className="jw-primary" disabled={fighting} onClick={()=>setConfirm(true)}>{legacy?'补选宝石师':'登记宝石学徒'}</button>}
   </div></>:<>
    {s.pause&&<div className="jw-line jw-card">已暂停。可取回封存物和灯芯，成品仍可用。
     {fromWorkshop?'请在副职业界面恢复。':<button onClick={pause}>恢复研习</button>}</div>}
    {(full||tab==='委托')&&<JewelCareerDesk {...props}/>}
    {full&&tab==='图谱'&&<Plans {...props}/>}
    {((full&&tab==='工坊')||tab==='镶拆')&&<JewelWorkshop key={tab+planId} {...props}/>}
    {full&&tab==='AI 自创'&&<JewelAiDesk {...props}/>}
    {tab==='履历'&&<>
     <section className="jw-card">
      <div className="jw-line"><div className="jw-title">研习设置</div>
       {!fromWorkshop&&full&&<button disabled={fighting} onClick={pause}>暂停研习</button>}</div>
      {(['roughDrop','roughCraft'] as const).map(k=><label className="jw-line" key={k}>
        <input type="checkbox" checked={!!s[k]} disabled={!full||fighting}
         onChange={()=>run(()=>jewelTransaction('原石偏好',d=>{d[k]=!d[k];return (k==='roughDrop'?'强敌掉落':'工坊炼晶')+(d[k]?' · 优先领取原石':' · 领取成品')},s.revision))}/>
        {k==='roughDrop'?'强敌掉落':'工坊炼晶'}优先领取同档原石</label>)}
      <p className="jw-muted">只替换白色至暗金的合格单属性成品，数量、掉率不变。不影响已到账物品。暂停期间仍领取成品。</p>
     </section>
     <div className="jw-card"><div className="jw-title">工坊记录 · 最近 60 条</div>{s.notes.map((note,i)=><p className="jw-record" key={i}>{note}</p>)}</div>
    </>}
   </>}
   {fighting&&<div className="jw-warn">战斗中只可查阅，请离战后操作。</div>}
   </main>
  </div>
 </div>
}
