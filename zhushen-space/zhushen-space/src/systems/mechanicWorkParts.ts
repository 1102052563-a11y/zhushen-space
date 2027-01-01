import type { InventoryItem } from '../store/itemStore'
import type { MechBranch, MechKit, MechMachine, MechPlan } from './mechanicTypes'
import { isBrokenDurability } from './mvu/itemLifecycle'
import { MECH_PLANS, mechLimits } from './mechanicCatalog'
export { MECH_KITS as kitName } from './mechanicCatalog'

interface PartBase { uid:string; name:string; grade:string }
export type Head = PartBase & {kind:'head'; plan:string; effect:string; tier:number; branch:MechBranch; version:number; kit?:MechKit}
export type Cell = PartBase & {kind:'cell'; tier:number; power:number}
export type Pack = PartBase & {kind:'pack'; kit:Exclude<MechKit,'standard'>}
export type MechPart = Head | Cell | Pack
export interface MechParts { head:Head; cell:Cell; pack?:Pack; frameGrade:string; frameName:string }

export const componentNames=['结构件','动力芯','控制件','传动件','感测件','适配件','署名铭片'] as const
export const special:Record<MechBranch,string>={b:'传动件',s:'感测件',r:'适配件'}
export function mechRequirements(p:MechPlan):string[]{
  const list=[...Array<string>(p.tier+1).fill('结构件'),'动力芯',special[p.branch]]
  if(p.tier>=2)list.push('控制件')
  if(p.tier===4)list.push('署名铭片')
  if(p.effect.endsWith('b'))list.push(special[p.branch])
  if(p.kit==='cooling')list.push('传动件','结构件')
  if(p.kit==='battery')list.push('动力芯','结构件')
  return list
}
export function mechComponent(it:InventoryItem):string|undefined{
  if(it.category!=='材料'||it.jewel||it.smith||it.alchemy||it.enchant||it.mechPart||it.mechanic||it.mechMount||
    it.molianBinding||it.gems?.length||it.craft||it.activeEffect||it.equipped||it.archived||it.locked||
    it.acquisition==='自定义'||it.tags?.some(tag=>/锁定|自定义|唯一|寄存|传承|封签|借件|托管|教学|剧情|绑定|任务|专属|不可分解|已上架/.test(tag)))return
  const keys=componentNames.filter(x=>it.subType===x||it.tags?.includes('机械·'+x))
  // 不按自由文本猜料，兼容旧版已有明确用途标签或类型的库存。
  if(keys.length===1)return keys[0]
  if(!keys.length){
    if(it.subType==='合金板')return '结构件'
    if(it.subType==='能源核心')return '动力芯'
    if(it.subType==='控制芯片')return '控制件'
  }
}
export function mountKind(effect:string){
  if(/^r2b?$/.test(effect))return '武器'
  if(/^r4b?$/.test(effect))return '防具'
}
export function mechIntegrity(m:MechMachine):string {
  const ref=MECH_PLANS.find(x=>x.id===m.effect)
  if(!m.uid||!m.plan||!ref||ref.branch!==m.branch||!Number.isInteger(m.tier)||m.tier<ref.tier||m.tier>4||
    !['standard','battery','cooling'].includes(m.kit)||(m.kit!=='standard'&&m.tier<2))return '机身或工作头与图纸不符'
  if(!Number.isInteger(m.power)||m.power<0||m.power>mechLimits(m.tier,m.kit).power||
    !Number.isInteger(m.condition)||m.condition<0||m.condition>3)return '请先复核电量与机况'
  const parts=m.parts
  if(parts&&(!parts.head?.uid||!parts.cell?.uid||parts.head.plan!==m.plan||parts.head.effect!==m.effect||
    parts.head.tier>m.tier||parts.head.branch!==m.branch||parts.cell.tier!==m.tier||
    (parts.pack?.kit??'standard')!==m.kit))return '机件记录有误，请先核对工号'
  return ''
}
export function mechReadyIssue(it:InventoryItem,items:InventoryItem[]):string {
  const m=it.mechanic
  if(!m||it.category!=='工具'||it.archived||it.quantity!==1||m.stationed||items.filter(x=>x.mechanic?.uid===m.uid).length!==1)return '仅限未驻站、工号唯一的随身机械'
  const issue=mechIntegrity(m)
  if(issue)return issue
  if(!m.power||!m.condition)return '先补电并检修机械'
  const kind=mountKind(m.effect)
  if(kind||m.mount){
    const matches=items.filter(x=>x.mechMount===m.uid)
    const gear=matches[0]
    if(!kind||matches.length!==1||!m.mount||gear.id!==m.mount||gear.category!==kind||!gear.equipped||
      gear.archived||gear.quantity!==1||isBrokenDurability(gear.durability))return '需正确挂载并穿戴完好的'+(kind??'对应装备')
  }
  return ''
}
export function mechPartIds(i:InventoryItem){
  const m=i.mechanic
  return [i.mechPart?.uid,m?.uid,m?.parts?.head?.uid,m?.parts?.cell?.uid,m?.parts?.pack?.uid].filter(Boolean)
}
