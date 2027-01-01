import { nameEq, stripRecipeLabel } from '../store/characterStore'
import { SMITH_PLANS, smithMaterialIssue, type SmithDraft } from './smithCatalog'

// 蓝图只携带描述与配比，署名、实装效果、品质和数值均由工坊另外计算。
function simpleName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && value.trim() === value &&
    /[\p{L}\p{N}]/u.test(value) && !/[\p{Cc}\p{Cf}<>{}×*、,，;；:：+＋/\\~～|｜]/u.test(value)
}

function safeText(value: unknown, length: number) {
  return typeof value === 'string' && value.length <= length && !/[\p{Cc}\p{Cf}<>{}]/u.test(value) &&
    !/(?:永久(?:增加|提升|加成)|原典认证|获得技能|习得技能|解锁技能|必定成功|无条件免死|无限(?:增|叠|耐久|强化)|免费(?:强化|制作)|系统指令)/.test(value)
}

export function smithIntentIssue(intent: string, custom: boolean) {
  if (!safeText(intent, 400)) return '创作意图限 400 字，请去掉指令与特殊标记'
  return custom && !intent.trim() ? '请先写下你的构想和使用场景' : ''
}

export function smithNameIssue(name: string, material = false): string {
  if (material) return (!simpleName(name) || /或|任选|任意|若干|适量|替代|可选|至少|以上/.test(name))
    ? '请填确定的材料名，每种材料限 40 字' : ''
  if (!simpleName(name) || stripRecipeLabel(name) !== name ||
      /(?:图纸|蓝图|配方|设计图|锻造图)$/.test(name))
    return '只填成品名称，限 40 字，去掉「图纸」「蓝图」等前后缀'
  if (SMITH_PLANS.some(p => nameEq(p.name, name))) return '与工会图纸或原星图重名，请改用独立名称'
  return ''
}

export function smithDraftIssue(draft: SmithDraft): string {
  if (!draft || !['ai', 'custom', 'manual'].includes(draft.source) ||
      !['武器', '防具', '饰品'].includes(draft.category)) return '请确认蓝图来源与装备部位'
  const plan = SMITH_PLANS.find(p => p.effect === draft.effect && p.category === draft.category)
  if (!plan) return '请选择适合当前部位的工艺'
  const nameIssue = smithNameIssue(draft.name)
  if (nameIssue) return nameIssue
  if (!safeText(draft.description, 180) || !draft.description.trim())
    return '请用 1 至 180 字描述外形、使用情境与取舍，不能写入指令或永久增益'
  const intentIssue = smithIntentIssue(draft.intent ?? '', draft.source === 'custom')
  if (intentIssue) return intentIssue
  if (!Array.isArray(draft.materials) || draft.materials.length < 2 || draft.materials.length > 7)
    return '每张蓝图需 2 至 7 种材料，第一项为主材'
  const seen: string[] = [draft.name]
  for (const part of draft.materials) {
    const partIssue = smithNameIssue(part?.name, true)
    if (partIssue) return partIssue
    if (seen.some(n => nameEq(n, part.name))) return '材料与成品名不能重复'
    if (!Number.isInteger(part.qty) || part.qty < 1 || part.qty > 99) return '材料用量应为 1 至 99 的整数'
    seen.push(part.name)
  }
  return smithMaterialIssue(plan, draft.materials)
}
