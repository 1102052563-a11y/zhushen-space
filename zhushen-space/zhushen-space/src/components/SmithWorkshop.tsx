import { useState } from 'react'
import { useCombat } from '../store/combatStore'
import { useCraft } from '../store/craftStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { SUBPROF_TIERS } from '../store/characterStore'
import { equipmentGradeNumber, splitAffixEntries, useItems, type InventoryItem } from '../store/itemStore'
import { potentialLeft, potentialMax } from '../systems/equipCraft'
import { gradeMidPark } from '../systems/itemPricing'
import { smithActive, smithTier } from '../systems/smith'
import { smithDescription } from '../systems/smithCatalog'
import {
  WORK_MODES, commitSmithWork, diagnoseSmithDurability, quoteSmithWork,
  smithWorkEffects, smithWorkSupplies, smithWorkTargets, type SmithWorkQuote, type WorkMode,
} from '../systems/smithWork'
import './SmithWorkshop.css'

const modes = Object.keys(WORK_MODES) as WorkMode[]
const number = (value: number) => value.toLocaleString('zh-CN')
const signed = (x: number) => x > 0 ? '+' + number(x) : number(x)
const name = (it: InventoryItem) => [it.name, it.enhanceLevel && '+' + it.enhanceLevel,
  it.gradeDesc, it.quantity > 1 && '×' + it.quantity, it.durability, it.smith?.effect,
  (it.category === '材料' || it.category === '消耗品') && it.effect,
  it.equipped && '穿戴中', it.locked && '已锁', it.id].filter(Boolean).join(' · ')

export function SmithWorkshop({charId, initialItemId}: {charId: string; initialItemId?: string}) {
  return <WorkDesk key={charId + '/' + (initialItemId || '')} charId={charId} initialItemId={initialItemId} />
}

function WorkDesk({charId, initialItemId}: {charId: string; initialItemId?: string}) {
  const items = useItems(s => s.items)
  const wallet = useItems(s => s.currency)
  const battle = useCombat(s => s.battle.active)
  const config = useCraft(s => s.config)
  useSubProfTree(s => s.progress[charId])
  const [mode,setMode] = useState<WorkMode>('repair')
  const [itemId,setItem] = useState(initialItemId || '')
  const [supplyId,setSupply] = useState('')
  const [effect,setEffect] = useState('')
  const [replace,setReplace] = useState('')
  const [target,setTarget] = useState('')
  const [quote,setQuote] = useState<SmithWorkQuote>()
  const [error,setError] = useState('')
  const [receipt,setReceipt] = useState('')
  const [agreed,setAgreed] = useState(false)
  if (!smithActive(charId) || charId !== 'B1') return null

  const tier = smithTier(charId)
  const tab = WORK_MODES[mode]
  const candidates = smithWorkTargets(mode,items)
  const main = candidates.find(it => it.id === itemId)
  const d = main && diagnoseSmithDurability(main)
  const limit = d && (tier === 0 ? Math.min(d.max, d.current + Math.max(1, Math.floor(d.max / 4))) : d.max)
  const g = main && equipmentGradeNumber(main)
  const canReplace = mode === 'reforge' || mode === 'fuse'
  const affixes = main && !main.smith?.effect && canReplace ? splitAffixEntries(main.affix) : []
  const supplyRequired = canReplace || mode === 'maintain' || mode === 'restore' || (mode === 'repair' && d?.current === 0)
  const supplies = supplyRequired && main ? smithWorkSupplies(mode,main,items) : []
  const effects = main && mode === 'reforge' ? smithWorkEffects(charId,main) : []
  const next = mode === 'fuse' ? supplies.find(it => it.id === supplyId)?.smith?.effect : effect
  const specific = mode === 'fuse' ? '同部位的另一件装备，需带有不同工艺' :
    mode === 'maintain' ? ((main?.category === '武器' ? '刃油' : '护具油') + (tier >= 1 ? '或战地衬片' : '')) :
    mode === 'restore' ? '同档同源件「' + (main?.smith?.scar?.material || '须有原伤记录') + '」' :
      '同档回收坯、结构件、精铁锭、玄铁锭、陨铁锭、星纹钢或吸震层'
  const irreversible = !!quote && ['salvage','fuse','reforge'].includes(mode)
  const blocked = battle ? '战斗结束后才能处理装备。' :
    !config.enabled || config.enabledModes.forge === false || (mode === 'salvage' && config.enabledModes.salvage === false) ?
      '相应工坊门类已关闭。' : tier < tab.tier ? '达到锻造' + SUBPROF_TIERS[tab.tier] + '后开放。' : ''

  function clear() {
    setError(''); setReceipt(''); setQuote(undefined); setAgreed(false)
  }
  function choose(id: string) {
    clear(); setItem(id); setSupply(''); setEffect(''); setReplace(''); setTarget('')
  }
  function selectMode(key: WorkMode) {
    setMode(key)
    choose(key === 'melt' || mode === 'melt' ? '' : itemId)
  }
  function request() {
    clear()
    try {
      setQuote(quoteSmithWork(charId,{mode,itemId,supplyId,effect,
        replaceIndex:replace === '' ? undefined : Number(replace), target: target === '' ? undefined : Number(target)}))
    } catch (e) { setError(e instanceof Error ? e.message : '当前工单无法报价。') }
  }
  function confirm() {
    if (!quote || (irreversible && !agreed)) return
    try {
      const done = commitSmithWork(quote)
      choose(mode === 'salvage' || mode === 'melt' ? '' : itemId)
      setReceipt(done + '。实收 ' + number(quote.cost) + ' 乐园币。')
    } catch(e) {
      clear(); setError(e instanceof Error ? e.message : '提交失败，请重新核对背包。')
    }
  }

  return <div className="sw-desk">
    <div className="sw-header"><b>修配工单 · {SUBPROF_TIERS[tier]}</b><span>乐园币 {number(wallet.乐园币)}　灵魂钱币 {number(wallet.灵魂钱币)}</span></div>
    <div className="sw-tabs" role="group" aria-label="选择工序">
      {modes.map(x => <button key={x} type="button" aria-pressed={mode === x} onClick={() => selectMode(x)}>
        {WORK_MODES[x].title}{tier < WORK_MODES[x].tier && <small> · {SUBPROF_TIERS[WORK_MODES[x].tier]}</small>}
      </button>)}
    </div>
    <p className="sw-note">{tab.note}</p>
    <div className="sw-cols">
      <div className="sw-controls">
        <label>{mode === 'melt' ? '金属回料' : mode === 'salvage' ? '将拆解的装备' : '保留的装备'}
          <select value={main?.id ?? ''} onChange={e => choose(e.target.value)}>
            <option value="">{candidates.length ? '请按编号选择' : mode === 'melt' ? '暂无同系废料，可先拆件回收' : '背包中暂无装备'}</option>
            {candidates.map(it => <option key={it.id} value={it.id}>{name(it)}</option>)}
          </select>
        </label>
        {main && mode === 'repair' && !!d && d.current < d.max &&
          <label>修至耐久　{d.current + 1} – {limit}
            <input type="number" inputMode="numeric" min={d.current + 1} max={limit} step={1}
              value={target} placeholder={String(limit)} onChange={e => {clear();setTarget(e.target.value)}} />
            {!target && <small>留空按本档最高值 {limit} 报价</small>}
          </label>}
        {main && supplyRequired && <label>{mode === 'fuse' ? '消耗副件' : '消耗材料'}
          <select value={supplyId} onChange={e => { clear();setSupply(e.target.value) }}>
            <option value="">{supplies.length ? '请选择一件' : '暂无可用物品'}</option>
            {supplies.map(it => <option key={it.id} value={it.id}>{name(it)}</option>)}
          </select>
          <small>需要{specific}。</small>
        </label>}
        {main && mode === 'reforge' && <label>改为哪项工艺
          <select value={effect} onChange={e => {clear(); setEffect(e.target.value)}}>
            <option value="">{effects.length ? '请选择已掌握的工艺' : '请先研习同类的另一项工艺'}</option>
            {effects.map(x => <option key={x.key} value={x.key}>{x.key}</option>)}
          </select>
        </label>}
        {main && canReplace && !main.smith?.effect && <label>旧装备覆盖一条词缀
          <select value={replace} onChange={e => {clear(); setReplace(e.target.value)}}>
            <option value="">{affixes.length ? '请确认要舍弃的词缀' : '无可替换的词缀'}</option>
            {affixes.map((x,i) => <option key={i} value={i}>{x}</option>)}
          </select>
        </label>}
        {canReplace && next && <p className="sw-note">{smithDescription(next)}</p>}
      </div>
      <div className="sw-report">
        <b>{mode === 'melt' ? '炉料清单' : '验损记录'}</b>
        {main ? <>
          <div>{main.name} · {main.gradeDesc}〔{main.id}〕</div>
          <div>公允基价　{g ? number(gradeMidPark(g,main.category)) : '待核定'} 乐园币</div>
          {mode !== 'melt' && <>
            <div>耐久　{d ? d.current + '/' + d.max + (d.current === 0 ? ' · 破损' : d.current === d.max ? ' · 完好' : ' · 磨损') : '记录不全，不估算上限'}</div>
            <div>装备潜力　{potentialLeft(main)}/{potentialMax(main)}　强化 +{main.enhanceLevel ?? 0}　宝石 {main.gems?.length || 0}</div>
            {main.smith?.effect && <div>现有工艺　{main.smith.effect}</div>}
            {main.smith?.care && <div>待生效　{main.smith.care.kind}</div>}
            {main.smith?.scar && <div>原伤　{main.smith.scar.name}</div>}
            {!!main.smith?.history?.length && <details><summary>历次修配</summary>
              {main.smith.history.slice(-6).reverse().map((s,i) => <p key={i}>{s}</p>)}
            </details>}
          </>}
          {mode === 'melt' && <div>首堆 {main.quantity} 份，本次需 3 份。若不足，将列出其他同档同名可用堆。</div>}
          {(main.locked || main.equipped) && <strong>此件请先卸下并解锁。</strong>}
        </> : <p>选择背包中的实物核对编号。预览前后均不扣费，只有确认才会提交。</p>}
      </div>
    </div>
    {blocked && <p role="status" className="sw-attention">{blocked}</p>}
    {receipt && <p role="status" className="sw-success">已完成　{receipt}</p>}
    {error && <p role="alert" className="sw-attention">{error}</p>}
    {quote ? <div className="sw-ticket">
      <div className="sw-header"><b>{tab.title} · 预计工费</b><strong>{number(quote.cost)} 乐园币</strong></div>
      {quote.soulDelta !== 0 && <div>按现行汇率补足余额，灵魂钱币 {signed(quote.soulDelta)}，乐园币 {signed(quote.parkDelta)}（含找零）</div>}
      <dl><dt>保留</dt><dd>{quote.keep}</dd>
        <dt>消耗</dt><dd>{quote.remove || '仅收工费'}{quote.potential > 0 && ' · 主件潜力 −' + quote.potential}</dd>
        <dt>结果</dt><dd>{quote.result}</dd>
      </dl>
      {irreversible && <label className="sw-agree"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} />
        {mode === 'fuse' ? '确认副件和它的强化、词缀将永久消失' : mode === 'salvage' ? '确认永久拆毁原件，不再提取精髓' : '确认永久覆盖原工艺或指定词缀'}
      </label>}
      <div className="sw-tabs"><button type="button" onClick={clear}>取消工单</button>
        <button type="button" className="sw-action" disabled={!!blocked || (irreversible && !agreed)} onClick={confirm}>确认{tab.title}</button>
      </div>
    </div> : <button className="sw-action" type="button" disabled={!main || !!blocked} onClick={request}>预览工单与报价</button>}
  </div>
}
