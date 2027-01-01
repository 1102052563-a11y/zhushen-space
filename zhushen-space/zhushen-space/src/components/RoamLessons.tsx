import { useState } from 'react'
import type { RoamState } from '../systems/roam'
import { actRoamLesson, roamLessonCards, type LessonTab } from '../systems/roamLessons'
import { roamLessonEnv } from '../systems/roamLessonsEnv'
import { roamRun } from '../systems/roamRuntime'

type Confirm={id:string,revision:number,tab:LessonTab,world:string}
export function RoamLessons({s,notify,tab}:{s:RoamState;notify:(t:string)=>void;tab:LessonTab}){
  const [pending,setPending]=useState<Confirm>()
  const env=roamLessonEnv(s)
  const cards=roamLessonCards(s,env,tab)
  const last=s.lessons?.feedback
  const run=(id:string)=>{
    setPending(undefined)
    try{
      const message=roamRun(s.revision,next=>actRoamLesson(next,roamLessonEnv(next),tab,id,env.world))
      notify(message)
    }catch(err){notify(err instanceof Error?err.message:'课程暂不可用。')}
  }
  return <div className="rh-stack">
    {tab==='师承'&&<div className="rh-note">柳绳 · 井灯班教场　{env.tier>=3?'先试两种，再选主道。':''}可反复练习，错判只留下批注。</div>}
    {last?.tab===tab&&<div role="status" className="rh-card">{last.message}</div>}
    {cards.map(card=>{
      const ready=pending?.revision===s.revision&&pending.tab===tab&&pending.world===env.world?
        card.actions.find(a=>a.id===pending.id):undefined
      const body=<div className="rh-stack">
        <div>{card.body}</div>
        {card.hint&&<div className="rh-note">{card.hint}</div>}
        {ready?<div className="rh-stack">
          <div className="rh-warn">{ready.confirm}</div>
          <div className="rh-row">
            <button type="button" className="rh-main" onClick={()=>run(ready.id)}>确认</button>
            <button type="button" onClick={()=>setPending(undefined)}>取消</button>
          </div>
        </div>:card.actions.length>0&&<div className={card.actions.length>1?'rh-grid':'rh-row'}>
          {card.actions.map(a=><button key={a.id} type="button"
            style={{whiteSpace:'normal',height:'auto',minHeight:38,lineHeight:1.55,textAlign:'left'}}
            className={a.id.startsWith('pay.')||a.id.endsWith('.proof')?'rh-main':undefined}
            onClick={()=>a.confirm?setPending({id:a.id,revision:s.revision,tab,world:env.world}):run(a.id)}>{a.label}</button>)}
        </div>}
      </div>
      return card.done?<details key={card.title} className="rh-card">
        <summary style={{cursor:'pointer'}}>已修 · {card.title}</summary>{body}
      </details>:<section key={card.title} className="rh-card rh-stack">
        <strong>{card.title}</strong>{body}
      </section>
    })}
  </div>
}
