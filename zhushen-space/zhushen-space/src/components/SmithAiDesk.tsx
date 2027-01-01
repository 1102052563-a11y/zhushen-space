import { useEffect, useRef, useState } from 'react'
import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useItems } from '../store/itemStore'
import { usePlayer } from '../store/playerStore'
import { useSettings } from '../store/settingsStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { smithActive, smithAvailablePlans } from '../systems/smith'
import { recipeAiStock } from '../systems/recipeAi'
import { generateSmithDesigns, inspectSmithStock, startManualBlueprint, type SmithSheet } from '../systems/smithAi'
import { smithDraftIssue } from '../systems/smithAiRules'
import type { SmithDraft, SmithPlan, SmithSlot } from '../systems/smithCatalog'
import { RecipeAiSettingsPanel } from './RecipeAiSettings'
import './SmithAiDesk.css'

const ways = { custom:'AI 自创蓝图', ai:'AI 生成图纸', manual:'手绘蓝图' }
const slots: SmithSlot[] = ['武器', '防具', '饰品']
const examples: Record<SmithSlot, string> = {
  武器: '给左手受过伤的守桥人做一柄短剑。保留女儿刻字的铜扣，宁可牺牲锋利度也要握得稳。',
  防具: '给峡谷里的信使做一件便于攀爬的轻甲，护住牵绳的一侧，避免甲片在潜行时碰响。',
  饰品: '给夜行药师做一只可单手打开的药囊扣。雨中戴着手套也能摸到机关，不用发光材料。',
}
const designError = (e: unknown) => e instanceof Error ? e.message : '未能完成蓝图，请重试'
type Page = { draft: SmithDraft; versions: SmithDraft[]; selected: boolean }

export function SmithAiDesk({ charId }: { charId:string }) {
  useCharacters(s => s.characters[charId])
  useSubProfTree(s => s.progress[charId])
  const { enabled, inventory, count } = useSettings(s => s.recipeAi)
  const fighting = useCombat(s => s.battle.active)
  const [mode, setMode] = useState<SmithDraft['source']>('custom')
  const [slot, setSlot] = useState<SmithSlot>('武器')
  const [pattern, setPattern] = useState('')
  const [intent, setIntent] = useState('')
  const [title, setTitle] = useState('')
  const [core, setCore] = useState('')
  const [revision, setRevision] = useState('')
  const [selected, setSelected] = useState(0)
  const [pages, setPages] = useState<Page[]>([])
  const [batch, setBatch] = useState<SmithSheet>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useItems(s => mode === 'custom' && inventory ? s.items : undefined)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  // 从背包指定的主材不能在撤回授权后当成玩家手填的文字再发送。
  useEffect(() => { setCore('') }, [inventory])
  const manual = mode === 'manual'
  if (charId !== 'B1' || !smithActive(charId)) return null
  const plans = smithAvailablePlans(charId)
  const allowed = plans.filter(p => p.category === slot)
  const plan = allowed.find(p => p.effect === pattern) ?? (manual || allowed.length === 1 ? allowed[0] : undefined)
  const page = pages[selected]
  const choices = pages.flatMap((p, index) => p.selected ? [{index, draft:p.draft}] : [])
  const locked = fighting || (!manual && !enabled)
  const source = page?.draft.source ?? mode
  const active = plans.find(p => page && p.effect === page.draft.effect && p.category === page.draft.category)
  function cancel() {
    pending.current?.abort()
    pending.current = null
    setBusy(false)
    setMessage('已取消本次请求')
  }
  function discard() {
    cancel()
    setSelected(0)
    setBatch(undefined)
    setPages([])
    setRevision('')
    setMessage('')
  }
  function update(change: Partial<Page>, at = selected) {
    setPages(rows => rows.map((p, i) => i === at ? { ...p, ...change } : p))
    setMessage('')
  }
  async function generate() {
    if (pending.current || locked) return
    setMessage('')
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    try {
      batch?.check()
      const sheet = mode === 'manual' ? startManualBlueprint(charId, plan?.effect ?? '') :
        await generateSmithDesigns(charId, {
          source:mode, category:slot, intent, title, core, effect:plan?.effect, previous:page?.draft, revision,
        }, controller.signal)
      if (controller.signal.aborted) return
      if (page && batch) {
        // 只换所选版本。原稿和其他方案保留，最终仍由第一批的授权快照验收。
        update({ draft:sheet.drafts[0], versions:[...page.versions, page.draft] })
        setRevision('')
      } else {
        setBatch(sheet)
        setPages(sheet.drafts.map((draft, i) => ({ draft, selected:i === 0, versions:[] })))
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage(designError(error))
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setBusy(false)
      }
    }
  }
  function accept() {
    if (!batch || busy || locked) return
    try {
      const saved = batch.accept(choices)
      discard()
      setIntent('')
      setTitle('')
      setCore('')
      setMessage('已收录至锻造图纸簿 · ' + saved.join('、') + '。可在工坊备料试制。')
    } catch (error) { setMessage(designError(error)) }
  }

  return <section className="smith-ai" aria-label="锻造蓝图设计">
    {!batch && <div className="sa-tabs">
      {(Object.keys(ways) as SmithDraft['source'][]).map(kind =>
        <button type="button" key={kind} disabled={busy} aria-pressed={mode === kind}
          onClick={() => { setMode(kind); setMessage('') }}>{ways[kind]}</button>)}
    </div>}
    {!manual && !batch && <details className="sa-settings" open={!enabled}>
      <summary>共用生成设置　{enabled ? '每次 ' + count + ' 份 · ' + (inventory ? '背包选料' : '自拟选料') : '未开启'}</summary>
      <RecipeAiSettingsPanel compact/>
    </details>}
    {!batch && <>
      <div className="sa-fields">
        <label>装备部位
          <select value={slot} disabled={busy} onChange={e => { setSlot(e.target.value as SmithSlot); setPattern(''); setMessage('') }}>
            {slots.map(s => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label>已学工艺
          <select value={plan?.effect ?? ''} disabled={busy || !allowed.length} onChange={e => setPattern(e.target.value)}>
            {!allowed.length && <option value="">暂无可用工艺</option>}
            {!manual && allowed.length > 1 && <option value="">由 AI 从已学工艺中匹配</option>}
            {allowed.map(p => <option value={p.effect} key={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      {!!plan && <PlanNote plan={plan}/>}
      {!allowed.length && <p>请先学习该部位的一项工艺，或更换部位。</p>}
      {mode === 'custom' && <div className="sa-fields">
        <label>我来命名（选填）
          <input type="text" value={title} disabled={busy} maxLength={40} placeholder="指定名称后仅绘一份"
            onChange={e => setTitle(e.target.value)}/>
        </label>
        <label>指定主材（选填）
          {inventory ? <select disabled={busy} value={core} onChange={e => setCore(e.target.value)}>
            <option value="">交给 AI 选料</option>
            {[...recipeAiStock()].map(([name,qty]) => <option key={name} value={name}>{name} × {qty}</option>)}
          </select> : <input type="text" value={core} disabled={busy} maxLength={40} placeholder="例如，精铁锭"
            onChange={e => setCore(e.target.value)}/>}
        </label>
      </div>}
      {!manual && <label className="sa-block">
        <span>{mode === 'custom' ? '我的构想 · 写下使用者、场景、需要保留的细节和可接受的代价' : '设计偏好（选填）'}</span>
        <textarea rows={3} value={intent} maxLength={400} placeholder={examples[slot]} disabled={busy}
          onChange={e => setIntent(e.target.value)}/>
      </label>}
      <div className="sa-row">
        {manual ? <small>按参考配比起稿，全程无需联网。</small> :
          <small>发送设计要求和已学工艺{inventory ? '，并附授权材料清单' : '，不发送背包清单'}。调用可能计费。</small>}
        {!busy && <button type="button" className="sa-yes" onClick={generate}
          disabled={locked || !allowed.length || (mode === 'custom' && !intent.trim())}>
          {manual ? '开始手绘' : mode === 'custom' ? '按构想绘制蓝图' : '生成 ' + count + ' 份草案'}
        </button>}
      </div>
    </>}
    {batch && page && <>
      <div className="sa-row"><strong>{ways[source]}　·　{slot}</strong>
        <button type="button" disabled={busy} onClick={discard}>放弃草案，返回设计</button>
      </div>
      {!!batch.skipped.length && <p>已略过 {batch.skipped.length} 份 · {Array.from(new Set(batch.skipped)).join('、')}</p>}
      {pages.length > 1 && <div className="sa-options">
        {pages.map((row, i) => <div key={i} data-active={selected === i}>
          <label><input type="checkbox" disabled={busy} checked={row.selected}
            onChange={e => update({ selected:e.target.checked }, i)}/>收录</label>
          <button type="button" aria-pressed={selected === i} disabled={busy}
            onClick={() => { setSelected(i); setRevision(''); setMessage('') }}>
            {row.draft.name || '未命名'} · {row.draft.effect}
          </button>
        </div>)}
      </div>}
      <fieldset className="sa-form" disabled={busy || locked}>
        <legend>设计稿 {selected + 1}　·　第 {page.versions.length + 1} 版</legend>
        <Editor draft={page.draft} plan={active} update={draft => update({ draft })}
          requireStock={!manual && inventory}/>
        {!manual && <>
          <label className="sa-block">让 AI 修改本稿
            <textarea rows={2} maxLength={300} value={revision} placeholder="保留原名和工艺，把装饰换成更轻的铜丝。"
              onChange={e => setRevision(e.target.value)}/>
          </label>
          <div className="sa-row">
            {page.versions.length > 0 && <button type="button" onClick={() => {
              update({draft:page.versions[page.versions.length - 1], versions:page.versions.slice(0, -1)})
              setRevision('')
            }}>还原上一版</button>}
            <small>发送当前稿与修改要求，生成一份改稿，可能计费。</small>
            <button type="button" disabled={!revision.trim() || !!smithDraftIssue(page.draft)} onClick={generate}>按要求改稿</button>
          </div>
        </>}
      </fieldset>
      <div className="sa-row">
        <small>{choices.length ? '待收录 · ' + choices.map(c => c.draft.name || '未命名').join('、') : '请选择要收录的草案'}。收录不扣料，未选稿将丢弃。</small>
        <button type="button" className="sa-yes" onClick={accept}
          disabled={busy || locked || !choices.length || choices.some(c => !!smithDraftIssue(c.draft))}>
          确认收录 {choices.length} 份
        </button>
      </div>
    </>}
    {busy && <button type="button" onClick={cancel}>取消生成</button>}
    <p role="status">{fighting ? '战斗中只可查看蓝图' : busy ? '正在设计，离开蓝图页将取消本次请求…' :
      batch && !manual && !enabled ? '授权已关闭，请返回设计后重新生成' : message}</p>
  </section>
}

function PlanNote({ plan }: { plan:SmithPlan }) {
  const min = Math.ceil(plan.materials.reduce((n, m) => n + m.qty, 0) / 2)
  return <div className="sa-effect">
    <strong>{plan.name} · 实装工艺</strong>
    <span>{plan.description}</span>
    <small>需 2 至 7 种材料，共至少 {min} 份。首项为主材。</small>
  </div>
}

function Editor({ draft, plan, update, requireStock }: {
  draft:SmithDraft; plan?:SmithPlan; update:(draft:SmithDraft) => void; requireStock:boolean
}) {
  const author = usePlayer(s => s.profile.name)
  useItems(s => s.items)
  const { name, description, materials } = draft
  const issue = smithDraftIssue(draft)
  const check = issue ? undefined : inspectSmithStock(draft)
  function change(index: number, patch: Partial<SmithDraft['materials'][number]>) {
    update({ ...draft, materials:materials.map((m, i) => i === index ? { ...m, ...patch } : m) })
  }
  return <>
    <small>设计人 · {author || '当前角色'}{draft.intent && '　／　构想 · ' + draft.intent}</small>
    <label className="sa-block">成品名称
      <input type="text" maxLength={40} placeholder="只填成品名" value={name} onChange={e => update({...draft, name:e.target.value})}/>
    </label>
    <label className="sa-block">外形、用途与取舍（描述不会新增战斗属性）
      <textarea rows={2} maxLength={180} value={description} onChange={e => update({...draft, description:e.target.value})}/>
    </label>
    {plan && <PlanNote plan={plan}/>}
    {materials.map((part, i) => <div className="sa-material" key={i}>
      <label>{i ? '辅材 ' + i : '主材'}
        <input type="text" maxLength={40} value={part.name} onChange={e => change(i, {name:e.target.value})}/>
      </label>
      <input type="number" aria-label={'第 ' + (i + 1) + ' 种材料用量'} min={1} max={99} step={1}
        value={Number.isFinite(part.qty) ? part.qty : ''} onChange={e => change(i, {qty:e.target.valueAsNumber})}/>
      <button type="button" disabled={materials.length <= 2} aria-label={'移除材料 ' + (i + 1)}
        onClick={() => update({...draft, materials:materials.filter((_, j) => i !== j)})}>移除</button>
    </div>)}
    <div className="sa-row">
      <button type="button" disabled={materials.length >= 7}
        onClick={() => update({...draft, materials:[...materials, {name:'', qty:1}]})}>＋ 添加辅材</button>
      <small>{issue || (check?.ok ? '背包材料齐备' : check?.reason + (requireStock ? '。当前仅能收录背包可备料的蓝图。' : '。可先留图，稍后备料。'))}</small>
    </div>
  </>
}
