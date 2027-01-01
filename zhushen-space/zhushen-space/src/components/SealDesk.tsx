import {useRef,useState} from 'react'
import {useCombat} from '../store/combatStore'
import {useItems} from '../store/itemStore'
import {useMisc} from '../store/miscStore'
import {useCharacters} from '../store/characterStore'
import {useSubProfTree,SEAL_PROF,subProfMastery} from '../store/subProfTreeStore'
import {enrollSeal,sealActive,sealDraft,sealLegacy,pauseSeal} from '../systems/seal'
import {SEAL_PATHS,SEAL_ROUTES,SEAL_PLANS} from '../systems/sealCatalog'
import {marginLabel,sealFit,sealMargin,media,sealBoxes} from '../systems/sealWorkParts'
import {SealCareerPane} from './SealCareer'
import {SealWorkPane} from './SealWork'
import {SealStoryPane} from './SealStory'
import './SealDesk.css'

const tabs=['研习','封印工坊','第四声','压力试算','履历'] as const
type Tab=typeof tabs[number]
const paths={
 a:'给器物选壳，交接时保住内封。',b:'按序解扣，只打开允许检查的一层。',c:'隔离泄口，预警共振，为撤离争取时间。'
}

function Inspection(){
 const [b,setB]=useState<'bronze'|'double'>('bronze')
 const [m,setM]=useState<'wax'|'wire'|'fibre'|'sand'>('fibre')
 const [layers,setLayers]=useState(2)
 const [shock,setShock]=useState(true)
 const [patch,setPatch]=useState(true)
 const d={box:b,medium:m,layers,damage:0},fit=sealFit(d,'wet')
 const p=sealMargin(d,'wet',4,0),one=p-(shock?1:2),two=one-1
 const values=[p,one,two,two+(patch?2:0)-2],end=values[3]
 return <section className="seal-card seal-stack">
  <h3>17 号药匣 · 护送试算</h3>
  <p className="seal-muted">潮湿样本，常压 4。出发时有三份印材。你会叠第三层，还是留一份给途中补缝？这里不扣库存。</p>
  <div className="seal-grid">
   <label>容器<select value={b} onChange={e=>setB(e.target.value==='double'?'double':'bronze')}>
    <option value="bronze">铜骨匣 · 底值 4</option><option value="double">换胆双匣 · 底值 5</option></select></label>
   <label>媒介<select value={m} onChange={e=>setM(e.target.value as typeof m)}>{Object.entries(media).map(([id,n])=><option key={id} value={id}>{n}</option>)}</select></label>
   <label>有效层<select value={layers} onChange={e=>setLayers(Number(e.target.value))}><option value={2}>两层</option><option value={3}>三层</option></select></label>
  </div>
  <div className="seal-row">
   <label><input type="checkbox" checked={shock} onChange={e=>setShock(e.target.checked)}/> 防震绞套 · 首次颠簸减一</label>
   <label><input type="checkbox" checked={patch} onChange={e=>setPatch(e.target.checked)}/> 共鸣后补缝一次</label>
  </div>
  {fit<0?<p className="seal-warn">媒介与样本相斥，不能封入。</p>:<>
   <div>底值 {sealBoxes[b].base} ＋ 层数 {layers} ＋ 契合 {fit} − 常压 4 ＝ {p}。{layers===3&&patch?'须额外准备一份印材。':''}</div>
   <div className="seal-steps">{['封入','颠簸后','共鸣后','靠岸'].map((name,i)=><div className={values[i]<3?'seal-warn':''} key={name}>{name}<b>{values[i]}</b>{marginLabel(values[i])}</div>)}</div>
   <p aria-live="polite">{p<3?'封入余量不足 3，不能接单。后续数值仅作预演。':(two===0?'途中已漏，复原后仍有痕迹。':'')+(patch?'共鸣后补回 2 点，':'')+(end>=3?'靠岸可以正常交接。':end>0?'靠岸前请安排维护或合格保管人。':end===0?'靠岸时渗漏，必须应急处置。':'未及时处理将破封，进入隔离。')}</p>
  </>}
 </section>
}

export function SealDesk({fromWorkshop=false,back,close}:{fromWorkshop?:boolean;back:()=>void;close:()=>void}){
 const [tab,setTab]=useState<Tab>(fromWorkshop?'封印工坊':'研习')
 const [seed,setSeed]=useState('')
 const [notice,setNotice]=useState('')
 const [confirm,setConfirm]=useState(false)
 const [stopping,setStopping]=useState(false)
 const body=useRef<HTMLElement>(null)
 const activeState=useSubProfTree(x=>x.progress.B1?.seal)
 const owner=useCharacters(x=>x.characters.B1)
 useMisc(x=>x.turnCount)
 useMisc(x=>x.worldTime)
 useItems(x=>x.items)
 const coin=useItems(x=>x.currency.乐园币)
 const battle=useCombat(x=>x.battle.active)
 const s=sealDraft(),active=sealActive(),open=active&&!s.pause
 const m=subProfMastery(SEAL_PROF)
 const old=active?undefined:sealLegacy()
 const watch=Object.keys(s.work?.holds??{}).length
 const night=s.work?.night
 const pending=night&&night.stage!=='returned'
 const go=(to:Tab,id='')=>{setTab(to);setSeed(id);setNotice('');setStopping(false);setConfirm(false);body.current?.scrollTo?.(0,0)}
 const run=(fn:()=>string)=>{
  try{const note=fn();go('研习');setNotice(note)}
  catch(e){setNotice(e instanceof Error?e.message:'请重新核对研习状态')}
 }
 const canView=(t:Tab)=>open||t==='压力试算'||(active&&(t==='封印工坊'||t==='履历'))
 const current=canView(tab)?tab:active?'封印工坊':'研习'
 return <div className="seal-veil" data-sheet-veil="" onClick={e=>{if(e.target===e.currentTarget)back()}}>
  <div className="seal-desk" data-sheet="Seal" role="dialog" aria-modal="true" aria-label="封印师">
   <header data-sheet-head="" className="seal-row">
    <button onClick={back} aria-label="返回">‹ 返回</button>
    <div style={{flex:1}}><strong data-sheet-title="">封印师 · 留一道活扣</strong>
     <small>{active?(s.pause?'已暂停 · 可交还在押物':m.tier+' · '+m.spent+(m.nextMin?' / '+m.nextMin:'')+' 熟练'):'职业预览 · 未登记'}</small>
    </div>
    <span className="seal-money">{(coin??0).toLocaleString()} 币</span>
    <button data-sheet-close="" aria-label="关闭" onClick={close}>×</button>
   </header>
   {active&&<nav className="seal-tabs">{tabs.filter(canView).map(t=><button key={t} aria-pressed={t===current} onClick={()=>go(t)}>{t}</button>)}</nav>}
   {notice&&<div role="status" className="seal-feedback seal-row"><span style={{flex:1}}>{notice}</span><button aria-label="收起反馈" onClick={()=>setNotice('')}>×</button></div>}
   <main className="seal-stack" ref={body}>
    {!active?<><section className="seal-intro">
     <small>封印学　/　五档成长　/　三脉兼修</small>
     <h2>匣里响了三声。</h2>
     <p>委托人让你听到第四声就加封。可铜扣朝里的一面，已经被磨得发亮。</p>
    </section>
    <div className="seal-grid">{SEAL_PATHS.map(id=><section className="seal-card seal-stack" data-route={id} key={id}>
     <h3>{SEAL_ROUTES[id]}</h3><p>{paths[id]}</p>
     <small>{SEAL_PLANS.filter(p=>p.branch===id&&p.id.length===2).map(p=>p.name).join(' → ')}</small>
    </section>)}</div>
    <section className="seal-card seal-stack">
     <p>默认关闭。登记后免费点亮「识封」，领取三张研读图。工会实作可单独进阶，不强制使用 AI。</p>
     {old&&<p className="seal-tag">可补选 · {old.tier} 档，保留 {old.recipes.length} 张原图。重复档位取最高。</p>}
     {fromWorkshop?<p className="seal-warn">此处仅供预览。请从「技能树 → 副职业 → 封印师」主动登记。</p>
      :!owner?<p>请先创建角色。</p>:confirm?<div className="seal-row">
       <span>为当前角色开启封印研习和委托剧情？接手危险物仍须单独确认。</span>
       <button disabled={battle} className="seal-main" onClick={()=>run(enrollSeal)}>{old?'确认补选':'确认登记'}</button>
       <button onClick={()=>setConfirm(false)}>暂不加入</button>
      </div>:<div className="seal-row"><button disabled={battle} className="seal-main" onClick={()=>setConfirm(true)}>{old?'补选封印师':'登记封印师'}</button><button onClick={back}>仅浏览星图</button></div>}
    </section>
    <Inspection/></>:<>
    {battle&&<p className="seal-warn">战斗中只供查阅，封具行动请使用战斗面板。</p>}
    {!open&&<div className="seal-row seal-card">研习已暂停。仅保留维护和交接。{!fromWorkshop?<button disabled={battle} onClick={()=>run(()=>pauseSeal(false,s.revision))}>恢复封印研习</button>:<span>请在副职业面板恢复。</span>}</div>}
    {current==='压力试算'&&<Inspection/>}
    {current==='履历'&&<>
      <h3>实作 {s.exams.length} / 10　终考 {s.masters.length} / 3</h3>
      <p>普通在押 {watch} 件 · 认知负担 {s.strain} / 3 {pending?' · 有专案未结清':''}</p>
      {open&&!fromWorkshop&&<div className="seal-row">
       {stopping?<><span>暂停将撤下出战封具，保留图册、实物与所有未结责任。{watch||pending?'建议先在工坊交还或办理托管。':''}</span>
        <button onClick={()=>go('封印工坊')}>去工坊交接</button>
        <button disabled={battle} onClick={()=>run(()=>pauseSeal(true,s.revision))}>确认暂停</button>
        <button onClick={()=>setStopping(false)}>取消</button></>:<button disabled={battle} onClick={()=>setStopping(true)}>暂停研习</button>}
      </div>}
      {s.notes.map((note,i)=><p className="seal-card" key={i}>{note}</p>)}
    </>}
    <fieldset disabled={battle} className="seal-stack" key={current}>
     {current==='研习'&&open&&<SealCareerPane s={s} notify={setNotice} openWork={id=>go('封印工坊',id)}/>}
     {current==='封印工坊'&&activeState&&<SealWorkPane key={seed} initialPlan={seed||undefined} s={s} notify={setNotice}/>}
     {current==='第四声'&&open&&<SealStoryPane s={s} notify={setNotice} onClose={close}/>}
    </fieldset>
    </>}
   </main>
  </div>
 </div>
}
