import { useEffect, useRef, useState } from 'react'
import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useItems } from '../store/itemStore'
import { useSettings } from '../store/settingsStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { enchantActive, enchantMaker, enchantState, enchantTier } from '../systems/enchant'
import { drawEnchant, enchantDesigns, generateEnchant, previewEnchantRequest, type EtBatch, type EtRequest } from '../systems/enchantAi'
import { etChecks, etDraftIssue, etLimits, etPattern, etTargetNames, etWeatherNames, hasExtraConditions, hasTargetChoice, type EtDraft } from '../systems/enchantAiRules'
import type { EnchantBranch, EnchantPlan, EnchantPrint } from '../systems/enchantTypes'
import { RecipeAiSettingsPanel } from './RecipeAiSettings'
import './SmithAiDesk.css'

const ways = {custom:'AI 自创附魔',ai:'AI 生成图纸',manual:'离线手绘'}
const branches = {q:'器纹师',n:'赋能师',f:'符契师'}
const examples = {
  q:'给常走雨路的信使做一件便于识别的护具纹，缝线要看得出来自老裁缝的手艺。',
  n:'给渡船的旧钩刀留一格霜开闸，雨天才能出刀，刀柄留一小片蓝光。',
  f:'交给夜航船工的信物，隔着手套也能辨出朝向，不让外人知道名字。',
}
type Page = {draft:EtDraft; selected:boolean; history:EtDraft[]}
const issue=(e:unknown)=>e instanceof Error?e.message:'未完成附魔设计，请重新检查'

function PlanNote({p,d}:{p:EnchantPlan;d?:EtDraft}) {
  return <div className="sa-effect">
    <strong>实际工艺 · {p.name}　{p.slot}</strong>
    <div>{p.description}</div>
    <div>{etLimits(d??p)}</div>
    <small>固定用料　{p.materials.map(m=>m.name+' ×'+m.qty).join('、')}</small>
  </div>
}

function EtEditor({draft,change}:{draft:EtDraft;change:(draft:EtDraft)=>void}) {
  const base=etPattern(draft.effect)
  if(!base)return <p>缺少母图</p>
  const combat=hasExtraConditions(base.id)
  const [positive,negative]=etChecks(draft)
  const level=enchantTier()
  const error=etDraftIssue(draft,level)
  return <>
    <label className="sa-block">作品名
      <input maxLength={40} value={draft.name} placeholder="例如，潮下青灯" onChange={e=>change({...draft,name:e.target.value})}/>
    </label>
    <label className="sa-block">外观和用途 · 不会额外增加数值
      <textarea rows={3} value={draft.description} maxLength={180} placeholder="写下纹样、使用者和舍弃的用途。"
        onChange={e=>change({...draft,description:e.target.value})}/>
    </label>
    {combat&&<div className="sa-fields">
      {!base.weather&&<label>附加天气条件
        <select value={draft.weather??''} disabled={draft.reserve===2}
          onChange={e=>change({...draft,weather:e.target.value as EtDraft['weather']||undefined})}>
          <option value="">天气不限</option>
          {Object.entries(etWeatherNames).map(([id,name])=><option key={id} value={id}>只在{ name }</option>)}
        </select>
      </label>}
      {hasTargetChoice(base.id)&&!base.target&&<label>目标条件{level<2?' · 专家开放':''}
        <select value={draft.target??''} disabled={level<2||draft.reserve===2}
          onChange={e=>change({...draft,target:e.target.value as EtDraft['target']||undefined})}>
          <option value="">目标不限</option>
          {Object.entries(etTargetNames).map(([id,name])=><option key={id} value={id}>目标{ name }</option>)}
        </select>
      </label>}
      {base.id==='n1'&&<label>留给水闸
        <select value={draft.reserve??''} onChange={e=>{
          const reserve=e.target.value===''?undefined:Number(e.target.value)
          change(reserve===2?{...draft,reserve,weather:undefined,target:undefined}:{...draft,reserve})
        }}>
          <option value="">装配时再选</option>
          <option value={0}>不留，战斗两格</option>
          <option value={1}>留一格，战斗一格</option>
          <option value={2}>两格全留，移除攻击条件</option>
        </select>
      </label>}
    </div>}
    <PlanNote p={base} d={draft}/>
    <small>正样　{positive}<br/>反样　{negative}</small>
    {error&&<p className="et-warn">{error}</p>}
  </>
}

export function EnchantAiDesk() {
  useCharacters(s=>s.characters.B1)
  useSubProfTree(s=>s.progress.B1)
  const {enabled,count,inventory}=useSettings(s=>s.recipeAi)
  const fighting=useCombat(s=>s.battle.active)
  const [mode,setMode]=useState<EnchantPrint['source']>('custom')
  const [arm,setArm]=useState<EnchantBranch>()
  const [selected,setSelected]=useState('')
  const [parentId,setParentId]=useState('')
  const [title,setTitle]=useState('')
  const [intent,setIntent]=useState('')
  const [revision,setRevision]=useState('')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [inspect,setInspect]=useState(false)
  const [batch,setBatch]=useState<EtBatch>()
  const [pages,setPages]=useState<Page[]>([])
  const [index,setIndex]=useState(0)
  const pending=useRef<AbortController|null>(null)
  useItems(s=>inventory&&inspect?s.items:undefined)
  useEffect(()=>()=>pending.current?.abort(),[])
  const state=enchantState()
  if(!state||!enchantActive())return null
  const manual=mode==='manual'
  const learned=enchantDesigns()
  const branch=arm??(learned[0]?.id[0] as EnchantBranch|undefined)??'n'
  const allowed=learned.filter(p=>p.id.startsWith(branch))
  const versions=state.prints.filter(p=>allowed.some(v=>p.effect===v.id))
  const parent=versions.find(p=>p.id===parentId)
  const plan=allowed.find(p=>p.id===(parent?.effect??selected))??(manual||allowed.length===1?allowed[0]:undefined)
  const locked=fighting||state.pause||(!manual&&!enabled)
  const page=pages[index]
  const picks=pages.flatMap((p,i)=>p.selected?[{index:i,draft:p.draft}]:[])
  const request:EtRequest={source:mode==='custom'?'custom':'ai',branch,effect:plan?.id,parentId:parent?.id,intent,title,
    previous:page?.draft,revision}
  let sent=''
  if(inspect&&!manual&&!locked){
    try{sent=JSON.stringify(previewEnchantRequest(request),null,2)}catch(e){sent=issue(e)}
  }
  function cancel(){
    pending.current?.abort()
    pending.current=null
    setBusy(false)
    setMessage('已取消本次绘图')
  }
  function discard() {
    cancel()
    setIndex(0)
    setBatch(undefined)
    setPages([])
    setInspect(false)
    setMessage('')
    setRevision('')
  }
  function update(change:Partial<Page>,at=index){
    setPages(prev=>prev.map((v,i)=>i===at?{...v,...change}:v))
    setMessage('')
  }
  async function draw(){
    if(pending.current||locked)return
    const controller=new AbortController()
    pending.current=controller
    setBusy(true)
    setMessage('')
    try{
      batch?.check()
      const sheets=manual?drawEnchant(plan?.id??'',parent?.id):await generateEnchant(request,controller.signal)
      if(controller.signal.aborted)return
      if(batch&&page){
        update({draft:sheets.drafts[0],history:[...page.history,page.draft]})
        setRevision('')
      }else{
        setBatch(sheets)
        setPages(sheets.drafts.map((d,i)=>({draft:d,selected:i===0,history:[]})))
      }
      setInspect(false)
    }catch(e){if(!controller.signal.aborted)setMessage(issue(e))}
    finally{if(!controller.signal.aborted){pending.current=null;setBusy(false)}}
  }
  function accept(){
    if(!batch||locked||busy)return
    try{
      const receipt=batch.accept(picks)
      discard()
      setIntent('')
      setTitle('')
      setParentId('')
      setMessage(receipt)
    }catch(e){setMessage(issue(e))}
  }

  return <section className="smith-ai" aria-label="附魔图纸设计">
    {!batch&&<>
      <div className="sa-tabs">{(Object.keys(ways) as EnchantPrint['source'][]).map(k=>
        <button key={k} type="button" aria-pressed={mode===k} disabled={busy}
          onClick={()=>{setMode(k);setMessage('');setInspect(false)}}>{ways[k]}</button>)}</div>
      {!manual&&<details className="sa-settings" open={!enabled}>
        <summary>共用生成设置　{enabled?'每次 '+count+' 份 · '+(inventory?'仅授权材料':'按已学母图'):'未开启'}</summary>
        <RecipeAiSettingsPanel compact/>
      </details>}
      <fieldset className="sa-form" disabled={busy}>
        <legend>选定已验收母图</legend>
        <div className="sa-fields">
          <label>附魔分支
            <select value={branch} onChange={e=>{setArm(e.target.value as EnchantBranch);setParentId('');setSelected('');setMessage('')}}>
              {Object.entries(branches).map(([id,name])=><option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label>参考工艺
            <select value={plan?.id??''} disabled={!!parent||!allowed.length} onChange={e=>setSelected(e.target.value)}>
              {!allowed.length&&<option value="">暂无合格图样</option>}
              {!manual&&allowed.length>1&&<option value="">AI 从已验收图中匹配</option>}
              {allowed.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}
            </select>
          </label>
        </div>
        {!!versions.length&&<label className="sa-block">修订旧作 · 保留原件和旧版
          <select value={parent?.id??''} onChange={e=>setParentId(e.target.value)}>
            <option value="">从母图重新起稿</option>
            {versions.map(v=><option key={v.id} value={v.id}>{v.name} · 第 {v.version} 版</option>)}
          </select>
        </label>}
        {parent&&<small>{parent.description}<br/>{etLimits(parent)}。修改工序要重新验收，仅换名换色可沿用原验收。</small>}
        {plan&&<PlanNote p={plan}/>}
        {!allowed.length&&<p>先到图谱领取本分支的试样，完成对照并验收后再来。</p>}
        {mode==='custom'&&<label className="sa-block">指定作品名（选填，指定后只绘一份）
          <input maxLength={40} value={title} placeholder="例如，潮下青灯" onChange={e=>setTitle(e.target.value)}/>
        </label>}
        {!manual&&<label className="sa-block">{mode==='custom'?'我的构想 · 触发条件、希望保留的用途和纹样':'寻图偏好（选填）'}
          <textarea rows={3} maxLength={400} value={intent} placeholder={examples[branch]} onChange={e=>setIntent(e.target.value)}/>
        </label>}
      </fieldset>
      <div className="sa-row">
        <small>{manual?'选好母图后，自行绘制纹样和限制。全程离线。':'发送构想和已验收的参考工艺。'+(inventory?'附授权材料清单。':'不发送背包。')+'调用可能计费。'}</small>
        {!busy&&<button type="button" className="sa-yes" disabled={locked||!allowed.length||(mode==='custom'&&!intent.trim())}
          onClick={draw}>{manual?'开始手绘':mode==='custom'?'按构想绘制附魔图':'生成 '+(parent?1:count)+' 份候选'}</button>}
      </div>
    </>}
    {batch&&page&&<>
      <div className="sa-row"><strong>{ways[mode]} · {branches[branch]}</strong>
        <button type="button" disabled={busy} onClick={discard}>返回起稿</button></div>
      {intent&&!manual&&<p>原意　{intent}</p>}
      {!!batch.skipped.length&&<p>略过部分候选　{[...new Set(batch.skipped)].join('、')}</p>}
      {pages.length>1&&<div className="sa-options">{pages.map((p,i)=><div key={i}>
        <label><input type="checkbox" checked={p.selected} disabled={busy} onChange={e=>update({selected:e.target.checked},i)}/>收录</label>
        <button type="button" aria-pressed={index===i} disabled={busy} onClick={()=>{setIndex(i);setRevision('');setMessage('')}}>
          {p.draft.name||'未命名'} · {etPattern(p.draft.effect)?.name}
        </button>
      </div>)}</div>}
      <fieldset className="sa-form" disabled={busy||locked}>
        <legend>候选 {index+1} · 第 {page.history.length+1} 稿</legend>
        <EtEditor draft={page.draft} change={draft=>update({draft})}/>
        {!manual&&<>
          <label className="sa-block">AI 改稿 · 锁定当前名称、工艺和限制
            <textarea maxLength={300} rows={2} value={revision} onChange={e=>setRevision(e.target.value)} placeholder="把潮纹改成一小块缆绳上的蓝色绣记。"/>
          </label>
          <div className="sa-row"><small>发送本稿与修改要求，生成一份改稿，可能计费。</small>
            <button type="button" disabled={!revision.trim()||!!etDraftIssue(page.draft,enchantTier())} onClick={draw}>修改本稿</button></div>
        </>}
        {!!page.history.length&&<div className="sa-effect">
          <small>上一稿　{page.history.at(-1)?.description}</small>
          <button type="button" onClick={()=>{update({draft:page.history.at(-1)!,history:page.history.slice(0,-1)});setRevision('')}}>还原上一稿</button>
        </div>}
      </fieldset>
      <div className="sa-row"><small>本人署名　{enchantMaker()}。新工序需到图谱完成验收，本次不扣材料。</small>
        <button type="button" className="sa-yes" disabled={busy||locked||!picks.length} onClick={accept}>收录 {picks.length} 张至图谱</button>
      </div>
    </>}
    {!manual&&!locked&&<div>
      <button type="button" aria-expanded={inspect} onClick={()=>setInspect(!inspect)}>{inspect?'收起发送预览':'预览本次发送数据'}</button>
      {inspect&&<pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">{sent}</pre>}
    </div>}
    {busy&&<div className="sa-row"><small>正在绘图…</small><button type="button" onClick={cancel}>取消生成</button></div>}
    {locked&&<small>{fighting?'战斗中仅可查阅。':state.pause?'请先恢复附魔研习。':'AI 生成已关闭，仍可选择离线手绘。'}</small>}
    <div role="status">{message}</div>
  </section>
}
