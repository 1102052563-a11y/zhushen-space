import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useCraft } from '../store/craftStore'
import { useEnhance } from '../store/enhanceStore'
import { useItems, ITEM_GRADES, gradeToNum, type InventoryItem as Item } from '../store/itemStore'
import { useSkillTree } from '../store/skillTreeStore'
import { isBrokenDurability } from './mvu/itemLifecycle'
import { splitEquipmentUnit } from './equipmentSettlement'
import { stockUnlocked } from './materialStock'
import { addProduct, consumeMaterials, materialFingerprint, payManufacturing, validateMaterials, type Material } from './manufacturingCommon'
import { mechActive, mechBlock, mechDraft, mechMaker, mechPlans, mechProgress, mechState, mechTier, mechTransaction } from './mechanic'
import { MECH_PLANS, mechLimits } from './mechanicCatalog'
import type { MechKit, MechMachine, MechPlan, MechState } from './mechanicTypes'
import { componentNames, kitName, mechComponent, mechIntegrity, mechPartIds, mechReadyIssue,
  mechRequirements, mountKind, special, type MechPart, type MechParts, type Head, type Cell } from './mechanicWorkParts'

export type MechWorkState = { archive?:string[]; copies?:string[] }
export const mechOps={
  make:'新造',upgrade:'升档',head:'制作工作头',pack:'制作动力件',change:'换件',standard:'恢复标准动力',
  mount:'外接改装',detach:'卸挂',repair:'检修',charge:'补电',salvage:'拆解',buy:'工会备料',
  deploy:'安排出勤',recall:'撤下出勤',read:'无损读图',
} as const
export type MechOrder={
  action:keyof typeof mechOps
  machine?:string   // 背包实例 id，出勤和驻站另用工号
  plan?:string
  part?:string
  gear?:string
  kit?:MechKit
  materials?:string[]
  grade?:string
  component?:string
  bundle?:string[]
  count?:number
  name?:string
}
export type MechQuote={
  order:MechOrder
  title:string
  cost:number
  rows:string[]
  detail:string
  loss:string
  grade:string
}
type Job={
  q:MechQuote
  o:MechOrder
  s:MechState
  inputs:Material[]
  author:string
  proof:string[]
}
const stock=()=>useItems.getState().items
const id=()=>'mc-'+(globalThis.crypto?.randomUUID?.()??(Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)))
const short=(key:string)=>key.slice(-8)
export const mechCeiling=()=>[4,8,11,14,14][mechTier()]??4
export function mechFee(grade:string,ratio:number) {
  const n=150*Math.pow(1.9,gradeToNum(grade))*ratio
  return n>=10000?Math.round(n/100)*100:n>=1000?Math.round(n/10)*10:Math.max(1,Math.round(n))
}
function fee(t:Job,label:string,rate:number,n=1) {
  const amount=mechFee(t.q.grade,rate)*n
  if(!Number.isSafeInteger(amount)||amount<=0)throw Error('工费异常')
  t.q.rows.push(label+' · '+amount.toLocaleString()+' 乐园币')
  t.q.cost+=amount
}
function single(t:Job,key?:string,worn=false) {
  const matches=stock().filter(i=>key&&i.id===key)
  if(matches.length!==1)throw Error('请选择编号唯一的背包实物')
  const i=matches[0]
  if(!stockUnlocked(i,worn)||i.tags?.some(x=>/^(借件|封签样|封签练料|教学样品|寄存|托管|专属绑定|剧情绑定|任务专属|不可分解|已上架)$/.test(x))||
      useEnhance.getState().session?.itemId===key||useCraft.getState().session.inputs.some(x=>x.itemId===key)||
      i.id===useSkillTree.getState().progress.B1?.miefa?.weapon||i.craft?.corrupted)
    throw Error('请先卸下、解锁或取回实物，借件、在制品和传承装备不可加工')
  const serials=mechPartIds(i)
  if(serials.length){
    const bag=useItems.getState()
    const vault:Item[]='personalVault' in bag&&Array.isArray(bag.personalVault)?bag.personalVault:[]
    const all=[...bag.items,...vault,...bag.recentlyDeleted].flatMap(mechPartIds)
    if(i.quantity!==1||serials.some(uid=>all.filter(x=>x===uid).length!==1))throw Error('工号重复或实物非单件，请核实')
  }
  t.proof.push(JSON.stringify([i.id,i.quantity,materialFingerprint(i)]))
  return i
}
function tier(grade?:string,check=true){
  if(!grade||!ITEM_GRADES.some(x=>x===grade))throw Error('请核对物料品级')
  const rank=gradeToNum(grade)
  if(check&&rank>mechCeiling())throw Error('当前只可加工至'+ITEM_GRADES[mechCeiling()-1])
  return rank
}
function lowest(...grades:string[]){
  return ITEM_GRADES[Math.min(...grades.map(g=>tier(g,false)))-1]
}
function plan(t:Job,key=t.o.plan){
  const p=mechPlans(t.s).find(x=>x.id===key)
  const ref=MECH_PLANS.find(x=>x.id===p?.effect)
  if(!p||!ref||p.branch!==ref.branch||p.tier<ref.tier||p.tier>4||!Number.isInteger(p.tier)||
     (p.kit&&(!(Object.hasOwn(kitName,p.kit))||p.kit!=='standard'&&p.tier<2)))throw Error('请从机械图册选择合规图纸')
  const issue=mechBlock(t.s,p)
  if(issue)throw Error(issue)
  if(!(t.s.learned[p.id]>=40))throw Error('请先在图册验收「'+p.name+'」')
  t.proof.push(JSON.stringify(p))
  return p
}
function progress(t:Job,p:MechPlan) {
  for(const key of new Set([p.id,p.effect]))t.s.made[key]=(t.s.made[key]??0)+1
  mechProgress(t.s,p)
}
function supply(t:Job){
  const {o,q}=t, grade=o.grade??'白色', component=o.component
  tier(grade)
  const n=o.count??1
  if(!Number.isInteger(n)||n<1||n>20)throw Error('每单可购买 1 至 20 件')
  const list=o.bundle??Array<string>(n).fill(component??'')
  if(!list.length||list.length>20||list.some(c=>!componentNames.some(x=>x===c)))throw Error('请选择标准件，最多 20 件')
  const units=[...new Set(list)].map(c=>({c,n:list.filter(x=>x===c).length}))
  q.grade=grade
  for(const {c,n} of units)fee(t,c+' ×'+n,c==='动力芯'?.24:c==='署名铭片'?.28:.12,n)
  q.detail=grade+' · '+units.map(({c,n})=>c+' ×'+n).join('、')
  return ()=>units.forEach(({c,n})=>addProduct({name:'标准'+c,category:'材料',gradeDesc:grade,subType:c,
    quantity:n,equipped:false,effect:'经工会检验的机械用料',tags:['机械·'+c],acquisition:'机械工会'}))
}
export function workNeeds(o:MechOrder,p?:MechPlan) {
  if(o.action==='pack')return [o.kit==='battery'?'动力芯':'传动件','结构件']
  if(!p)return []
  if(o.action==='make')return mechRequirements(p)
  if(o.action==='head')return [special[p.branch]]
  if(o.action!=='upgrade')return []
  const list=['结构件','动力芯',special[p.branch]]
  if(p.tier===2)list.push('控制件')
  if(p.tier===4)list.push('署名铭片')
  return list
}
function ingredients(t:Job,p?:MechPlan){
  const parts=workNeeds(t.o,p),selected=t.o.materials??[]
  if(!parts.length||parts.length!==selected.length)throw Error('请按清单逐件选择库存材料')
  const grades=parts.map((component,n)=>{
    const i=single(t,selected[n])
    if(mechComponent(i)!==component)throw Error('请核对第 '+(n+1)+' 项，需要'+component)
    tier(i.gradeDesc)
    t.inputs.push({itemId:i.id,name:i.name,qty:1,category:i.category,gradeDesc:i.gradeDesc,itemFingerprint:materialFingerprint(i)})
    t.q.rows.push(component+' · '+i.name+'〔'+i.id+'〕 ×1 · '+i.gradeDesc)
    return i.gradeDesc
  })
  validateMaterials(t.inputs,false)
  t.q.grade=lowest(...grades)
}
function installHead(p:MechPlan,grade:string,s:MechState):Head {
  return {uid:id(),kind:'head',name:p.name+'工作头',grade,branch:p.branch,tier:p.tier,effect:p.effect,plan:p.id,
    version:s.prints.find(x=>x.id===p.id)?.version??1,kit:p.kit}
}
function makeCell(tier:number,power:number,grade:string):Cell{
  return {uid:id(),kind:'cell',tier,power,grade,name:'动力芯'}
}
function savePart(part:MechPart){
  addProduct({name:part.name,gradeDesc:part.grade,category:'工具',subType:'机械配件',tags:['机械配件'],quantity:1,
    equipped:false,effect:'机械配件 · '+short(part.uid)+(part.kind==='cell'?' · 余电 '+part.power:''),
    acquisition:'机械工坊',mechPart:part})
}
function makePart(t:Job){
  if(mechTier()<1)throw Error('熟练后可制作工作头')
  const {o,q}=t
  if(o.action==='pack'){
    if(mechTier()<2||!(o.kit==='battery'||o.kit==='cooling'))throw Error('专家起可选装散热脊或蓄电包')
    const kit=o.kit
    ingredients(t)
    q.detail=kitName[kit]+' · '+(kit==='battery'?'上限多 1 电，热限少 1':'上限少 1 电，热限多 1')
    fee(t,'动力件工费',.15)
    return ()=>savePart({uid:id(),kind:'pack',kit,name:kitName[kit],grade:q.grade})
  }
  const p=plan(t)
  ingredients(t,p)
  q.detail=p.name+'工作头 · '+p.description
  fee(t,'工作头工费',.15)
  return ()=>savePart(installHead(p,q.grade,t.s))
}
function fabricated(t:Job){
  const {s,o,q}=t
  const p=plan(t),kit=p.kit??'standard'
  ingredients(t,p)
  const grade=q.grade,name=o.name?.trim()||p.name
  if(!name||name.length>40||/[<>{}\u0000-\u001f]/u.test(name))throw Error('铭牌需使用 1 至 40 个可显示字符')
  const {power,heat}=mechLimits(p.tier,kit)
  q.detail=name+' · '+grade+' · '+kitName[kit]+' · 满电 '+power+' / 热限 '+heat+' / 机况 3'
  q.rows.push(p.name+' · '+p.description+'。'+p.limit,'使用 '+p.cost+' 电 / 升温 '+p.heat+(mountKind(p.effect)?' · 须挂载并穿戴'+mountKind(p.effect):''))
  fee(t,'新造工费',.40)
  if(p.effect.endsWith('b'))fee(t,'改型工作头',.15)
  if(kit!=='standard')fee(t,'选配动力件',.15)
  q.loss='按最低有效用料定品，试机不耗材。确认后只交付一台，不自动出勤。'
  return ()=>{
    const head=installHead(p,grade,s)
    const m:MechMachine={uid:id(),tier:p.tier,branch:p.branch,power,condition:3,plan:p.id,effect:p.effect,kit,maker:t.author,version:head.version,
      parts:{frameGrade:grade,frameName:name,head,cell:makeCell(p.tier,power,grade),
        pack:kit==='standard'?undefined:{uid:id(),kind:'pack',kit,name:kitName[kit],grade}},history:['新造 · '+p.name+' · '+t.author]}
    addProduct({name,category:'工具',gradeDesc:grade,effect:'机械指令 · '+p.name,subType:'出勤机械',equipped:false,quantity:1,tags:['机械造物'],
      appearance:s.prints.find(x=>x.id===p.id)?.shape,intro:'工号 '+m.uid+' · '+t.author,acquisition:'机械工坊',mechanic:m})
    progress(t,p)
  }
}
function removal(i:Item){
  useItems.getState().removeItem(i.id)
  if(stock().some(x=>x.id===i.id))throw Error('原件未能取出，已撤回工单')
}
function append(m:MechMachine,note:string){
  m.history=[...(m.history??[]).slice(-29),note]
  if(m.parts)m.parts.cell.power=m.power
}
function update(i:Item,patch:Partial<Item>){
  useItems.getState().updateItem(i.id,patch)
  const row=stock().find(x=>x.id===i.id)
  if(!row||Object.keys(patch).some(key=>row[key as keyof Item]!==patch[key as keyof Item]))throw Error('实物写入未能生效')
}
function needParts(m:MechMachine):MechParts {
  if(!m.parts)throw Error('该成机缺少部件档案，暂时仅可使用及保养')
  return m.parts
}
function service(t:Job){
  const {o,s,q}=t
  if(o.action==='recall'){
    if(!s.deployed)throw Error('没有正在出勤的机械')
    q.detail='撤下 '+short(s.deployed)
    return ()=>{delete s.deployed}
  }
  const i=single(t,o.machine)
  if(!i.mechanic||i.category!=='工具'||i.quantity!==1)throw Error('请选择背包中的单台机械')
  const m=structuredClone(i.mechanic)
  if(m.stationed||s.stationed[m.uid])throw Error('该机正在驻站，请先完成交接')
  const err=mechIntegrity(m)
  if(err)throw Error(err)
  q.grade=i.gradeDesc
  q.rows.push(i.name+' · 工号 '+short(m.uid)+' · '+q.grade+' · 余电 '+m.power+' · 机况 '+m.condition+'/3')
  const basic=['deploy','charge','repair','detach'].includes(o.action)
  tier(q.grade,!basic)
  if(!basic&&mechTier()<m.tier)throw Error('工艺档位不足，暂时只能操作、卸挂或保养')
  const deployed=s.deployed===m.uid
  const save=(patch?:Partial<Item>)=>{
    if(deployed&&!basic)delete s.deployed
    append(m,q.title+' · '+q.detail)
    update(i,{mechanic:m,...patch})
  }
  const cap=mechLimits(m.tier,m.kit)
  if(o.action==='deploy'){
    const reason=mechReadyIssue(i,stock())
    if(reason)throw Error(reason)
    if(deployed)throw Error('已安排出勤')
    q.detail=i.name+' · 下次战斗可用'
    if(s.deployed)q.loss='替换当前出勤机 '+short(s.deployed)
    return ()=>{s.deployed=m.uid}
  }
  if(o.action==='repair'){
    if(m.condition===3&&!m.waiveDiagnosis)throw Error('机况良好，无需检修')
    if(!m.waiveDiagnosis)fee(t,'检查费',.02)
    else q.rows.push('听针夹 · 免本次检查费')
    if(m.condition<3)fee(t,'修复 '+(3-m.condition)+' 格机况',.06,3-m.condition)
    q.detail='机况恢复至 3，不恢复装备耐久或电量'
    return ()=>{m.condition=3;delete m.waiveDiagnosis;save()}
  }
  if(o.action==='charge'){
    const n=o.count??cap.power-m.power
    if(!Number.isInteger(n)||n<1||n>cap.power-m.power)throw Error('请按欠电量补电，最多 '+(cap.power-m.power)+' 格')
    fee(t,'补电 '+n+' 格',.01,n)
    q.detail='电量 '+m.power+' → '+(m.power+n)+' / '+cap.power
    return ()=>{m.power+=n;save()}
  }
  if(o.action==='detach'){
    if(!m.mount)throw Error('机械尚未外接')
    const gear=single(t,m.mount,true)
    if(gear.mechMount!==m.uid||gear.quantity!==1)throw Error('挂载记录不匹配')
    q.detail='从'+gear.name+'〔'+gear.id+'〕卸下，原附魔与镶嵌不变'
    if(deployed)q.loss='同时撤下出勤'
    return ()=>{update(gear,{mechMount:undefined});delete m.mount;if(deployed)delete s.deployed;save()}
  }
  if(m.mount||stock().some(x=>x.mechMount===m.uid))throw Error('请先卸挂，保留原装备')
  if(o.action==='mount'){
    if(mechTier()<1)throw Error('熟练后可外接装备')
    const gear=single(t,o.gear)
    const kind=mountKind(m.effect)
    if(!kind||gear.category!==kind||gear.mechMount||gear.mechanic||gear.mechPart||isBrokenDurability(gear.durability))throw Error('仅对应接口的完好单件可挂载，请先卸下装备')
    if(gear.quantity>1&&(gear.gems?.length||gear.enchant||gear.smith||gear.forgeName))throw Error('署名或有宝石的叠件须先复核')
    if(tier(gear.gradeDesc)>tier(q.grade))throw Error('机件品级低于本体，不能适配')
    fee(t,'安装费',.03)
    q.detail=gear.name+'〔'+gear.id+'〕外接 '+i.name+'，装回后再安排出勤'
    q.rows.push('保留原条件 · '+(gear.requirement||'无额外要求')+' · 已镶 '+(gear.gems?.length??0)+' 颗 · '+(gear.enchant?'附魔保留':'无附魔'))
    q.loss='仅占一个外接口。失去有效穿戴时停用，不移除原有装备要求。'
    return ()=>{const g=splitEquipmentUnit(gear);update(g,{mechMount:m.uid});m.mount=g.id;save()}
  }
  if(o.action==='read'){
    if(mechTier()<2)throw Error('专家起可无损解析结构图')
    const ref=MECH_PLANS.find(p=>p.id===m.effect)
    if(!ref||s.known.includes(ref.id))throw Error('该结构已收录或无法解析')
    const issue=mechBlock(s,ref)
    if(issue)throw Error(issue)
    q.detail='归档「'+ref.name+'」结构，仍需工艺验收。原件与专有图纸保留。'
    return ()=>{s.known.push(ref.id)}
  }
  const parts=needParts(m)
  const frame=parts.frameGrade
  if(o.action==='salvage'){
    fee(t,'拆解费',.05)
    q.detail='返还原件 · '+[parts.head.name,'动力芯（余电 '+m.power+'）',parts.pack?.name].filter(Boolean).join('、')
    q.loss='永久注销该工号，机架、控制件与工费不返还。'
    return ()=>{
      removal(i)
      parts.cell.power=m.power
      savePart(parts.head);savePart(parts.cell)
      if(parts.pack)savePart(parts.pack)
      if(deployed)delete s.deployed
      const work=s.work??={}
      work.archive=[...(work.archive??[]).slice(-29),i.name+' · '+m.uid+' · 已拆解']
    }
  }
  if(!m.condition)throw Error('机体已停机，请先检修')
  const back:MechPart[]=[]
  let used:Item|undefined
  let next:MechPlan|undefined
  if(o.action==='upgrade'){
    next=plan(t)
    if(next.id!==next.effect||next.branch!==m.branch||next.tier!==m.tier+1||next.effect.endsWith('b'))throw Error('升档必须选本脉下一档主图')
    ingredients(t,next)
    back.push(parts.head,{...parts.cell,power:m.power})
    fee(t,'升档工费',.25)
    parts.frameGrade=lowest(frame,q.grade)
    m.tier=next.tier
    m.power=mechLimits(m.tier,m.kit).power
    parts.cell=makeCell(next.tier,m.power,q.grade)
    parts.head=installHead(next,q.grade,s)
    q.rows.push('保留工号、署名、维修记录与当前机况，换入新制满电芯')
  }else if(o.action==='change'||o.action==='standard'){
    if(mechTier()<1)throw Error('熟练后可更换部件')
    used=o.action==='change'?single(t,o.part):undefined
    const part=used?.mechPart
    if(used&&(!part||!part.uid||used.gradeDesc!==part.grade||used.category!=='工具'))throw Error('请指定可复装的配件原件')
    if(part)tier(part.grade)
    if(part?.kind==='head'){
      if(part.branch!==m.branch||part.tier>m.tier||part.plan===m.plan)throw Error('只接受同脉、机身能承载的另一工作头')
      const ref=MECH_PLANS.find(p=>p.id===part.effect)
      if(!ref||ref.branch!==m.branch||ref.tier>part.tier)throw Error('工作头工艺不匹配')
      back.push(parts.head)
      parts.head=part
    }else if(part?.kind==='cell'){
      if(part.tier!==m.tier||!Number.isInteger(part.power)||part.power<0||part.power>m.tier+4)throw Error('请选择同档动力芯')
      back.push({...parts.cell,power:m.power})
      parts.cell={...part}
      m.power=part.power
    }else{
      if(mechTier()<2||m.tier<2||part&&part.kind!=='pack')throw Error('专家及以上机身可更换动力件')
      if((part?.kit??'standard')===m.kit)throw Error('当前动力配置未变化')
      if(parts.pack)back.push(parts.pack)
      parts.pack=part
      m.kit=part?.kit??'standard'
    }
    fee(t,'换件工费',.03)
  }else throw Error('未知工单')
  m.effect=parts.head.effect;m.plan=parts.head.plan;m.version=parts.head.version
  const bounds=mechLimits(m.tier,m.kit)
  const spill=Math.max(0,m.power-bounds.power)
  m.power-=spill
  const issue=mechIntegrity(m)
  if(issue)throw Error(issue)
  const grade=lowest(parts.frameGrade,parts.cell.grade,parts.head.grade,parts.pack?.grade??parts.frameGrade)
  q.detail=parts.head.name+' · '+kitName[m.kit]+' · '+grade+' · 电 '+m.power+'/'+bounds.power+' · 热限 '+bounds.heat
  q.rows.push('返还原件 · '+back.map(v=>v.name+'〔'+short(v.uid)+'〕').join('、'))
  q.loss=['旧配置停用',deployed&&'撤下出勤',spill&&'损失溢出电量 '+spill+' 格'].filter(Boolean).join('，')
  return ()=>{
    if(used)removal(used)
    save({gradeDesc:grade,effect:'机械指令 · '+parts.head.name})
    back.forEach(savePart)
    if(next)progress(t,next)
  }
}
function prepare(o:MechOrder,s:MechState) {
  if(useCombat.getState().battle.active)throw Error('战斗期间不能操作工单')
  if(useCraft.getState().session.phase!=='idle')throw Error('请先结清合成工坊在制单')
  if(!Object.hasOwn(mechOps,o.action))throw Error('工单类型无效')
  if(!['deploy','recall','charge','repair','detach'].includes(o.action)&&(!mechActive()||s.pause))throw Error('请先从副职业界面登记或恢复机械师')
  const q:MechQuote={title:mechOps[o.action],order:o,cost:0,loss:'',detail:'',rows:[],grade:'白色'}
  const t:Job={o,s,q,inputs:[],author:mechMaker(),proof:[]}
  const run=o.action==='buy'?supply(t):o.action==='make'?fabricated(t):o.action==='head'||o.action==='pack'?makePart(t):service(t)
  return {q,t,run,signature:JSON.stringify([q,t.author,t.proof,t.inputs])}
}
const snapshot=()=>[mechState(),stock(),useItems.getState().currency.乐园币,useCharacters.getState().characters.B1]
const tickets=new WeakMap<MechQuote,{signature:string;rev:number;refs:unknown[]}>()
export function quoteMechWork(order:MechOrder){
  const s=mechDraft()
  const {q,signature}=prepare(structuredClone(order),s)
  tickets.set(q,{signature,rev:s.revision,refs:snapshot()})
  return q
}
export function commitMechWork(q:MechQuote){
  const ticket=tickets.get(q)
  tickets.delete(q)
  if(!ticket)throw Error('工单已失效，请重新核价')
  return mechTransaction('机械工坊',s=>{
    if(snapshot().some((v,index)=>v!==ticket.refs[index])||JSON.stringify(q)!==JSON.stringify(JSON.parse(ticket.signature)[0]))
      throw Error('工单、库存或角色已改变，请重新核价')
    const {run,t,signature}=prepare(structuredClone(q.order),s)
    if(signature!==ticket.signature)throw Error('机件或配方已变化，请重新核价')
    if(q.cost)payManufacturing('乐园币',-q.cost,'机械工坊 · '+q.title)
    if(t.inputs.length)consumeMaterials(t.inputs,false)
    run()
    const note=q.title+' · '+q.detail+(q.cost?' · 支付 '+q.cost+' 乐园币':'')
    if(s.career?.mentors?.['机油']){
      const work=s.work??={}
      work.copies=[...(work.copies??[]).slice(-19),q.rows[0]+' → '+note]
    }
    return note
  },ticket.rev,q.order.action!=='buy')
}
