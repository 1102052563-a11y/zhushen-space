import { useItems, type InventoryItem } from '../store/itemStore'
import { useMisc } from '../store/miscStore'
import { useNpc } from '../store/npcStore'
import { check } from './enchantWork'
import { deriveBattlefieldAffixes } from './battlefield'
import { isBrokenDurability } from './mvu/itemLifecycle'
import type { EnchantMark, EnchantState } from './enchantTypes'

export type FerryStep = '接件'|'守闸'|'绞盘'|'验印'|'复刻'|'结单'
export interface FerryOrder {
  step:FerryStep
  asked?:boolean
  surveyed?:boolean
  invited?:boolean
  seal?:string
  departure?:string
  watchTurn?:number
  pay?:number
  audit?:string
  final?:string
}
type Place = 'rune'|'foil'|'seal'
type Tool = {item:InventoryItem; mark:EnchantMark; place:Place; count:number; key:string}
type Choice = {id:string; label:string; tool?:Tool}
const trace = (s:EnchantState, flag:string) => { if(!s.flags.includes(flag))s.flags.push(flag) }
const knownSeal = ['f1','f1b','f2','f2b','f3','f3b','f4','f4b','f5','f5b']
function hasWeather(weather?:string) {
  return !weather || deriveBattlefieldAffixes(useMisc.getState().weather).some(a=>a.id===weather)
}

// 祁岑是工会单默认的船工。若正文已建立这名角色，尊重在场和伤亡记录。
export function ferrymanAvailable(){
  const known=Object.values(useNpc.getState().npcs).filter(n=>n.name==='祁岑')
  return known.length===0 || (known.length===1 && known[0].onScene && known[0].deadTurn==null &&
    !/死亡|濒死|重伤|昏迷|倒地|失去意识|无法行动/.test(known[0].status))
}

// 通过每件实物的编号与印记版本生成按钮凭据。提交时重新检索，不接受来自 UI 的自报效果与花费。
export function storyTools():Tool[] {
  const tools:Tool[]=[]
  const items=useItems.getState().items
  for(const it of items){
    if(!it.id||!it.equipped||!it.enchant||isBrokenDurability(it.durability)||items.filter(x=>x.id===it.id).length!==1)continue
    try{check(it,true)}catch{continue}
    for(const place of ['rune','foil','seal'] as const){
      const m=it.enchant[place]
      if(!m||!Number.isSafeInteger(m.revision)||!m.id)continue
      // 自创攻击条件约束出刀时机。已封给机关的格数独立于战斗池，不要求闸门中毒或燃烧。
      if(place!=='foil'&&(m.target||!hasWeather(m.weather)))continue
      if(m.bound!==it.id||m.revision<0)continue
      const id=m.effect
      if(place==='seal'&&(!knownSeal.includes(id)||it.category!=='饰品'))continue
      if(place==='foil'&&(!['n1','n1b','n2b','n5b'].includes(id)||it.category!=='武器'))continue
      if(place==='rune'&&!((id==='q3b'&&it.category==='武器')||(id==='q4b'&&it.category==='防具')))continue
      if(!Number.isSafeInteger(m.held)||m.held<0||!Number.isSafeInteger(m.charges)||m.charges<0)continue
      const count=id==='n1b'?2:1
      if((place==='foil'?m.held:m.charges)<count)continue
      if(id==='n5b'&&!m.used)continue
      const key=JSON.stringify([it.id,place,m.id,m.revision,id,m.held,m.charges,m.stored,m.delegate])
      tools.push({item:it,place,mark:m,count,key})
    }
  }
  return tools
}

export function spendStoryTool(key:string) {
  const tool=storyTools().find(t=>t.key===key)
  if(!tool)throw Error('寄件或印记已变化，请核对实物、预留格和穿戴状态')
  const {item,place,mark,count}=tool
  // 先用闸门封格不会令尚未开战的临时箔失效。战斗端另行标记已入场。
  const next={...mark,revision:mark.revision+1}
  if(place==='foil')next.held-=count
  else next.charges-=count
  if(next.charges===0)next.active=false
  if(mark.effect==='f3'||mark.effect==='f3b')delete next.stored
  if(mark.effect==='q4b')next.delegate='B1'
  useItems.getState().updateItem(item.id,{enchant:{...item.enchant,[place]:next}})
  const actual=useItems.getState().items.find(it=>it.id===item.id)?.enchant?.[place]
  if(!actual||actual.revision!==next.revision||actual.held!==next.held||actual.charges!==next.charges)
    throw Error('印记核销未完成')
  return item.name+' · '+mark.name+'，'+(place==='foil'?'封格':'可用次数')+' −'+count
}

export function ferryChoices(s:EnchantState):Choice[]{
  if(s.pause)return []
  const f=s.career?.ferry
  const choices:Choice[]=[]
  const offer=(id:string,label:string,tool?:Tool)=>choices.push({id:tool?id+'|'+tool.key:id,
    label:tool?label+' · '+tool.item.name+' #'+tool.item.id.slice(-5)+' · '+tool.mark.name+' −'+tool.count:label,tool})
  if(!f)return [{id:'take',label:'接取末班渡船'}]
  if(f.step==='接件'){
    if(!f.asked)offer('ask','追问上回冻伤的原因')
    if(!f.seal)for(const t of storyTools()){
      if(t.mark.effect==='f1'||t.mark.effect==='f1b')offer('sign','封记寄件',t)
    }
    offer('enter','签单守闸')
    offer('return','拒收裂刀，转交安全复检')
  }
  if(f.step==='守闸'){
    const ready=ferrymanAvailable()
    if(!f.surveyed)offer('survey','查看船主交付的浅岸航图')
    for(const t of storyTools()){
      const {effect:id,stored,delegate}=t.mark
      if(id==='n1'||id==='n1b')offer('cut',id==='n1'?'用封格冻住水线':'合用两格切开加厚水线',t)
      if(id==='n2b')offer('light','点亮渡灯，请船工接应',t)
      if(id==='n5b')offer('relay','转供闸机',t)
      if(id==='q3b')offer('wire','用断缆线切断钢索',t)
      if(id==='q4b'&&ready&&delegate==='祁岑')offer('lend','借护持给祁岑守闸',t)
      if((id==='f2'||id==='f2b')&&f.surveyed&&hasWeather('fog'))offer('guide',id==='f2'?'改走浅岸':'照亮近岸，旅客步行换船',t)
      if((id==='f3'||id==='f3b')&&ready&&delegate==='祁岑'&&(stored==='ice'||stored==='fire'))
        offer('agent',stored==='ice'?'祁岑启扣凝住水线':'祁岑启扣点亮渡灯',t)
    }
    offer('crank',s.mentors['里德']===3?'借用机械后备':'手摇绞盘 · 多守一轮')
  }
  if(f.step==='绞盘'){
    if(useMisc.getState().turnCount>(f.watchTurn??Infinity))offer('hold','完成一轮守闸，请旅客推绞盘')
    offer('transfer','立即请港务队代班 · 放弃本单报酬')
  }
  if(f.step==='验印'){
    if(f.invited){
      for(const t of storyTools()){
        if(t.mark.effect==='f4')offer('guest','核对工会邀约与客名片',t)
        if(t.mark.effect==='f4b')offer('cargo','只核对货物来路',t)
      }
    }
    if(s.mentors['秘纹师']===3)offer('trace','沿伪造的外印追查来路')
    offer('refuse','拒绝抹去外印')
    offer('joint','取得原匠同意，仅授权这一批')
    offer('display','只交无功能的展示稿')
  }
  if(f.step==='复刻'){
    offer('revoke','回收许可，暂停异地制作')
    offer('review','退件复核，寄回正确的收笔图')
    if(s.mentors['绘画者']===3)offer('teach','附去除口述提示的补图课')
    if(s.mentors['蛇脱符文档案']===3)offer('local','补传当地材料验证过的地方简本')
  }
  return choices
}

export function runFerry(s:EnchantState,key:string) {
  const choice=ferryChoices(s).find(c=>c.id===key)
  if(!choice)throw Error('当前工单不支持这项操作，请核对时段、寄件和穿戴')
  const action=key.split('|')[0]
  s.career??={}
  const f:FerryOrder=s.career.ferry??={step:'接件'}
  const t=choice.tool
  const spent=t?'已使用 '+spendStoryTool(t.key)+'。':''
  if(t)trace(s,'出勤:'+t.mark.effect)
  if(action==='take')return '末班渡船 · 祁岑送来缺口钩刀和一段带霜的钢索，原物由工会托管。'
  if(action==='ask'){
    f.asked=true
    return '自动护卫耗掉了最后一道霜。祁岑想在寄件上写「留给身后的孩子」。'
  }
  if(action==='sign'){
    f.seal=t!.mark.effect==='f1b'?'祁岑私印':'工会见证印'
    return spent+'寄件加盖'+f.seal+'，留待归还时复核。'
  }
  if(action==='enter'){
    f.step='守闸'
    return '签单守闸。若用实物，按当前穿戴件实际扣格。可改用绞盘。'
  }
  if(action==='survey'){
    f.surveyed=true
    return '核过浅岸航图，只可在实际有雾时用返航灯绕行。'
  }
  if(action==='crank'&&s.mentors['里德']!==3){
    f.step='绞盘';f.watchTurn=useMisc.getState().turnCount
    return '手摇绞盘，需要额外一轮正文。尚未离港，可以转托港务队。'
  }
  if(f.step==='验印'){
    f.step='复刻'
    f.audit=choice.label.split(' · ')[0]
    trace(s,'验印:'+action)
    return spent+'不署名的订单 · '+f.audit+'。没有转让母图。另一座渡口寄来一张洇开的学徒样卷。'
  }
  if(f.step==='复刻'){
    f.step='结单';f.final=choice.label
    if(action==='local'||action==='teach')trace(s,'异地传授')
    return '第二座渡口 · '+f.final+'。'+(action==='revoke'?'未确认复刻成功。':'学徒按修订稿完成了独立试样。')+'工单完结，不再重复支付。'
  }
  const outcomes:Record<string,[string,number]>={
    cut:['水线冻结，'+(ferrymanAvailable()?'祁岑':'旅客')+'切断缆绳，按时离港',700],
    light:['玩家点灯，船工找到绞盘并协力放行',520],
    relay:['外源余雷转给闸机，按时离港',700],
    wire:['切断钢索，省下换工具的时间',650],
    lend:['借衣护住操作绞盘的祁岑，护持已归还',580],
    guide:['浅岸改道，错过原泊位，货损待核',380],
    agent:['受托人祁岑亲自启扣'+(t?.mark.stored==='ice'?'冻住水线':'点亮渡灯')+'，他想跟你学画图',700],
    crank:['借机械后备直接离港',480],
    hold:['旅客推绞盘，迟到一轮，货损待核',310],
    transfer:['港务队代班，放弃本单报酬',0],
    return:['缺口钩刀原样退件，安全复检'+(s.mentors['闻栖']===3?'获工会认可':'待办'),0],
  }
  const result=outcomes[action]
  if(!result)throw Error('守闸工单缺失')
  f.step='验印';f.invited=action!=='return'
  f.departure=result[0];f.pay=result[1]
  if(action==='agent')trace(s,'祁岑申请')
  if(action==='return'&&s.mentors['闻栖']===3)trace(s,'复检认可')
  if(f.pay){
    const before=useItems.getState().currency.乐园币
    useItems.getState().adjustCurrency('乐园币',f.pay,'末班渡船 · 委托净收入',true)
    if(useItems.getState().currency.乐园币!==before+f.pay)throw Error('工单收款未结清')
  }
  const check=f.seal?'返件时由'+(f.seal==='祁岑私印'?'祁岑':'工会')+'复核原封，记一次拆封。':''
  return spent+f.departure+'。'+check+'净收入 '+f.pay+' 乐园币。'+(f.invited?'收到工会验印邀请。':'')
}
