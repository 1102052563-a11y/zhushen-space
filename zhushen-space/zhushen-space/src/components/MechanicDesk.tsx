import {useRef,useState} from 'react'
import {SUBPROF_TIERS,nameEq,useCharacters} from '../store/characterStore'
import {useCombat} from '../store/combatStore'
import {useItems} from '../store/itemStore'
import {useMisc} from '../store/miscStore'
import {MECH_PROF,subProfMastery,useSubProfTree} from '../store/subProfTreeStore'
import {enrollMech,mechActive,mechBase,mechBlock,mechDraft,mechJob,mechLegacy,mechPlans,pauseMech,studyMech,type MechStudy} from '../systems/mechanic'
import {MECH_ROUTES,MECH_KITS} from '../systems/mechanicCatalog'
import type {MechState} from '../systems/mechanicTypes'
import {MechanicAiDesk} from './MechanicAiDesk'
import {MechanicWork} from './MechanicWork'
import {MechanicDrill} from './MechanicDrill'
import {MechanicCareer} from './MechanicCareer'
import './MechanicDesk.css'

const tabs=['图册','工坊','AI 自创','研习与委托','试战','履历'] as const
type Tab=typeof tabs[number]
type Go=(tab:Tab,id?:string)=>void
type Run=(fn:()=>string)=>void
const paths=[
 ['b','机造师','撑起塌梁、拖回伤员，或敲开守卫的外壳。','擎城'],
 ['s','侦械师','派机械蜂寻路，比对读数，找出未被看见的危险。','归航群'],
 ['r','调修师','给旧装备换一副镜座，或让断电的泵再撑一轮。','续火']
] as const
function Mark({route}:{route:string}){
 return <svg className="mech-mark" aria-hidden="true" width="46" height="46" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
  <path d="M14 5H34L45 24 34 43H14L3 24Z" opacity=".52"/>
  <path d="M21 5V9M27 39V43M4 24H8M40 24H44" strokeWidth="3"/>
  {route==='b'?<path d="M13 31L21 15H27L35 31M11 33H37M16 26H32M24 15V33M20 12H28"/>:
   route==='s'?<><circle cx="24" cy="24" r="4"/><path d="M10 24Q24 7 38 24Q24 41 10 24ZM24 10V15M24 33V38"/></>:
   <path d="M19 24A8 8 0 0 1 27 13L22 18 25 22 32 16A8 8 0 0 1 24 28L17 35 12 31Z"/>}
 </svg>
}

function Plans({s,initial,go,run}:{s:MechState;initial:string;go:Go;run:Run}){
 const list=mechPlans(s)
 const selected=list.find(t=>t.id===(s.research||initial))
 const [branch,setBranch]=useState<string>(selected?.branch||'b')
 const [filter,setFilter]=useState('全部')
 const [id,setId]=useState(selected?.id||'b1')
 const [query,setQuery]=useState('')
 const shown=list.filter(t=>(query.trim()?[t.name,t.use,t.materials,t.description].join(' ').includes(query.trim()):t.branch===branch)&&(
   filter==='全部'||(filter==='已验收'?s.learned[t.id]>=40:filter==='可研究'?!(s.learned[t.id]>=40)&&!mechBlock(s,t):
    filter==='自创'?t.effect!==t.id:t.effect===t.id&&t.id.endsWith('b'))))
 const p=shown.find(t=>t.id===id)??shown[0]
 const old=p&&mechJob()?.recipes.find(r=>!r.mechanicId&&nameEq(r.name,p.name))
 const progress=p&&s.learned[p.id]||0,reason=p&&mechBlock(s,p)
 const print=s.prints.find(t=>t.id===p?.id)
 const act=(a:MechStudy,answer?:string)=>run(()=>studyMech(p.id,a,s.revision,answer))
 const options=p&&(p.name.charCodeAt(0)%2?[p.limit,p.test]:[p.test,p.limit])
 const restore=()=>{setQuery('');setFilter('全部');setBranch(mechBase(s.research!)?.branch||'b');setId(s.research!)}
 return <div className="mech-col">
  <div className="mech-row">
   {paths.map(([b,name])=><button key={b} aria-pressed={!query&&b===branch} onClick={()=>{setBranch(b);setQuery('');setId(b+'1')}}>{name}</button>)}
   <select aria-label="图纸范围" value={filter} onChange={e=>setFilter(e.target.value)}>{['全部','可研究','已验收','改型','自创'].map(k=><option key={k}>{k}</option>)}</select>
   <input type="search" placeholder="跨分支搜索图名、材料或用途" aria-label="搜索机械图册" value={query} onChange={e=>setQuery(e.target.value)}/>
  </div>
  {s.research&&s.research!==p?.id&&<div className="mech-row">试机台已占用<button onClick={restore}>继续验收 · {mechBase(s.research)?.name}</button><button onClick={()=>run(()=>studyMech(s.research!,'stop',s.revision))}>归还试样</button></div>}
  {!p?<p className="mech-card">没有符合条件的图纸。可改选分支或查看全部。</p>:<div className="mech-book">
   <div className="mech-shelf">{shown.map(v=><button key={v.id} aria-pressed={v.id===p.id} onClick={()=>setId(v.id)}>
    <span>{v.name}</span><small>{SUBPROF_TIERS[v.tier]} · {v.effect!==v.id?'自创':v.id.length===3?'改型':'主图'} · {s.learned[v.id]|| (s.known.includes(v.id)?'持有':'未领')}</small>
   </button>)}</div>
   <article className="mech-card mech-col" data-route={p.branch}>
    <div className="mech-row"><Mark route={p.branch}/><div><small>{MECH_ROUTES[p.branch]} · {SUBPROF_TIERS[p.tier]} · {p.id===p.effect?(p.id.endsWith('b')?'改型':'主图'):'自创'}</small><h2>{p.name}</h2></div></div>
    {print&&<p>{print.author} · 第 {print.version} 版 · {print.shape} · {MECH_KITS[print.kit??'standard']}</p>}
    <p>{p.description}。</p>
    <div className="mech-row"><span>耗电 {p.cost}</span><span>升热 {p.heat}</span><span>熟练 {progress} / 100</span></div>
    <div className="mech-line"><i style={{width:progress+'%'}}/></div>
    <p className="mech-note">工单用途 · {p.use}<br/>用料 · {p.materials}<br/>能力边界 · {p.limit}</p>
    {reason?<p className="mech-feedback">{reason}</p>:progress>=40?<>
     <div className="mech-row">
      <button className="mech-main" onClick={()=>go('工坊',p.id)}>按图制造</button>
      <button onClick={()=>go('AI 自创',p.id)}>{print?'另存新版':'用作母图'}</button>
      {progress<100&&<button disabled={!s.slots||!!s.practice?.[p.id]} onClick={()=>act('practice')}>工会复练 · 余 {s.slots}</button>}
     </div>
     <p className="mech-note">主图 70 或验收并钻研至三星可领改型，100 可传图。每天复练两次且同图限一次，无日历时每五轮刷新。</p>
    </>:s.research===p.id?<>
     <strong>试样带载成功 · 哪项判断成立？</strong>
     {options.map(x=><button key={x} onClick={()=>act('verify',x)}>{x}</button>)}
     <button onClick={()=>act('stop')}>归还试样</button>
    </>:!s.known.includes(p.id)?<button className="mech-main" onClick={()=>act(old?'restore':'claim')}>{old?'对照旧图':'领取工会图样'}</button>:<>
     {old&&<p>旧图原件保留，复核通过可继承原有单图熟练。</p>}
     <button className="mech-main" disabled={!!s.research} onClick={()=>act('sample')}>借件试机 · 不扣材料</button>
    </>}
    <button onClick={()=>go('研习与委托')}>工会实作、师承与终考</button>
   </article>
  </div>}
 </div>
}

export function MechanicDesk({back,close,fromWorkshop=false}:{back:()=>void;close:()=>void;fromWorkshop?:boolean}){
 useSubProfTree(x=>x.progress.B1)
 useCharacters(x=>x.characters.B1)
 useMisc(x=>x.turnCount)
 useMisc(x=>x.worldTime)
 const money=useItems(x=>x.currency.乐园币)
 const battle=useCombat(x=>x.battle.active)
 const [tab,setTab]=useState<Tab>(fromWorkshop?'工坊':'图册')
 const [seed,setSeed]=useState('')
 const [notice,setNotice]=useState('')
 const [confirm,setConfirm]=useState(false)
 const area=useRef<HTMLElement>(null)
 const s=mechDraft(),active=mechActive(),m=subProfMastery(MECH_PROF),old=active?undefined:mechLegacy()
 const open=active&&!s.pause
 const accessible=(t:Tab)=>open||['工坊','试战','履历'].includes(t)||(active&&t==='研习与委托')
 const view=accessible(tab)?tab:'工坊'
 const go:Go=(t,id='')=>{setTab(t);setSeed(id);setNotice('');area.current?.scrollTo(0,0)}
 const run:Run=fn=>{try{setNotice(fn())}catch(e){setNotice(e instanceof Error?e.message:'请重新核对工单')}}
 return <div className="mech-veil" data-sheet-veil="" onClick={e=>{if(e.target===e.currentTarget)back()}}>
  <div className="mech" data-sheet="Mechanic" role="dialog" aria-modal="true" aria-label="机械师">
   <header data-sheet-head="" className="mech-row">
    <button onClick={back} aria-label="返回">‹ 返回</button>
    <div className="mech-grow"><strong data-sheet-title="">{fromWorkshop?'机械工坊':'机械师'} · 机心百工</strong>
     <small>{active?(s.pause?'已暂停':m.tier+' · '+m.spent+(m.nextMin?' / '+m.nextMin:'')+' 熟练'):(fromWorkshop?'成品整备':'职业预览 · 未登记')}</small></div>
    <span className="mech-money">{money.toLocaleString()} 币</span>
    <button data-sheet-close="" aria-label="关闭" onClick={close}>✕</button>
   </header>
   {(active||fromWorkshop)&&<nav className="mech-row">{tabs.filter(accessible).map(t=>
    <button key={t} aria-pressed={view===t} onClick={()=>go(t)}>{t}</button>)}</nav>}
   {notice&&<div role="status" className="mech-feedback mech-row"><div className="mech-grow">{notice}</div><button aria-label="收起消息" onClick={()=>setNotice('')}>✕</button></div>}
   <main ref={area} className="mech-col">
    {!active&&!fromWorkshop?<><section className="mech-intro">
     <small>制造系　/　五档进阶　/　三脉兼修</small>
     <h2>给第一台机械刻上工号</h2>
     <p>用工会借件试机，从一张结构图开始。升档保留工号，让同一台机械随你出勤，或留给下一班守夜人。</p>
    </section>
    <div className="mech-grid">{paths.map(([b,name,desc,work])=>
     <article className="mech-card mech-col" key={b} data-route={b}><Mark route={b}/><h3>{name}</h3><p>{desc}</p><small>宗师作品 · {work}</small></article>)}</div>
    <section className="mech-card mech-col">
     {old&&<p>可补选 · 原有 {old.tier} 档与 {old.recipes.length} 张旧图将保留。重复档位取最高，不叠加。</p>}
     <p className="mech-note">默认关闭。免费登记后可领三脉入门图，不改造身体，不扣潜能。单修一脉可用工会实作进阶，AI 可选。</p>
     {confirm?<div className="mech-row"><strong>为当前角色开启机械研习和委托剧情？</strong>
      <button className="mech-main" disabled={battle} onClick={()=>run(enrollMech)}>{old?'确认补选':'确认登记'}</button>
      <button onClick={()=>setConfirm(false)}>暂不加入</button></div>:<button className="mech-main" disabled={battle} onClick={()=>setConfirm(true)}>{old?'补选机械师':'登记机械师'}</button>}
    </section></>:<>
     {!open&&<div className="mech-card mech-row">{active?'研习已暂停。':'仅提供成品整备。'}已有机械仍可使用。
      {!fromWorkshop&&active?<button onClick={()=>run(()=>pauseMech(false,s.revision))}>恢复研习</button>:<span>请在副职业界面登记或恢复。</span>}</div>}
     {battle&&<p className="mech-note">战斗中只能查阅，工单与研习暂时锁定。</p>}
     {view==='图册'&&<Plans s={s} initial={seed} go={go} run={run}/>}
     {view==='工坊'&&<MechanicWork key={seed} initialPlan={seed||undefined}/>}
     {view==='AI 自创'&&<MechanicAiDesk s={s} initial={seed} go={id=>go('图册',id)}/>}
     {view==='研习与委托'&&<MechanicCareer/>}
     {view==='试战'&&<><p className="mech-note">工会模拟，不改正式存档。先在工坊选择一台出勤机械。</p><MechanicDrill/></>}
     {view==='履历'&&<>
      <div className="mech-row"><h3>维修与委托记录</h3><span>实作 {s.exams.length}/10 · 终考 {s.masters.length}/3 · 机械之心 {s.heart?'已研习':'未研习'}</span>
       {open&&!fromWorkshop&&<button disabled={battle} onClick={()=>run(()=>pauseMech(true,s.revision))}>暂停研习</button>}</div>
      {s.notes.map((n,i)=><p className="mech-card" key={i}>{n}</p>)}
     </>}
    </>}
   </main>
  </div>
 </div>
}
