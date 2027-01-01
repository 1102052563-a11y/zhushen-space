import { equipmentGradeNumber, useItems, type InventoryItem as Item } from '../store/itemStore'
import { useSkillTree } from '../store/skillTreeStore'
import { useCraft } from '../store/craftStore'
import { useEnhance } from '../store/enhanceStore'
import { useCombat } from '../store/combatStore'
import { useCharacters } from '../store/characterStore'
import { isLockedKey, lkItemField } from '../store/lockStore'
import { isBrokenDurability } from './mvu/itemLifecycle'
import { isBoundScythe } from './molianBinding'
import { availableForCraft } from './craftRecipes'
import { payManufacturing, addProduct, consumeMaterials, materialFingerprint, type Material } from './manufacturingCommon'
import { runStateTransaction } from './stateTransaction'
import { recordPanelFact } from './panelHistory'
import { enchantActive,enchantDraft,enchantMaker,enchantPeriod,enchantPlans,enchantState,enchantTier,
  etBase,etBlock,etProgress,saveEnchant } from './enchant'
import type { EnchantGear,EnchantPlan,EnchantMark as Mark } from './enchantTypes'

export const etChannels=['rune','foil','seal'] as const
export type Channel=typeof etChannels[number]
export type EtOrder={
 action:'inscribe'|'package'|'install'|'remove'|'toggle'|'switch'|'return'|'inspect'|'transfer'
 plan?:string; body?:string; packet?:string; channel?:Channel; donor?:string; delegate?:string
 count?:number; reserve?:number; lining?:boolean; from?:string; substitute?:boolean
}
export interface EtQuote {
 order:Readonly<EtOrder>; title:string; kept:string; loss:string; detail:string; cost:number; rows:string[]
}
const pending=new WeakMap<EtQuote,{stock:Item[];player:unknown;state:unknown;summary:string}>()
const stock=()=>useItems.getState().items
function get(id?:string){
 const rows=stock().filter(i=>id&&i.id===id)
 if(rows.length!==1)throw Error('请明确选择一件物品，编号不能重复')
 return rows[0]
}
const named=(it:Item)=>it.name+' +'+(it.enhanceLevel||0)+' · '+it.gradeDesc+' 〔'+it.id+'〕'
const locked=(it:Item,k:string)=>isLockedKey(lkItemField(it.id,k))
function usable(it:Item){
 return availableForCraft(it)&&!locked(it,'quantity')&&!it.tags?.some(t=>/^(?:托管|封签练料|借件|寄存|教学样品|任务专属|专属绑定|剧情绑定|不可分解|已上架)$/.test(t))
  &&!useCraft.getState().session.inputs.some(x=>x.itemId===it.id)&&useEnhance.getState().session?.itemId!==it.id
}
export function check(it:Item,allowWorn=false){
 if(it.quantity!==1||!usable(allowWorn?{...it,equipped:false}:it)||locked(it,'enchant'))throw Error('请先卸下、解锁并确认单件。借件、寄存与在制物不能使用')
 if(isBoundScythe(it)||useSkillTree.getState().progress.B1?.miefa?.weapon===it.id)throw Error('专属武器请改用独立外设')
 if(it.craft?.corrupted)throw Error('腐蚀已封闭工艺')
}
export const etChannel=(effect:string):Channel=>effect.startsWith('q')?'rune':effect.startsWith('n')?'foil':'seal'
function durability(it:Item){
 const pair=/^(\d{1,7})\s*[/／]\s*(\d{1,7})$/.exec(it.durability?.trim()||'')
 return pair&&+pair[2]>0&&+pair[1]<=+pair[2]?{cur:+pair[1],max:+pair[2]}:undefined
}
const stamp=(it:Item)=>[it.gradeDesc,it.category,it.durability,it.enhanceLevel].join('/')
export function etCapacity(it:Item){
 const g=equipmentGradeNumber(it),d=durability(it)
 if(!g||isBrokenDurability(it.durability)||d?.cur===0)return 0
 if(!d&&it.enchant?.inspection!==stamp(it))return -1
 return Math.max(0,(g<3?1:g<5?2:g<9?3:4)-(d&&d.cur*2<d.max?1:0))
}
export const etLoad=(id:string)=>[1,1,2,3,4][etBase(id)?.tier??4]
const loadOf=(g:EnchantGear)=>etChannels.reduce((sum,k)=>sum+(g[k]?etLoad(g[k]!.effect):0),0)
const prices:Record<string,number>={空箔:120,寒盐:90,铜丝:80,封蜡:60,焰砂:120,纸胚:80,导纹墨:140,校样纸:120,
 清纹液:200,隔离衬片:240,空白印芯:12000,匠方签片:8000,双面绢:4500,印泥:900,见证签:2300,旧铜扣:60,冰晶砂:135,熟铜丝:100}
export function etSub(p:EnchantPlan){
 const from=p.materials[0].name
 const to=({铜丝:'熟铜丝',空箔:'双面箔',纸胚:'定向纸',银丝:'冷钢丝',玻璃片:'晶玻璃',铜扣:'旧铜扣',双面绢:'覆膜双面绢',双面箔:'隔层双面箔',导雷丝:'绝缘导雷丝',冷钢丝:'镀银钢丝',定向纸:'符文纸',空白印芯:'无名印芯'} as Record<string,string>)[from]
 return to?{from,to}:undefined
}
function materials(rows:{name:string;qty:number}[],tier:number){
 const charges:Material[]=[],lines:string[]=[]
 let cost=0
 const need=new Map<string,number>()
 for(const {name,qty} of rows){
  if(!Number.isSafeInteger(qty)||qty<1||qty>100)throw Error('用料无效')
  need.set(name,(need.get(name)||0)+qty)
 }
 for(const [name,qty] of need){
  let left=qty
  // 图纸只指定料名。优先取低品级的同批库存，同品级尽量选够用的一批，不混用异效材料。
  const batches=new Map<string,{grade:number;total:number;items:Item[]}>()
  for(const it of stock()){
   if(it.name!==name||it.category!=='材料'||it.enchant||!usable(it))continue
   const key=materialFingerprint(it)
   const batch=batches.get(key)??{grade:equipmentGradeNumber(it)||Number.MAX_SAFE_INTEGER,total:0,items:[] as Item[]}
   batch.total+=it.quantity
   batch.items.push(it)
   batches.set(key,batch)
  }
  const selected=[...batches.values()].sort((a,b)=>a.grade-b.grade||b.total-a.total)[0]
  for(const it of selected?.items??[]){
   if(!left)break
   const take=Math.min(it.quantity,left)
   charges.push({itemId:it.id,name,gradeDesc:it.gradeDesc,category:it.category,qty:take,itemFingerprint:materialFingerprint(it)})
   lines.push(name+' ×'+take+' · 背包〔'+it.id+'〕 · '+[it.gradeDesc,it.subType,it.effect].filter(Boolean).join(' · '))
   left-=take
  }
  if(left){
   const unit=prices[name]??(name==='无名印芯'?12500:[150,320,900,2400,5400][tier])
   cost+=left*unit;lines.push(name+' ×'+left+' · 工会代购 '+(left*unit))
  }
 }
 return {charges,lines,cost}
}
function buildMark(p:EnchantPlan,rev:number):Mark{
 const effect=p.effect
 const charges=effect==='f5b'||['n1','n2','n2b','n4','n1b'].includes(effect)?2:1
 return {id:p.id,name:p.name,effect,author:enchantMaker(),revision:rev,active:false,
   weather:p.weather,target:p.target,charges,held:0,preset:p.reserve,
   mode:effect==='n4'?'ice':effect==='q4'||effect==='q5'?'guard':undefined}
}
function packageMark(mark:Mark){
 const p=etBase(mark.effect)!
 addProduct({name:mark.name,category:'工具',effect:'附魔工坊 · '+(p.slot)+'用成品。装配后生效。',gradeDesc:['白色','绿色','蓝色','暗紫色','传说级'][p.tier],
  tags:['封装附魔'],quantity:1,equipped:false,enchant:{packet:mark}})
}
function setGear(it:Item,gear:EnchantGear,dur?:string){
 const value=etChannels.some(k=>gear[k])||gear.packet||gear.inspection||gear.period?gear:undefined
 useItems.getState().updateItem(it.id,{enchant:value,...(dur?{durability:dur}:{})})
 const after=get(it.id)
 if(after.enchant!==value||dur&&after.durability!==dur)throw Error('装备发生变化，撤销工单')
}
function activate(it:Item,key:Channel){
 for(const other of stock()){
  const m=other.enchant?.[key]
  if(other.id!==it.id&&m?.active){
   if(locked(other,'enchant'))throw Error('原出战纹路已锁定')
   setGear(other,{...other.enchant,[key]:{...m,active:false,revision:m.revision+1}})
  }
 }
}
function prepare(o:EtOrder){
 if(useCombat.getState().battle.active)throw Error('战斗中不能更换或制作')
 const {action}=o, creating=action==='inscribe'||action==='package'||action==='transfer'
 const s=enchantDraft()
 const body=action==='package'?undefined:get(o.body)
 if(body){
  check(body,action==='toggle'||action==='switch')
  if(!['武器','防具','饰品'].includes(body.category))throw Error('请指定装备')
 }
 const gear:EnchantGear=structuredClone(body?.enchant??{})
 const retained=body?named(body)+' · 原名、强化、宝石、匠印保留':'按份入库，装配前不生效'
 let cost=0,title='',detail='',loss='无',dur:string|undefined
 let fees=0
 const parts:{name:string;qty:number}[]=[],consume:Material[]=[]
 const count=o.count??1
 if(!Number.isInteger(count)||count<1||count>8||(action!=='package'&&count!==1))throw Error('每次可制作 1–8 份印箔或一件装备')
 let product:Mark|undefined, extra:{it:Item;gear:EnchantGear}|undefined
 let tier=0,plan:EnchantPlan|undefined,enable:Channel|undefined
 if(creating||action==='install'){
  if(creating){
   if(!enchantActive()||s.pause)throw Error('请在副职业界面登记并开启研习')
   const p=enchantPlans(s).find(x=>x.id===o.plan)
   if(!p||!(s.learned[p.id]>=40))throw Error('先在图谱完成定型')
   const error=etBlock(s,p);if(error)throw Error(error)
   const original=etBase(p.effect)
   if(!original||original.slot!==p.slot||original.tier!==p.tier)throw Error('图纸和原型不符')
   tier=p.tier;plan=p
   const sub=o.substitute?etSub(original):undefined
   if(o.substitute&&(!sub||enchantTier()<1||s.learned[p.id]<40))throw Error('此图暂不能替料')
   for(const m of original.materials)parts.push({name:sub?.from===m.name?sub.to:m.name,qty:m.qty*count})
   product=buildMark(p,s.revision+1)
   fees=[60,150,400,1200,3500][tier]*count
   title=(action==='package'?'封装':action==='transfer'?'转写':'按图附魔')+' · '+p.name+' ×'+count
  }else{
   const packet=get(o.packet);check(packet)
   product=packet.enchant?.packet
   if(!product||product.bound||!etBase(product.effect)||packet.category!=='工具')throw Error('请选一份合法的封装成品')
   consume.push({name:packet.name,itemId:packet.id,gradeDesc:packet.gradeDesc,qty:1,itemFingerprint:materialFingerprint(packet)})
   title='装配 · '+product.name;loss='消耗封装件 '+named(packet)
  }
  const proto=etBase(product.effect)!, key=etChannel(product.effect)
  if(!body){
   if(key==='rune')throw Error('器纹需在装备上直接铭刻')
   detail=proto.description
  }else{
   if(proto.slot!==body.category)throw Error('请选择'+proto.slot+'作为本体')
   if(isBrokenDurability(body.durability)||body.smith?.scar)throw Error('请先修复破损或原伤')
   if(action==='transfer'){
    const old=get(o.from);check(old)
    if(key!=='rune'||old.id===body.id||old.enchant?.rune?.id!==product.id||old.enchant.rune.author!==enchantMaker()||enchantTier()<3)throw Error('大师只能转写自己的同图器纹到另一件装备')
    extra={it:old,gear:{...old.enchant,rune:undefined}}
    parts.push({name:'清纹液',qty:1});loss='原器纹卸下 · '+named(old)
   }
   if(gear[key])throw Error('已有'+gear[key]!.name+'，请先明确卸下')
   const mark:Mark={...product,active:true,bound:body.id,revision:product.revision+1}
   if(key==='foil'){
    const reserve=product.effect==='n1'?product.preset??o.reserve??0:product.preset??0
    if(!Number.isInteger(reserve)||reserve<0||reserve>mark.charges)throw Error('预留格数无效')
    mark.held=reserve;mark.charges-=reserve
    if(gear.period===enchantPeriod()){
     const d=durability(body)
     if(o.lining||!d||d.cur<=1||locked(body,'durability'))parts.push({name:'隔离衬片',qty:1})
     else dur=(d.cur-1)+'/'+d.max
    }
   }
   if(/^f3b?$/.test(mark.effect)){
    const other=get(o.donor);check(other)
    const donor=other.enchant?.foil
    if(!donor||!['n1','n2','n2b'].includes(donor.effect)||donor.charges<1||donor.used||donor.bound!==other.id)throw Error('请选一件仍有可用霜或火的武器')
    mark.stored=donor.effect==='n1'?'ice':'fire';mark.originId=other.id
    extra={it:other,gear:{...other.enchant,foil:{...donor,charges:donor.charges-1,revision:donor.revision+1}}}
    loss+=' · 从'+named(other)+'转入 1 格'
   }
   if(/^f3b?$/.test(mark.effect)||mark.effect==='q4b')mark.delegate=o.delegate?.trim().slice(0,20)||'祁岑'
   gear[key]=mark
   const cap=etCapacity(dur?{...body,durability:dur}:body)
   if(cap<0)throw Error('旧件缺少耐久证据，请先到装备页无损验材')
   if(loadOf(gear)>cap)throw Error('承载不足 · 需要 '+loadOf(gear)+'，现有 '+cap)
   enable=key
   const before=stock().find(i=>i.enchant?.[key]?.active)
   detail=proto.description+' · 承载 '+loadOf(gear)+'/'+cap+(key==='foil'?' · 战斗 '+mark.charges+'，预留 '+mark.held:'')+
     (mark.delegate?' · 受托 '+mark.delegate:'')+(before?' · 替换出战项 '+before.name:'')
   if(dur)loss+=' · 频繁重附，耐久 −1 至 '+dur
  }
 }else if(body){
  const k=o.channel??'foil',m=gear[k]
  if(action==='inspect'){
   if(isBrokenDurability(body.durability)||!equipmentGradeNumber(body))throw Error('破损或未知品级无法测载')
   gear.inspection=stamp(body)
   title='无损验材';detail='可承载 '+etCapacity({...body,enchant:gear})+'，不写入或恢复耐久'
  }else{
   if(!m||m.bound!==body.id)throw Error('该装备没有这道附魔')
   m.revision++
   if(action==='toggle'){
    if(!m.active&&(isBrokenDurability(body.durability)||!m.charges&&!m.held))throw Error('装备已破损或次数耗尽')
    m.active=!m.active
    if(m.active)enable=k
    title=m.active?'选为出战项':'暂停出战'
    detail=m.name+(m.active?' · 其余同类纹路暂停':'')
   }else if(action==='switch'){
    if(m.effect==='q4')m.mode=m.mode==='rain'?'guard':'rain'
    else if(m.effect==='q5')m.mode=m.mode==='rescue'?'guard':'rescue'
    else if(m.effect==='n4')m.mode=m.mode==='fire'?'ice':'fire'
    else throw Error('此图不可换相')
    title='切换响应';detail=m.name+' · '+({guard:'守势',rescue:'救急',ice:'水冰',fire:'火',rain:'雨檐'})[m.mode]
   }else if(action==='return'){
    if(m.effect!=='f3b'||!m.charges||!m.stored)throw Error('没有可归还的密封格')
    const old=get(m.originId);check(old)
    const f=old.enchant?.foil
    if(!f||f.used||f.bound!==old.id||(m.stored==='ice'?f.effect!=='n1':!['n2','n2b'].includes(f.effect))||f.held+f.charges>=2)throw Error('原箔已过期或没有空位')
    extra={it:old,gear:{...old.enchant,foil:{...f,charges:f.charges+1,revision:f.revision+1}}}
    m.charges=0;m.active=false
    title='归还未用格';detail=named(old)+' · 原箔恢复一格'
   }else if(action==='remove'){
    title='卸下 · '+m.name
    if(k==='rune'){parts.push({name:'清纹液',qty:1});loss='清除器纹，不返原料'}
    else if(k==='foil'&&!m.used&&!m.held&&!m.charges)loss='空箔作废'
    else if(k==='foil'&&!m.used&&m.charges+m.held===buildMark(etBase(m.effect)!,0).charges){
      product={...m,active:false,bound:undefined,charges:m.charges+m.held,held:0};detail='未用印箔完整回收'
    }else if(k==='seal'&&!m.stored&&m.charges===buildMark(etBase(m.effect)!,0).charges){
      product={...m,active:false,bound:undefined};detail='回收未用封装件'
    }else loss='放弃余量 · 可用 '+m.charges+' / 预留 '+m.held+'，不返料'
    if(k==='foil'&&(m.used||!product))gear.period=enchantPeriod()
    delete gear[k]
   }else throw Error('未知工单')
  }
 }
 const {charges,lines,cost:buy}=materials(parts,tier)
 cost=buy+fees
 if(fees)lines.push('工费 '+fees)
 const result:EtQuote={order:o,title,kept:retained,loss,detail,cost,rows:lines}
 function apply(){
  if(cost)payManufacturing('乐园币',-cost,title)
  if(consume.length||charges.length)consumeMaterials([...consume,...charges],false)
  if(body&&enable)activate(body,enable)
  if(extra)setGear(extra.it,extra.gear)
  if(body)setGear(body,gear,dur)
  if(product&&(!body||action==='remove'))for(let i=0;i<count;i++)packageMark({...product})
  const note=[title,body&&body.name,detail,loss!=='无'&&loss,cost&&('支付 '+cost+' 乐园币')].filter(Boolean).join(' · ')
  if(enchantActive()){
   if(plan){
    for(const id of new Set([plan.id,plan.effect]))s.made[id]=(s.made[id]??0)+count
    etProgress(s,plan)
   }
   saveEnchant(s,note,creating)
  }
  recordPanelFact('附魔研习',note)
  return note
 }
 return {result,apply,inputs:[...consume,...charges]}
}
export function quoteEnchant(o:EtOrder){
 const {result,inputs}=prepare(Object.freeze({...o}))
 pending.set(result,{stock:stock(),state:enchantState(),player:useCharacters.getState().characters.B1,summary:JSON.stringify([result,inputs])})
 return Object.freeze(result)
}
export function commitEnchant(q:EtQuote){
 const held=pending.get(q)
 pending.delete(q)
 return runStateTransaction('附魔研习',()=>{
  if(!held||held.stock!==stock()||held.state!==enchantState()||held.player!==useCharacters.getState().characters.B1)throw Error('背包、存档或研习记录已变，请重新报价')
  const {result,apply,inputs}=prepare(q.order)
  if(held.summary!==JSON.stringify([result,inputs]))throw Error('本体或报价已经变更，请重新核对')
  return apply()
 })
}
