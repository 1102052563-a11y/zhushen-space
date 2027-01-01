import { useState } from 'react'
import { useItems } from '../store/itemStore'
import { SUBPROF_TIERS } from '../store/characterStore'
import { MECH_PROF, subProfMastery, useSubProfTree } from '../store/subProfTreeStore'
import { mechActive, mechBase, mechTier, mechPlans } from '../systems/mechanic'
import { masteryCoinCost } from '../systems/skillUpgrade'
import { mechCareerAct, examBlock, caseBlock, mentorBlock, projectBlock, heartBlock, signable, teachable, type MechCareerAction } from '../systems/mechanicCareer'
import { BRANCH, EXAMS, CASES, caseQuestion, MENTORS, HEART, PATHS, PROJECTS, TEACHING, type Question } from '../systems/mechanicCareerLessons'
import { stationCandidates, heatingBlock, heatOptions, heatReport, SCENES } from '../systems/mechanicCareerStation'
import type { MechState } from '../systems/mechanicTypes'

interface Props { s:MechState; act:(a:MechCareerAction)=>void }

function Quiz({q,onPick}:{q:Question;onPick:(answer:number)=>void}){
  return <div className="mech-col"><p>{q.prompt}</p>
    {q.options.map((label,i)=><button key={i} onClick={()=>onPick(i)}>{label}</button>)}
  </div>
}

function Courses({s,act}:Props){
  const c=s.career,job=c?.job
  const [tier,setTier]=useState(()=>job?CASES[job.index].tier:Math.min(3,mechTier(),
    c?.lab!=null?EXAMS[c.lab].tier:EXAMS.find((_,i)=>!s.exams.includes(i))?.tier??3))
  const [review,setReview]=useState(false)
  const wallet=useItems(st=>st.currency)
  const {spent}=subProfMastery(MECH_PROF)
  const quote=masteryCoinCost(spent,1),old=mechTier()>tier
  const done=Object.keys(c?.first??{}).length
  return <>
    <div className="mech-card mech-col">
      <strong>实作 {s.exams.length}/10 · 首验 {done}/10 · 熟练 {spent}</strong>
      <p>领取试样通过本档实作，再去图册验收本档一张主图。首验任选一脉交件。每项首次通过 +20，单脉可到 400。</p>
      <div className="mech-row">{[0,1,2,3].map(t=>{
        const n=EXAMS.filter((e,i)=>e.tier===t&&s.exams.includes(i)).length+CASES.filter((j,i)=>j.tier===t&&c?.first?.[i]).length
        return <button key={t} aria-pressed={tier===t} className={tier===t?'mech-on':''} onClick={()=>{setTier(t);setReview(false)}}>
          {SUBPROF_TIERS[t]} {n}/{[3,4,6,7][t]}</button>
      })}</div>
      {job&&CASES[job.index].tier!==tier&&<button onClick={()=>{setTier(CASES[job.index].tier);setReview(false)}}>返回在手首验 · {CASES[job.index].name}</button>}
      <small className="mech-note">工会封签件只用于台架练习，不消耗私人物资，不带出成品。真实工程在「末班供暖」。</small>
      {old&&<label><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/> 旧艺复核 · 只补实作资历，放弃该题的 20 熟练</label>}
    </div>
    <strong>{SUBPROF_TIERS[tier]} · 封签实作</strong>
    <div className="mech-grid">{EXAMS.map((q,i)=>{
      if(q.tier!==tier)return null
      const block=examBlock(s,i)
      return <section key={i} className="mech-card mech-col">
        <strong>{i+1} · {q.name}</strong>
        {s.exams.includes(i)?<span>{c?.waived?.includes(i)?'已复核':'已通过'} · {q.hint}</span>:
          block?<span className="mech-note">{block}</span>:c?.lab===i?
          <Quiz q={q} onPick={answer=>act({type:'exam',index:i,answer,review:old&&review})}/>:
          <button className="mech-main" onClick={()=>act({type:'sample',index:i})}>{c?.lab!=null?'换领试样':'领取试样'}</button>}
      </section>
    })}</div>
    <strong>工会首验</strong>
    <div className="mech-note">{PATHS.map(b=>{const id=b+(tier+1);return mechBase(id)?.name+(s.learned[id]>=40?' ✓':' 待验')}).join(' · ')}</div>
    <div className="mech-grid">{CASES.map((j,i)=>{
      if(j.tier!==tier)return null
      const b=c?.first?.[i],held=job?.index===i?job.branch:undefined
      const block=caseBlock(s,i)
      return <section className="mech-card mech-col" key={i}>
        <strong>{i+1} · {j.name}</strong>
        {b?<span>已交付 · {BRANCH[b]} · {j.ways[b]}</span>:held?
          <><Quiz q={caseQuestion(i,held)} onPick={answer=>act({type:'deliver',index:i,branch:held,answer})}/>
            <button onClick={()=>act({type:'cancel'})}>退回封签件</button></>:
          <><p>{j.brief}</p>{block?<span className="mech-note">{block}</span>:
            <div className="mech-row">{PATHS.map(branch=><button key={branch} disabled={!!caseBlock(s,i,branch)}
              onClick={()=>act({type:'take',index:i,branch})}>{BRANCH[branch]}接件</button>)}</div>}</>}
      </section>
    })}</div>
    {spent<400&&<details className="mech-card"><summary>额外进修 · 花费技能点或乐园币</summary>
      <p>每次熟练 +20，仍需逐项验图与实作。上方课程免费。</p>
      <div className="mech-row">
        <button disabled={wallet.技能点<1} onClick={()=>act({type:'train',pay:'points',quote})}>花费 1 技能点</button>
        <button disabled={wallet.乐园币<quote} onClick={()=>act({type:'train',pay:'coin',quote})}>花费 {quote} 乐园币</button>
      </div>
    </details>}
  </>
}

function Teachers({s,act}:Props){
  return <>
    <p>工会提供原案与反例，评议合格后将学到处理工程难题的方法。馆藏自修不产生师徒关系。</p>
    <div className="mech-grid">{MENTORS.map((t,i)=>{
      const block=mentorBlock(s,i)
      return <section key={t.name} className="mech-card mech-col">
        <strong>{t.name} · {t.lesson}</strong>
        <p>{t.perk}</p>
        {block?<span className="mech-note">{block}</span>:s.career?.lesson===i?
          <Quiz q={t} onPick={answer=>act({type:'mentor',index:i,answer})}/>:
          <button onClick={()=>act({type:'mentor',index:i})}>{s.career?.lesson!=null?'换阅课件':'借阅课件'}</button>}
      </section>
    })}</div>
  </>
}
function Heart({s,act}:Props){
  const step=s.career?.heartStep??0,block=heartBlock(s)
  return <section className="mech-card mech-col">
    <strong>机械之心 · {step}/3</strong>
    <p>从布布汪的机械智能记录研修条件指令。先由本人预付一次行动和电热，满足条件时执行一次。与守夜机共用一个待命位。</p>
    {block?<span>{block}</span>:<Quiz q={HEART[step]} onPick={answer=>act({type:'heart',answer})}/>}
  </section>
}

function Projects({s,act}:Props){
  const [plan,setPlan]=useState('')
  const c=s.career
  return <>
    <p>用本脉大师图参加三道封签终考。认定后再去图册验收宗师图、制作实物。每脉可署名一件、传图一次。</p>
    <div className="mech-grid">{PATHS.map(b=>{
      const p=PROJECTS[b],block=projectBlock(s,b),test=c?.tests?.[b]??0
      const project=c?.legacies?.[b],pupil=c?.pupils?.[b],signed=signable(s,b),choices=teachable(s,b)
      const selected=choices.find(v=>v.id===plan)??choices[0],lesson=c?.lessons?.[b]
      return <section key={b} className="mech-card mech-col">
        <strong>{BRANCH[b]} · {p.name}</strong>
        <div className="mech-note">大师图《{mechBase(b+'4')?.name}》 · 终考 {test}/3</div>
        {!s.masters.includes(b)?block?<span>{block}</span>:
          <Quiz q={p.tests[test]} onPick={answer=>act({type:'project',branch:b,answer})}/>:<>
          <strong>终考通过 · {p.name}已开放</strong>
          {project?<><p>{project.author} · {project.title} · {project.mode} · {project.uid}</p>
            {project.visit&&<p>{project.visit}</p>}
            {project.mode==='留机'&&<>
              {!project.visit&&<button onClick={()=>act({type:'visit',branch:b})}>回访接班人</button>}
              <button onClick={()=>act({type:'recall',branch:b})}>收回作品，停止值守</button></>}
          </>:signed.length?signed.map(v=><div key={v.uid} className="mech-col">
            <span>{v.name} · {v.uid}</span>
            <button onClick={()=>act({type:'sign',branch:b,uid:v.uid,mode:'随行'})}>署名并随身携带</button>
            <button onClick={()=>act({type:'sign',branch:b,uid:v.uid,mode:'留机'})}>署名并驻站 · 耗 {v.cost} 电，撤出战斗整备</button>
          </div>):<div className="mech-note">签名需本人的宗师主机实物，电量足且未挂载、未锁定。</div>}
          <strong>传图 · 学徒 {p.pupil}</strong>
          {pupil?<div>已独立复装《{mechPlans(s).find(v=>v.id===pupil.plan)?.name}》，只授权本地维护。</div>:
            selected?<><select aria-label={p.pupil+'的传习图'} value={selected.id} disabled={!!lesson} onChange={e=>setPlan(e.target.value)}>
              {choices.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <Quiz q={TEACHING[lesson?1:0]} onPick={answer=>act({type:'teach',branch:b,plan:selected.id,answer})}/></>:
            <span className="mech-note">将本脉任一张图练到 100，再指导学徒复现失败与独立交付。</span>}
        </>}
      </section>
    })}</div>
  </>
}

function Order({s,act}:Props){
  const h=s.career?.heat,block=heatingBlock(s),ready=stationCandidates(s)
  return <section className="mech-card mech-col">
    <strong>末班供暖 · {h?.phase??'北站求助'}</strong>
    {h?<><p>{SCENES[h.phase]}</p><p className="mech-note">{heatReport(s)}</p>
      {!s.pause&&heatOptions(s).map(o=><button key={o.key} onClick={()=>act({type:'order',key:o.key})}>{o.label}</button>)}
      {s.stationed[h.uid]==='北站热房'&&<button onClick={()=>act({type:'withdraw'})}>{h.result?'收回原机':'中止工程并取回机械 · 当夜安全停机'}</button>}
    </>:<>
      <p>{SCENES.现场}</p>
      <p>选一台真实成机，耗电后驻站。驻站期间不可出战或改装，可取回。任务使用北站旧料。</p>
      {block?<p className="mech-note">{block}</p>:ready.length?ready.map(v=>
        <button key={v.uid} onClick={()=>act({type:'start',uid:v.uid})}>{BRANCH[v.m.branch]} · {v.name} · {v.uid} · 派驻耗 {v.cost} 电</button>):
        <p className="mech-note">先备好一台机况和电量充足的随身机械，解除挂载与锁定。</p>}
    </>}
  </section>
}

const TABS=['课程','师承','机械之心','传世','末班供暖'] as const
const VIEWS={课程:Courses,师承:Teachers,机械之心:Heart,传世:Projects,末班供暖:Order}
export function MechanicCareer(){
  const s=useSubProfTree(st=>st.progress.B1?.mechanic)
  useItems(st=>st.items)
  const [tab,setTab]=useState<typeof TABS[number]>('课程')
  const [msg,setMsg]=useState('')
  if(!s||!mechActive())return null
  function act(a:MechCareerAction){
    if(!s)return
    try{setMsg(mechCareerAct(s.revision,a))}
    catch(e){setMsg(e instanceof Error?e.message:'未完成，请重新核对')}
  }
  const View=VIEWS[tab]
  return <div className="mech-col">
    <div className="mech-row">{TABS.map(t=><button key={t} className={t===tab?'mech-on':''} aria-pressed={t===tab}
      onClick={()=>{setTab(t);setMsg('')}}>{t}</button>)}</div>
    {msg&&<div role="status" className="mech-note">{msg}</div>}
    {s.pause&&<p>研习暂停，只可收回驻站与留置作品。</p>}
    <View s={s} act={act}/>
  </div>
}
