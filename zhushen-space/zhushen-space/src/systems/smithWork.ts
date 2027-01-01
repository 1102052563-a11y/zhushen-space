import { useItems, ITEM_GRADES, equipmentGradeNumber as rank, splitAffixEntries, canStackItems, type InventoryItem } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { useCraft } from '../store/craftStore'
import { useEnhance } from '../store/enhanceStore'
import { isLockedKey, lkItemField } from '../store/lockStore'
import { useSkillTree } from '../store/skillTreeStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { SUBPROF_TIERS } from '../store/characterStore'
import { craftMaterials } from './craftRecipes'
import { inferArmorSlot } from './equipSlots'
import { potentialLeft, planCraftPayment } from './equipCraft'
import { isBoundScythe } from './molianBinding'
import { isBrokenDurability } from './mvu/itemLifecycle'
import { gradeMidPark } from './itemPricing'
import { payManufacturing, addProduct, consumeMaterials, isMaterialAvailable, materialFingerprint, type Material } from './manufacturingCommon'
import { runStateTransaction } from './stateTransaction'
import { recordPanelFact } from './panelHistory'
import { recordSmithWork, smithActive, smithAvailablePlans, smithState, smithTier } from './smith'
import { SMITH_PLANS } from './smithCatalog'

type Item = InventoryItem
type Stamp = NonNullable<Item['smith']>
type Product = Parameters<typeof addProduct>[0]

export const WORK_MODES = {
  repair: { title: '耐久修复', tier: 0, note: '新手单次最多修复上限的四分之一，熟练可整修。破损复原需专家与同档结构料。' },
  maintain: { title: '保养', tier: 0, note: '保养只防一次委托环境磨损，不恢复当前耐久。战地衬片需要熟练。' },
  salvage: { title: '拆件回收', tier: 1, note: '定向拆件只取一份同档废钢。若想随机回收多种材料，请用工坊「分解提炼」。要保留词缀，请去强化所「精髓提取」。' },
  melt: { title: '熔炼备坯', tier: 1, note: '三份同名、同品级、同属性的金属回料熔成一份回收坯。优先用所选堆，其余按背包顺序补足。' },
  reforge: { title: '单件改型', tier: 2, note: '消耗 3 点装备潜力和同档结构料，替换一项工艺。传说级及以上需大师保名重铸。' },
  fuse: { title: '双件熔锻', tier: 3, note: '消耗主件 5 点潜力，副件须同部位、同档或低一档。只迁入一项工艺，副件永久消耗。' },
  restore: { title: '原伤修复', tier: 4, note: '仅按原伤存根还原该件受损工艺，需同档同源件。不能恢复已销毁物品或解除腐化。' },
} as const
export type WorkMode = keyof typeof WORK_MODES
export interface SmithWorkOrder {
  mode: WorkMode
  itemId: string
  supplyId?: string
  target?: number
  effect?: string
  replaceIndex?: number
}
export interface SmithWorkQuote {
  order: Readonly<SmithWorkOrder>
  owner: string
  cost: number
  parkDelta: number
  soulDelta: number
  keep: string
  remove: string
  result: string
  potential: number
  valuation: number
  detail: string
}
const source = '锻造研习'
const supplies = ['结构件', '结构料', '回收坯', '精铁锭', '玄铁锭', '陨铁锭', '星纹钢', '吸震层']
const inventory = () => useItems.getState().items
const isPinned = (item: Item, field: string) => isLockedKey(lkItemField(item.id, field))
const blade = () => useSkillTree.getState().progress.B1?.miefa?.weapon
function die(reason: string): never { throw Error(reason) }
const price = (it: Item) => gradeMidPark(rank(it), it.category)
const gear = (it: Item) => ['武器','防具','饰品'].includes(it.category)
const structural = (it: Item) => it.category === '材料' && (supplies.includes(it.name) || it.subType === '结构料')
const scrap = (it: Item) => it.category === '材料' && /废钢|废铁|废铜|钢屑|铁屑|铜屑|金属残片|金属碎片|金属废料|金属回料|锻造废料|碎铁/.test(it.name)
const describe = (it: Item) => it.name + '〔' + it.id + '〕'
const reserved = (it: Item) => Array.isArray(it.tags) && it.tags.some(t => /^(?:托管|封签练料|借件|寄存|教学样品|任务专属|专属绑定|剧情绑定|不可分解)$/.test(t))
const mainSlot = (it: Item) => it.category === '防具' ? inferArmorSlot(it.name) || inferArmorSlot(it.subType ?? '') : it.category
const plan = (effect?: string) => SMITH_PLANS.find(p => p.effect === effect)

export function diagnoseSmithDurability(it: Item) {
  const text = String(it.durability ?? '').trim()
  const pair = /^(\d{1,7})\s*[/／]\s*(\d{1,7})$/.exec(text)
  if (pair) {
    const current = Number(pair[1]), max = Number(pair[2])
    return max > 0 && current <= max ? {current, max} : undefined
  }
  // 只读旧存档确实保留的数值上限。纯文字损坏标记本身不能推算上限。
  if (/^(?:0+|(?:已)?(?:破损|损坏))$/.test(text)) {
    const max = Number(it.numeric?.maxDurability ?? it.numeric?.durabilityMax)
    if (Number.isSafeInteger(max) && max > 0 && max <= 9999999) return {current: 0, max}
  }
  return undefined
}

function stamp(item: Item, note: string, next: Partial<Stamp>): Stamp {
  const old = item.smith
  return { blueprintId: '', effect: '', maker: '', ...old, ...next,
    revision: (old?.revision ?? 0) + 1,
    history: [...(Array.isArray(old?.history) ? old.history : []), note].slice(-30) }
}

/** 仅用于经玩家选择的委托环境损耗。雨蚀刀鞘优先，此时保留未使用的护理。 */
export function consumeSmithWear(it: Item, wear: number, rainSheath = false): {item: Item; blocked: number} {
  const d = diagnoseSmithDurability(it)
  if (!gear(it) || !d?.current || !Number.isSafeInteger(wear) || wear <= 0) return {item:it, blocked:0}
  if (rainSheath && it.category === '武器') return {item:it, blocked:wear}
  const care = it.smith?.care
  const limit = care?.kind === '战地衬片' ? Math.max(1, Math.floor(d.max / 5)) :
    care?.kind === (it.category === '武器' ? '刃油' : '护具油') ? wear : 0
  const blocked = Math.min(limit, wear)
  const left = Math.max(0, d.current - (wear - blocked))
  const item: Item = { ...it, durability: left + '/' + d.max }
  if (care) item.smith = stamp(it, care.kind + '抵消环境磨损 ' + blocked, {care:undefined})
  if (!left) { item.equipped = false; delete item.equipSlot }
  return {item, blocked}
}

export function smithWorkTargets(mode: WorkMode, list = inventory()) {
  return list.filter(x => !x.archived && (mode === 'melt' ? scrap(x) : gear(x)))
}

export function smithWorkEffects(charId: string, it: Item) {
  const tier = smithTier(charId)
  const seen = new Set<string>()
  const effects: {key: string; text: string}[] = []
  for (const p of smithAvailablePlans(charId)) {
    const actual = plan(p.effect)
    if (!actual || actual.category !== it.category || actual.tier > tier ||
        it.smith?.effect === p.effect || seen.has(p.effect)) continue
    seen.add(p.effect)
    effects.push({key:p.effect, text:actual.description})
  }
  if (it.category === '武器' && it.smith?.effect !== '加固护手' && smithState(charId)?.flags.includes('独立加固'))
    effects.push({key:'加固护手', text:'守桥应急撬闸，替换当前工艺。'})
  return effects
}

export function smithWorkSupplies(mode: WorkMode, it: Item, list = inventory()) {
  const busy = assignedItems()
  return list.filter(x => {
    if (x.id === it.id || !isMaterialAvailable(x) || reserved(x) || busy.has(x.id)) return false
    if (mode === 'fuse') return x.category === it.category && !!x.smith?.effect && x.smith.effect !== it.smith?.effect
    if (mode === 'maintain') return (x.category === '材料' || x.category === '消耗品') &&
      (x.name === '战地衬片' || x.name === (it.category === '武器' ? '刃油' : '护具油'))
    if (mode === 'restore') return x.category === '材料' && x.name === it.smith?.scar?.material && rank(x) === rank(it)
    if (mode === 'reforge' || (mode === 'repair' && diagnoseSmithDurability(it)?.current === 0))
      return structural(x) && rank(x) === rank(it)
    return false
  })
}

function assignedItems() {
  return new Set(craftMaterials(useCraft.getState().session.inputs).map(x=>x.itemId))
}
function checkItem(it: Item, consume: boolean) {
  if (!it.id || inventory().filter(x => x.id === it.id).length !== 1) die('物品编号重复，请先核对背包。')
  if (isBoundScythe(it)) die('魔镰传承绑定物不可入炉。')
  if (isPinned(it,'quantity') || (!consume && isPinned(it,'smith'))) die('物品字段已锁定，请先解除对应锁定。')
  if (!isMaterialAvailable(it) || reserved(it) || (gear(it) && it.quantity !== 1))
    die('请先卸下装备并解除锁定。借件、寄存、封签及隐藏物品不可用。')
  if (assignedItems().has(it.id)) die('该物品已在工坊投料，请先撤出。')
  if (useEnhance.getState().session?.itemId === it.id) die('请先结束该件装备的强化。')
  if (it.craft?.bricked || /^(?:已)?(?:损毁|报废)$/.test(it.durability?.trim() ?? '')) die('该物已损毁，无法加工。')
  if (consume && (it.enchant?.rune||it.enchant?.foil||it.enchant?.seal||it.enchant?.packet)) die('请先在附魔工坊退纹或卸箔。')
  if (consume && (it.id === blade() || it.equipSet || it.gems?.length || it.alchemy || it.craft?.corrupted))
    die('本命、套装、腐化及专属物不能作为耗材。副件有宝石时请先取出。')
}
function material(it: Item, qty: number): Material {
  checkItem(it,true)
  return {itemId:it.id, name:it.name, category:it.category, gradeDesc:it.gradeDesc, qty, itemFingerprint:materialFingerprint(it)}
}
// 旧档分散在数个堆的废料可共用一炉。指定堆优先，其余按背包次序选取，确认前逐项公示。
function meltBatch(first: Item) {
  const inputs=[material(first,Math.min(3,first.quantity))]
  const busy = assignedItems()
  let remaining = 3 - inputs[0].qty
  if (!remaining) return inputs
  for (const it of inventory()) {
    if (it === first || it.name !== first.name || busy.has(it.id) || !isMaterialAvailable(it) ||
        reserved(it) || !canStackItems(first,it)) continue
    const qty = Math.min(remaining,it.quantity)
    inputs.push(material(it,qty))
    remaining -= qty
    if (!remaining) return inputs
  }
  return die('请备齐同名、同品级、同属性的金属回料 3 份。')
}
function requireTier(tier: number, minimum: number) {
  if (tier < minimum) die('需要达到锻造' + SUBPROF_TIERS[minimum] + '。')
}
function requireSupply(it: Item, order: SmithWorkOrder, why: string) {
  return smithWorkSupplies(order.mode,it).find(x => x.id === order.supplyId) ?? die(why)
}
function openOrder(charId: string, order: SmithWorkOrder) {
  if (charId !== 'B1' || !smithActive(charId)) die('请先在副职业界面主动登记锻造师。')
  if (useCombat.getState().battle.active) die('战斗结束后才能处理装备。')
  const {mode, itemId} = order
  const {config} = useCraft.getState()
  if (!config.enabled || config.enabledModes.forge === false ||
      (mode === 'salvage' && config.enabledModes.salvage === false)) die('对应工坊功能已关闭。')
  if (!Object.hasOwn(WORK_MODES,mode)) die('未知工序。')
  const tier = smithTier(charId)
  requireTier(tier, WORK_MODES[mode].tier)
  const main = smithWorkTargets(mode).find(x => x.id === itemId) ?? die('请选择可处理的物品。')
  checkItem(main, mode === 'salvage' || mode === 'melt')
  const grade = rank(main)
  if (!grade) die('没有可核对的品级，暂不报价。')
  const valuation = price(main)
  const d = diagnoseSmithDurability(main)
  const consume: Material[] = []
  let patch: Partial<Item> | undefined, product: Product | undefined
  let cost = 0, potential = 0, result = '', remove = ''
  let keep = describe(main) + ' · 同一编号、原名及强化不变'
  const need = (why:string) => {
    const second = requireSupply(main, order, why)
    consume.push(material(second,1))
    remove = describe(second) + ' × 1'
    return second
  }
  if (mode === 'repair') {
    const {current, max} = d ?? die('缺少可核对的当前耐久或上限，不能按描述重建旧物。')
    if (isPinned(main,'durability')) die('耐久已锁定。')
    if (current === max) die('耐久已满，无需维修。')
    const to = order.target ?? (tier === 0 ? Math.min(max, current + Math.max(1, Math.floor(max / 4))) : max)
    if (!Number.isSafeInteger(to) || to <= current || to > max) die('目标耐久须为大于当前值且不超过上限的整数。')
    if (!current) {
      requireTier(tier,2)
      need('破损复原需要一份同档结构料或回收坯。')
      cost += Math.ceil(valuation * 2 / 100)
    } else if (to-current > Math.max(1, Math.floor(max / 4))) requireTier(tier,1)
    // 顶档公允价 × 九百多万耐久可超出 Number 的安全整数范围。
    const divisor = BigInt(max) * 100n
    cost += Math.max(50, Number((BigInt(valuation) * BigInt(to-current) * 6n + divisor - 1n) / divisor))
    if(smithState(charId)?.mentors['里德']===3)cost=Math.max(1,Math.ceil(cost*.9))
    result = '耐久 ' + current + '/' + max + ' → ' + to + '/' + max + (current ? '' : ' · 复原后请自行穿戴')
    patch = { durability: to + '/' + max, smith: stamp(main,result,{}) }
    if (!current && main.effect?.includes('【已损坏】')) {
      if (isPinned(main,'effect')) die('请先解除效果字段锁定。')
      patch.effect = main.effect.replaceAll('【已损坏】','')
    }
  } else if (mode === 'maintain') {
    if (!d?.current) die('只能养护耐久明确且尚未破损的装备。')
    if (main.smith?.care) die('已有一次养护待生效，不能叠加。')
    const supply = need('请选择匹配的保养油或战地衬片。')
    const kind = supply.name === '战地衬片' ? '战地衬片' : main.category === '武器' ? '刃油' : '护具油'
    if (kind === '战地衬片') requireTier(tier,1)
    const points = kind === '战地衬片' ? Math.max(1, Math.floor(d.max / 5)) : d.max
    result = '下次环境磨损抵消' + (kind === '战地衬片' ? '至多 ' + points + ' 点' : '一次') + '，当前耐久不变'
    patch = { smith: stamp(main,kind + ' · ' + result,{care:{kind,points}}) }
  } else if (mode === 'restore') {
    const scar = main.smith?.scar ?? die('未查到可恢复的原伤存根。')
    const previous = plan(scar.effect)
    if (!d?.current || main.smith?.effect || !previous || previous.category !== main.category || !scar.material)
      die('需先恢复耐久，并核对原工艺与同源材料。')
    need('需要同档同源件「' + scar.material + '」。')
    cost = Math.max(50, Math.ceil(valuation / 10))
    result = scar.name + ' · 恢复原工艺「' + scar.effect + '」，耐久不变'
    patch = { smith: stamp(main,result,{effect:scar.effect, scar:undefined}) }
    if (main.name === '旧坊遗作·裂纹护肩' && main.effect === '旧坊传承试件，原防护结构破损。') {
      if (isPinned(main,'effect')) die('请先解除效果字段锁定。')
      patch.effect = '旧坊传承试件，已复原原防护结构。'
    }
  } else if (mode === 'salvage' || mode === 'melt') {
    const recycle = mode === 'salvage'
    const amount = recycle ? 1 : 3
    consume.push(...(recycle ? [material(main,1)] : meltBatch(main)))
    const name = recycle ? '废钢' : '回收坯'
    if (gradeMidPark(grade,'材料') > valuation * amount * 0.7) die('该批回料低于最低规格。')
    keep = recycle ? '仅保留拆解记录，无原件返还' : '首堆剩余 ' + (main.quantity - consume[0].qty) + ' 份，未选用的余料保留'
    remove = consume.map(x => x.name + '〔' + x.itemId + '〕 × ' + x.qty).join('、')
    result = ITEM_GRADES[grade - 1] + ' · ' + name + ' × 1'
    product = {name, quantity:1, category:'材料', gradeDesc:ITEM_GRADES[grade - 1],
      effect: recycle ? '取三份同档金属回料可熔炼成坯。' : '同档破损复原或改型使用，不能替代命名核心。',
      tags:['锻造回收'], equipped:false, acquisition:'锻造工坊 · ' + WORK_MODES[mode].title}
  } else {
    if (isBrokenDurability(main.durability) || main.smith?.scar) die('请先修复破损和原伤。')
    if (main.craft?.corrupted || main.id === blade()) die('腐化封印或本命武器不能改型、熔锻。')
    if (isPinned(main,'craft')) die('工艺字段已锁定。')
    if (grade >= 9) requireTier(tier,3)
    const dual = mode === 'fuse'
    potential = dual ? 5 : 3
    if (!Number.isSafeInteger(main.craft?.potUsed ?? 0) || (main.craft?.potUsed ?? 0) < 0 || potentialLeft(main) < potential)
      die('装备潜力不足或记录异常。')
    const second = need(dual ? '请选择具有另一项可迁移工艺的副件。' : '需要一份同档结构料或回收坯。')
    if (dual && (!rank(second) || grade - rank(second) < 0 || grade - rank(second) > 1 ||
        mainSlot(main) !== mainSlot(second) || isBrokenDurability(second.durability) || second.smith?.scar))
      die('副件须为同部位、同档或低一档的完好装备。')
    const effect = (dual ? second.smith?.effect : order.effect) ?? die('请选择一项新工艺。')
    const learned = smithWorkEffects(charId,main).find(x => x.key === effect)
    if (!learned) die('须先掌握可替换的同类工艺，且不能重复当前工艺。')
    let replaced = main.smith?.effect
    patch = {}
    if (!replaced) {
      const entries = splitAffixEntries(main.affix)
      const index = order.replaceIndex ?? -1
      if (!Number.isSafeInteger(index) || !entries[index] || isPinned(main,'affix')) die('旧装备需明确选择一条可替换的未锁定词缀。')
      replaced = entries[index]
      patch.affix = entries.filter((_,i) => i !== index).join('\n')
    }
    const summary = '「' + replaced + '」→「' + effect + '」'
    result = summary + ' · ' + learned.text
    remove += '，覆盖「' + replaced + '」'
    const provenance = main.smith?.blueprintId ? ' · 原图 ' + main.smith.blueprintId : ''
    patch.smith = stamp(main,summary + provenance + (dual ? ' · 来自 ' + describe(second) : ''), {
      effect, blueprintId:plan(effect)?.id || 'bridge-guard',
    })
    // 标准件说明随工艺变更，旧档自写的来历一字不动。
    if (main.effect === '标准锻件 · 工艺见匠印' && /^第 \d+ 版 · /.test(main.intro ?? '')) {
      if (isPinned(main,'intro')) die('简介已锁定，请先解除锁定。')
      patch.intro = '第 ' + patch.smith.revision + ' 版 · ' + effect + ' · ' + learned.text
    }
    patch.craft = { ...main.craft, potUsed:(main.craft?.potUsed ?? 0) + potential,
      history:[...(main.craft?.history ?? []), summary].slice(-12) }
    cost = dual ? Math.max(100, Math.ceil((valuation + price(second)) * 8 / 100)) : Math.max(50, Math.ceil(valuation / 20))
    if(dual&&smithState(charId)?.mentors['里德 · 熔锻']===3)cost=Math.max(1,Math.ceil(cost*.9))
  }
  const {乐园币:park, 灵魂钱币:soul} = useItems.getState().currency
  if (![park,soul].every(n => Number.isSafeInteger(n) && n>=0)) die('请先核对货币余额。')
  const pay = planCraftPayment(cost,{park,soul}) ?? die('本单需 ' + cost.toLocaleString() + ' 乐园币，余额不足。')
  const detail = WORK_MODES[mode].title + ' · ' + main.name + ' · ' + result
  const quote: SmithWorkQuote = {owner:charId, order, cost, ...pay, potential, valuation, keep, remove, result, detail}
  return {quote, main, patch, consume, product}
}

// 预览只保留在当前会话。确认重新报价并核对所属存档与原件引用，拒绝重放、切档或换料。
const pending = new WeakMap<SmithWorkQuote, {items: Item[]; progress: unknown; materials: string}>()
export function quoteSmithWork(charId: string, input: SmithWorkOrder) {
  const {quote, consume} = openOrder(charId, Object.freeze({...input}))
  pending.set(quote,{items:inventory(), progress:useSubProfTree.getState().progress[charId], materials:JSON.stringify(consume)})
  return Object.freeze(quote)
}
export function commitSmithWork(before: SmithWorkQuote) {
  const saved = pending.get(before)
  pending.delete(before)
  if (!saved || inventory() !== saved.items || saved.progress !== useSubProfTree.getState().progress[before.owner])
    throw Error('背包、进度或工单已变化，请重新预览。')
  return runStateTransaction(source, () => {
    const {quote, main, patch, product, consume} = openOrder(before.owner, before.order)
    if (JSON.stringify(quote) !== JSON.stringify(before) || JSON.stringify(consume) !== saved.materials)
      throw Error('报价已变化，请重新确认。')
    if (quote.soulDelta) payManufacturing('灵魂钱币', quote.soulDelta, source)
    if (quote.parkDelta) payManufacturing('乐园币', quote.parkDelta, source)
    if (consume.length) consumeMaterials(consume,false)
    if (product) {
      const previous = inventory()
      addProduct(product)
      const changed = inventory().find((x,i) => x !== previous[i])
      if (!changed || isPinned(changed,'quantity') || reserved(changed) || changed.name !== product.name ||
          changed.gradeDesc !== product.gradeDesc || changed.category !== product.category)
        throw Error('回料堆不可合并，请先核对同名物品。')
    }
    if (patch) {
      useItems.getState().updateItem(main.id,patch)
      const updated = inventory().find(x => x.id === main.id)
      if (!updated || updated.smith !== patch.smith || (patch.durability && updated.durability !== patch.durability) ||
        (patch.craft && updated.craft !== patch.craft)) throw Error('装备写回失败。')
    }
    const kind = before.order.mode
    recordSmithWork(before.owner,kind === 'fuse' ? 'reforge' : kind === 'restore' ? 'repair' : kind,main.id,quote.detail)
    recordPanelFact(source,quote.detail)
    return quote.detail
  })
}
