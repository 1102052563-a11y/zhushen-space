import { useState } from 'react'
import { useItems } from '../store/itemStore'
import { useMisc } from '../store/miscStore'
import { useNpc } from '../store/npcStore'
import { useCombat } from '../store/combatStore'
import { useSubProfTree, subProfMastery } from '../store/subProfTreeStore'
import { useCharacters, SUBPROF_TIERS } from '../store/characterStore'
import { enchantActive, enchantDraft } from '../systems/enchant'
import type { EnchantBranch } from '../systems/enchantTypes'
import { COURSES, ENCHANT_EXAMS, ENCHANT_MENTORS, ENCHANT_PROJECTS, GRANT_MODES } from '../systems/enchantCareerLessons'
import { enchantCareerAct, examInfo, mentorBlock, projectInfo, teachingOptions, type CareerAction } from '../systems/enchantCareer'
import { ferrymanAvailable, ferryChoices } from '../systems/enchantCareerFerry'
import { masteryCoinCost } from '../systems/skillUpgrade'
import { draftGrowth } from '../systems/growthLinks'

type Props={tab:'课程'|'师承'|'委托'|'传世';close:()=>void}
const branches:EnchantBranch[]=['q','n','f']
const ferrySteps={
  接件:'祁岑送来旧钩刀，缆绳的断口挂着霜。可追问冻伤原因、给寄件加盖封签，也能拒绝冒险。',
  守闸:'钢索缠住水闸。穿戴有预留格的留霜箔、断缆线或受托印记后可现场解决。另有浅岸航图与绞盘。',
  绞盘:'多守一轮。回正文完成一次行动再来，或请港务队代班。',
  验印:'另一位客人要二十份「原作」，要求刮去外圈印。照实说明，保留原匠权益。',
  复刻:'第二座渡口的学徒用错替料，样卷洇开了。选择这批图稿的去向。',
  结单:'工会已归档，本次寄件与报酬不再重复结算。',
}

function FrostTrial({submit}:{submit:(answer:number)=>void}){
  const [held,hold]=useState(1)
  const [hits,hit]=useState(0)
  const [gate,arrive]=useState(false)
  const remaining=2-held-hits
  return <>
    <div className="et-line">{[0,1,2].map(n=><button key={n} aria-pressed={held===n}
      onClick={()=>{hold(n);hit(0);arrive(false)}}>预留 {n} 格</button>)}</div>
    <p>台架 · 刀口 {remaining} 格 ／ 闸扣 {held} 格，试刀花费 {hits*4} 模拟 EP。</p>
    {!gate?<div className="et-line">
      <button disabled={remaining===0} onClick={()=>hit(hits+1)}>试刀一次</button>
      <button onClick={()=>arrive(true)}>前往水闸</button>
    </div>:<>
      <p>{!held?'最后一格没有上锁。自动护卫会将它用尽，改用绞盘。':!hits?'闸门有霜，船工还需要至少一次试刀。':'船工试刀后，自动护卫无法动用闸扣。封格凝住水线。'}</p>
      <div className="et-line">
        <button onClick={()=>{hit(0);arrive(false)}}>再试一次</button>
        <button disabled={held!==1||hits!==1} onClick={()=>submit(1)}>交付铜套与封格</button>
      </div>
    </>}
  </>
}

export function EnchantCareer({tab,close}:Props){
  useSubProfTree(s=>s.progress.B1)
  useCharacters(s=>s.characters.B1?.subProfessions)
  const money=useItems(s=>s.currency)
  useItems(s=>s.items)
  useMisc(s=>s.turnCount)
  useMisc(s=>s.weather)
  useNpc(s=>s.npcs)
  useMisc(s=>s.worldTime)
  const combat=useCombat(s=>s.battle.active)
  const [result,setResult]=useState<{at:string;note:string;failed?:boolean}>()
  const [review,setReview]=useState(false)
  if(!enchantActive())return null
  const s=enchantDraft(),c=s.career,f=c?.ferry
  const mastery=subProfMastery('附魔'),fee=masteryCoinCost(mastery.spent,1)
  const act=(action:CareerAction)=>{
    try{
      const note=enchantCareerAct(s.revision,action)
      setResult({at:tab,note})
    }catch(e){setResult({at:tab,note:e instanceof Error?e.message:'请核对操作',failed:true})}
  }
  const draft=(text:string)=>{close();draftGrowth(text)}
  const teach=tab==='传世'?teachingOptions(s):[]
  if(combat||s.pause)return <p className="et-warn">{combat?'战斗中暂停研习':'请先在副职业页恢复研习'}</p>
  return <>
    {result?.at===tab&&<div role="status" className={'et-alert'+(result.failed?' et-warn':'')} style={{position:'sticky',top:0,zIndex:1}}>
      <span>{result.note}</span><button onClick={()=>setResult(undefined)}>收起</button>
    </div>}
    {tab==='课程'&&<>
      <section className="et-card">
        <div className="et-line"><h4>{mastery.tier} · {COURSES[mastery.idx]}</h4><span>实作 {s.exams.length}/10</span></div>
        <p>职业熟练 {mastery.spent}{mastery.nextMin?' / '+mastery.nextMin:' · 已到宗师'}　每项首次实作或每段进修 +20。台架用工会封签件，不消耗私人材料。</p>
        {mastery.idx<4&&<div className="et-line">
          <button disabled={money.乐园币<fee} onClick={()=>act({type:'train',pay:'coin',fee})}>进修 · {fee.toLocaleString()} 乐园币</button>
          <button disabled={money.技能点<1} onClick={()=>act({type:'train',pay:'points',fee})}>进修 · 1 技能点</button>
        </div>}
        {ENCHANT_EXAMS.some((e,i)=>mastery.idx>e.tier&&!s.exams.includes(i))&&
          <label><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/> 旧艺复核 · 跨过的低档实作只补资历，不领取熟练</label>}
      </section>
      <div className="et-grid">{ENCHANT_EXAMS.map((e,i)=>{
        const info=examInfo(s,i),done=s.exams.includes(i),waive=review&&info.review
        return <article key={e.name} className="et-card">
          <small>{SUBPROF_TIERS[e.tier]} · 实作 {i+1}{done?(c?.waivers?.includes(i)?' · 已复核':' · 已通过'):''}</small>
          <h4>{e.name}</h4>
          {done?<p>{e.pass}</p>:info.block?<small>{info.block}</small>:info.ready?<><p>{e.sample}</p>
            <small>{info.real?'已有实测回执，核对台架计算':'封签样件'} · {waive?'本次只补资历':'通过 +20 熟练'}</small>
            {i===0?<FrostTrial submit={answer=>act({type:'exam',index:i,answer,review:waive})}/>:
              <div className="et-line">{e.options.map((o,a)=><button key={o} onClick={()=>act({type:'exam',index:i,answer:a,review:waive})}>{o}</button>)}</div>}
          </>:<button onClick={()=>act({type:'practice',index:i})}>{c?.lab!=null?'切换至此台架':'领取工会试样'}</button>}
        </article>
      })}</div>
    </>}
    {tab==='师承'&&<>
      <p>旁听、交作、回访。工会可用授权样卷代课，只记评议，不预设见过本人或取得亲传。</p>
      {ENCHANT_MENTORS.map((m,i)=>{
        const stage=s.mentors[m.name]??0,block=mentorBlock(s,i)
        return <article className="et-card" key={m.name}>
          <div className="et-line"><h4>{m.name} · {m.lesson}</h4><small>{m.title}　{stage}/3</small></div>
          <p>{stage===1?m.sample:m.perk}</p>
          <div className="et-line">
            {block?<small>{block}</small>:stage===1?
              m.options.map((o,a)=><button key={o} onClick={()=>act({type:'mentor',index:i,answer:a})}>{o}</button>):
              <button className="et-primary" onClick={()=>act({type:'mentor',index:i})}>{stage===2?'带正反样回访':'旁听与领样'}</button>}
            <button onClick={()=>draft('我想打听「'+m.name+'」与附魔技艺「'+m.lesson+'」的线索。先确认本世界是否能找到合适的资料或引荐人，不预设亲传。')}>打听线索 · 写入草稿</button>
          </div>
        </article>
      })}
    </>}
    {tab==='委托'&&<section className="et-card">
      <h4>末班渡船 · {f?.step??'渡口来信'}</h4>
      <p>{f?ferrySteps[f.step]:'“刀上的寒气，两刀就没了。轮到割闸上的水线，手里一点霜都没有。”祁岑想请你给最后一格上个保险。'}</p>
      {f?.asked&&<p>题赠 · 留给身后的孩子</p>}
      {f?.seal&&<p>寄件 · {f.seal}</p>}
      {f?.step==='守闸'&&<p>当前天气 · {useMisc.getState().weather||'未报告'}　{f.surveyed?'已核航线，雾段可用返航灯。':''}实物选项按所示数量立即消耗，持有人与物品编号需匹配。</p>}
      {f?.step==='守闸'&&!ferrymanAvailable()&&<p>祁岑当前无法在闸边行动，受托封格不能启用，可改走绞盘或自行处理。</p>}
      {f?.departure&&<p>出航 · {f.departure} · 净收入 {f.pay} 币</p>}
      {f?.audit&&<p>验印 · {f.audit}</p>}
      {f?.final&&<p>异地复刻 · {f.final}</p>}
      <div className="et-line">{ferryChoices(s).map(x=>
        <button key={x.id} className={x.tool?'et-primary':''} onClick={()=>act({type:'ferry',key:x.id})}>{x.label}</button>)}</div>
      {f&&<button onClick={()=>draft(f.step==='绞盘'?'末班渡船正在手摇绞盘。我想守在闸边，掩护旅客再撑一轮。':
        '我想跟进末班渡船的「'+f.step+'」。依据已发生的交接与使用记录，看看祁岑还有什么想说的，不重复结算。')}>继续剧情 · 写入草稿</button>}
    </section>}
    {tab==='传世'&&<>
      <p>任选一脉出师，其余两脉可补修。用本脉已验收的大师图起步，工会回收试件，不复制装备。每项复验耗一个研究时段，专长可抵扣。余 {s.slots}/2。</p>
      {branches.map(b=>{
        const p=ENCHANT_PROJECTS[b],{block,step,cost}=projectInfo(s,b),test=p.tests[step],grant=c?.grants?.[b]
        return <section className="et-card" key={b}>
          <div className="et-line"><h4>《{p.title}》</h4><small>{p.branch} · {p.needs}</small></div>
          {grant?<><p>归宿 · {grant}，已开放该脉宗师教案。</p>
            {grant==='授徒'&&<button onClick={()=>draft('我想回访曾获授权学习《'+p.title+'》的学徒，看看他复刻时遇到了什么问题。')}>回访学徒 · 写入草稿</button>}</>:
          block?<small>{block}</small>:step<0?<button onClick={()=>act({type:'project',branch:b})}>立项 · 领取封签件</button>:
          test?<><p>{step+1}/3　{test.prompt}</p>
            <small>{cost?'本次需 1 时段':'师门批注免本次时段'}</small>
            <div className="et-line">{test.options.map((o,a)=>
              <button disabled={s.slots<cost} key={o} onClick={()=>act({type:'project',branch:b,answer:a})}>{o}</button>)}</div></>:
            <><p>选择一种归宿，签定后不能更换。私藏封存样本，授徒开放回访，授权工会获一份空白印芯。</p>
            <div className="et-line">{GRANT_MODES.map(g=>
              <button key={g} onClick={()=>act({type:'project',branch:b,grant:g})}>{g}</button>)}</div></>}
        </section>
      })}
      <article className="et-card"><h4>异地授图</h4>
        <p>穿戴海雾传本或码头简本。场景图需单图 100 与实际制作或出勤记录。码头简本限低灯。学徒自备材料并复刻一次，不能转传。</p>
        {c?.pupils?.length?<p>已复刻 · {c.pupils.join('、')}</p>:null}
        {teach.map(t=><div key={t.key}>
          <p>{t.mark.name} · 余 {t.mark.charges} 次</p>
          {!t.pupils.length?<small>暂无可用的受托人</small>:!t.sources.length?<small>没有合格场景图</small>:
          t.sources.map(p=><div className="et-line" key={p.id}>{t.pupils.map(w=>
            <button key={w} onClick={()=>act({type:'teach',source:p.id,key:t.key,pupil:w})}>授《{p.name}》给{w} · −1</button>)}</div>)}
        </div>)}
      </article>
    </>}
  </>
}
