import {useState} from 'react'
import {useItems} from '../store/itemStore'
import {SUBPROF_TIERS,nameEq} from '../store/characterStore'
import {SEAL_PROF,subProfMastery} from '../store/subProfTreeStore'
import {sealBase,sealTier,sealPlans,sealJob,sealBlock,studySeal,sealPeriod,type SealStudy} from '../systems/seal'
import {SEAL_KITS,SEAL_PATHS,SEAL_ROUTES} from '../systems/sealCatalog'
import type {SealState} from '../systems/sealTypes'
import {masteryCoinCost} from '../systems/skillUpgrade'
import {sealCareerAct,examBlock,caseBlock,mentorBlock,projectBlock,teachable,VISIT,studyVisit,type SealCareerAction} from '../systems/sealCareer'
import {galleryOptions,galleryReport} from '../systems/sealCareerGallery'
import {useWorldRecord} from '../store/worldRecordStore'
import {EXAMS,CASES,caseQuestion,MENTORS,CHAPTERS,READINGS,PROJECTS,TEACHING,type SealQuestion} from '../systems/sealCareerLessons'
import {sealMargin} from '../systems/sealWorkParts'
import {SealCareerAi} from './SealCareerAi'

const tabs=['图册','实作与委托','师承与书库','宗师与授徒','AI 自创','错钥回廊'] as const
type Tab=typeof tabs[number]
type AtlasProps={s:SealState;initial:string;go:(tab:Tab,id?:string)=>void;run:(fn:()=>string)=>void;openWork?:(planId:string)=>void}
function Plans({s,initial,go,run,openWork}:AtlasProps){
 const list=sealPlans(s)
 const selected=list.find(t=>t.id===(s.research||initial))
 const [branch,setBranch]=useState<string>(selected?.branch||'a')
 const [filter,setFilter]=useState('全部')
 const [id,setId]=useState(selected?.id||'a1')
 const [query,setQuery]=useState('')
 const shown=list.filter(t=>(query.trim()?[t.name,t.use,t.materials,t.description].join(' ').includes(query.trim()):t.branch===branch)&&(
   filter==='全部'||(filter==='已验收'?s.learned[t.id]>=40:filter==='可研究'?!(s.learned[t.id]>=40)&&!sealBlock(s,t):
    filter==='自创'?t.effect!==t.id:t.effect===t.id&&t.id.endsWith('b'))))
 const p=shown.find(t=>t.id===id)??shown[0]
 const old=p&&sealJob()?.recipes.find(r=>!r.sealId&&nameEq(r.name,p.name))
 const progress=p&&s.learned[p.id]||0,reason=p&&sealBlock(s,p)
 const print=s.prints.find(t=>t.id===p?.id)
 const act=(a:SealStudy,answer?:string)=>run(()=>studySeal(p.id,a,s.revision,answer))
 const options=p&&(p.name.charCodeAt(0)%2?[p.limit,p.test]:[p.test,p.limit])
 const restore=()=>{setQuery('');setFilter('全部');setBranch(sealBase(s.research!)?.branch||'a');setId(s.research!)}
 return <div className="seal-stack">
  <div className="seal-row">
   {SEAL_PATHS.map(b=><button key={b} aria-pressed={!query&&b===branch} onClick={()=>{setBranch(b);setQuery('');setId(b+'1')}}>{SEAL_ROUTES[b]}</button>)}
   <select aria-label="图纸范围" value={filter} onChange={e=>setFilter(e.target.value)}>{['全部','可研究','已验收','改型','自创'].map(k=><option key={k}>{k}</option>)}</select>
   <input type="search" placeholder="跨分支搜索图名、材料或用途" aria-label="搜索封印图册" value={query} onChange={e=>setQuery(e.target.value)}/>
  </div>
  {s.research&&s.research!==p?.id&&<div className="seal-row">试印台已占用<button onClick={restore}>继续验收 · {sealBase(s.research)?.name}</button><button onClick={()=>run(()=>studySeal(s.research!,'stop',s.revision))}>归还试样</button></div>}
  {!p?<p className="seal-card">没有符合条件的图纸。可改选分支或查看全部。</p>:<div className="seal-grid">
   <div className="seal-stack" style={{maxHeight:270,overflowY:'auto'}}>{shown.map(v=><button key={v.id} aria-pressed={v.id===p.id} onClick={()=>setId(v.id)}>
    <span>{v.name}　</span><small>{SUBPROF_TIERS[v.tier]} · {v.effect!==v.id?'自创':v.id.length===3?'改型':'主图'} · {s.learned[v.id]|| (s.known.includes(v.id)?'持有':'未领')}</small>
   </button>)}</div>
   <article className="seal-card seal-stack" data-route={p.branch}>
    <div className="seal-row"><div><small>{SEAL_ROUTES[p.branch]} · {SUBPROF_TIERS[p.tier]} · {p.id===p.effect?(p.id.endsWith('b')?'改型':'主图'):'自创'}</small><h2>{p.name}</h2></div></div>
    {print&&<p>{print.author} · 第 {print.version} 版 · {print.shape} · {SEAL_KITS[print.kit??'standard']}</p>}
    <p>{p.description}。</p>
    <div className="seal-row"><span>熟练 {progress} / 100</span></div>
    <progress value={progress} max={100} aria-label="单图熟练"/>
    <p className="seal-muted">工单用途 · {p.use}<br/>用料 · {p.materials}<br/>能力边界 · {p.limit}</p>
    {old&&progress<40&&!s.flags.includes('旧图:'+p.id)&&!reason&&<button onClick={()=>act('restore')}>复核旧图 · 原件保留，验图后继承熟练 {old.progress??0}</button>}
    {reason?<p className="seal-warn">{reason}</p>:progress>=40?<>
     <div className="seal-row">
      {openWork&&<button className="seal-main" onClick={()=>openWork(p.id)}>按图制造</button>}
      <button onClick={()=>go('AI 自创',p.id)}>{print?'另存新版':'用作母图'}</button>
      {progress<100&&<button disabled={!s.slots||!!s.practice?.[p.id]||!!s.practice?.[p.effect+'/'+(p.kit??'standard')]} onClick={()=>act('practice')}>工会复练 · 余 {s.slots}</button>}
     </div>
     <p className="seal-muted">主图 70 或验收并钻研至三星可领改型，100 可传图。每天复练两次且同图限一次，无日历时每五轮刷新。</p>
    </>:s.research===p.id?<>
     <strong>正样通过 · 哪项判断成立？</strong>
     {options.map(x=><button key={x} onClick={()=>act('verify',x)}>{x}</button>)}
     <button onClick={()=>act('stop')}>归还试样</button>
    </>:!s.known.includes(p.id)?<button className="seal-main" onClick={()=>act('claim')}>领取工会图样</button>:<>
     {old&&<p>{s.flags.includes('旧图:'+p.id)?'已对照旧图，验收后继承熟练。':'没有复核旧图时按新图验收。'}</p>}
     <button className="seal-main" disabled={!!s.research} onClick={()=>act('sample')}>空匣试印 · 不扣材料</button>
    </>}
    <button onClick={()=>go('实作与委托')}>前往实作与委托</button>
   </article>
  </div>}
 </div>
}


interface Props { s:SealState; act:(a:SealCareerAction)=>void }

function Quiz({q,onPick}:{q:SealQuestion;onPick:(answer:number)=>void}){
  return <div className="seal-stack"><p>{q.prompt}</p>
    {q.options.map((label,i)=><button key={i} onClick={()=>onPick(i)}>{label}</button>)}
  </div>
}

function Courses({s,act}:Props){
  const c=s.career,job=c?.job
  const [tier,setTier]=useState(()=>job?CASES[job.index].tier:Math.min(3,sealTier(),
    c?.lab!=null?EXAMS[c.lab].tier:EXAMS.find((_,i)=>!s.exams.includes(i))?.tier??3))
  const [review,setReview]=useState(false)
  const wallet=useItems(st=>st.currency)
  const {spent}=subProfMastery(SEAL_PROF)
  const quote=masteryCoinCost(spent,1),old=sealTier()>tier
  const done=Object.keys(c?.cases??{}).length
  return <>
    <div className="seal-card seal-stack">
      <strong>实作 {s.exams.length}/10 · 首验 {done}/10 · 熟练 {spent}</strong>
      <p>领取试样通过本档实作，再去图册验收本档一张主图。首验任选一脉，其他分支可补交法。每项首次通过 +20，单脉可到 400。</p>
      <div className="seal-row">{[0,1,2,3].map(t=>{
        const n=EXAMS.filter((e,i)=>e.tier===t&&s.exams.includes(i)).length+CASES.filter((j,i)=>j.tier===t&&c?.cases?.[i]).length
        return <button key={t} aria-pressed={tier===t} className={tier===t?'seal-main':''} onClick={()=>{setTier(t);setReview(false)}}>
          {SUBPROF_TIERS[t]} {n}/{[3,4,6,7][t]}</button>
      })}</div>
      {job&&CASES[job.index].tier!==tier&&<button onClick={()=>{setTier(CASES[job.index].tier);setReview(false)}}>返回在手首验 · {CASES[job.index].name}</button>}
      <small className="seal-muted">工会试件只用于沙盘练习，不消耗私人物资，不带出成品。第一单首次交件发一张专材兑换凭证。</small>
      {old&&<label><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/> 旧艺复核 · 只补实作资历，放弃该题的 20 熟练</label>}
    </div>
    <strong>{SUBPROF_TIERS[tier]} · 封签实作</strong>
    <div className="seal-grid">{EXAMS.map((q,i)=>{
      if(q.tier!==tier)return null
      const block=examBlock(s,i)
      return <section key={i} className="seal-card seal-stack">
        <strong>{i+1} · {q.name}</strong>
        {s.exams.includes(i)?<span>{c?.reviewed?.includes(i)?'已复核':'已通过'} · {q.hint}</span>:
          block?<span className="seal-muted">{block}</span>:c?.lab===i?
          <Quiz q={q} onPick={answer=>act({type:'exam',index:i,answer,review:old&&review})}/>:
          <button className="seal-main" onClick={()=>act({type:'sample',index:i})}>{c?.lab!=null?'换领试样':'领取试样'}</button>}
      </section>
    })}</div>
    <strong>工会首验</strong>
    <div className="seal-muted">{SEAL_PATHS.map(b=>{const id=b+(tier+1);return sealBase(id)?.name+(s.learned[id]>=40?' ✓':' 待验')}).join(' · ')}</div>
    <div className="seal-grid">{CASES.map((j,i)=>{
      if(j.tier!==tier)return null
      const finished=c?.cases?.[i]??[],held=job?.index===i?job.branch:undefined
      const block=caseBlock(s,i)
      return <section className="seal-card seal-stack" key={i}>
        <strong>{i+1} · {j.name}</strong>
        {finished.map(b=><span key={b}>已交 · {SEAL_ROUTES[b]} · {j.ways[b]}</span>)}
        {finished.length===3?null:held?
          <><Quiz q={caseQuestion(i,held)} onPick={answer=>act({type:'deliver',index:i,branch:held,answer})}/>
            <button onClick={()=>act({type:'cancel'})}>退回封签件</button></>:
          <><p>{j.brief}</p>{block?<span className="seal-muted">{block}</span>:
            <div className="seal-row">{SEAL_PATHS.map(branch=><button key={branch} title={caseBlock(s,i,branch)} disabled={!!caseBlock(s,i,branch)}
              onClick={()=>act({type:'take',index:i,branch})}>{SEAL_ROUTES[branch]}{finished.includes(branch)?' ✓':finished.length?'补交':'接件'}</button>)}</div>}</>}
      </section>
    })}</div>
    {spent<400&&<details className="seal-card"><summary>额外进修 · 花费技能点或乐园币</summary>
      <p>每次熟练 +20，仍需逐项验图与实作。上方课程免费。</p>
      <div className="seal-row">
        <button disabled={wallet.技能点<1} onClick={()=>act({type:'train',pay:'points',quote})}>花费 1 技能点</button>
        <button disabled={wallet.乐园币<quote} onClick={()=>act({type:'train',pay:'coin',quote})}>花费 {quote} 乐园币</button>
      </div>
    </details>}
  </>
}


function Teachers({s,act}:Props){
 useWorldRecord(x=>x.activeId)
 const world=studyVisit(s)
 const [pressure,setPressure]=useState(4),[help,setHelp]=useState(2)
 const c=s.career
 return <>
  <p>工会按前人留下的记录准备课程，可沿实作和借阅独立进阶。馆藏自修不会加入其阵营，也不建立本人师徒关系。</p>
  {(world||c?.visit&&!c.visit.closed)&&<section className="seal-card seal-stack">
   <h3>书库旁听 · {c?.visit?.closed?'已退卷':'单封专案来函'}</h3>
   {c?.visit?.closed?<p>静默智者授课记录 · 先核对牵制关系，再决定是否撤走外力。书库已收回分卷。</p>:
    world?<><p>原世界的安全交班记录已通过。每次限阅一页，末次确认增加 1 点认知负担，可中途退卷。</p>
    <Quiz q={VISIT[c?.visit?.step??0]} onPick={answer=>act({type:'visit',world,answer})}/></>:<p>世界已变化，请回原阅览室或退卷。</p>}
   {c?.visit&&!c.visit.closed&&<button onClick={()=>act({type:'leave'})}>中止旁听并退卷</button>}
  </section>}
  <div className="seal-grid">{MENTORS.map((t,i)=>{
   const block=mentorBlock(s,i)
   return <section key={i} className="seal-card seal-stack">
    <strong>{t.guide} · {t.book}</strong><small>{SUBPROF_TIERS[t.tier]}　{t.perk}</small>
    {i===3&&<p>只交流风险报告，可拒绝代人接手。</p>}
    {block?<span className="seal-muted">{block}</span>:c?.lesson===i?
     <Quiz q={t} onPick={answer=>act({type:'mentor',index:i,answer})}/>:
     <button onClick={()=>act({type:'mentor',index:i})}>{c?.lesson!=null?'换阅课件':'借阅课件'}</button>}
   </section>
  })}</div>
  {c?.mentors?.[2]&&<div className="seal-card seal-stack">
   <h3>比样校准 · 隔离室里的潮湿样本</h3>
   <p>同装两组印材和亲水纤维，样本常压 4。铜骨匣余量 {sealMargin({box:'bronze',medium:'fibre',damage:0,layers:2},'wet',4,0)}，换胆双匣余量 {sealMargin({box:'double',medium:'fibre',damage:0,layers:2},'wet',4,0)}。更换壳体后，贴合度也会改变。</p>
   <p className="seal-muted">失效诱因 · 出现新腐蚀痕迹时，再采样复检。临时压住外泄会占用本人的行动，不能根除源头。</p>
  </div>}
  {c?.mentors?.[3]&&<div className="seal-card seal-stack">
   <h3>单封推演 · 外援离场后</h3>
   <p>在工会沙盘模拟承压基数 7 的隔离室。撤去外援后，至少保留 3 点余量。</p>
   <div className="seal-row">
    <label>常压 {pressure} <input type="range" min="1" max="10" value={pressure} onChange={e=>setPressure(Number(e.target.value))}/></label>
    <label>外援 {help} <input type="range" min="0" max="4" value={help} onChange={e=>setHelp(Number(e.target.value))}/></label>
   </div>
   <p>在场 {7+help-pressure} · 失援 {7-pressure} · {pressure>4?'不宜签收，先改装或安排接班。':'仍能承载，另行核对接班资质。'} 这次演练不授予保管资格。</p>
  </div>}
  <div className="seal-card seal-stack">
   <h3>书库节本 · 借阅 {c?.books?.length??0}/{c?.mentors?.[1]?2:1}</h3>
   <p className="seal-muted">工会免费提供独立分卷，不支取货币。归还后，已验证的笔记仍在。</p>
   <div className="seal-grid">{CHAPTERS.map((entry,i)=>{
    const held=c?.books?.includes(i)
    return <div className="seal-stack" key={i}>
     <strong>《{entry.name}》</strong>
     <p>{held?entry.hint:SUBPROF_TIERS[entry.tier]+' · '+entry.scope}</p>
     <button disabled={!held&&sealTier()<entry.tier} onClick={()=>act({type:held?'return':'borrow',index:i})}>{held?'归还本卷':'借阅本卷'}</button>
    </div>
   })}</div>
  </div>
  {(c?.mentors?.[4]||!!s.strain)&&<section className="seal-card seal-stack">
   <h3>限量研习 · 认知负担 {s.strain}/3</h3>
   <p>借阅导读后自行选择一项失效机制，每项增加 1 负担。达到 2 暂停研读，退卷不会清空负担。可在战外安全复盘，每期一次。</p>
   {c?.mentors?.[4]&&READINGS.map((r,i)=>c.read?.includes(i)?
    <p key={i}>{r.name} · {r.hint}</p>:
    <button key={i} disabled={s.strain>=2||!c.books?.includes(6)} onClick={()=>act({type:'read',index:i})}>{r.name} · 阅读并承担 1 负担</button>)}
   <button disabled={!s.strain||c?.rest===sealPeriod()} onClick={()=>act({type:'rest'})}>工会复盘 · 负担 −1</button>
  </section>}
 </>
}
function Gallery({s,act}:Props){
 const [selected,select]=useState('')
 const list=galleryOptions(s),row=list.find(x=>x.id===selected)??list[0]
 const history=s.career?.gallery
 return <>
  <section className="seal-card seal-stack">
   <h3>错钥回廊 · 实物观测案</h3>
   <p>值夜人换班后，旧钥匙开错了一扇门。守住交班处、找出回声来源或留下改签证据。现场由工会授权，每件封具可参加一次。有效交验消耗 1 份预装印材，无额外熟练或凭空发货。</p>
   <p className="seal-muted">取证 · 隐签、分层薄镜、旧拓片、追笔图。开合 · 回扣匙、断扣楔、返路图、逆门契。镇守 · 鸣针、哨线、一人庭。</p>
   {row?<><label>携行封具<select value={row.id} onChange={e=>select(e.target.value)}>
    {list.map(x=><option key={x.id} value={x.id}>{x.name} · {x.d.uid} · 余 {x.d.charges} 份</option>)}
   </select></label>
    <p>{row.site.task}</p>
    <p className="seal-muted">可受理操作 · {sealBase(row.d.effect)?.name} / {SEAL_KITS[row.d.kit]}。核实授权范围后交验。</p>
    {(row.d.effect.charCodeAt(1)%2?[row.site.refused,row.site.target]:[row.site.target,row.site.refused]).map(target=>
      <button key={target} onClick={()=>act({type:'gallery',id:row.id,version:row.version,target})}>{target} · 成功扣 1 份</button>)}
   </>:<p>请在工坊制作上列图纸的便携封具，装填一份印材。须完好、未出战、未保管且未交验。</p>}
  </section>
  {history?.reports.length?<div className="seal-card seal-stack">
   <strong>{galleryReport(history)}</strong>
   {history.reports.map(r=><p key={r.uid}>{r.finding} · {r.uid}　{r.result}</p>)}
  </div>:null}
 </>
}
function Projects({s,act}:Props){
 const [plan,setPlan]=useState('')
 const c=s.career
 return <>
  <p>总熟练 400、十项实作、验收本脉大师图后开放三道终考。合格后另行验图和制造，在工坊完成一次见证用途再署名。</p>
  <div className="seal-grid">{SEAL_PATHS.map(b=>{
   const p=PROJECTS[b],block=projectBlock(s,b),test=c?.tests?.[b]??0
   const pupil=c?.pupils?.[b],choices=teachable(s,b)
   const selected=choices.find(v=>v.id===plan)??choices[0],lesson=c?.lessons?.[b]
   return <section key={b} className="seal-card seal-stack">
    <strong>{SEAL_ROUTES[b]} · {p.name}</strong>
    <div className="seal-muted">大师图《{sealBase(b+'4')?.name}》 · 终考 {test}/3</div>
    {!s.masters.includes(b)?block?<span>{block}</span>:
     <Quiz q={p.tests[test]} onPick={answer=>act({type:'project',branch:b,answer})}/>:<>
     <strong>已通过 · {p.name}开放研读</strong>
     <h3>传图 · 学徒 {p.pupil}</h3>
     {pupil?<p>已独立交件《{sealPlans(s).find(v=>v.id===pupil.plan)?.name}》。仅授脱敏练习副本。</p>:
      selected?<><select aria-label={p.pupil+'的传习图'} value={selected.id} disabled={!!lesson} onChange={e=>setPlan(e.target.value)}>
       {choices.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}
      </select>
      <Quiz q={TEACHING[lesson?1:0]} onPick={answer=>act({type:'teach',branch:b,plan:selected.id,answer})}/></>:
      <span>在工会复练一张本脉图至 100，可指导自愿受训的学徒独立交班，每脉仅一次。</span>}
    </>}
   </section>
  })}</div>
 </>
}
export function SealCareerPane({s,notify,openWork}:{s:SealState;notify:(message:string)=>void;openWork?:(planId:string)=>void}){
 const [tab,setTab]=useState<Tab>('图册')
 const [seed,setSeed]=useState('')
 function go(next:Tab,id=''){setSeed(id);setTab(next);notify('')}
 function run(fn:()=>string){
  try{notify(fn())}catch(e){notify(e instanceof Error?e.message:'请重新核对研习记录')}
 }
 const act=(a:SealCareerAction)=>run(()=>sealCareerAct(s.revision,a))
 return <div className="seal-stack">
  <div className="seal-row">{tabs.map(t=><button key={t} aria-pressed={tab===t} onClick={()=>go(t)}>{t}</button>)}</div>
  {tab==='图册'&&<Plans initial={seed} s={s} go={go} run={run} openWork={openWork}/>}
  {tab==='实作与委托'&&<Courses s={s} act={act}/>}
  {tab==='师承与书库'&&<Teachers s={s} act={act}/>}
  {tab==='宗师与授徒'&&<Projects s={s} act={act}/>}
  {tab==='错钥回廊'&&<Gallery s={s} act={act}/>}
  {tab==='AI 自创'&&<SealCareerAi s={s} initial={seed} go={id=>go('图册',id)}/>}
 </div>
}
