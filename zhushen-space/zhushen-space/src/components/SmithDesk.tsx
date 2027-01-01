import { useRef, useState } from 'react'
import { useItems, ITEM_GRADES } from '../store/itemStore'
import { useCharacters, SUBPROF_TIERS } from '../store/characterStore'
import { useSubProfTree,subProfMastery } from '../store/subProfTreeStore'
import { useMisc } from '../store/miscStore'
import { useCombat } from '../store/combatStore'
import { SMITH_PLANS, smithDescription, type SmithBlueprint } from '../systems/smithCatalog'
import { smithActive,smithDraft,smithJob,smithRecipe,smithAvailablePlans,smithMaterials,SMITH_JOB,enrollSmith } from '../systems/smith'
import { EXAMS,MENTORS,MASTERPIECES,BRIDGE,FIELD,EXAM_TIER,smithAct,smithStock,smithExam,planBlock,
  courseName,smithMasterBlock,smithMentorBlock,isSubstitute,fieldItems } from '../systems/smithStudy'
import { masteryCoinCost } from '../systems/skillUpgrade'
import { availableForCraft,materialLabel } from '../systems/craftRecipes'
import { draftGrowth } from '../systems/growthLinks'
import { RecipeActions } from './RecipeActions'
import { SmithWorkshop } from './SmithWorkshop'
import { SmithAiDesk } from './SmithAiDesk'
import './SmithDesk.css'

const tabs=['课程','图纸簿','AI 蓝图','工坊','采购','师承','委托','代表作','履历'] as const
type Tab=typeof tabs[number]
const recipeList=(parts:SmithBlueprint['materials'])=>parts.map(m=>materialLabel(m)+' ×'+m.qty).join('、')
const titles=['锻造研习','图纸与改型','自创蓝图','熔炼与修复','工会料库','退修与评议','守桥人的铜片','宗师代表作','工坊存根']
const tips=['完成实作获取职业熟练。可用封签试件替代个人装备。','选图、做对照、验收定型。合格作品在合成工坊按图制作。','玩家决定想做什么，模型提供画稿建议。实际工艺取自已验收图纸。','验损后核对工单。主件保留，副件与用料按报价核销。','普通材料按系统基准报价，封签练料不进入背包。','提交样卷、接受评语、带着改作回来。评议记录不会凭空生成相遇经历。','委托寄件由工会保管，不占玩家背包。跨世界保留当前进度。','完成十份实作，三件任选其一出师。每件独立评议。','保留最近 48 条收据，物品详情可查单件锻造履历。']
type Props={back:()=>void;close:()=>void;fromWorkshop?:boolean;initialItemId?:string}
export function SmithDesk({back,close,fromWorkshop=false,initialItemId}:Props){
  const [tab,setTab]=useState<Tab>(fromWorkshop?'工坊':'课程')
  const [msg,setMsg]=useState(''),[failed,setFailed]=useState(false)
  const [confirm,setConfirm]=useState(false)
  const [category,setCategory]=useState('全部'),[query,setQuery]=useState('')
  const [qty,setQty]=useState(1)
  const [picked,setPicked]=useState<number>()
  const ref=useRef<HTMLDivElement>(null)
  useSubProfTree(x=>x.progress.B1)
  useCharacters(x=>x.characters.B1?.subProfessions)
  useMisc(x=>x.turnCount)
  const combat=useCombat(x=>x.battle.active)
  const items=useItems(x=>x.items),money=useItems(x=>x.currency)
  const s=smithDraft(),active=smithActive(),m=subProfMastery(SMITH_JOB),lv=m.idx,fee=masteryCoinCost(m.spent,1)
  const step=tabs.indexOf(tab),has=(key:string)=>s.flags.includes(key)
  const available=smithAvailablePlans()
  const go=(t:Tab)=>{setTab(t);setMsg('');ref.current?.scrollTo(0,0)}
  const act=(kind:string,key='',value='',extra='')=>{
    try{
      const note=kind==='enroll'?enrollSmith():smithAct(s.revision,kind,key,value,extra)
      setFailed(false);setMsg(note);setConfirm(false)
    }catch(e){setFailed(true);setMsg(e instanceof Error?e.message:'操作失败，请重新核对')}
  }
  const order=s.order
  const search=(name:string,slot:string)=>name.includes(query.trim())&&(['全部',slot].includes(category))
  const book=SMITH_PLANS.filter(p=>search(p.name,p.category)&&category!=='我的')
    .sort((a,b)=>Number(!!a.legacy)-Number(!!b.legacy)||a.tier-b.tier)
  const actions=(id:string)=>{
    const r=smithRecipe(id)
    return r?<RecipeActions recipe={r} profession={smithJob()!.name} close={close}/>:null
  }
  const research=(b:SmithBlueprint)=>{
    const r=smithRecipe(b.id)
    if(!r)return <p>当前存档缺少对应配方，请核对已学配方。</p>
    const ready=s.verified.includes(b.id)
    const mats=items.filter(it=>it.category==='材料'&&availableForCraft(it)&&isSubstitute(b,it.name))
    const alternatives=available.filter(p=>p.category===b.category&&p.effect!==b.effect)
    const legend=MENTORS[6+['武器','饰品','防具'].indexOf(b.category)][0]
    return <div className="sm-research">
      <p>{b.maker}　·　v{b.version}　·　熟练 {r.progress??0}/100　·　合格 {s.made[b.id]??0} 件　·　{ready?'已复验':'待验证'}</p>
      <p>配比　{recipeList(b.materials)}</p><p>工艺　{b.effect}　{smithDescription(b.effect)}</p>
      {b.intent&&<p>原始构想　{b.intent}</p>}
      {s.seals[b.id]&&<p>签印　{s.seals[b.id]}</p>}
      <div className="sm-line">
        {!!s.made[b.id]&&!ready&&<button disabled={!s.slots} onClick={()=>act('research',b.id,'verify')}>实物复验 · 1 时段</button>}
        {ready&&lv>=2&&!has('测绘'+b.id)&&<button disabled={!s.slots} onClick={()=>act('research',b.id,'sketch')}>测绘补图 · 1 时段</button>}
        {ready&&lv===4&&!!s.masters.length&&!has('传授'+b.id)&&<button disabled={!s.slots} onClick={()=>act('teach',b.id)}>登记母图并传授 · 1 时段</button>}
      </div>
      {b.alt?<div className="sm-line"><span>备选　{b.alt.effect} · {recipeList(b.alt.materials)}</span>
        <button onClick={()=>act('research',b.id,'switch')}>切换下一炉</button>
        <button onClick={()=>act('archive',b.id)}>移除备选</button></div>:
        <details><summary>研究改型 · 每次 1 时段</summary>
          <p>熟练档与单图 40 可替换同系主材。专家与单图 70 可借用同部位工艺。整版切换，不能额外叠加。</p>
          <div className="sm-line">{mats.map(it=><button key={it.id} disabled={lv<1||(r.progress??0)<40||!s.slots}
            onClick={()=>act('research',b.id,'replace',it.id)}>改用 {materialLabel(it)} · {it.id}</button>)}
            {alternatives.map(p=><button key={p.id} disabled={lv<2||(r.progress??0)<70||!s.slots}
              onClick={()=>act('research',b.id,ready&&s.mentors[legend]===3?'seal':'variant',p.effect)}>
              {ready&&s.mentors[legend]===3?legend+'评议 · ':''}{p.name}版</button>)}
            {!mats.length&&!alternatives.length&&<p>背包暂无同系料，也未验收同部位其他工艺。</p>}</div>
        </details>}
      {actions(b.id)}
    </div>
  }
  function renderBook(){
    const own=s.blueprints.filter(b=>(b.id.startsWith('own-')||b.parent)&&(category==='我的'?b.name.includes(query):search(b.name,b.category)))
    return <>
      <div className="sm-line sm-filters">{['全部','武器','防具','饰品','我的'].map(k=><button key={k} aria-pressed={k===category} onClick={()=>setCategory(k)}>{k}</button>)}
        <input placeholder="查找图纸" aria-label="查找图纸" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      {s.research&&<div className="sm-line"><span>正在试制　{SMITH_PLANS.find(p=>p.id===s.research?.id)?.name}</span><button onClick={()=>act('cancel-study')}>交还试样</button></div>}
      {!own.length&&!book.length&&<p>当前未找到图纸。可到「AI 蓝图」按自己的构想绘制。</p>}
      {own.map(b=><details key={b.id} className="sm-panel"><summary>{b.name} · {b.category} · {b.source==='ai'?'AI 试拟':b.source==='custom'?'玩家自创':'手绘'}</summary><p>{b.description}</p>{research(b)}</details>)}
      {book.map(p=>{
        const learned=s.studied.includes(p.id),stage=s.research?.id===p.id?s.research.step:0
        const b=s.blueprints.find(b=>b.id===p.id),block=planBlock(s,p,lv)
        return <article key={p.id} className="sm-panel">
          <div className="sm-line"><h4>{p.name}</h4><small>{p.legacy?'原星图':'工会'} · {SUBPROF_TIERS[p.tier]} · {p.category}</small>
            {learned?<em>已定型</em>:block?<small>{block}</small>:<button className="sm-solid" disabled={!!s.research&&!stage} onClick={()=>act('plan',p.id,['start','test','accept'][stage])}>{['领取试样','对照试验','验收定型'][stage]}</button>}</div>
          {!b&&<><p>{p.description}</p><p>{smithMaterials(p.materials)}</p></>}
          {stage>0&&<p>封签练料 · {stage===1?'先对照试验，再核对结果':'试样达标。定型后只收录图纸，样件由工会回收。'}</p>}
          {b&&research(b)}
          {p.legacy&&learned&&actions(p.id)}
          {p.legacy&&learned&&lv>=1&&(smithRecipe(p.id)?.progress??0)>=40&&!s.blueprints.some(b=>b.id==='edit-'+p.id)&&<button disabled={!s.slots} onClick={()=>act('derive',p.id)}>誊写研究副本 · 保留原图 · 1 时段</button>}
        </article>
      })}
    </>
  }
  function course(){
    return <>
      <div className="sm-line sm-filters">{SUBPROF_TIERS.map((t,i)=><button key={t} aria-pressed={i===(picked??lv)} onClick={()=>setPicked(i)}>{t} · {[0,50,130,250,400][i]}</button>)}</div>
      <section className="sm-panel"><h4>{courseName(picked??lv)}</h4>
        <p>{['识材、验损、小修，试制兵器、甲胄和配件。','拆解、回收坯、整修、同系主材替换。','补绘缺页、承力改型、零耐久破损复原。','主副件熔锻、保名、配合刻纹师完成联署。','修复原伤、联合作品、母图传授和三家评议。'][picked??lv]}</p>
        <div className="sm-line">{SMITH_PLANS.filter(p=>p.tier===(picked??lv)&&!p.legacy).map(p=>
          <button key={p.id} onClick={()=>{setQuery(p.name);setCategory('全部');go('图纸簿')}}>{p.name} {s.studied.includes(p.id)?'✓':'→'}</button>)}</div>
      </section>
      {EXAMS.map((e,i)=>{
        const {block,real}=smithExam(s,i),done=s.exams.includes(i)
        return <article key={e[0]} className={'sm-panel'+(done?' sm-done':'')}><div className="sm-line">
          <h4>{String(i+1).padStart(2,'0')}　{e[0]}</h4><small>{SUBPROF_TIERS[EXAM_TIER[i]]} · {block||'合格后 +20'}</small>
          {!block&&!has('试台'+i)&&!real&&<button onClick={()=>act('exam',String(i),'lab')}>领取封签考件</button>}</div>
          {!done&&<p>{e[1]}</p>}
          {!block&&(has('试台'+i)||real)&&<div className="sm-line">{[e[2],e[3]].map((a,j)=><button key={a} onClick={()=>act('exam',String(i),String(j))}>{a}</button>)}</div>}
        </article>})}
    </>
  }
  function requests(){
    return <>
      <div className="sm-panel">
        <div className="sm-line"><h4>守桥人的铜片</h4><button onClick={()=>act('pause')}>{s.pause?'恢复委托':'暂停接单'}</button></div>
        <p>“剑挺快。昨晚有人从桥下往上爬，我拿它撬了一回闸。这个能留吗？是我女儿刻的。”</p>
        {!s.pause&&<button onClick={()=>{close();draftGrowth('我想跟进守桥人的铜片这份锻造委托，核对最近的工单和回访，继续追查闸柄上的锯痕。以工坊实际进度为准。')}}>追查守桥线索 · 写入行动草稿</button>}
        {s.pause?<p>已停止新委托与剧情提示，现有工单仍保留。</p>:<>
          {!order&&!has('回访')&&<button onClick={()=>act('commission','bridge')}>接收寄件</button>}
          {order?.stage===1&&<button onClick={()=>act('commission','ask')}>验损 · 问清护手为何弯曲</button>}
          {order?.stage===2&&<><p>闸柄被锯断，护手受力不当。铜片必须保存。合同 2,000，预付 800 由工会托管。</p>
            {BRIDGE.map((b,i)=><div key={b[0]} className="sm-line"><button onClick={()=>act('commission','choose',String(i))}>{b[0]}</button><p>{b[1]}</p></div>)}</>}
          {order?.stage===3&&<p>{order.choice} · {order.advance?'自制扣工料后净收 '+[910,660,750][BRIDGE.findIndex(b=>b[0]===order.choice)]+' 币，技术不足由工会代工，净收 250 币，不计个人实作。':'原样退回，不收报酬。'}
            <button onClick={()=>act('commission','deliver')}>确认交还</button></p>}
          {order?.stage===4&&<button onClick={()=>act('commission','visit')}>查收守桥战后的回访</button>}
          {has('回访')&&<p>已回访 · {BRIDGE.find(b=>has(b[0]))?.[1]}</p>}
          {has('回访')&&!has('验印')&&<><h4>第二枚匠印</h4><p>同名仿品上出现了你的印记。核对转装记录或请持有人作证后选择处理方式。</p>
            <div className="sm-line">{['鉴别','纠正','追偿'].map((a,i)=><button key={a} onClick={()=>act('commission','stamp',a)}>{a} · {['信誉 +2','合作与信誉 +1','300 币'][i]}</button>)}</div></>}
        </>}
      </div>
      <article className="sm-panel"><h4>护送与验印</h4><p>穿戴指定装备后方可出勤。每件工艺提供一次专属委托，实际完成后记录工会信誉。</p>
        {FIELD.map(([sign,desc])=><div key={sign} className="sm-line">
          <button disabled={s.pause||has('出勤'+sign)||!fieldItems().some(it=>it.smith?.effect===sign)} onClick={()=>act('commission','field',fieldItems().find(it=>it.smith?.effect===sign)?.id)}>{sign}{has('出勤'+sign)?' ✓':''}</button>
          <p>{desc}</p></div>)}
      </article>
      <article className="sm-panel"><h4>耐候与旧伤</h4><p>穿戴已护理的装备才能自愿测试，每件仅首次计信誉。模拟 5 点真实环境损耗，先扣护理，余量扣实际耐久。无日常强制磨损。</p>
        {fieldItems().filter(i=>i.smith?.care).map(i=><button key={i.id} disabled={s.pause} onClick={()=>act('commission','load',i.id)}>{i.name} · 确认承受磨损 5</button>)}
        <button disabled={s.pause||lv<3||has('原伤样件')} onClick={()=>act('commission','scar')}>大师 · 领取旧坊遗作与同源件{has('原伤样件')?' ✓':''}</button></article>
    </>
  }
  return <div data-sheet-veil="" className="sm-veil" onClick={e=>e.stopPropagation()}>
    <div data-sheet="SubProfession" className="sm-desk" role="dialog" aria-modal="true" aria-label="锻造师工坊">
      <header data-sheet-head="" className="sm-head">
        <button onClick={back}>‹ {initialItemId?'返回':fromWorkshop?'工坊':'星图'}</button>
        <h2>锻造师</h2><small>{active?m.tier+' · '+m.spent:'未登记'}</small>
        <button data-sheet-close="" aria-label="关闭" onClick={close}>✕</button>
      </header>
      {active&&<nav aria-label="锻造师导航" className="sm-tabs">{tabs.map(t=><button key={t} aria-pressed={tab===t} onClick={()=>go(t)}>{t}</button>)}</nav>}
      {(msg||combat)&&<div className="sm-notice" data-error={failed||combat} role="status"><span>{combat?'战斗中只可查阅，结算后再处理工单。':msg}</span>{!combat&&<button aria-label="收起消息" onClick={()=>setMsg('')}>×</button>}</div>}
      <div className="sm-scroll" ref={ref}>
        {active&&s.slots===0&&<p className="sm-help">本期研究时段用完，次日恢复。无日历时每 5 轮正文恢复至 2 次。</p>}
        <div className="sm-banner">
          <div><small>合成工坊　/　{active?String(step+1).padStart(2,'0'):'初入'}</small>
            <h3>{active?titles[step]:'锻造师工坊'}</h3>
            <p>{active?tips[step]:'从一把精铁长剑开始。识材、试制、返修，亲手把一张蓝图变成能交给别人的作品。'}</p></div>
          {active&&<div className="sm-counter"><span>实作 <b>{s.exams.length}/10</b></span><span>研究 <b>{s.slots}/2</b></span><span>信誉 <b>{s.credit}</b></span></div>}
        </div>
        {!active?<section className="sm-panel sm-enroll">
          <h4>兵器　／　甲胄　／　器具</h4>
          <p>共修熔炼、修复、重铸和图纸研究。保留旧星图、历史熟练与配方，选择后也能走纯修复路线。登记不消耗潜能或乐园币，不会开启 AI。</p>
          <p>当前熟练 {m.spent}　·　旧图 {smithJob()?.recipes.length??0} 张　·　{smithJob()?'可补选':'免费起步'}</p>
          {fromWorkshop?<p>仅能在副职业界面登记。</p>:confirm?<div className="sm-line">
            <button className="sm-solid" disabled={combat} onClick={()=>act('enroll')}>确认登记</button><button onClick={()=>setConfirm(false)}>暂不加入</button></div>:
            <button disabled={combat} className="sm-solid" onClick={()=>setConfirm(true)}>登记学徒</button>}
        </section>:<>
          {tab==='课程'&&<>
            <section className="sm-panel"><div className="sm-line"><h4>{m.tier}　{m.spent}{m.nextMin?' / '+m.nextMin:''}</h4>
              <small>{m.nextMin?'距下一档 '+(m.nextMin-m.spent):'已至宗师'}</small></div>
              <progress value={lv===4?100:m.pct} max={100}/>
              <p>建议先去图纸簿领取试样。进修每段 +20，另计单图熟练与星图潜能。</p>
              <div className="sm-line"><button className="sm-solid" onClick={()=>go('图纸簿')}>去图纸簿</button>
                {lv<4&&<><button disabled={money.乐园币<fee} onClick={()=>act('train','coin',String(fee))}>进修 · {fee.toLocaleString()} 币</button>
                  <button disabled={money.技能点<1} onClick={()=>act('train','points',String(fee))}>进修 · 1 技能点</button></>}</div>
            </section>{course()}</>}
          {tab==='图纸簿'&&renderBook()}
          {tab==='AI 蓝图'&&<SmithAiDesk charId="B1"/>}
          {tab==='工坊'&&<SmithWorkshop charId="B1" initialItemId={initialItemId}/>}
          {tab==='采购'&&<><div className="sm-line sm-filters"><small>余额 {money.乐园币.toLocaleString()} 币</small>
            {[1,3,5].map(v=><button key={v} aria-pressed={qty===v} onClick={()=>setQty(v)}>×{v}</button>)}</div>
            <section className="sm-grid">{smithStock(s,lv).map(it=><article key={it.name} className="sm-panel">
              <h4>{it.name}</h4><p>{ITEM_GRADES[it.grade-1]} · 同款可用 {it.available}</p>
              <button disabled={money.乐园币<it.price*qty} onClick={()=>act('buy',it.name,String(qty),String(it.price))}>购买 ×{qty} · {(it.price*qty).toLocaleString()} 币</button>
            </article>)}</section></>}
          {tab==='师承'&&MENTORS.map(([name,tier,q,a,b,skill],i)=>{
            const progress=s.mentors[name]??0,block=smithMentorBlock(s,i)
            return <article className="sm-panel" key={name}><div className="sm-line"><h4>{name}</h4><small>{SUBPROF_TIERS[tier]} · {skill}</small></div>
              <p>{q}</p><div className="sm-line"><button onClick={()=>{close();draftGrowth('我想在当前世界打听'+name+'的锻造技艺与传承线索，带着工会样卷求教「'+skill+'」。先确认是否有合适途径，不预设已经见过或拜师。')}}>打听传承 · 写入行动草稿</button></div>
              {block?<small>{block}</small>:progress===1?<div className="sm-line">{[a,b].map((text,j)=><button key={j} onClick={()=>act('mentor',String(i),String(j))}>{text}</button>)}</div>:
              <button onClick={()=>act('mentor',String(i))}>{progress===2?'改作并复验':'提交工会样卷'}</button>}</article>})}
          {tab==='委托'&&requests()}
          {tab==='代表作'&&MASTERPIECES.map((m,i)=>{
            const block=smithMasterBlock(s,i),stage=s.project?.id===m[0]?s.project.step:0
            return <article className="sm-panel" key={m[0]}><h4>《{m[0]}》 · {m[1]}</h4><p>{m.slice(2).join(' → ')}</p>
              {block?<small>{block}</small>:<button disabled={stage>0&&!s.slots} onClick={()=>act('master',String(i))}>{m[stage+2]}{stage>0?' · 1 时段':''}</button>}
            </article>})}
          {tab==='履历'&&<section className="sm-panel">{s.notes.map((line,i)=><p key={i}>#{s.revision-i}　{line}</p>)}</section>}
        </>}
      </div>
    </div>
  </div>
}
