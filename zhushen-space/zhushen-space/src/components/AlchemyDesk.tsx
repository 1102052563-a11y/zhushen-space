import { useRef, useState } from 'react'
import { useItems } from '../store/itemStore'
import { useLocks } from '../store/lockStore'
import { useCharacters, sameProf, SUBPROF_TIERS } from '../store/characterStore'
import { RecipeGenerator } from './RecipeGenerator'
import { useSubProfTree, subProfMastery } from '../store/subProfTreeStore'
import { useMisc } from '../store/miscStore'
import { usePlayer } from '../store/playerStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { useCombat } from '../store/combatStore'
import { ALCHEMY_FORMULAS } from '../systems/alchemyCatalog'
import { BASE, PHARM, entryFor, recipesForExam } from '../systems/alchemy'
import { studyOptions, commitStudy, pages, maxMarks, type Section, type StudyAction } from '../systems/alchemyStudy'
import { RecipeActions } from './RecipeActions'
import { useTreeWallet } from './TreeGrowth'
import { draftGrowth } from '../systems/growthLinks'
import './AlchemyDesk.css'

const sections:Section[]=['入门','课程','图纸','研究','秘典','师承','药学','出勤','委托']
const titles=['原典入门','分科研习','实验室','配方研究','炼金秘典','导师与书库','独立药学','作品与出勤','委托与手记']
const tips=[
  '两条入门路径可以兼修。先看图纸再决定，浏览不会改变存档。',
  '原典以炸弹、药剂、生物依次开课。旧作可单独送审，原星图随时可用。验收只奖励本档一次。',
  '展开配方可查看功效、来源、用料和学习条件。学会后由合成工坊按图制作。',
  '单方熟练 40 整理笔记，70 解锁改良。100 后在实验室选增效、节材或稳定复现。',
  '每次读一个段落。首次精神负担需五日，此后一次完整休整再读。刻印与物品奖励分别记录。',
  '导师按成果传授，授课不等同收徒。书库校勘可抵阅读费用，附录只开放已核实的独立处方。',
  '先用恢复、增益和特殊用途五族作品通过公会审方，再独立进阶。随师者可从见习开始积累。',
  '战斗物品进入战斗行动栏。此处可服用永久药、评审品相、管理造物、交付和执行场景任务。',
  '大师可参加撤离委托。记录只描述已发生的事，带入正文仍需自行发送。'
]
const labels:Record<string,string>={入门:'入门',课程:'研习',图纸:'实验室',研究:'研究',秘典:'秘典',师承:'师承',药学:'药剂学',出勤:'出勤',委托:'委托'}
const branches=['全部','炸弹','药剂','生物','植物','药学','已学','自研']
export function AlchemyDesk({back,close}:{back:()=>void;close:()=>void}){
  useSubProfTree(st=>st.progress.B1)
  useItems(st=>st.items)
  useLocks(st=>st.locks)
  const coins=useItems(st=>st.currency.乐园币)
  const owner=useCharacters(st=>st.characters.B1)
  usePlayer(st=>st.profile)
  useMisc(st=>st.turnCount)
  useMisc(st=>st.worldTime)
  useMisc(st=>st.paradiseTime)
  useWorldRecord(st=>st.activeId)
  const fighting=useCombat(st=>st.battle.active)
  const wallet=useTreeWallet()
  const {s,actions}=studyOptions()
  const enabled=s.original||s.apprentice||s.pharmacy
  const [tab,setTab]=useState<Section>(enabled?'课程':'入门')
  const [kind,setKind]=useState('全部')
  const [filter,setFilter]=useState('')
  const [message,setMessage]=useState('')
  const [pending,setPending]=useState<{a:StudyAction;rev:number;itemId:string}>()
  const scroller=useRef<HTMLDivElement>(null)
  const go=(next:Section)=>{setPending(undefined);setTab(next);setMessage('');if(scroller.current)scroller.current.scrollTop=0}
  const confirm=()=>{
    if(!pending)return
    try{
      const selected=pending.a.candidates?.find(i=>i.id===pending.itemId)
      const result=commitStudy(pending.a.id,pending.rev,selected??null)
      setMessage(result)
    }catch(err){setMessage(err instanceof Error?err.message:'未能完成，请核对存档')}
    setPending(undefined)
  }
  function choose(a:StudyAction){
    setMessage('')
    if(a.id==='enter'||a.id==='mentor'){
      setPending(undefined)
      try{
        const result=commitStudy(a.id,s.revision)
        go('课程')
        setMessage(result)
      }catch(err){setMessage(err instanceof Error?err.message:'入门未完成，请核对存档')}
      return
    }
    setPending({a,rev:s.revision,itemId:a.candidates?.length===1?a.candidates[0].id:''})
  }
  function choice(a:StudyAction){
    return <button key={a.id} type="button" className="alc-choice" disabled={!!a.block||fighting} data-id={a.id}
      onClick={()=>choose(a)}>
      <b>{a.title}{(a.id==='enter'||a.id==='mentor')&&' · 加点入门（0 潜能）'}</b><small>{a.detail}</small>{a.block&&<em>{a.block}</em>}
    </button>
  }
  const i=sections.indexOf(tab)
  const shows=actions.filter(a=>a.group===tab)
  const known=(id:string)=>entryFor(id,s)
  const proof=recipesForExam(s)
  const jobs=(owner?.subProfessions??[]).filter(p=>sameProf(p.name,BASE)?s.original:sameProf(p.name,PHARM)&&(s.apprentice||s.pharmacy))
  const custom=jobs.flatMap(job=>(job.recipes??[]).filter(r=>r.id?.startsWith('RAI_')&&
    ['全部','已学','自研'].includes(kind)&&[r.name,r.output,r.desc,r.materials].join(' ').includes(filter.trim()))
    .map(r=>({prof:job.name,r})))
  const shelf=ALCHEMY_FORMULAS.filter(f=>(kind==='全部'||kind===f.branch||kind==='已学'&&known(f.id))&&
    (f.name+f.effect+f.source+f.materials).includes(filter.trim()))
  const step=s.original&&!s.flags.includes('原典基础')?'在研习中学习精神力印记':
    s.original&&!known('低级精神力炸弹')?'去实验室学习低级精神力炸弹':
    !s.original&&!known('低级炼金秘药')?'去实验室借阅低级炼金秘药':
    !Object.keys(s.made).length?'在实验室领材料，按图制作并确认入库':'查看本档验收与师承条件'
  return <div data-sheet-veil="" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
    <div className="forge-desk path-desk alc-desk" data-sheet="SubProfession" data-craft="true" role="dialog" aria-modal="true" aria-label="炼金原典">
      <header data-sheet-head="" className="alc-top">
        <button onClick={back}>‹ 副职业星图</button><h2>炼金原典</h2>
        <span>{enabled?'已开启':'未开启'} · {wallet.available} 潜能</span>
        <button data-sheet-close="" aria-label="关闭" onClick={close}>✕</button>
      </header>
      <nav className="alc-tabs" aria-label="研习导航">{sections.map(t=>
        <button key={t} aria-pressed={tab===t} onClick={()=>go(t)}>{labels[t]}</button>)}</nav>
      <div className="alc-scroll" ref={scroller}>
        <div className="alc-base">
          <div className="alc-intro"><div><small>副职业　／　{String(i+1).padStart(2,'0')}</small><h3>{titles[i]}</h3><p>{tips[i]}</p></div>
            <div className="alc-stats">
              {[BASE,PHARM].map(job=>{
                const m=subProfMastery(job)
                return <div key={job}><b>{job} · {m.tier}</b><span>{m.spent} / {m.nextMin||'宗师'}</span>
                  <progress value={m.nextMin?m.pct:100} max={100}/></div>
              })}
              <small>乐园币 {coins.toLocaleString()}　研究 {s.slots}/2</small>
            </div>
          </div>
          {!enabled&&tab!=='入门'&&<button className="alc-tip" onClick={()=>go('入门')}>当前仅预览，前往入门选择研习路径 ›</button>}
          {tab==='入门'&&<div className="alc-tip">原典按作品开三层，首方共需 5 潜能。随师入门独立记账，不会打开炸弹或生物课。已学原方永远保留。</div>}
          {tab==='课程'&&enabled&&<>
            <div className="alc-track">{['原典基础','药剂基础','生物基础','植物调和篇','整合'].map((f,j)=>
              <span key={f} data-lit={s.flags.includes(f)}>{s.flags.includes(f)?'◆':'◇'} {['炸弹','药剂','生物','植物','整合'][j]}</span>)}</div>
            <div className="alc-tip">{step}　·　专长 {s.bomb||'未定'}　·　主修 {s.main||'未定'}{s.minor?'　·　辅修 '+s.minor:''}</div>
          </>}
          {tab==='秘典'&&<div className="alc-pages">{pages.map((v,j)=>
            <div data-lit={s.page>j+1} key={v}><small>第 {j+1} 页</small><b>{v}</b><span>{s.page>j+1?'已读':j===1?'精神考验':(s.page===j+1?s.marks:0)+' / '+maxMarks(j+1)}</span></div>)}</div>}
          {tab==='药学'&&<div className="alc-tip">{s.rank===100?'上古药剂师 · EX':s.pharmacy?'独立药学'+(s.rank?' · Lv.'+s.rank:''):s.apprentice?'随师见习':'未开立'}　·　{proof.count}/5 处方族　·　{s.title||'尚未署名'}<br/>
            {['恢复','增益或携带','特殊用途','单方 70'].map((x,k)=><span key={x}>{[proof.heal,proof.buff,proof.other,proof.high][k]?'✓':'◇'} {x}　</span>)}
            <br/>四级秘药与初级治疗同族。可选林荫、龙之力、燃烧、法力回复或 1 号药剂。初阶药师从实验室的药剂课开始。</div>}
          {tab==='出勤'&&<div className="alc-tip">在场 · {s.active||'无造物'}　{ s.companion&&'剩余 '+s.companion.uses+' 次'}　／　声誉 {s.reputation}　／　本期供货 {s.orders}/2</div>}
          {tab==='图纸'&&<>
            <RecipeGenerator professions={jobs.map(job=>job.name)} onSave={()=>{setKind('自研');setFilter('');setPending(undefined)}}/>
            <div className="alc-filter">{branches.map(b=><button key={b} aria-pressed={b===kind} onClick={()=>setKind(b)}>{b}</button>)}
              <input value={filter} placeholder="检索配方、效果或材料" aria-label="检索配方" onChange={e=>setFilter(e.target.value)}/></div>
            <div className="alc-library">{custom.map(({prof,r})=>
              <details key={r.id}>
                <summary><small>自研 · {r.tier}</small><b>{r.name}</b><span>{prof} · {r.progress??0}/100</span></summary>
                <div className="alc-info"><p>{r.output}</p><p>{r.desc}</p><p>标准配比　{r.materials}</p>
                  <RecipeActions profession={prof} recipe={r} close={close}/>
                </div>
              </details>
            )}{shelf.map(f=>{
              const learned=known(f.id), rows=shows.filter(a=>a.subject===f.id)
              return <details key={f.id}>
                <summary><small>{f.branch} · {SUBPROF_TIERS[f.tier]}</small><b>{f.id}</b><span data-lit={!!learned}>{learned?'已学 '+learned.r.progress+'/100':rows[0]?.block?'查看条件':enabled?'可研习':f.use}</span></summary>
                <div className="alc-info"><p>{f.effect}</p><p>{f.source}</p><p>标准配比　{f.materials}</p>
                  <div className="alc-grid">{rows.map(choice)}</div>
                  {learned&&<RecipeActions profession={learned.prof} recipe={learned.r} close={close}/>}
                </div>
              </details>
            })}</div>
            {!shelf.length&&!custom.length&&<p>没有符合条件的配方</p>}
          </>}
          {tab!=='图纸'&&<div className="alc-grid">{shows.map(choice)}</div>}
          {tab==='委托'&&<>
            {enabled&&<div className="alc-tip">撤离 · {s.station||'炼金大师开启'}　／　实战记录 {s.battle}　／　原典已制 {Object.keys(s.made).length} 种</div>}
            <ol>{s.notes.map((note,k)=><li key={k}><span>{note}</span>
              <button onClick={()=>{draftGrowth('结合已经结算的炼金经历「'+note+'」，我想了解后续影响。');close()}}>写入草稿</button></li>)}</ol>
          </>}
          {enabled&&tab!=='图纸'&&tab!=='委托'&&!shows.length&&<div className="alc-tip">{tab==='研究'?'当前没有待改良图纸，请先完成实作。':tab==='出勤'?'尚无可操作批次，请先按图制作。':'本页暂无待办，请查看师承与课程。'}</div>}
        </div>
      </div>
      <footer className="alc-foot" aria-live="polite">
        {pending?<><div><b>{pending.a.title}</b><p>{pending.a.detail}</p>
          {pending.a.candidates&&<select aria-label="提交一份物品" value={pending.itemId} onChange={e=>setPending({...pending,itemId:e.target.value})}>
            <option disabled value="">选择要提交的物品（消耗 1 份）</option>
            {pending.a.candidates.map(it=><option key={it.id} value={it.id}>
              {[it.name,it.gradeDesc||'无品级',it.alchemy?.review,it.id,'库存 '+it.quantity,it.effect].filter(Boolean).join(' · ')}
            </option>)}
          </select>}
        </div><button onClick={()=>setPending(undefined)}>取消</button>
          <button className="alc-yes" disabled={!!pending.a.candidates&&!pending.itemId} onClick={confirm}>确认</button></>:
          <span>{fighting?'战斗中只可查阅':message||'每个游戏日、世界切换或五轮正文后恢复研究时段。所有选课与交付均需确认。'}</span>}
      </footer>
    </div>
  </div>
}
