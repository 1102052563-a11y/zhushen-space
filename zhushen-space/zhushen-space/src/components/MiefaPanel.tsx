import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSkillTree } from '../store/skillTreeStore'
import { useCharacters } from '../store/characterStore'
import { useItems } from '../store/itemStore'
import { usePlayer } from '../store/playerStore'
import { useMisc } from '../store/miscStore'
import { useCombat } from '../store/combatStore'
import { draftGrowth } from '../systems/growthLinks'
import { type MiefaAction } from '../systems/miefa'
import { CHAPTERS, PATHS } from '../systems/miefaCatalog'
import { miefaLegacyReview } from '../systems/miefaTree'
import { branchLabel, qingLabels } from '../systems/miefaProgress'
import { activeSoulCores, heritageSkillActive, soulSlots, tabletCapacity, techniqueLimit } from '../systems/miefaHeritage'
import { miefaDesk, runMiefaAction } from '../systems/miefaRuntime'
import './MiefaPanel.css'

const chapters='十四阶总览',records='传承记录'
const tabs=['入门与试炼','青钢影','武器与魔灵','四道择一','主道精研','唤醒之碑','先代师承',chapters,records]
const blank=['在星图学习吞噬之核后可追查传承殿。','完成传承初醒后，依阶位推进青钢影。','取得一把白色武器，在这里指定为本命兵器。','三阶试道，五阶选择主道。','在四道中选定主修，点亮该道入道主星。','七阶可追查碑拓，八阶开放三格，九阶登碑。','通过传承初醒后，可寻找第一位引路人。']
const spirit={none:'未收束',blade:'刃内',sealed:'封禁',half:'半吞',full:'完全内吞'}

export function MiefaPanel({close}:{close:()=>void}) {
  const [open,setOpen]=useState(false)
  const s=useSkillTree(t=>t.progress.B1?.miefa)
  const label=s?.trial?(s.evidence.includes(s.trial.id)?'试炼可交付':'试炼中'):s?.qing?'青钢影 Lv.'+s.qing+' · '+branchLabel(s):'资格与初醒'
  return <div className="path-current mf-entry">
    <span>灭法之影 · {label}</span>
    <button type="button" onClick={()=>setOpen(true)}>灭法传承 ›</button>
    {open&&createPortal(<Desk back={()=>setOpen(false)} close={close}/>,document.body)}
  </div>
}

function Desk({back,close}:{back:()=>void;close:()=>void}) {
  const el=useRef<HTMLDialogElement>(null),body=useRef<HTMLDivElement>(null)
  const account=useSkillTree(t=>t.progress.B1),trees=useSkillTree(t=>t.trees)
  const hero=useCharacters(t=>t.characters.B1),items=useItems(t=>t.items)
  usePlayer(t=>t.profile)
  useCombat(t=>t.battle.active)
  useMisc(t=>t.worldTime)
  useMisc(t=>t.worldName)
  useMisc(t=>t.paradiseTime)
  const {s,c,actions,blocked,ready}=miefaDesk()
  const trial=s.trial,task=actions.find(a=>a.id===trial?.id)
  const [tab,setTab]=useState(task?.group??(s.qing?tabs[1]:tabs[0]))
  const [notice,say]=useState('')
  const [only,setOnly]=useState(false)
  const [filter,search]=useState('')
  useEffect(()=>{
    const d=el.current!
    d.showModal()
    return ()=>d.close()
  },[])
  useEffect(()=>{body.current?.scrollTo(0,0)},[tab])
  const history=miefaLegacyReview(account,trees,hero)
  const weapon=items.find(i=>i.id===s.weapon)
  const list=actions.filter(a=>a.group===tab&&a.id!==trial?.id&&(!only||!a.lock)&&(!filter||[a.title,a.desc,a.trial].join(' ').includes(filter)))
    .sort((a,b)=>Number(!!a.lock)-Number(!!b.lock))
  const switchTo=(name:string)=>{setTab(name);say('');search('');setOnly(false)}
  const run=(a?:MiefaAction)=>{
    const cancel=!a
    const confirmation=cancel?'放弃本次试炼和未交付的进度？':(!a.trial||ready)?a.danger:''
    if(confirmation&&!window.confirm(confirmation))return
    try{
      const msg=runMiefaAction(a?.id??'cancel',s.revision,true)
      if(a?.id.startsWith('init'))switchTo(tabs[1])
      say(msg)
      if(a?.trial||cancel)body.current?.scrollTo(0,0)
    }catch(err){say(err instanceof Error?err.message:String(err))}
  }
  const send=()=>{
    if(!trial)return
    draftGrowth('我继续进行灭法试炼「'+trial.title+'」。'+trial.text+' 请根据现场实际进展判定。')
    back();close()
  }
  const slot=soulSlots(s),cap=tabletCapacity(s)
  return <dialog ref={el} aria-label="灭法传承" className="mf-desk" onCancel={e=>{e.preventDefault();back()}}
    onClick={e=>{e.stopPropagation();if(e.target===el.current)back()}} onKeyDown={e=>e.stopPropagation()}>
    <div className="mf-frame">
      <div className="mf-top">
        <div><small>{CHAPTERS[c.tier-1]?.tier}　/　{branchLabel(s)}　/　{s.early?'早期':'后世'}</small>
          <h2>灭法传承</h2></div>
        <div className="mf-balance"><span>碑点 <b>{s.points}</b></span><span>精炼 <b>{s.refined}</b></span><span>魂能 <b>{s.soul}%</b></span><span>结晶 <b>{s.crystals}</b></span></div>
        <button type="button" onClick={back}>返回星图</button>
      </div>
      <div className="mf-body">
        <nav aria-label="传承分类">{tabs.map(name=>{
          const count=actions.filter(a=>a.group===name&&!a.lock).length
          return <button key={name} aria-pressed={tab===name} onClick={()=>switchTo(name)}>{name}{count>0&&<i>{count}</i>}</button>
        })}</nav>
        <div className="mf-main">
          <div className="mf-status" role="status">{notice||blocked||(s.qing?'青钢影 Lv.'+s.qing+'　·　'+[s.form||'燃能',s.core,s.ultimate?'青影王 · '+s.ultimate:''].filter(Boolean).join('　/　'):'先核实传承资格，再从星图学习职业技能。')}</div>
          <div ref={body} className="mf-scroll">
            {trial&&<section className="mf-trial">
              <small>{ready?'已通过 · 待交付':'当前试炼'}</small><h3>{trial.title}</h3><p>{trial.text}</p>
              {task?.cost&&<p>交付条件　{task.cost}</p>}
              <div className="mf-controls">
                {ready?<button className="mf-gold" disabled={!!blocked||!task||!!task.lock} onClick={()=>run(task)}>交付试炼</button>:
                  <button className="mf-gold" disabled={!!blocked} onClick={send}>带入行动</button>}
                <button disabled={!!blocked} onClick={()=>run()}>放弃</button>
                <span>{task?.lock||(!task?'条件已变化，请恢复条件或放弃':ready?'确认后结算':'行动草稿可编辑，发送后按实际结果判定。')}</span>
              </div>
            </section>}
            {tab===tabs[0]&&<section><h3>{s.qing?'传承初醒已完成':'初醒 · 绝魔体质'}</h3>
              <p>{s.qing?'回到星图点亮刀术专精与引流。青钢影的进化和师承课业在此交付。':'传承默认关闭。设为主修后，需本人确认初醒才会生效。已有正式职业或凭证的角色可以直接确认，其他角色先寻找传承。'}</p>
              <p>切换到其他主修会暂停专属能力、试炼与绝魔限制。重新选回本树可继续原有进度。</p>
              {history.length>0&&<details open><summary>旧档核对 · {history.length} 项</summary>
                <p>缺失的初醒能力将重新学习，其余待核对项在对应节点补修。</p>
                {history.map(r=><p key={r.id}>{r.name} · {r.status}　{r.reason}</p>)}</details>}
            </section>}
            {tab===tabs[1]&&s.qing>0&&<section><h3>{qingLabels[s.qStage]}</h3><progress max="14" value={s.qStage}/>
              <p>{CHAPTERS[s.qStage-1]?.effect||'初醒后可在战斗中开启燃能，近战命中消耗目标能量。'}</p>
              <small>同阶样本 {s.traits['同阶样本']||0}　核心强度 {s.traits['核心强度']||0}　心核 {s.heart}　刀魔化 {s.corruption}%</small>
            </section>}
            {tab===tabs[2]&&<section><h3>{weapon?weapon.name+' · '+weapon.gradeDesc:s.weapon?'本命兵器未携带':'尚未指定本命兵器'}　{weapon?.equipped?'已装备':''}</h3>
              <p>锋刃值 {s.edge}/100　魔灵{spirit[s.vessel]}　休眠 {Math.max(0,s.sleepUntil-s.day)} 日　消化 {Math.max(0,s.digestUntil-s.day)} 日</p>
              <p>仅可吞噬同类且品级不低于本命武器的闲置武器。已锁定、借入、已镶宝石的武器不参与。</p>
              {s.nodes.includes('F2')&&<small>待处理本源 {s.loot?.length||0}　容器容量 {s.traits['容器容量']||0}%</small>}
            </section>}
            {tab===tabs[3]&&<section><h3>三阶试道 · 五阶定向 · 七阶成型</h3>
              {Object.entries(PATHS).filter(([k])=>!s.early||k!=='jizhi'||s.route==='jizhi').map(([k,v])=><details key={k}>
                <summary>{v.name}　{v.attr}</summary><p>{v.guide}　{v.need}</p><p>{v.first}</p><p>{v.last}</p></details>)}
            </section>}
            {tab===tabs[4]&&s.route&&<section><h3>{branchLabel(s)} · {PATHS[s.route].guide}</h3><p>{PATHS[s.route].first}</p>
              {s.choice.focus&&<p>核心技法　{s.choice.focus} · 可修至 Lv.{techniqueLimit(s)}</p>}
              {s.route==='duanhun'&&<p>魂槽 {slot.used}/{slot.max}　{activeSoulCores(s).join('、')}</p>}</section>}
            {tab===tabs[5]&&<section><h3>刻印 {s.slots.length} / {cap}</h3><p>{s.slots.join(' · ')||'八阶回收拓本，九阶完整登碑。'}</p><small>复仇之魂 {s.traits.revenge||0}　强者之魂 {s.traits.strong||0}　专属唤醒石 {s.traits['专属唤醒石']||0}</small></section>}
            {tab===tabs[6]&&<section><h3>已准备 {s.loadout.length} / 2　{s.choice.master||'尚未拜师'}</h3><p>{s.loadout.join(' · ')||'休整时可更换已学的导师招式。'}</p></section>}
            {tab===chapters&&CHAPTERS.map((v,i)=><details className="mf-chapter" key={v.tier} open={c.tier===i+1}>
              <summary>{v.tier} · {v.theme}{s.qStage>i?'　✓':''}</summary><h3>{v.target}</h3><p>{v.effect}</p><p>{v.king}</p><small>考核　{v.test}{v.reward?'　首次奖励 '+v.reward+' 碑点':''}</small></details>)}
            {tab===records&&<><section><h3>已习得的刻印与传承</h3><p>{s.learned.map(n=>n+(heritageSkillActive(s,n)?'':'（未生效）')).join('、')||'暂无记录'}</p>
              <small>封存　{hero?.skills.filter(v=>s.sealed.includes(v.id)).map(v=>v.name).join('、')||'无'}</small>
              {s.learned.filter(v=>s.choice['课业·'+v]).map(v=><details key={v}><summary>{v} · {s.traits['已失去·'+v]?'已失去':heritageSkillActive(s,v)?'已启用':'未生效'}</summary>
                <p>{s.choice['课业·'+v]}</p></details>)}</section>
              {s.log.map((line,i)=><p key={i} className="mf-log">{line}</p>)}</>}
            {tab!==records&&tab!==chapters&&<>
              {actions.filter(a=>a.group===tab).length>5&&<div className="mf-controls mf-search">
                <input aria-label="筛选课业" value={filter} placeholder="搜索课业或导师" onChange={e=>search(e.target.value)}/>
                <label><input type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)}/> 仅看可修</label></div>}
              {!list.length&&!trial&&<p>{filter||only?'没有符合条件的课业。':blank[tabs.indexOf(tab)]}</p>}
              {list.map(a=><article key={a.id} className={a.lock?'mf-locked':''}>
                <div><h3>{a.title}</h3><p>{a.desc}</p>{a.cost&&<small>{a.cost}</small>}{a.lock&&<p className="mf-lock">{a.lock}</p>}</div>
                <button disabled={!!blocked||!!a.lock||!!trial} onClick={()=>run(a)}>{a.trial?'接取试炼':a.danger?'查看并确认':'执行'}</button>
              </article>)}
            </>}
          </div>
        </div>
      </div>
    </div>
  </dialog>
}
