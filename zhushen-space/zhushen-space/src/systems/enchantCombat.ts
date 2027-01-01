import type { BattleState, Combatant, CombatStatBlock } from '../store/combatStore'
import type { EnchantGear, EnchantMark } from './enchantTypes'
import { isBrokenDurability } from './mvu/itemLifecycle'

// 战斗只接收本次穿戴的受控刻印。绝不扫描文字、图纸、匠印、商店货物和背包中的独立印箔。
export const ENCHANT_HIT='@enchant/strike'
export const ENCHANT_FEED='@enchant/supply'
type Gear={ id?:string; category?:string; equipped?:boolean; quantity?:number; durability?:string; enchant?:EnchantGear }
type Kit={rune?:EnchantMark; foil?:EnchantMark}
type Element='火'|'水冰'|'雷'
type Shot={element:Element;ep:number}
type Fact={kind:'rune'|'foil';detail:string; triggered:boolean}
export type EnchantFight=Kit & {
  auto?:boolean
  guard?:boolean
  spent?:boolean
  remaining:number
  attempted:number
  hits:number
  // 首次触发的这一手不递减。两次自身手次内允许队友牺牲一个真正的动作。
  window?:number
  supplied?:boolean
  facts:Fact[]
}
function validMark(m:EnchantMark|undefined,g:Gear,kind:keyof Kit){
  if(!m || typeof m.id!=='string'|| !m.id || typeof m.name!=='string'|| !m.name || m.active!==true || m.bound!==g.id || !Number.isSafeInteger(m.revision) || m.revision<0)return false
  if(m.target && !['burn','poison','shield'].includes(m.target))return false
  if(kind==='rune'){
    if(!/^q[1-5]b?$/.test(m.effect) || m.effect==='q3b')return false
    if(m.effect==='q4b')return false // 借衣只凭委托单验收，不能把自己填成受托人来获得额外护持。
    return g.category===(m.effect==='q3'?'武器':'防具')
  }
  if(!/^n[1-5]b?$/.test(m.effect) || m.effect==='n1b' || m.used || g.category!=='武器')return false
  const max=['n1','n2','n2b','n4'].includes(m.effect)?2:1
  return Number.isSafeInteger(m.charges)&&Number.isSafeInteger(m.held)&&m.charges>0&&m.held>=0&&
    m.charges+m.held<=max && (m.effect!=='n2b'||m.charges<=1)
}
export function enchantKit(items:Gear[]) {
  const kit:Kit={}
  for(const g of items) {
    if(!g.id || !g.equipped || (g.quantity??1)!==1 || !g.enchant || isBrokenDurability(g.durability))continue
    for(const key of ['rune','foil'] as const){
      const m=g.enchant[key]
      if(!kit[key] && m && validMark(m,g,key))kit[key]={...m}
    }
  }
  return kit.foil||kit.rune?{enchantKit:kit}:{}
}
export function enchantStart(b:CombatStatBlock) {
  const kit=b.enchantKit
  if(!kit?.rune && !kit?.foil)return {}
  const enchant:EnchantFight={...kit,attempted:0,hits:0,remaining:kit.foil?.charges??0,facts:[]}
  return {enchant}
}
function fact(e:EnchantFight,kind:Fact['kind'],message:string,log:string[],triggered=true) {
  log.push('【'+e[kind]!.name+'】'+message+'。')
  if(e.facts.length<32 || triggered)e.facts.push({kind,detail:message,triggered})
}
function targetBlocked(m:EnchantMark,t:Combatant){
  if(m.target==='shield'&&!(t.curShield>0))return '承伤者没有护盾'
  if(m.target==='poison'&&!t.status.some(s=>!!s.combat?.poisonStacks))return '承伤者未中毒'
  if((m.effect==='n4b'||m.target==='burn')&&!t.status.some(s=>s.tone==='debuff'&&s.combat?.dotPerRound&&/燃烧|灼烧|点燃/.test(s.name)))return '承伤者未燃烧'
  return ''
}
function weatherBlocked(b:BattleState,m:EnchantMark){
  const id=m.effect==='q2b'?'water':m.effect==='n3b'||m.effect==='q2'?'rain':undefined
  const has=(s:string)=>b.battlefieldAffixes?.some(v=>v.id===s)
  if(id&&!has(id))return id==='rain'?'需要雨幕':'需要澜场'
  if(m.weather&&!has(m.weather))return '与图纸天气条件不符'
  return ''
}
function shot(m:EnchantMark):Shot{
  switch(m.effect){
    case 'n1':case 'n4b':return {element:'水冰',ep:4}
    case 'n2':case 'n2b':return {element:'火',ep:4}
    case 'n4':return {element:m.mode==='fire'?'火':'水冰',ep:5}
    case 'n3b':return {element:'雷',ep:3}
    default:return {element:'雷',ep:6}
  }
}
export function enchantOffer(b:BattleState,a:Combatant,t?:Combatant,reserve=0) {
  const e=a.enchant,m=e?.foil
  if(!m||!e)return
  const offer=shot(m)
  const reason=(!e.remaining?'没有战斗格':!t||t.side===a.side||t.left||t.curHp<=0?'请选定敌方目标':
    a.charging||a.smith?.yieldAttack||a.miefa?.reseal||a.miefa?.darkAt||a.status.some(s=>s.combat?.cannotAct)?'本手不能附能':
    weatherBlocked(b,m)||targetBlocked(m,t)||(a.curEp-reserve<offer.ep?'EP 不足':''))
  return {...offer,reason}
}
export function payEnchant(b:BattleState,a:Combatant,t:Combatant,log:string[]){
  const option=enchantOffer(b,a,t),e=a.enchant
  if(!option || !e || option.reason)return
  a.curEp-=option.ep
  e.attempted++
  fact(e,'foil','本击转'+option.element+'，出手消耗 '+option.ep+' EP',log,false)
  return option.element
}
export function enchantImmune(t:Combatant,elem:Element){
  const names=elem==='火'?['火属性免疫','火焰伤害免疫']:elem==='雷'?['雷属性免疫','雷电伤害免疫']:['水冰属性免疫','冰属性免疫','水冰伤害免疫']
  return t.status.some(s=>names.includes(s.name))
}
export function enchantHit(a:Combatant,t:Combatant,lost:number,absorbed:number,log:string[],immune=false){
  const e=a.enchant
  if(!e?.foil||!e.remaining)return
  e.remaining--;e.hits++
  if(e.hits===1 && /^n5b?$/.test(e.foil.effect))e.window=2
  fact(e,'foil',(immune?'命中但元素免疫':lost?'造成 '+lost+' 点生命伤害':absorbed?'本击由护盾全数接下':'命中但未造成生命伤害')+
    '，消耗一格，余 '+e.remaining+' 格'+(e.window?'。余导开启，两个自身回合内可接收一次友方供雷':'')+(t.left?'（目标已离场）':''),log,!immune)
}
export function enchantTurnEnd(a:Combatant,prior:EnchantFight|undefined,log:string[]){
  const e=a.enchant
  if(!e?.foil||!prior)return
  if(e.attempted>prior.attempted && e.hits===prior.hits)fact(e,'foil','未命中，保留战斗格',log,false)
  if(prior.window && e.window && --e.window===0)fact(e,'foil','余导已熄灭，未获外部雷源',log,false)
}
export function canFeed(b:BattleState,a:Combatant) {
  const ally=b.participants.B1
  return ally && ally!==a && ally.curHp>0&&!ally.left&&a.curHp>0&&!a.left&&ally.side===a.side&&
    !a.charging && !a.smith?.yieldAttack && !a.miefa?.darkAt && !a.miefa?.reseal &&
    !!ally.enchant?.window&&!ally.enchant.supplied
}
export function acceptSupply(b:BattleState,a:Combatant,name:string,ep:number,log:string[]) {
  const e=b.participants.B1?.enchant
  if(!e?.foil||!canFeed(b,a)||ep<=0)return
  e.supplied=true; delete e.window
  if(e.foil.effect==='n5')e.remaining=1
  fact(e,'foil',b.initialState[a.id].name+'以「'+name+'」供雷，消耗 '+ep+' EP 和本手行动，'+
    (e.remaining?'续一格，下一击仍需 6 EP':'雷能封入机关格，不追加攻击'),log)
}

export function enchantDefend(a:Combatant){
  if(a.enchant?.rune && !a.enchant.spent)a.enchant.guard=true
}
export function enchantMitigate(b:BattleState,t:Combatant,damage:number,shield:number,elem:string|null,log:string[]){
  const e=t.enchant,m=e?.rune
  if(!m||!e||e.spent||damage<=0||weatherBlocked(b,m))return damage
  let k=m.effect
  if(k==='q4')k=m.mode==='rain'?'q2':'q1'
  if(k==='q5' && m.mode!=='rescue')k='q1'
  let cap=0,pct=0
  if(k==='q1'&&e.guard){cap=6;pct=10}
  if(k==='q1b'&&shield===0){cap=4;pct=8}
  if(k==='q2'&&elem==='雷'&&b.battlefieldAffixes?.some(x=>x.id==='rain')){cap=24;pct=12}
  if(k==='q2b'&&elem==='水冰'){cap=24;pct=12}
  if((k==='q5'||k==='q5b')&&damage*5>=b.initialState[t.id].maxHp){
    cap=k==='q5'?40:28;pct=k==='q5'?10:8
  }
  const amount=Math.min(cap,Math.floor(damage*pct/100))
  if(amount<=0)return damage
  e.spent=true
  fact(e,'rune','抵消 '+amount+' 点直击余伤，本场次数已用',log)
  return damage-amount
}
export function enchantPierce(b:BattleState,a:Combatant,t:Combatant,shield:number,log:string[]){
  const e=a.enchant,m=e?.rune
  if(!e||!m||m.effect!=='q3'||e.spent||weatherBlocked(b,m)||targetBlocked(m,{...t,curShield:shield}))return 0
  const cut=Math.min(12,t.curShield,Math.floor(shield*15/100))
  if(!(cut>0))return 0
  t.curShield-=cut;e.spent=true
  fact(e,'rune','额外削盾 '+cut+'，不伤生命',log)
  return cut
}
