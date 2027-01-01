import type { BattleState } from '../store/combatStore'
import { useItems } from '../store/itemStore'
import { enchantActive, enchantDraft, saveEnchant } from './enchant'
import { enchantKit } from './enchantCombat'
import type { EnchantMark } from './enchantTypes'

function matches(a:EnchantMark,b?:EnchantMark){
  return b && a.id===b.id && a.effect===b.effect && a.revision===b.revision &&
    a.bound===b.bound && a.held===b.held && a.charges===b.charges && a.mode===b.mode &&
    a.weather===b.weather && a.target===b.target && a.delegate===b.delegate
}

// 仅在 finishCombat 的状态事务中调用。入场的临时战斗格离场时清空，委托封格仍在原件。
// 装备使用资格与工坊研习资格分离，只有已登记者才写入个人课程履历。
export function settleEnchantBattle(b:BattleState) {
  const e=b.participants.B1?.enchant
  if(!e||b.training||b.raid||!b.battleId||Object.keys(b.participants).some(id=>id.startsWith('MP_')))return ''
  const s=enchantActive()?enchantDraft():undefined
  if(s?.receipts.includes(b.battleId))return ''
  const items=useItems.getState().items
  const details:string[]=[],flags:string[]=[]
  for(const key of ['rune','foil'] as const){
    const m=e[key]
    if(!m)continue
    const all=items.filter(it=>it.id===m.bound)
    const item=all.length===1?all[0]:undefined
    if(!item||!matches(m,enchantKit([item]).enchantKit?.[key])){
      details.push(m.name+' · 本体或印记已变动，未改写新物品，不记实战')
      continue
    }
    const facts=e.facts.filter(f=>f.kind===key)
    if(facts.some(f=>f.triggered))flags.push('实战','实战:'+m.effect)
    const line=[m.name,...facts.slice(-6).map(f=>f.detail)]
    if(!facts.length)line.push(key==='foil'?'本场未发动':'未触发护持或削盾')
    if(key==='foil'){
      const held=m.held+Number(!!e.supplied&&m.effect==='n5b')
      const foil:EnchantMark={...m,used:true,charges:0,active:false,held,revision:m.revision+1}
      useItems.getState().updateItem(item.id,{enchant:{...item.enchant,foil}})
      const saved=useItems.getState().items.find(it=>it.id===item.id)?.enchant?.foil
      if(!matches(foil,saved)||!saved?.used||saved.active)throw Error('附能写回失败，请重试本次结算')
      if(e.supplied)flags.push('供雷')
      line.push('战斗格已清，封存 '+held+' 格')
    }
    details.push(line.join(' · '))
  }
  const message=[b.battlefieldAffixes?.map(x=>x.name).join('、'),...details].filter(Boolean).join('，')
  if(s&&message){
    s.receipts=[b.battleId,...s.receipts].slice(0,128)
    s.flags=[...new Set([...s.flags,...flags])]
    saveEnchant(s,'实战回执 · '+message)
  }
  return message
}
