import type { InventoryItem } from '../store/itemStore'

type Product=Omit<InventoryItem,'id'|'addedAt'>
export const roughGrades=['白色','绿色','蓝色','紫色','暗紫色','淡金','金色','暗金'] as const
export const roughAttrs=['生命','基础攻击','基础防御','力量','敏捷','体质','智力','魅力','幸运','法力'] as const

// 一颗普通低阶石只允许兑换一块同档原石。由调用方在入库前二选一，不改原掉落概率。
export function canJewelRough(it:Product){
  return it.category==='宝石' && !it.jewel && it.quantity===1 && !it.gems?.length &&
    !it.tags?.some(t=>/自定义|传承|唯一|任务|借件|专属/.test(t)) &&
    roughGrades.some(n=>n===it.gradeDesc) && roughAttrs.some(a=>a===it.gemAttr) &&
    it.effect?.split('+')[0]===it.gemAttr && /^[^+]+\+\d+$/.test(it.effect)
}
export function nextJewelId(){
  return 'jw-'+(globalThis.crypto?.randomUUID?.()??(Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)))
}
export function convertJewelRough(it:Product):Product {
  if(!canJewelRough(it)) throw Error('这颗石头无可用的原石切线')
  const uid=nextJewelId()
  return {...it,category:'材料',name:it.gradeDesc+'·'+it.gemAttr+'原石',subType:'宝石原料',
    tags:['宝石原料','待切割'],intro:'已验材 · '+it.name+' · 切开后才能镶嵌',
    jewel:{uid,kind:'rough',effect:'rough',author:'工会',margin:1,line:'见证线 '+uid.slice(-7),
      affinity:it.gemAttr==='生命'?'生命':it.gemAttr==='基础攻击'?'火焰':it.gemAttr==='智力'?'幽邃':undefined},
  }
}
