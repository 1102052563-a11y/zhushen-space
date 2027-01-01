import { nameEq, stripRecipeLabel } from '../store/characterStore'
import { ENCHANT_PLANS } from './enchantCatalog'
import type { EnchantPlan, EnchantWeather } from './enchantTypes'

export type EtDraft = Pick<EnchantPlan,'name'|'description'|'effect'|'weather'|'target'|'reserve'>
export const etWeatherNames: Record<EnchantWeather,string> = { rain:'雨幕',snow:'霜天',scorch:'灼日',storm:'狂风',fog:'迷雾' }
export const etTargetNames = {burn:'燃烧',poison:'中毒',shield:'有盾'}
export const hasTargetChoice = (id:string) => ['n1','n2','n2b','n3','n3b','n4','n4b','n5','n5b'].includes(id)
export const hasExtraConditions = (id:string) => hasTargetChoice(id)||['q1','q1b','q2b','q3','q5','q5b'].includes(id)
export const etPattern = (effect:string) => ENCHANT_PLANS.find(p=>p.id===effect)

export function etLimits(d:Pick<EtDraft,'weather'|'target'|'reserve'>) {
  return [
    d.weather && '只在'+etWeatherNames[d.weather],
    d.target && '目标'+etTargetNames[d.target],
    d.reserve!==undefined && '预留 '+d.reserve+' 格',
  ].filter(Boolean).join(' · ') || '按母图条件执行'
}

const badText = /[\p{Cc}\p{Cf}<>{}]|系统指令|原典认证|必定成功|伪造署名|获得技能|习得技能|解锁技能|永久(?:加|增|提高|提升|生效)|无限(?:次数|叠|增|耐久|充能|附魔|斩杀|真伤)|无条件免死|必定斩杀|零耗材|免费强化/u

export function etTextIssue(text:string,limit:number) {
  if(typeof text!=='string'||text.length>limit||badText.test(text))return '请用 '+limit+' 字以内的普通文字，不能写入指令、无限次数或越权能力'
  return ''
}

export function etNameIssue(name:string,names:string[]) {
  if(etTextIssue(name,40)||!/[\p{L}\p{N}]/u.test(name)||/[×*、,，;；:：+＋/\\~～|｜]/.test(name)||
      stripRecipeLabel(name)!==name||/(图纸|蓝图|配方|设计图)$/.test(name))
    return '请填写 1 至 40 字的独立作品名，去掉配方、图纸等前后缀和特殊标记'
  if(ENCHANT_PLANS.some(p=>nameEq(name,p.name))||names.some(n=>nameEq(name,n)))return '与图谱或已有作品重名，请另取名'
  return ''
}

// 附魔只能收窄已验收的工艺。保留格来自原有格数，不是额外施放次数。
export function etDraftIssue(d:EtDraft,level:number,names:string[]=[]) {
  const plan=etPattern(d.effect)
  if(!plan||plan.tier>level)return '母图不存在或职业档位不足'
  const nameIssue=etNameIssue(d.name,names)
  if(nameIssue)return nameIssue
  if(etTextIssue(d.description,180)||!d.description.trim())return '外观和用途限 1 至 180 字，不能写入指令或声明越权增益'
  if(d.weather!==undefined&&(typeof d.weather!=='string'||!Object.hasOwn(etWeatherNames,d.weather))||
    d.target!==undefined&&(typeof d.target!=='string'||!Object.hasOwn(etTargetNames,d.target)))return '天气或目标条件无效'
  if((plan.weather&&d.weather!==plan.weather)||(plan.target&&d.target!==plan.target))return '不能删除母图的必要条件'
  if(d.effect==='n1'){
    if(d.reserve!==undefined&&(!Number.isInteger(d.reserve)||d.reserve<0||d.reserve>2))return '只能从两格霜中预留 0 至 2 格'
  }else if(d.reserve!==plan.reserve)return '该图无法变更保留格'
  if(!hasExtraConditions(d.effect)&&(d.weather!==plan.weather||d.target!==plan.target))return '这张图不支持额外战斗条件'
  if(d.target&&d.target!==plan.target&&(!hasTargetChoice(plan.id)||level<2))return '专家只能给攻击赋能添加目标条件'
  if(d.reserve===2&&(d.weather||d.target))return '两格都给了机关，不能再指定攻击条件'
  return ''
}

export function etChecks(d:EtDraft) {
  const plan=etPattern(d.effect)
  if(!plan)return ['需要重新选择母图','当前母图不存在']
  if(d.reserve===2)return ['指定委托中对水线启封','普通攻击不能取用封存格']
  const test=d.weather?'战场为'+etWeatherNames[d.weather]:'天气不限'
  const target=d.target?'且目标'+etTargetNames[d.target]:''
  const no=d.weather?'换至天气平静的场景，不应取格':d.target?'目标不再'+etTargetNames[d.target]+'时不触发':'原有属性技能不会再次转属'
  if(plan.effect.startsWith('n'))return [test+target+'，验证单体普攻命中',no]
  if(d.effect==='q3')return [test+'，普攻命中有剩余护盾的目标',no]
  if(plan.effect.startsWith('q')&&!['q3b','q4b'].includes(plan.effect))
    return [test+'，穿戴该件，按母图条件承受一次直击',d.weather?'天气不符时不能消耗次数':'换下该件后不能再触发器纹']
  return ['由获授权的使用者在对应场景操作','在其他委托中不应生效或消耗']
}
