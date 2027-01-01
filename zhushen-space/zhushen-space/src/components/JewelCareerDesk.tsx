import { useState } from 'react'
import { useItems } from '../store/itemStore'
import { useNpc } from '../store/npcStore'
import { useMisc } from '../store/miscStore'
import { SUBPROF_TIERS } from '../store/characterStore'
import { subProfMastery, SUBPROF_MASTERY_LADDER } from '../store/subProfTreeStore'
import { masteryCoinCost } from '../systems/skillUpgrade'
import { jewelBase, jewelTier } from '../systems/jewel'
import type { JewelProps } from '../systems/jewelTypes'
import { eligibleTeaching, jewelCareerAct, jewelCaseBlock, jewelExamBlock, jewelOffer,
  jewelProjectBlock, teacherBlock, type JewelCareerAction } from '../systems/jewelCareer'
import { JEWEL_EXAMS, JEWEL_CASES, JEWEL_TEACHERS, JEWEL_PROJECTS, JEWEL_GRANTS, JEWEL_PATHS,
  JEWEL_PATH_NAME, JEWEL_FAILURES, type Trial } from '../systems/jewelCareerLessons'
import { LAMP_STEPS, lampChoices, lampReport } from '../systems/jewelCareerLamp'

type Desk=JewelProps & {act:(action:JewelCareerAction)=>void}

function Question({q,answer}:{q:Trial;answer:(v:number)=>void}){
  return <div><p>{q.sample}</p><div className="jw-line">{q.choices.map((label,i)=>
    <button key={i} onClick={()=>answer(i)}>{label}</button>)}</div></div>
}

function Courses({s,act,usePlan:selectPlan}:Desk){
  const c=s.career
  const [tier,setTier]=useState(()=>Math.min(3,jewelTier(),c?.lab!=null?JEWEL_EXAMS[c.lab]?.tier??0:
    c?.job?JEWEL_CASES[c.job.index].tier:JEWEL_EXAMS.find((_,i)=>!s.exams.includes(i))?.tier??jewelTier()))
  const [review,setReview]=useState(false)
  const [failure,setFailure]=useState<number[]>([])
  const currency=useItems(v=>v.currency)
  const {spent}=subProfMastery('宝石工艺')
  const quote=masteryCoinCost(spent,1)
  const prior=jewelTier()>tier
  const job=c?.job
  const open=JEWEL_CASES.findIndex((j,i)=>j.tier===tier&&!c?.first?.[i])
  const need=open!==-1&&jewelCaseBlock(s,open)
  return <>
    <div className="jw-card">
      <div className="jw-title">工会考簿 · 实作 {s.exams.length}/10 · 首验 {Object.keys(c?.first??{}).length}/10</div>
      <p>每档先领封签样实作，再验收任一脉对应主图，用这张图交本档首验。每题首次通过 +20，单脉可到 400。三脉共享首验次数。</p>
      <div className="jw-muted">工会提供考件，不耗私人材料，不发成品。升档门槛为 {SUBPROF_MASTERY_LADDER.slice(1).map(row=>row.min).join(' / ')}。真实寄件请到「委托」。</div>
      <div className="jw-line">{[0,1,2,3].map(t=>{
        const n=JEWEL_EXAMS.filter((e,i)=>e.tier===t&&s.exams.includes(i)).length+
          JEWEL_CASES.filter((j,i)=>j.tier===t&&c?.first?.[i]).length
        return <button key={t} className={t===tier?'jw-primary':''} aria-pressed={t===tier}
          onClick={()=>{setTier(t);setReview(false)}}>{SUBPROF_TIERS[t]} {n}/{[3,4,6,7][t]}</button>
      })}</div>
      {job&&JEWEL_CASES[job.index].tier!==tier&&<button onClick={()=>setTier(JEWEL_CASES[job.index].tier)}>返回在手首验 · {JEWEL_CASES[job.index].name}</button>}
      {prior&&<label><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/> 旧艺复核 · 本档实作只补资历，放弃这道题的 20 熟练</label>}
    </div>
    <div className="jw-title">{SUBPROF_TIERS[tier]} · 封签实作</div>
    <div className="jw-grid">
      {JEWEL_EXAMS.map((q,i)=>{
        if(q.tier!==tier)return null
        const block=jewelExamBlock(s,i)
        return <div key={i} className="jw-card">
          <div className="jw-title">{i+1} · {q.name}</div>
          {s.exams.includes(i)?<div className="jw-ok">{c?.waived?.includes(i)?'已复核':'已通过'} · {q.pass}</div>:
            block?<span className="jw-muted">{block}</span>:
            c?.lab===i?<Question q={q} answer={answer=>act({type:'exam',index:i,answer,review:prior&&review})}/>:
            <button className="jw-primary" onClick={()=>act({type:'practice',index:i})}>{c?.lab!=null?'换领试样':'领取试样'}</button>}
        </div>
      })}
    </div>
    <div className="jw-title">封签首验 · 每单任选一脉交件</div>
    {open!==-1&&!job&&<div className="jw-card">{need?<span className="jw-warn">{need}</span>:
      <div className="jw-line">{JEWEL_PATHS.map(b=>{
        const id=b+(tier+1)
        return <button key={id} disabled={s.learned[id]>=40} onClick={()=>selectPlan(id)}>{s.learned[id]>=40?'已验收':'去研习'} · {jewelBase(id)?.name}</button>
      })}</div>}</div>}
    <div className="jw-grid">{JEWEL_CASES.map((j,i)=>{
      if(j.tier!==tier)return null
      const done=c?.first?.[i]
      const branch=job?.index===i?job.branch:undefined
      const block=jewelCaseBlock(s,i)
      return <div className="jw-card" key={i}>
        <div className="jw-title">{j.name}</div>
        {done?<div className="jw-ok">已交付 · {JEWEL_PATH_NAME[done]} · {j.approaches[done]}</div>:<>
          <p>{j.brief}</p>
          {branch?<><div className="jw-line">{jewelOffer(i,branch).options.map((v,answer)=>
            <button key={answer} onClick={()=>act({type:'deliver',index:i,branch,answer})}>{v}</button>)}</div>
            <button onClick={()=>act({type:'returnCase'})}>退回试件 · 改选交法</button></>:
            block?<span className="jw-muted">{block}</span>:
            <div className="jw-line">{JEWEL_PATHS.map(b=><button key={b} disabled={!!jewelCaseBlock(s,i,b)}
              onClick={()=>act({type:'take',index:i,branch:b})}>{JEWEL_PATH_NAME[b]}接件</button>)}</div>}
        </>}
      </div>
    })}</div>
    {tier===3&&<details className="jw-card"><summary>加试 · 替碎演示 {c?.protection?'已通过':''}</summary>
      <p>哪种情况要让替碎石替装备承受损失？演示不修改真实强化结果。</p>
      {c?.protection?<span className="jw-ok">{JEWEL_FAILURES[3]}</span>:<><div className="jw-line">
        {JEWEL_FAILURES.map((f,i)=><label key={i}><input type="checkbox" checked={failure.includes(i)}
          onChange={e=>setFailure(e.target.checked?[...failure,i]:failure.filter(x=>x!==i))}/> {f}</label>)}</div>
        <button disabled={jewelTier()<3} onClick={()=>act({type:'protect',answers:failure})}>提交演示</button></>}
    </details>}
    {spent<400&&<details className="jw-card"><summary>额外进修 · 每次 +20 熟练</summary>
      <p>只提升职业熟练，仍需完成实作与终考。可在上方免费修满全部课程。</p>
      <div className="jw-line">
        <button disabled={currency.技能点<1} onClick={()=>act({type:'train',pay:'points',fee:quote})}>花 1 技能点</button>
        <button disabled={currency.乐园币<quote} onClick={()=>act({type:'train',pay:'coin',fee:quote})}>花 {quote} 乐园币</button>
      </div>
    </details>}
  </>
}

function Teachers({s,act}:Desk){
  return <>
    <p>取正反样，按记录解题，再回访工会评议。每脉完成任一评议就能用于终考。工会保存的课件不代表本人到场收徒。</p>
    <div className="jw-grid">{JEWEL_TEACHERS.map((t,i)=>{
      const stage=s.mentors[t.name]??0
      const block=teacherBlock(s,i)
      return <div className="jw-card" key={t.name}>
        <div className="jw-title">{t.name} · {t.lesson}</div>
        <div className="jw-muted">{JEWEL_PATH_NAME[t.branch]} · {t.source} · {stage}/3</div>
        <p>{t.perk}</p>
        {stage===3?<div className="jw-ok">{block} · {t.pass}</div>:block?<span className="jw-warn">{block}</span>:
          stage===1?<Question q={t} answer={answer=>act({type:'mentor',index:i,answer})}/>:
          <button onClick={()=>act({type:'mentor',index:i})}>{stage===0?'领取课件':'带样卷回访评议'}</button>}
      </div>
    })}</div>
  </>
}

function Orders({s,act}:Desk){
  useItems(v=>v.items)
  useNpc(v=>v.npcs)
  useMisc(v=>v.turnCount)
  const funds=useItems(v=>v.currency.乐园币)
  const [review,setReview]=useState<{revision:number;key:string}>()
  const f=s.career?.lamp
  const step=f?.step
  const tier=step==='点灯'?1:step==='暗航'?2:step==='核证'?3:step==='盲刻'?4:0
  const opts=lampChoices(s)
  const pending=review&&s.revision===review.revision?opts.find(x=>x.key===review.key):undefined
  return <div className="jw-card">
    <div className="jw-title">灯匠的旧甲 · 雾港「年轮」{step?' · '+step:''}</div>
    <p>{step?LAMP_STEPS[step]:'雾港的远灯熄了。灯匠想借胸甲上的一颗石头给远灯做灯芯，但他今晚也要下水。寄件属于原主，分五档完成。'}</p>
    <div className="jw-muted">这份委托会用掉真实工费、托架或材料。工会封签首验在「课程」。</div>
    {f&&<p>{lampReport(f)}</p>}
    {f?.after&&!s.pause&&<div className="jw-muted">雾港回访 · 穿戴尚未定型的回声母晶可继续接单。先交蓝色生命原石补芯，再交晶脂换脂，最后校灯。每类只记一次，满三类即止，无额外酬金。</div>}
    {f?.loan&&<div className="jw-warn">借出 {f.loan.name} · 来自 {f.loanFrom}。取回会进背包，快拆托已消耗。暗航前取回须重新点灯。</div>}
    {s.pause?<p>研习已暂停，可以取回借出的灯芯。</p>:
      !s.exams.includes(0)?<p className="jw-warn">先完成「课程」第一项实作 · 识别裂纹</p>:
      jewelTier()<tier?<p className="jw-warn">达到{SUBPROF_TIERS[tier]}后继续。可先回课程修习。</p>:
      step==='暗航'&&<p className="jw-muted">装备守夜折光面，核对航图、灯号后可以隐灯。没有合适的宝石也可查图探路。</p>}
    {pending?<div className="jw-card">
      <p className="jw-warn">{pending.label}</p>
      <div className="jw-line">
        <button onClick={()=>setReview(undefined)}>返回核对</button>
        <button className="jw-primary" disabled={(pending.price??0)>funds} onClick={()=>{setReview(undefined);act({type:'lamp',key:pending.key})}}>确认这次交接</button>
      </div>
    </div>:<div className="jw-line">{opts.map(x=>
      <button key={x.key} disabled={(x.price??0)>funds} className={x.kind==='takeBack'?'jw-primary':''}
        onClick={()=>x.confirm?setReview({revision:s.revision,key:x.key}):act({type:'lamp',key:x.key})}>
        {x.label}{(x.price??0)>funds?' · 余额不足':''}
      </button>)}</div>}
  </div>
}

function Projects({s,act,usePlan:selectPlan}:Desk){
  const c=s.career
  const project=c?.project
  return <>
    <p>用工会封签件完成正样、反例、盲验，署名后取得对应宗师图。工会公版可代工，隐名不公开作者，私传限学徒本人。授权一经登记即归档。</p>
    <div className="jw-grid">{JEWEL_PATHS.map(b=>{
      const p=JEWEL_PROJECTS[b],block=jewelProjectBlock(s,b)
      const step=project?.branch===b?project.step:undefined
      const teacher=eligibleTeaching(s,b)
      const pupil=c?.pupils?.[b]
      return <div key={b} className="jw-card">
        <div className="jw-title">{JEWEL_PATH_NAME[b]} · {p.name}</div>
        <div className="jw-muted">底图《{p.base}》 · 学徒 {p.pupil}</div>
        {s.masters.includes(b)?<>
          <p className="jw-ok">作品已认定 · {c?.grants?.[b]}</p>
          {pupil?<span>{pupil.name}已独立复作一次。简图不可转传。</span>:
            teacher.length?teacher.map(plan=><button key={plan.id} onClick={()=>act({type:'teach',branch:b,plan:plan.id})}>授权{p.pupil}复作《{plan.name}》一次</button>):
            <><p>验收并实际制作本脉宗师主图后可传艺一次。工会试样和改图不计。</p>
              <button onClick={()=>selectPlan(b+'5')}>查看宗师图</button></>}
        </>:block?<p className="jw-warn">{block}</p>:step===undefined?
          <button className="jw-primary" onClick={()=>act({type:'project',branch:b})}>领取终考件</button>:
          step<p.tests.length?<><p>第 {step+1} 道 · {['正样','反例','盲验'][step]}</p>
            <Question q={p.tests[step]} answer={answer=>act({type:'project',branch:b,answer})}/></>:
          <><p>三项封签考验完成，选择署名方式。</p><div className="jw-line">{JEWEL_GRANTS.map(grant=>
            <button key={grant} onClick={()=>act({type:'project',branch:b,grant})}>{grant}</button>)}</div></>}
      </div>
    })}</div>
    <div className="jw-card">
      <div className="jw-title">宝石街联合评展 · {s.masters.length}/3</div>
      {c?.exhibit?<div className="jw-ok">已登公簿，保留原授权</div>:s.masters.length<3?<span className="jw-muted">三脉代表作均认定后可参展。</span>:
      <><p>三件作品共用一套展石，该如何布展？</p><div className="jw-line">
        {['抹去原署名，另领一套','沿用授权，轮展实物'].map((label,answer)=>
          <button key={label} onClick={()=>act({type:'display',answer})}>{label}</button>)}</div></>}
    </div>
  </>
}

export function JewelCareerDesk(props:JewelProps){
  const {s,run,tab}=props
  const desk={...props,act:(action:JewelCareerAction)=>run(()=>jewelCareerAct(s.revision,action))}
  if(tab==='委托')return <Orders {...desk}/>
  if(tab==='师承')return <Teachers {...desk}/>
  if(tab==='传世')return <Projects {...desk}/>
  if(tab==='课程')return <Courses {...desk}/>
  return null
}
