import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSkillTree, type CharTreeProgress } from '../store/skillTreeStore'
import { usePlayer } from '../store/playerStore'
import { useCombat } from '../store/combatStore'
import { useMp } from '../store/multiplayerStore'
import { hasRoam, newRoam, roamTrials, roamNode, type RoamState } from '../systems/roam'
import { ROAM_STAGES, ROAM_NODES, ROAM_ROUTES, roamRoute } from '../systems/roamCatalog'
import { roamHidden, roamRouteLock, roamTier, roamWeapon, setRoamRoute } from '../systems/roamRuntime'
import { RoamLessons } from './RoamLessons'
import { RoamJourneyPane } from './RoamJourneyPane'
import './RoamPanel.css'

const tabs=['行装','师承','手记','矿井','深潜','调衡','交阵','足迹'] as const
type Tab=typeof tabs[number]
type Props={preview:boolean;select:(id:string)=>void;available:number}
const drills=[
  {text:'肩甲第二次作响，斧柄越过你，刃尖对着门轴。仓门后有人。',actual:'斧刃擦过你的肩头，砍进门轴。',answer:'守门'},
  {text:'雨点砸在屋瓦上。你隔着木墙，只听见一声轻响，连斧影也看不见。',actual:'雨声盖住了脚步，守仓人停在原地。',answer:'收线'},
  {text:'他把斧头从门轴上拔出，转身盯着你。肩甲响了两声，斧刃已平到你腰侧。',actual:'他拧腰横扫，直取你一人。',answer:'护身'}
] as const
function Intro({available,account,notify}:{available:number;account?:CharTreeProgress;notify:(text:string)=>void}){
  const old=useSkillTree(s=>s.trees[account?.activeTreeId??''])
  const resume=account?.roam?.enrolled
  return <section className="rh-card rh-intro">
    <small>{resume?'已留档 · 当前休眠':'入门 · 踏线'}</small>
    <h3>{resume?'恢复漫游猎人':'免费点亮踏线'}</h3>
    <p>{resume?'恢复你留在手记中的技能、主道与委托。':'点亮后将主修漫游猎人，直接习得踏线。'}</p>
    <p>{old?'「'+(old.title||old.profession)+'」将休眠，原树的投入和未结委托保留。':''}正式职业、装备和背包保持原样。可用潜能 {available} 点。</p>
    <button className="rh-main" onClick={()=>{
      try{
        if(!useSkillTree.getState().enrollRoam(account))return notify('角色或主修已变化，请重新打开手记。')
        notify(resume?'已恢复上一次修习记录。':'已点亮踏线。回星图学习错肩，或从轻步走向听脚。')
      }catch(e){notify((e as Error).message)}
    }}>{resume?'恢复主修':'主修并点亮踏线 · 0 潜能'}</button>
  </section>
}

function Drill(){
  const [page,setPage]=useState(0)
  const [pick,choose]=useState<'守门'|'收线'|'护身'>()
  const passed=drills[page].answer===pick
  return <details>
    <summary>可选演练 · 漏下的脚印</summary>
    <div className="rh-row">{drills.map((_,i)=><button key={i} aria-pressed={i===page} onClick={()=>{setPage(i);choose(undefined)}}>回放 {i+1}</button>)}</div>
    <p>{drills[page].text}</p>
    <div className="rh-row">{(['守门','护身','收线'] as const).map((opt,i)=><button key={opt} aria-pressed={pick===opt}
      onClick={()=>choose(opt)}>{['护住仓门','防他砍我','依据不足，收线'][i]}</button>)}</div>
    {pick&&<p className={passed?'rh-note':'rh-warn'}>{drills[page].actual}　{passed?'判断成立。':'预判落空。可重新判断，或换一段回放。'}</p>}
    <small>演练不改存档，不发奖励，也不影响入门。</small>
  </details>
}

function Routes({s,notify,hidden,preview=false}:{s:RoamState;notify:(m:string)=>void;hidden:boolean;preview?:boolean}){
  const locked=roamRouteLock(s)
  return <section className="rh-stack">
    <div className="rh-row"><h3>四道试修</h3><small>{preview?'五阶择一主修':'已试 '+roamTrials(s)+' / 4　'+(locked||'主道之外只保留笔记与投入')}</small></div>
    <div className="rh-grid">{ROAM_ROUTES.map(r=>{
      const chosen=s.route===r.id, tried=s.done.includes('trial.'+r.id)
      const label=hidden&&r.id==='dive'?'潜行者':r.name
      return <article className="rh-card" data-chosen={chosen} key={r.id} style={{borderTopColor:r.color}}>
        <div className="rh-row"><b style={{color:r.color}}>{label}</b><small>{hidden?'':r.form+'　'}{chosen?'当前主道':tried?'已试修':''}</small></div>
        <p>{r.desc}</p><small>{r.weakness}</small>
        {!preview&&!chosen&&<div className="rh-row"><button disabled={!!locked||!!s.route&&!tried} onClick={()=>{
          if(!window.confirm('确定主修「'+label+'」？旧路暂停，投入保留。已交过的同阶共通学费不重复收取。'))return
          try{notify(setRoamRoute(s.revision,r.id))}catch(e){notify((e as Error).message)}
        }}>{s.route&&!tried?'先完成此路试修':s.route?'转修'+label:'选定'+label}</button></div>}
      </article>
    })}</div>
  </section>
}
function nextLesson(s:RoamState) {
  if(s.busy)return s.busy
  if(!hasRoam(s,'B3')&&!hasRoam(s,'B4'))return '回星图学习错肩或轻步。二阶学会护送线或拓痕后，到师承页拜访井灯班。'
  if(!s.done.includes('second'))return '去师承页调查《轻了的车》，决定交拓痕还是找证人。'
  if(!hasRoam(s,'C3'))return '回星图学习两处落脚，开启四道试修。'
  if(roamTrials(s)<2)return '去师承页试修两条不同路线，已体验 '+roamTrials(s)+' / 2。'
  if(!s.route)return roamRouteLock(s)||'去师承页选择主道，再学合形并完成《两口井》。'
  if(!hasRoam(s,'E3'))return '回星图点亮借两潮与因果武器·合形。'
  if(!s.done.includes(s.route+'.entry'))return '去师承页辨认两口井的来源，再完成本路入门课。'
  if(!hasRoam(s,s.route+'.E')||!hasRoam(s,'F3'))return '点亮本路第一式、识饵和返绳。'
  if(!s.done.includes(s.route+'.mid'))return '去师承页面对剪绳人，再交本路反制记录。'
  if(!hasRoam(s,s.route+'.F')||!hasRoam(s,'G1'))return '回星图学习本路反制技与验源。'
  if(!s.done.includes(s.route+'.final'))return '去矿井完成《第十三道脚印》的普通终考。'
  if(s.stage<7)return '在星图点满定标，学习本路终极。'
  return s.stage<14?'下一页手记 · '+ROAM_STAGES[s.stage].tier+'　'+ROAM_STAGES[s.stage].common:'手记已全。可以在本世界完成归途交接。'
}
function Kit({s,select,hidden,preview,notify}:{s:RoamState;select:Props['select'];hidden:boolean;preview:boolean;notify:(m:string)=>void}){
  const limit=hidden?4:14
  const [stage,setStage]=useState(Math.min(limit,Math.max(1,s.stage)))
  const n=Math.min(limit,stage),row=ROAM_STAGES[n-1],route=roamRoute(s.route)
  const hasWeapon=hasRoam(s,'E3')
  return <div className="rh-stack">
    {!preview&&<article className="rh-card rh-intro">
      <small>{hasWeapon?'因果武器':'随身行装'}　/　{hasRoam(s,'C3')?'双锚':'一枚锚'}</small>
      <h3>{roamWeapon(s)}</h3>
      <p>{hasWeapon?'同场双源、同一敌人的确证和 6% 法力可换一次合形。离手即散，不能与终极倍率相乘。':'踏线先看对手下一次动作。赌中直击，减伤并取得确证。换人、收手或线过期都可能让预判落空。'}</p>
      <p className={s.busy?"rh-warn":"rh-note"}>{nextLesson(s)}</p>
    </article>}
    <div className="rh-row"><h3>修习路线</h3><small>一至七阶走星图，八阶起读手记</small></div>
    <div className="rh-stages">{ROAM_STAGES.slice(0,limit).map((v,i)=><button key={v.tier} aria-pressed={i+1===n} data-lit={s.stage>i} onClick={()=>setStage(i+1)}>{v.tier}</button>)}</div>
    <article className="rh-card">
      <small>{row.tier}　/　{row.level}{n>=8?'　/　灵魂晶魄 × '+row.fee:''}</small>
      <h3>{row.title}</h3><p>{row.quest}</p>
      {n===1&&<Drill/>}
      {n<8?<div className="rh-row">{ROAM_NODES.filter(v=>v[1]===n&&(v[7]==='trunk'||!route||v[7]===route.id)).map(v=>
        <button key={v[0]} onClick={()=>select(roamNode(v[0]))}>{hasRoam(s,v[0])?'已学 · ':''}{v[2]} ↗</button>)}</div>:
        <p>{row.common}　{route?row.ways[ROAM_ROUTES.indexOf(route)]:''}</p>}
      {n>=5&&<small>{n===7?'因果武器随主道显出矢、梭、钩、衡环。每战限一次终极，花费 10% 最大法力。':row.note}</small>}
    </article>
    {preview&&<Routes s={s} hidden={hidden} preview notify={notify}/>}
  </div>
}

function RoamDesk({preview,select,available,back}:Props&{back:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null),body=useRef<HTMLDivElement>(null)
  const account=useSkillTree(st=>st.progress.B1)
  const s=account?.roam??newRoam()
  usePlayer(p=>p.profile)
  const combat=useCombat(p=>p.battle.active),multi=useMp(p=>p.status)
  const blocked=combat?'战斗结束后可继续修习。':['connecting','connected'].includes(multi)?'联机中暂停个人修习。':''
  const [tab,show]=useState<Tab>('行装'),[message,notify]=useState('')
  const hidden=roamHidden()
  useEffect(()=>{const el=dialog.current;el?.showModal();return ()=>el?.close()},[])
  useEffect(()=>{body.current?.scrollTo(0,0)},[tab,preview])
  const allowJourney=!hidden||!!s.journey?.active
  const active=preview||(!allowJourney&&['深潜','调衡','交阵'].includes(tab))?'行装':tab
  return <dialog ref={dialog} aria-label="漫游猎人" className="roam-desk" onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();back()}}>
    <header>
      <svg aria-hidden="true" viewBox="0 0 52 52" width="46" height="46" fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="26" cy="26" r="19" strokeDasharray="27 3"/><path d="M26 1v11m0 28v11M1 26h11m28 0h11M39 10 30 30 13 42l9-21z"/><path d="m39 10-9 20-8-9z" fill="currentColor"/><circle cx="26" cy="26" r="3"/>
      </svg>
      <div><small>{ROAM_STAGES[roamTier()-1]?.tier}　/　{preview?'尚未启用':roamRoute(s.route)?.name||'共通主干'}</small><h2>漫游猎人</h2></div>
      <button onClick={back}>回到星图</button>
    </header>
    {!preview&&<nav>{tabs.filter(t=>allowJourney||!['深潜','调衡','交阵'].includes(t)).map(t=><button key={t} onClick={()=>{show(t);notify('')}} aria-pressed={t===active}>{t}</button>)}</nav>}
    <main ref={body}>
      {blocked&&<p className="rh-warn">{blocked}</p>}
      <fieldset disabled={!!blocked} className="rh-stack">
        {preview&&<Intro available={available} account={account} notify={notify}/>}
        {active==='行装'&&<Kit s={s} select={id=>{select(id);back()}} hidden={hidden} preview={preview} notify={notify}/>}
        {active==='师承'&&<Routes s={s} notify={notify} hidden={hidden}/>}
        {(active==='师承'||active==='手记'||active==='矿井')&&<RoamLessons s={s} notify={notify} tab={active}/>}
        {allowJourney&&(active==='深潜'||active==='调衡'||active==='交阵')&&<RoamJourneyPane s={s} notify={notify} tab={active}/>}
        {active==='足迹'&&<><h3>最近实战</h3>{!s.reports.length&&<small>实战结算后在这里复盘，演练不留痕。</small>}
          {s.reports.map((r,i)=><article className="rh-card" key={i}>{r}</article>)}<h3>修习与委托</h3>
          {s.log.filter(v=>!s.reports.includes(v)).map((r,i)=><p key={i}>{r}</p>)}</>}
      </fieldset>
    </main>
    {message&&<footer role="status"><span>{message}</span><button aria-label="收起提示" onClick={()=>notify('')}>×</button></footer>}
  </dialog>
}
export function RoamPanel(props:Props) {
  const [open,setOpen]=useState(false)
  const s=useSkillTree(st=>st.progress.B1?.roam)
  return <div className="path-current rh-entry">
    <span>{props.preview?(s?.enrolled?'已休眠 · 修习记录保留':'未启用 · 免费点亮踏线'):roamRoute(s?.route)?.name||'漫游猎人 · 共通主干'}</span>
    <button type="button" onClick={()=>setOpen(true)}>{props.preview?'漫游猎人 · 入门与主修':'漫游手记'}</button>
    {open&&createPortal(<RoamDesk {...props} back={()=>setOpen(false)}/>,document.body)}
  </div>
}
