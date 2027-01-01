import { useEffect, useRef, useState } from 'react'
import { SUBPROF_TIERS } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useItems } from '../store/itemStore'
import { useSettings } from '../store/settingsStore'
import { subProfMastery } from '../store/subProfTreeStore'
import { BASE } from '../systems/alchemy'
import { inspectLearnedRecipe } from '../systems/craftLearned'
import { generateRecipes, recipeDirections } from '../systems/recipeAi'
import { RecipeAiSettingsPanel } from './RecipeAiSettings'
import './RecipeGenerator.css'

type Batch = Awaited<ReturnType<typeof generateRecipes>>

export function RecipeGenerator({ professions, onSave }: { professions: string[]; onSave?: () => void }) {
  const { enabled, count } = useSettings(s => s.recipeAi)
  const [open, setOpen] = useState(false)
  const [options, setOptions] = useState(!enabled)
  const [selected, setSelected] = useState('')
  const profession = professions.includes(selected) ? selected : professions[0]
  return <section className="recipe-ai">
    <button className="rai-heading" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <strong>AI 生成配方</strong><span>{enabled ? '每次 ' + count + ' 份' : '未开启 · 设置'}　{open ? '−' : '＋'}</span>
    </button>
    {open && <div className="rai-body">
      {enabled && <div className="rai-row">
        <span>只收录普通配方，制作仍需备料。不会获得原典认证或课程进度。</span>
        <button type="button" aria-expanded={options} onClick={() => setOptions(!options)}>{options ? '收起设置' : '生成设置'}</button>
      </div>}
      {(!enabled || options) && <RecipeAiSettingsPanel compact/>}
      {enabled && (profession ? <>
        {professions.length > 1 && <label>收录至　
          <select value={profession} onChange={e => setSelected(e.target.value)}>
            {professions.map(p => <option key={p}>{p}</option>)}
          </select>
        </label>}
        <DraftForm key={profession} profession={profession} onSave={onSave}/>
      </> : <p>请先在「入门」选择炼金原典或随师研药。</p>)}
    </div>}
  </section>
}

function DraftForm({ profession, onSave }: { profession: string; onSave?: () => void }) {
  const { count, inventory } = useSettings(s => s.recipeAi)
  const fighting = useCombat(s => s.battle.active)
  const items = useItems(s => s.items)
  const options = recipeDirections(profession)
  const cap = subProfMastery(profession).idx
  const [direction, setDirection] = useState('')
  const [level, setLevel] = useState(cap)
  const [wish, setWish] = useState('')
  const [busy, setBusy] = useState(false)
  const [batch, setBatch] = useState<Batch>()
  const [selected, setSelected] = useState<number[]>([])
  const [message, setMessage] = useState('')
  const pending = useRef<AbortController | null>(null)
  const kind = options.includes(direction) ? direction : options[0]
  const tier = SUBPROF_TIERS[Math.min(level, cap)]
  useEffect(() => () => pending.current?.abort(), [])

  function clear() {
    pending.current?.abort()
    pending.current = null
    setBusy(false)
    setBatch(undefined)
    setSelected([])
    setMessage('')
  }

  async function generate() {
    if (pending.current || !kind || fighting) return
    const controller = new AbortController()
    pending.current = controller
    setMessage('')
    setBusy(true)
    try {
      const result = await generateRecipes({ profession, kind, tier, wish }, controller.signal)
      if (!controller.signal.aborted) setBatch(result)
    } catch (error) {
      if (controller.signal.aborted) return
      pending.current = null
      setMessage(error instanceof Error ? error.message : '未能生成配方，请重试')
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function save() {
    if (!batch || !selected.length || fighting) return
    try {
      const saved = batch.accept(selected)
      clear()
      setMessage('已收录至「' + profession + '」已学配方　' + saved.map(r => r.name).join('、'))
      onSave?.()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '收录失败，请重新生成')
    }
  }

  if (!kind) return <p>请先在「炼金原典 → 入门」选择对应路径。</p>
  return <>
    {!batch && <>
      <div className="rai-fields">
        <label>研制方向
          <select value={kind} disabled={busy} onChange={e => setDirection(e.target.value)}>
            {options.map(o => <option key={o}>{o}</option>)}
          </select>
        </label>
        <label>配方档位
          <select value={tier} disabled={busy} onChange={e => setLevel(e.target.selectedIndex)}>
            {SUBPROF_TIERS.slice(0, cap + 1).map(t => <option key={t}>{t}</option>)}
          </select>
        </label>
      </div>
      {profession === BASE && !options.includes('恢复药剂') && <p>药剂方向需研习药剂基础，也可随师研药后在药剂学下生成。</p>}
      <label className="rai-wish">本次要求（选填）
        <textarea rows={2} value={wish} maxLength={400} disabled={busy} placeholder="例如，设计一种在夜间探索时能标记归途的道具"
          onChange={e => setWish(e.target.value)}/>
      </label>
      <div className="rai-row">
        <span>{profession} · {inventory ? '只用背包材料' : '自拟材料'} · 调用 AI 可能计费</span>
        {busy ? <button type="button" onClick={clear}>取消生成</button> :
          <button className="rai-primary" type="button" disabled={fighting} onClick={generate}>生成 {count} 份草案</button>}
      </div>
    </>}
    {batch && <>
      <div className="rai-row"><strong>选择要收录至「{profession}」的草案</strong><span>未选的草案将丢弃</span></div>
      {!!batch.skipped.length && <p>已滤去 {batch.skipped.length} 份 · {Array.from(new Set(batch.skipped)).join('、')}</p>}
      {batch.previews.map((recipe, i) => {
        const check = inspectLearnedRecipe(profession, recipe, items)
        return <label key={recipe.id} className="rai-card" data-selected={selected.includes(i)}>
          <input type="checkbox" checked={selected.includes(i)}
            onChange={e => setSelected(e.target.checked ? [...selected, i] : selected.filter(v => v !== i))}/>
          <span><strong>{recipe.name}　·　{recipe.tier}</strong>
            <span>{recipe.output?.slice(recipe.name.length + 1)}</span>
            <span>配比　{recipe.materials}</span>
            <small>{recipe.desc}　·　{check.ok ? '材料齐备' : check.reason}</small>
          </span>
        </label>
      })}
      <div className="rai-row">
        <button type="button" onClick={clear}>放弃草案</button>
        <button className="rai-primary" type="button" disabled={!selected.length || fighting} onClick={save}>确认收录 {selected.length} 份</button>
      </div>
    </>}
    <p role="status">{fighting ? '战斗中只可查阅配方' : busy ? '正在研制，离开此页将取消生成…' : message}</p>
  </>
}
