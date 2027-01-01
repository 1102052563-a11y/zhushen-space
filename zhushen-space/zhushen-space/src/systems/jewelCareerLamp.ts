import { useItems, type InventoryItem, type SocketedGem } from '../store/itemStore'
import { useMisc } from '../store/miscStore'
import { useNpc } from '../store/npcStore'
import { useCraft } from '../store/craftStore'
import { useEnhance } from '../store/enhanceStore'
import { useSkillTree } from '../store/skillTreeStore'
import { jewelTier } from './jewel'
import { addProduct, consumeMaterials, materialFingerprint, isMaterialAvailable, payManufacturing } from './manufacturingCommon'
import { isEquipmentCurrent } from './equipmentSettlement'
import { itemFromGem, gemFitsSlot } from './gemEngine'
import { isBrokenDurability } from './mvu/itemLifecycle'
import { removeJewelQuick, signalJewelEcho } from './jewelWorkEcho'
import { convertJewelRough } from './jewelRough'
import { fee, material } from './jewelWorkCommon'
import { facetStat } from './jewelWorkCut'
import type { JewelState } from './jewelTypes'
import { JEWEL_GRANTS, type JewelGrant } from './jewelCareerLessons'

export type LampStep='择石'|'点灯'|'暗航'|'核证'|'补证'|'盲刻'|'签名'|'交货'|'完结'|'退件'
export interface JewelLamp {
  step:LampStep
  asked?:boolean
  copied?:boolean
  surveyed?:boolean
  signal?:boolean
  location?:'甲内'|'远灯'|'已交回'
  departure?:string
  lens?:number
  paid?:number
  route?:string
  turn?:number
  witness?:string
  sketch?:string
  grant?:JewelGrant
  reward?:string
  loan?:SocketedGem
  loanFrom?:string
  after?:string
  service?:string
}

export const LAMP_STEPS:Record<LampStep,string>={
  择石:'灯匠寄来蓝色胸甲「拾潮」，甲号 W07，1 号孔内的「年轮」生命 +90。女儿刻过七道线，最后一道绕开白絮。两颗石头恰好凑齐不灭壁垒两件档。',
  点灯:'近岸有沉船，远灯也缺灯芯。灯匠要下水找人，胸甲上那枚石头必须原样回来。先核价再选，工费和耗材均为实扣。',
  暗航:'追兵也看得见灯。可提前熄灯引船、在近岸探路，或选用一件确实可用的作品。亮着远灯与走过浅湾是两份不同的记录。',
  核证:'市面上出现另一枚同名蓝石。证明哪颗经过你的手，别把工艺记录当成真伪鉴定。',
  补证:'值守员还在海面。回正文行动一轮再确认，或者请工会翻查寄件回单。',
  盲刻:'灯匠的女儿来交卷。留下一张工艺图，离开工作台，让她自己在另一块石头上刻第一条线。',
  签名:'女儿顺着标记避开了毛裂。旧甲上的最后一条线也还在。选定简图的授权范围。',
  交货:'检查原物位置。远灯上的原石须先装回原甲，借来的快拆石归还背包。结算时酬金与原石只能选一项。',
  完结:'工会已归档。旧甲归还，回单不可重复领取。',
  退件:'寄件已归还。重新接单不会退回上次实际用过的材料和工费。',
}
const stock=()=>useItems.getState().items
function physical(it:InventoryItem,worn=false){
  return isEquipmentCurrent(it)&&isMaterialAvailable(it,worn)&&!it.craft?.corrupted&&
    !it.tags?.some(x=>/借件|封签样|封签练料|教学样品|寄存|托管|绑定|任务专属|不可分解|已上架|传承|唯一|自定义/.test(x))&&
    it.id!==useSkillTree.getState().progress.B1?.miefa?.weapon&&
    !useCraft.getState().session.inputs.some(x=>x.itemId===it.id)&&useEnhance.getState().session?.itemId!==it.id
}
function counted(s:JewelState,uid:string) {
  if(!uid)return 0
  return stock().reduce((n,t)=>n+(t.jewel?.uid===uid?t.quantity:0)+(t.gems?.filter(g=>g.jewel?.uid===uid)?.length??0),0)
    +Number(s.work?.clip?.gem.jewel?.uid===uid)+Number(s.career?.lamp?.loan?.jewel?.uid===uid)
}
function consumable(it:InventoryItem){
  return physical(it)&&!it.gems?.length&&!it.smith&&!it.alchemy&&!it.enchant&&!it.molianBinding
}
function wornOrQuick(it:InventoryItem){
  return ['防具','武器','饰品'].includes(it.category)&&it.quantity===1&&!isBrokenDurability(it.durability)&&physical(it,true)
}
function stamp(it:InventoryItem){return [it.id,it.quantity,materialFingerprint(it)]}
function ownerAvailable(){
  const keeper=Object.values(useNpc.getState().npcs).filter(n=>n.name==='灯匠')
  return !keeper.length||keeper.length===1&&keeper[0].onScene&&!keeper[0].isDead&&keeper[0].deadTurn==null&&
    !/死去|死亡|重伤|濒死|倒地|昏迷|失去意识|无法行动/.test(keeper[0].status)
}

type Offer={key:string;label:string;kind:string;items?:InventoryItem[];slot?:number;price?:number;confirm?:boolean;grant?:JewelGrant;echo?:string}
function identify(it:InventoryItem){return it.name+'〔'+it.id+'〕 · '+it.gradeDesc}
export function lampChoices(s:JewelState):Offer[]{
  const f=s.career?.lamp,opts:Offer[]=[]
  const offer=(kind:string,label:string,data:Omit<Offer,'kind'|'label'|'key'>={})=>{
    const key=data.items?kind+'|'+JSON.stringify([data.items.map(stamp),data.slot]):kind
    opts.push({...data,kind,label,key})
  }
  if(f?.loan)offer('takeBack','取回寄在灯座的 '+f.loan.name+' · 返还背包')
  if(s.pause)return opts
  if(!f||f.step==='退件'){
    if(s.exams.includes(0))offer('take',f?'重新接取年轮':'接取雾港委托 · 年轮')
    return opts
  }
  const tier=jewelTier()
  if(f.step==='择石'){
    if(!f.asked)offer('ask','先问灯匠，哪一道刻线最重要')
    if(!f.copied)offer('copy','留取寄件拓片')
    offer('wrong','A08 · 蓝色生命 +90 · 七线穿过白絮')
    offer('identify','A07 · 蓝色生命 +90 · 第七线绕过白絮')
  }
  if(f.step==='点灯'&&tier>=1){
    const clamp=fee('蓝色',.08),remove=fee('蓝色',.70),make=fee('蓝色',.20)
    if(!f.asked)offer('ask','征求原主同意，核对转灯位置')
    if(ownerAvailable())offer('clip','留甲引光 · 近岸 · 租夹 '+clamp+' 币',{price:clamp,confirm:true})
    if(f.asked)offer('transfer','转入远灯 · 暂失生命 +90 与体质 +15 · 无损拆 '+remove+' 币',{price:remove,confirm:true})
    const loose=stock().filter(consumable)
    const ingredients=loose.filter(it=>it.category==='材料'&&it.name==='晶脂'&&!it.jewel)
    for(const item of loose){
      const z=item.jewel
      if(!z||counted(s,z.uid)!==1)continue
      if(z.kind==='rough'&&item.category==='材料'&&item.gemAttr==='生命'&&item.gradeDesc==='蓝色'){
        for(const resin of ingredients)offer('spare','另做灯芯 · '+identify(item)+' 和 '+identify(resin)+' 各 −1 · '+make+' 币',
          {items:[item,resin],price:make,confirm:true})
      }
      if(z.kind==='slice'&&z.effect==='c1b')offer('slice','照近岸 · '+identify(item)+' −1',{items:[item],confirm:true})
      if(z.kind==='lens'&&z.effect==='c4'&&(z.uses===1||z.uses===2))offer('lens','交付透镜 · '+identify(item)+' −1 · 可护航 '+z.uses+' 段',{items:[item],confirm:true})
    }
    for(const it of stock()){
      if(!wornOrQuick(it)||it.equipped)continue
      it.gems?.forEach((g,i)=>{
        if(g.jewelTray!=='quick'||g.attr!=='生命'||!gemFitsSlot(it.category,g.slot)||!g.jewel?.uid||
          g.jewel.kind!=='stone'||counted(s,g.jewel.uid)!==1)return
        offer('quick','借灯 · '+identify(it)+' 第 '+(i+1)+' 孔 '+g.name+'〔'+g.jewel.uid+'〕 · 快拆托耗尽，石头暂离原孔',
          {items:[it],slot:i,confirm:true})
      })
    }
  }
  if(f.step==='暗航'&&tier>=2){
    if(!f.surveyed)offer('map','核对近岸航图')
    if(!f.signal)offer('signal','向值守员索取正确灯号')
    if(f.surveyed)offer('guide','派人探路，延迟一轮引船')
    if(f.lens&&f.surveyed&&f.signal)offer('escort',f.lens===2?'用澄明透镜护送两段，第二船随后进港':'微热透镜只能撑一段，接回第一船后停灯冷却')
    if(f.location==='远灯'||f.departure?.includes('远灯'))offer('dark','提前熄灯 · 第二条船需等待')
    if(s.mentors['林德伯格遗稿']===3)offer('archive','借工会暗箱遮光一次')
    if(s.mentors['贝妮']===3)offer('sample','按反例复核灯油，改用低亮度灯芯')
    for(const it of stock()){
      const mark=it.jewel
      if(mark?.kind==='lens'&&mark.effect==='c4b'&&(mark.uses??1)>0&&counted(s,mark.uid)===1&&consumable(it))
        offer('shade','遮住一次追踪光 · '+identify(it)+' −1',{items:[it],confirm:true})
    }
    if(f.surveyed&&f.signal&&!s.flags.includes('年轮:隐灯')){
      let found=false
      for(const it of stock()){
        if(!it.equipped||!wornOrQuick(it))continue
        it.gems?.forEach((g,i)=>{
          const z=g.jewel
          if(found||!z||z.kind!=='stone'||!['c3b','c5','c5b','c3'].includes(z.effect)||z.face!=='lamp'||z.facet!=='lamp'||
            !gemFitsSlot(it.category,g.slot)||!(Number.isSafeInteger(z.delta)&&(z.delta??0)>0)||counted(s,z.uid)!==1)return
          try{if(facetStat(itemFromGem(g),true)!==g.statText)return}catch{return}
          found=true
          offer('reflect','守夜折光 · '+it.name+' 第 '+(i+1)+' 孔「'+g.name+'」 · 本段一次',{items:[it],slot:i})
        })
      }
    }
  }
  if(f.step==='核证'&&tier>=3){
    if(f.copied)offer('trace','用七道刻线的拓片核对寄件')
    else for(const copy of stock()){
      const z=copy.jewel
      if(z?.kind!=='rubbing'||z.effect!=='c2'||!z.line||!z.source?.[0]||counted(s,z.uid)!==1||!consumable(copy))continue
      const stone=stock().find(it=>it.jewel?.kind==='stone'&&it.jewel.uid===z.source![0]&&it.jewel.line===z.line&&counted(s,it.jewel.uid)===1&&consumable(it))
      if(stone)offer('compare','凭 '+identify(copy)+' 与 '+identify(stone)+' 示范拓痕比对，换看 W07 回单 · 不扣实物',{items:[copy,stone]})
    }
    if(['宝石街工匠','里德','隐名女宝石大师','恶魔铁匠'].some(name=>s.mentors[name]===3))
      offer('review','带上工会评议回单，核对旧工序')
    offer('wait','请值守员作证 · 等一轮正文')
  }
  if(f.step==='补证'){
    if(useMisc.getState().turnCount>(f.turn??Infinity))offer('witness','领取值守员证言')
    offer('desk','请工会查寄件回单 · 放弃 100 币招牌奖')
  }
  if(f.step==='盲刻'&&tier>=4){
    offer('omit','只标属性，让她按亮度找石')
    offer('repeat','标好刻线、余量和朝向，再移开双手')
  }
  if(f.step==='签名')for(const grant of JEWEL_GRANTS)offer('sign-'+grant,grant+' · '+
    (grant==='私传'?'只留给灯匠的女儿，保留家传订单':grant==='隐名'?'不公开作者，放弃招牌奖':'准许工会代做普通工序，减少独家订单'),{grant,confirm:true})
  if(f.step==='交货'){
    if(f.loan)return opts
    if(f.location==='远灯')offer('restore','从远灯取回 A07，装回 W07 第一孔')
    else if(f.location==='甲内'){
      offer('cash','原物交回 · 酬金 '+rewardCoins(f)+' 乐园币',{confirm:true})
      offer('rough','原物交回 · 改领蓝色生命原石 ×1，放弃酬金',{confirm:true})
    }
  }
  if(f.step==='完结'&&!f.after)offer('after',f.grant==='私传'?'接到家传物件回访':f.grant==='工会公版'?'回访工会代工台':'取无名回信')
  // 已经结清年轮才做出母晶，也可用新工单留下三份独立凭据。只写本次指定的真石。
  if(f.step==='完结'&&f.after){
    const materials=stock().filter(it=>it.category==='材料'&&consumable(it))
    for(const it of stock()){
      if(!it.equipped||!wornOrQuick(it))continue
      it.gems?.forEach((g,slot)=>{
        const z=g.jewel
        if(z?.kind!=='stone'||z.effect!=='s5'||z.sealed||counted(s,z.uid)!==1||!gemFitsSlot(it.category,g.slot))return
        const done=z.echo??[]
        if(done.length>=3)return
        const seat=identify(it)+' 第 '+(slot+1)+' 孔 · '+g.name
        if(!done.includes('补芯')){
          for(const raw of materials)if(raw.jewel?.kind==='rough'&&raw.gradeDesc==='蓝色'&&raw.gemAttr==='生命'&&counted(s,raw.jewel.uid)===1)
            offer('wick',seat+' · 补芯，交付 '+identify(raw)+' −1',{echo:'补芯',items:[it,raw],slot,confirm:true})
        }else if(!done.includes('换脂')){
          for(const resin of materials)if(!resin.jewel&&resin.name==='晶脂')
            offer('oil',seat+' · 换脂，交付 '+identify(resin)+' −1',{echo:'换脂',items:[it,resin],slot,confirm:true})
        }else if(!done.includes('校灯'))offer('checkLamp',seat+' · 与值守员核对一长两短，复明近岸灯',{echo:'校灯',items:[it],slot})
      })
    }
  }
  if(!['完结','退件','交货'].includes(f.step))offer('stop','主动退件 · 工费与已耗材料不退，无报酬',{confirm:true})
  return opts
}

function rewardCoins(f:JewelLamp){
  return 900+(f.grant==='私传'?200:0)+(f.grant!=='隐名'&&f.witness!=='工会代查'?100:0)
}
function restoreLoan(f:JewelLamp){
  if(!f.loan)return ''
  const id=f.loan.jewel?.uid
  if(!id||stock().some(it=>it.jewel?.uid===id||it.gems?.some(g=>g.jewel?.uid===id)))throw Error('寄存石编号异常，已停止返还')
  const name=f.loan.name
  addProduct({...itemFromGem(f.loan),acquisition:'雾港归还'})
  delete f.loan
  return name+'已回包，快拆托已使用。'
}

export function lampAct(s:JewelState,key:string){
  const choice=lampChoices(s).find(x=>x.key===key)
  if(!choice)throw Error('委托或实物已变化，请核对寄件、孔位、授权、材料和当前档位')
  const {kind,items,price}=choice
  s.career??={}
  if(kind==='take'){
    s.career.lamp={step:'择石',location:'甲内'}
    return '年轮 · 雾港灯匠把拾潮甲 W07 托给工会。甲与原石属于灯匠，不可领取。'
  }
  const f=s.career.lamp!
  if(choice.echo){
    const id=items![0].gems![choice.slot!].jewel!.uid
    if(items!.length>1)consumeMaterials([material(items![1])],false)
    if(signalJewelEcho(choice.echo,id)!==1)throw Error('回声母晶的孔位或回执已变化')
    f.service=choice.label
    return '雾港回访 · '+choice.label+'。该母晶记下「'+choice.echo+'」。不重复发放年轮酬金。'
  }
  if(kind==='takeBack'){
    const note=restoreLoan(f)
    if(f.step==='暗航'){
      f.step='点灯'
      delete f.departure
      delete f.paid
    }
    return note
  }
  if(kind==='stop'){
    const returned=restoreLoan(f)
    f.location='已交回';f.step='退件'
    return returned+'拾潮与 A07 已归还原主。提前退件，不发报酬，不回退已用材料。'
  }
  if(kind==='copy'){f.copied=true;return '年轮 · 留下第七道刻线拓片，未打磨原石。'}
  if(kind==='ask'){f.asked=true;return '灯匠只准许无损转灯，女儿最后刻的年线要绕开白絮。'}
  if(kind==='wrong')throw Error('第七线穿过白絮的是另一颗。再看看边缘，未动实物。')
  if(kind==='identify'){
    f.step='点灯'
    return '认出 A07，生命 +90。原甲第一孔与另一颗保持不灭壁垒两件档，体质 +15。'
  }
  if(f.step==='点灯'){
    if(price)payManufacturing('乐园币',-price,'年轮 · 点灯')
    if(kind==='quick'){
      f.loan=removeJewelQuick(items![0],choice.slot!)
      f.loanFrom=items![0].id+' 第 '+(choice.slot!+1)+' 孔'
    }else if(items)consumeMaterials(items.map(material),false)
    const routes:Record<string,string>={
      clip:'留甲引光，灯匠守塔。近岸可见，玩家需另行安排下水。',
      transfer:'A07 移至远灯，灯匠可走动。暂失生命 +90 与体质 +15，切勿独自下水。',
      spare:'备用生命原石与晶脂各耗一份，另做远灯灯芯。原甲仍可下水。',
      slice:'交付薄片照近岸，远船仍须等候。原甲留石。',
      lens:'交付工艺透镜给远灯，原甲留石。',
      quick:'快拆石暂借远灯。原甲不动，借石须原物回包。',
    }
    if(!routes[kind])throw Error('缺少交接结果')
    f.paid=price??0
    if(kind==='lens')f.lens=items![0].jewel!.uses
    f.location=kind==='transfer'?'远灯':'甲内'
    f.step='暗航'
    f.departure=routes[kind]
    return '年轮 · '+f.departure+(price?'实扣 '+price+' 乐园币。':'')+(items?'已核对 '+items.map(identify).join('、'):'')
  }
  if(kind==='map'){f.surveyed=true;return '已探明近岸浅湾，远海仍无航图。'}
  if(kind==='signal'){f.signal=true;return '值守员授权一长两短灯号，仅本段有效。'}
  if(f.step==='暗航'){
    if(kind==='shade')consumeMaterials(items!.map(material),false)
    const routes:Record<string,string>={
      dark:'提前熄灯，先引一船，第二条船等待接应',
      shade:'暗箱镜遮去追踪光一次，原镜交付',
      sample:'用试合反例换低亮灯，绕行浅湾',
      archive:'依遗稿借暗箱，遮光后立即交还',
      guide:'派人探路，近岸引船晚了一轮',
      escort:choice.label,
      reflect:'守夜折光 · 按正确灯号辨明近岸，避免本次暴露',
    }
    const route=routes[kind]
    if(!route)throw Error('没有可行航路')
    f.route=route;f.step='核证'
    if(kind==='reflect'&&!s.flags.includes('年轮:隐灯'))s.flags.push('年轮:隐灯')
    return '年轮 · '+route+'。没有自动消灭追兵。'
  }
  if(kind==='wait'){f.step='补证';f.turn=useMisc.getState().turnCount;return '请值守员补证，至少再过一轮正文。'}
  if(f.step==='核证'||f.step==='补证'){
    f.witness=kind==='desk'?'工会代查':choice.label
    f.step='盲刻'
    const gained=signalJewelEcho('守约')
    return f.witness+' · 已核对加工来源，未鉴定真伪。'+(gained?'回声记下守约。':'')
  }
  if(kind==='omit')throw Error('盲刻回放 · 她在同名石上找错了位置。补上刻线和朝向，再试一次。')
  if(kind==='repeat'){
    f.step='签名';f.sketch='灯匠的女儿在另一枚新石上独立复刻，原石未动。'
    const gained=signalJewelEcho('复作')
    return f.sketch+(gained?'回声记下复作。':'')
  }
  if(choice.grant){
    f.grant=choice.grant;f.step='交货'
    return '年轮简图 · '+choice.label+'。待归还原石和结清酬金。'
  }
  if(kind==='restore'){
    f.location='甲内'
    return '远灯熄灭。A07 回到 W07 第一孔，生命上限与两件档恢复，不恢复当前生命。'
  }
  if(kind==='cash'||kind==='rough'){
    if(kind==='cash')payManufacturing('乐园币',rewardCoins(f),'年轮 · 雾港工钱')
    else addProduct(convertJewelRough({name:'雾港试料',gradeDesc:'蓝色',category:'宝石',gemAttr:'生命',gemSlot:'防具',effect:'生命+90',equipped:false,quantity:1,tags:['宝石']}))
    f.reward=kind==='cash'?rewardCoins(f)+' 乐园币':'蓝色生命原石 ×1'
    f.location='已交回';f.step='完结'
    const gained=signalJewelEcho('归还')
    return '雾港归档 · 原甲与刻线交还，收到 '+f.reward+'，酬金与原石只取其一。'+(gained?'回声记下归还。':'')
  }
  if(kind==='after'){
    f.after=choice.label
    return '年轮 · '+choice.label+'。新线索已记入回访簿，不重复发报酬。'
  }
  throw Error('委托记录已更新')
}

export function lampReport(f:JewelLamp){
  return ['雾港·年轮 '+f.step,'灯匠 W07 原石 A07 '+f.location,f.asked?'授权无损转灯':'',
    f.departure,f.paid?'已付 '+f.paid+' 币':'',f.loan?'借灯中的实物 '+f.loan.name.slice(0,28):'',f.route,f.witness,f.sketch,
    f.grant,f.reward?'已收 '+f.reward:'',f.after,f.service].filter(Boolean).join('，').slice(0,280)
}
