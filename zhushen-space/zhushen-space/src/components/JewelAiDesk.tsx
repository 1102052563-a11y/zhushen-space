import { useEffect, useRef, useState } from 'react'
import { useSettings } from '../store/settingsStore'
import { useItems } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { jewelActive, jewelMaker, jewelState } from '../systems/jewel'
import type { JewelBranch, JewelFacet, JewelPrint, JewelProps } from '../systems/jewelTypes'
import { discardJewelDraft, drawJewel, generateJewel, jewelDesigns, openJewelDraft, previewJewelRequest, type JewelBatch, type JewelRequest } from '../systems/jewelAi'
import { jewelDesignIssue, jewelFacets, jewelFacetChoices, jewelPattern, jewelTrial, type JewelDesign } from '../systems/jewelAiRules'
import { jewelStockOptions } from '../systems/jewelAiStock'
import { RecipeAiSettingsPanel } from './RecipeAiSettings'
import './SmithAiDesk.css'

const ways={custom:'AI 自创宝石',ai:'AI 生成设计图',manual:'离线手绘'}
const branches={c:'切磨师',s:'催化师',m:'镶嵌师'}
const examples={
  c:'给夜里拉绳的守夜人做一颗蓝色护身石。石腰要保留女儿刻下的细线。',
  s:'给经常换刀的船工做一张合晶图。能换方向，不能暗中吃掉原刻线。',
  m:'给雾港的灯匠设计一张换座图。要能清楚辨认哪颗石头必须交回。',
}
type Page={draft:JewelDesign; selected:boolean; history:JewelDesign[]}
const problem=(e:unknown)=>e instanceof Error?e.message:'本次未能完成，请核查图纸'

function SelectStock({ids,change}:{ids:string[];change:(selected:string[])=>void}){
  const options=jewelStockOptions()
  return <div className="sa-effect">
    <strong>自选样石 · 已选 {ids.length} 份</strong>
    <p>首颗为主石，最多三颗，晶脂另算一份。设计期间不消耗。原位合晶只交两颗散石，装备与已镶宝石不发给模型。</p>
    <div className="sa-fields">{Array.from({length:Math.min(4,ids.length+1)},(_,i)=>
      <label key={i}>材料 {i+1}
        <select value={ids[i]??''} onChange={e=>{
          const next=[...ids]
          if(!e.target.value)next.splice(i,1)
          else next[i]=e.target.value
          change(next)
        }}>
          <option value="">{i<ids.length?'移除这一份':'点此选料'}</option>
          {ids[i]&&!options.some(it=>it.id===ids[i])&&<option value={ids[i]}>此件已不可用，请移除</option>}
          {options.map((it,k)=><option value={it.id} key={it.id+'-'+k}
            disabled={ids.filter((x,j)=>x===it.id&&i!==j).length>=it.quantity}>
            {it.name} · {it.gradeDesc} · {it.gemAttr||it.subType} ×{it.quantity}〔{it.id}〕
          </option>)}
        </select>
      </label>)}
    </div>
    {!options.length&&<p>暂无可用样石。可关闭「仅用背包可用材料」，按已验收工艺绘图。</p>}
  </div>
}

function Editor({d,update}:{d:JewelDesign;update:(v:JewelDesign)=>void}){
  const choices=jewelFacetChoices(d.effect)
  const pattern=jewelPattern(d.effect)
  const error=jewelDesignIssue(d)
  return <>
    <label className="sa-block">作品名
      <input maxLength={40} placeholder="为这颗宝石命名" value={d.name} onChange={e=>update({...d,name:e.target.value})}/>
    </label>
    <div className="sa-fields">
      <label>色泽（选填）<input maxLength={18} placeholder="青黛" value={d.color??''} onChange={e=>update({...d,color:e.target.value})}/></label>
      {!!choices.length&&<label>实际切面
        <select value={d.facet} disabled={choices.length===1} onChange={e=>update({...d,facet:e.target.value as JewelFacet})}>
          {choices.map(f=><option key={f} value={f}>{jewelFacets[f]}</option>)}
        </select>
      </label>}
    </div>
    <label className="sa-block">外观、用途与取舍
      <textarea maxLength={180} rows={3} value={d.description} placeholder="留下什么，又舍弃什么？不写增益数值。"
        onChange={e=>update({...d,description:e.target.value})}/>
    </label>
    {pattern&&<div className="sa-effect"><strong>实际工艺 · {pattern.name}</strong>
      <div>{pattern.description}</div><div>{pattern.limit}</div>
      <small>用料　{pattern.materials}。数值和费用按正式工单核验。</small>
    </div>}
    {error&&<p className="jw-warn">{error}</p>}
  </>
}

export function JewelAiDesk({s,planId,usePlan:choosePlan,run}:JewelProps){
  const profile=useSettings(state=>state.recipeAi)
  const {enabled,count,inventory}=profile
  const fighting=useCombat(state=>state.battle.active)
  useItems(state=>inventory?state.items:undefined)
  const [mode,setMode]=useState<JewelPrint['source']>('custom')
  const [arm,setArm]=useState<JewelBranch>()
  const [baseId,setBaseId]=useState(planId)
  const [parentId,setParentId]=useState('')
  const [preset,setPreset]=useState<JewelFacet|''>('')
  const [title,setTitle]=useState('')
  const [intent,setIntent]=useState('')
  const [stockIds,setStockIds]=useState<string[]>([])
  const [revision,setRevision]=useState('')
  const [lockLook,setLockLook]=useState(false)
  const [lockFacet,setLockFacet]=useState(true)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [inspect,setInspect]=useState(false)
  const [batch,setBatch]=useState<JewelBatch>()
  const [pages,setPages]=useState<Page[]>([])
  const [index,setIndex]=useState(0)
  const [latest,setLatest]=useState('')
  const pending=useRef<AbortController|null>(null)
  useEffect(()=>()=>pending.current?.abort(),[])
  useEffect(()=>{if(!inventory)setStockIds([])},[inventory])
  if(!jewelActive())return null

  const manual=mode==='manual'
  const learned=jewelDesigns()
  const branch=arm??((learned.find(p=>p.id===baseId)??learned[0])?.id[0] as JewelBranch|undefined)??'c'
  const allowed=learned.filter(p=>p.id[0]===branch)
  const versions=s.prints.filter(v=>allowed.some(p=>p.id===v.effect))
  const parent=versions.find(v=>v.id===parentId)
  const plan=allowed.find(p=>p.id===(parent?.effect??baseId))??(manual||allowed.length===1?allowed[0]:undefined)
  const cuts=plan?jewelFacetChoices(plan.id):[]
  const page=pages[index]
  const locked=fighting||s.pause||(!manual&&!enabled)
  const picks=pages.flatMap((p,i)=>p.selected?[{index:i,draft:p.draft}]:[])
  const verified=!!batch&&picks.length>0&&picks.every(p=>!jewelDesignIssue(p.draft)&&batch.passed(p.index,p.draft))
  const passing=!!(batch&&page&&batch.passed(index,page.draft))
  const issue=page?jewelDesignIssue(page.draft):''
  let estimate=''
  if(passing&&page&&batch&&!locked&&!issue){
    try{estimate=batch.estimate({index,draft:page.draft})}catch(e){estimate=problem(e)}
  }
  const request:JewelRequest={source:mode==='custom'?'custom':'ai',branch,effect:page?.draft.effect??plan?.id,parentId:parent?.id,
    presetFacet:!page&&cuts.length>1&&preset?preset:undefined,title,intent,previous:page?.draft,revision,lockFacet,lockLook,stockIds}
  let payload=''
  if(inspect&&!locked&&!manual){
    try{payload=JSON.stringify(previewJewelRequest(request),null,2)}catch(e){payload=problem(e)}
  }
  function cancel(){
    pending.current?.abort()
    pending.current=null
    setBusy(false)
    setMessage('已取消生成')
  }
  function clear(){
    cancel()
    setPages([])
    setIndex(0)
    setBatch(undefined)
    setInspect(false)
    setRevision('')
    setMessage('')
    setLatest('')
  }
  function update(fields:Partial<Page>,at=index){
    setPages(old=>old.map((p,i)=>at===i?{...p,...fields}:p))
    setMessage('')
  }
  function open(sheets:JewelBatch){
    setBatch(sheets)
    setPages(sheets.drafts.map((draft,i)=>({draft,selected:i===0,history:[]})))
    setInspect(false)
    setIndex(0)
    setLatest('')
    setMessage('')
  }
  async function start(){
    if(locked||pending.current)return
    const controller=new AbortController()
    pending.current=controller
    setBusy(true)
    setMessage('')
    try{
      batch?.check()
      const sheets=manual?drawJewel(plan?.id??'',parent?.id):await generateJewel(request,controller.signal)
      if(controller.signal.aborted)return
      if(batch&&page){
        update({draft:sheets.drafts[0],history:[...page.history,page.draft]})
        setRevision('')
        setInspect(false)
      }else open(sheets)
    }catch(e){if(!controller.signal.aborted)setMessage(problem(e))}
    finally{if(!controller.signal.aborted){pending.current=null;setBusy(false)}}
  }
  function restore(i:number){
    try{
      const sheets=openJewelDraft(i)
      clear()
      setMode('manual')
      setArm(sheets.drafts[0].effect[0] as JewelBranch)
      setBaseId(sheets.drafts[0].effect)
      setPreset('')
      setParentId(s.drafts?.[i]?.parent??'')
      open(sheets)
    }catch(e){setMessage(problem(e))}
  }
  function finish(saveOnly:boolean){
    if(!batch||!page||locked||busy)return
    try{
      const result=saveOnly?batch.storeDraft({index,draft:page.draft}):batch.accept(picks)
      clear()
      setPreset('')
      setTitle('')
      setParentId('')
      setStockIds([])
      setMessage(result)
      if(!saveOnly){
        setIntent('')
        setLatest(jewelState()?.prints.at(-1)?.id??'')
      }
    }catch(e){setMessage(problem(e))}
  }
  return <section className="smith-ai" aria-label="宝石设计图">
    {!batch&&<>
      <div className="sa-tabs">{(Object.keys(ways) as JewelPrint['source'][]).map(k=>
        <button type="button" key={k} aria-pressed={mode===k} disabled={busy} onClick={()=>{setMode(k);setInspect(false);setMessage('')}}>{ways[k]}</button>
      )}</div>
      {!!s.drafts?.length&&<details className="sa-settings">
        <summary>本存档草图簿 · {s.drafts.length} / 16</summary>
        {s.drafts.map((v,i)=><div className="sa-row" key={i}>
          <small>{v.name} · {jewelPattern(v.effect)?.name}</small>
          <button type="button" disabled={busy||fighting||s.pause} onClick={()=>restore(i)}>继续手绘</button>
          <button type="button" disabled={busy||fighting||s.pause} onClick={()=>run(()=>discardJewelDraft(i,s.revision))}>删除草图</button>
        </div>)}
      </details>}
      {!manual&&<details className="sa-settings" open={!enabled}>
        <summary>共用生成设置　{enabled?'每次 '+count+' 份 · '+(inventory?'手选样石':'不发背包'):'未开启'}</summary>
        <RecipeAiSettingsPanel compact jewel/>
      </details>}
      <fieldset className="sa-form" disabled={busy}>
        <legend>从已验收的工艺起稿</legend>
        <div className="sa-fields">
          <label>分支<select value={branch} onChange={e=>{setArm(e.target.value as JewelBranch);setBaseId('');setParentId('');setPreset('');setMessage('')}}>
            {Object.entries(branches).map(([k,v])=><option value={k} key={k}>{v}</option>)}
          </select></label>
          <label>母图<select disabled={!!parent||!allowed.length} value={plan?.id??''} onChange={e=>{setBaseId(e.target.value);setPreset('')}}>
            {!allowed.length&&<option value="">本脉暂无母图</option>}
            {!manual&&allowed.length>1&&<option value="">让 AI 匹配本脉工艺</option>}
            {allowed.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        </div>
        {!allowed.length&&<p>请到图谱领取工会试样并验收本脉主图。</p>}
        {!!versions.length&&<label className="sa-block">修订旧图 · 另存新版
          <select value={parent?.id??''} onChange={e=>{setParentId(e.target.value);setPreset('')}}>
            <option value="">从母图开始</option>
            {versions.map(v=><option key={v.id} value={v.id}>{v.name} · 第 {v.version} 版</option>)}
          </select>
        </label>}
        {parent&&<small>{parent.description}　旧版不改。更换切面需重新试验，换色或改故事可沿用验收。</small>}
        {plan&&<div className="sa-effect">{plan.description}<br/>{plan.limit}<br/><small>{plan.materials}</small></div>}
        {!manual&&cuts.length>1&&<label className="sa-block">指定起稿部位与切面
          <select value={preset} onChange={e=>setPreset(e.target.value as JewelFacet|'')}>
            <option value="">允许 AI 在可用切面中选择</option>
            {cuts.map(f=><option key={f} value={f}>{jewelFacets[f]}</option>)}
          </select>
        </label>}
        {!manual&&inventory&&<SelectStock ids={stockIds} change={setStockIds}/>}
        {mode==='custom'&&<label className="sa-block">指定作品名（填后只出一稿）
          <input value={title} maxLength={40} onChange={e=>setTitle(e.target.value)} placeholder="例如，雾港余光"/>
        </label>}
        {!manual&&<label className="sa-block">{mode==='custom'?'我的构想 · 作品用途与代价':'绘制偏好（可留空）'}
          <textarea value={intent} maxLength={400} rows={3} onChange={e=>setIntent(e.target.value)} placeholder={examples[branch]}/>
        </label>}
      </fieldset>
      <div className="sa-row"><small>{manual?'全程离线，先做正反试样，再署名收图。':'点击才会调用模型，可能计费。'+(inventory?'只附手选石的品级、属性、部位、内置套系及晶脂数。':'不发送背包内容。')}</small>
        {!busy&&<button type="button" className="sa-yes" onClick={start}
          disabled={locked||!allowed.length||mode==='custom'&&!intent.trim()||!manual&&inventory&&!stockIds.length}>
          {manual?'开始手绘':mode==='custom'?'绘制自创宝石':'生成 '+(parent?1:count)+' 份候选'}
        </button>}
      </div>
    </>}
    {batch&&page&&<>
      <div className="sa-row"><strong>{ways[mode]} · {branches[branch]}</strong>
        <button type="button" disabled={busy} onClick={clear}>返回起稿</button></div>
      {!manual&&intent&&<small>构想　{intent}</small>}
      {!!batch.skipped.length&&<p className="jw-warn">部分方案已略过　{[...new Set(batch.skipped)].join('、')}</p>}
      {pages.length>1&&<div className="sa-options">{pages.map((p,i)=><div key={i}>
        <label><input type="checkbox" checked={p.selected} disabled={busy} onChange={e=>update({selected:e.target.checked},i)}/>收录</label>
        <button type="button" aria-pressed={index===i} disabled={busy}
          onClick={()=>{setIndex(i);setMessage('');setRevision('')}}>
          {p.draft.name} · {batch.passed(i,p.draft)?'已验':'待试'}
        </button></div>)}</div>}
      <fieldset className="sa-form" disabled={locked||busy}>
        <legend>候选 {index+1} · 第 {page.history.length+1} 稿</legend>
        <Editor d={page.draft} update={draft=>update({draft})}/>
        {!manual&&<>
          <label className="sa-block">AI 改稿 · 保留名称、母图与已选用料
            <textarea rows={2} maxLength={300} value={revision} onChange={e=>setRevision(e.target.value)} placeholder="把蓝光改成哑光，保留腰线。"/>
          </label>
          <div className="sa-row">
            <label><input type="checkbox" checked={lockLook} onChange={e=>setLockLook(e.target.checked)}/>锁外观</label>
            {!!page.draft.facet&&<label><input type="checkbox" checked={lockFacet} onChange={e=>setLockFacet(e.target.checked)}/>锁切面</label>}
            <button type="button" disabled={!revision.trim()||!!issue} onClick={start}>AI 改这一稿</button>
          </div>
          <small>改稿仅发送本稿与修改要求、原有授权范围，可能计费。</small>
        </>}
        {!!page.history.length&&<button type="button" onClick={()=>update({draft:page.history[page.history.length-1],history:page.history.slice(0,-1)})}>还原上一稿</button>}
        <div className="sa-row"><button type="button" disabled={!!issue}
          onClick={()=>{try{batch.test({index,draft:page.draft});update({})}catch(e){setMessage(problem(e))}}}>正反试样</button>
          <button type="button" disabled={!!issue} onClick={()=>finish(true)}>暂存这一稿</button>
        </div>
        {passing&&<div className="sa-effect"><strong>工会试样 · 已验收</strong>
          {jewelTrial(page.draft).map((line,i)=><div key={i}>{i?'反例　':'正例　'}{line}</div>)}
          {estimate&&<p>手选样石 · 本地核价　{estimate}</p>}
          <small>试样不扣料、不产生成石。更换切面后重验。</small></div>}
      </fieldset>
      <div className="sa-row"><small>署名　{jewelMaker()}。新稿请逐张试样，收图后再去工坊正式制作。</small>
        <button type="button" className="sa-yes" disabled={locked||busy||!verified} onClick={()=>finish(false)}>署名收录 {picks.length} 张</button>
      </div>
    </>}
    {!manual&&!locked&&<div>
      <button type="button" aria-expanded={inspect} onClick={()=>setInspect(!inspect)}>{inspect?'收起预览':'预览本次发送数据'}</button>
      {inspect&&<pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">{payload}</pre>}
    </div>}
    {busy&&<div className="sa-row"><small>正在绘图…</small><button type="button" onClick={cancel}>取消生成</button></div>}
    {locked&&<p>{fighting?'战斗中仅可查阅。':s.pause?'请先恢复宝石研习。':'生成已关闭，可直接选择离线手绘。'}</p>}
    <div role="status">{message}</div>
    {latest&&<button type="button" onClick={()=>choosePlan(latest)}>用刚收录的设计开工</button>}
  </section>
}
