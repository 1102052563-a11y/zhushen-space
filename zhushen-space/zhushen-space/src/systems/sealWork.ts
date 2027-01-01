import { useCharacters } from '../store/characterStore'
import { useCraft } from '../store/craftStore'
import { useCombat } from '../store/combatStore'
import { useEnhance } from '../store/enhanceStore'
import { useItems, gradeToNum, ITEM_GRADES } from '../store/itemStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { usePlayer } from '../store/playerStore'
import { useSkillTree } from '../store/skillTreeStore'
import { addProduct, consumeMaterials, materialFingerprint, payManufacturing, validateMaterials, type Material } from './manufacturingCommon'
import { sealActive, sealState, sealDraft, sealMaker, sealPlans, sealBlock, sealProgress, sealTier, sealTransaction } from './seal'
import { sealKitChoices, SEAL_PLANS } from './sealCatalog'
import { sealIntegrity, media, sealBoxes, holdMargin, marginLabel, sealRequirements, sealComponent, components, type SealBox, type Medium, type SealHold } from './sealWorkParts'
import { activeSealWorld, caseOps, caseStage, custodyCase, sealWorldTier, type NightFile } from './sealCustodyCase'
import { custodyJob, deviceItem, writeDevice } from './sealCustody'
import type { SealDevice, SealState } from './sealTypes'
export { sealEscort, sealEscortSettle } from './sealCustody'

export interface SealWorkState {
  redeemed?:boolean
  holds:Record<string,SealHold>
  escort?:string
  receipts?:string[]
  night?:NightFile

}
export const sealOps={
  buy:'工会备料',voucher:'兑换首单用料',make:'制作封具',tune:'调整媒介',layer:'加固一层',repair:'修复外壳',load:'装填印材',
  deploy:'安排出战',recall:'撤下出战',sign:'宗师署名',
  seal:'封入原件',inspect:'验漏',stitch:'补缝',patch:'送站检修',transfer:'移封',advance:'确认行程',escort:'切换随身护送',open:'依序解封',return:'站员接管后归还',
  reverse:'逆序试开',restLatch:'等待外扣回稳',rematch:'重新比样',
  ...caseOps,
} as const
export interface SealOrder {
  action:keyof typeof sealOps
  device?:string
  next?:string
  target?:string
  plan?:string
  grade?:string
  components?:string[]
  materials?:string[]
  layers?:number
  medium?:Medium
  box?:SealBox
  count?:number
  route?:'rain'|'road'
  answer?:string
}
export interface SealQuote {
  order:SealOrder; title:string; cost:number; detail:string; rows:string[]; loss:string; grade:string
}
export interface SealJob {
  s:SealState; w:SealWorkState; o:SealOrder; q:SealQuote; author:string; serial:string
  need:(parts:string[])=>void; fee:(label:string,rate:number,n?:number)=>void
}
const stock=()=>useItems.getState().items
export const sealCeiling=()=>[4,8,11,14,14][sealTier()]??4
const gradeCheck=(g:string)=>{
  if(!ITEM_GRADES.some(x=>g===x)||gradeToNum(g)>sealCeiling())throw Error('本档材料最高至'+ITEM_GRADES[sealCeiling()-1])
}
export function sealFee(g:string,k:number){
  const n=150*1.9**gradeToNum(g)*k
  return Math.max(1,n>=10000?Math.round(n/100)*100:n>=1000?Math.round(n/10)*10:Math.round(n))
}
export function sealStock(parts:string[],grade:string){
  const left=new Map(stock().map(i=>[i.id,i.quantity]))
  const missing:string[]=[]
  const selected=parts.map(c=>{
    const row=stock().find(i=>sealComponent(i)===c&&i.gradeDesc===grade&&(left.get(i.id)??0)>0)
    if(!row){missing.push(c);return ''}
    left.set(row.id,left.get(row.id)!-1)
    return row.id
  })
  return {missing,selected}
}
function procure(j:SealJob){
  const {s,w,o,q,fee}=j
  const first=o.action==='voucher'
  const p=SEAL_PLANS.find(p=>p.id===s.career?.voucher+'1')
  if(first&&(!p||w.redeemed))throw Error('先完成首单且不可重复兑换')
  const list=first&&p?sealRequirements(p):o.components
  if(!Array.isArray(list)||!list.length||list.length>20||list.some(c=>!components.includes(c)))throw Error('每单只可代购 1 至 20 份标准件')
  q.grade=first?'白色':o.grade??'白色'
  gradeCheck(q.grade)
  const grouped=[...new Set(list)].map(c=>({c,n:list.filter(t=>t===c).length}))
  if(first)w.redeemed=true
  else for(const {c,n} of grouped)fee(c+' ×'+n,c==='署名铭片'?.28:c==='封具外壳'?.20:.12,n)
  q.detail=q.grade+' · '+grouped.map(x=>x.c+' ×'+x.n).join('、')
  return ()=>grouped.forEach(({c,n})=>addProduct({name:'标准'+c,quantity:n,gradeDesc:q.grade,subType:c,category:'材料',effect:'封印工会标准用料',
    equipped:false,tags:['封印·'+c],acquisition:'封印工会'}))
}
function fabricate(j:SealJob){
  const {o,s,q,fee,need}=j
  const p=sealPlans(s).find(x=>x.id===o.plan)
  if(!p||!s.known.includes(p.id)||!(s.learned[p.id]>=40)||!sealKitChoices(p.effect).includes(p.kit??'standard'))throw Error('请先研读并验收封印图纸')
  const issue=sealBlock(s,p)
  if(issue)throw Error(issue)
  const ref=SEAL_PLANS.find(x=>x.id===p.effect),print=s.prints.find(x=>x.id===p.id)
  if(!ref||p.tier!==ref.tier||ref.branch!==p.branch||!print&&p.id!==p.effect)throw Error('母图与图纸记录冲突')
  if(!o.box||!Object.hasOwn(sealBoxes,o.box)||!o.medium||!Object.hasOwn(media,o.medium))throw Error('请选择容器和媒介')
  const box=sealBoxes[o.box],layers=o.layers??1
  if(box.tier>sealTier()||o.box==='signed'&&p.tier!==4||o.box==='double'&&p.tier<2)throw Error('请先匹配壳体档位，署名单封器须配宗师图，换胆双匣须用专家以上图纸')
  if(!Number.isInteger(layers)||layers<1||layers>box.layers)throw Error('层数超过容器层位')
  need(sealRequirements(p,layers))
  fee('新造',.40)
  if(layers>1)fee('加固 ×'+(layers-1),.06,layers-1)
  if(box.tier>0)fee('壳体加工',.08,box.tier)
  const d:SealDevice={uid:j.serial,tier:p.tier,version:print?.version??1,plan:p.id,effect:p.effect,kit:p.kit??'standard',maker:j.author,
    box:o.box,medium:o.medium,layers,damage:0,charges:0,branch:p.branch,history:['新造 · '+p.name+' · '+j.author]}
  if(sealIntegrity(d))throw Error('不能制造未验证的实物')
  q.detail=p.name+' · '+box.name+' · '+media[o.medium]+' · '+layers+' 层 · '+q.grade
  q.rows.push(p.description+'。'+p.limit)
  q.loss='按最低用料定品。只产出一件空具，出战前另行装填与部署'+(o.box==='cabinet'?'。锚定柜不可随身':'')
  const name=box.name+'·'+p.name
  return ()=>{
    addProduct({name,category:'工具',gradeDesc:q.grade,effect:'封具 · '+p.name,subType:'封印容器',quantity:1,equipped:false,
      locked:true,tags:['封印容器'],seal:d,appearance:print?.shape,intro:'工号 '+d.uid+' · '+d.maker,acquisition:'封印工坊'})
    if(stock().filter(i=>i.seal?.uid===d.uid).length!==1)throw Error('入库工号不唯一')
    for(const key of new Set([p.id,p.effect]))s.made[key]=(s.made[key]??0)+1
    sealProgress(s,p)
  }
}
function service(j:SealJob){
  const {o,q,s,w,fee,need}=j
  if(o.action==='recall'){
    if(!s.deployed)throw Error('目前没有出战封具')
    q.detail='撤下 '+s.deployed;delete s.deployed
    return ()=>undefined
  }
  const i=deviceItem(o.device),d=i.seal,box=sealBoxes[d.box as SealBox]
  if(w.night?.uid===d.uid)throw Error('已锁入隔离站专案，请去保管簿办理交接')
  const p=sealPlans(s).find(x=>x.id===d.plan)
  if(!p||p.effect!==d.effect||p.tier!==d.tier||(p.kit??'standard')!==d.kit)throw Error('图纸与实物档案冲突')
  q.grade=i.gradeDesc
  q.rows.push(i.name+'〔'+d.uid+'〕 · '+i.gradeDesc+' · '+d.layers+' 层 · 裂损 '+d.damage+' · 印材 '+d.charges)
  if(['seal','inspect','stitch','patch','transfer','advance','escort','open','return','reverse','restLatch','rematch'].includes(o.action))return custodyJob(j,i,d)
  if(d.hold||Object.values(w.holds).some(h=>h.uid===d.uid))throw Error('请先交回保管原件')
  if(s.deployed===d.uid&&o.action!=='load')throw Error('已安排出战，请先撤下')
  switch(o.action){
    case 'deploy':
      if(!d.charges||d.damage>=3||d.box==='cabinet'||s.strain>=3)throw Error('需完好可携行的封具与至少一份印材，认知负担不能满')
      if(d.charges<2&&['c4','c5'].includes(d.effect))throw Error('双锚须预装两份印材')
      q.detail=i.name+' · 允许单人出战，行动时结算'
      if(s.deployed)q.loss='将撤下 '+s.deployed
      s.deployed=d.uid
      return ()=>undefined
    case 'load':{
      const n=o.count??(2-d.charges)
      if(!Number.isInteger(n)||n<1||d.charges+n>2||d.damage>=3)throw Error('装填上限两份，破裂容器须先修复')
      need(Array<string>(n).fill('印材'))
      d.charges+=n;q.detail='装填至 '+d.charges+'/2';break
    }
    case 'repair':
      if(!d.damage)throw Error('外壳完好')
      need(['封具外壳']);fee('修壳',.06,d.damage);d.damage=0;q.detail='修复外壳，不重置战斗消耗';break
    case 'tune':
      if(!o.medium||!Object.hasOwn(media,o.medium)||o.medium===d.medium)throw Error('请选择其他媒介')
      need(['印材']);fee('换衬',.15);d.medium=o.medium;q.detail='调整为'+media[o.medium];break
    case 'layer':
      if(d.layers>=box.layers||d.damage>=3)throw Error('层位已满或壳体破裂')
      need(['印材']);fee('加固',.06);d.layers++;q.detail='加固至 '+d.layers+' 层，不复制主图效果';break
    case 'sign':
      if(d.tier!==4||d.signed||!s.masters.includes(d.branch)||d.maker!==j.author||!d.witness||d.damage||
        !(s.made[d.plan]>0)||!(s.learned[d.plan]>=40))throw Error('仅可给本人已过终考、有使用见证、完好且未署名的宗师实物署名')
      d.signed=d.maker;q.detail=d.maker+' 署名《'+p.name+'》 · '+d.witness
      w.receipts=[q.detail,...(w.receipts??[])].slice(0,20);break
    default:throw Error('工单操作无效')
  }
  return ()=>writeDevice(i.id,d,q.detail)
}
function prepare(o:SealOrder,s:SealState,serial:string){
  if(!sealActive()||s.pause&&!['recall','return','inspect','stitch','patch','transfer','abandon','giveBack','restLatch','rematch'].includes(o.action))
    throw Error('请先在副职业界面登记或恢复封印师')
  if(useCombat.getState().battle.active||useCraft.getState().session.phase!=='idle')throw Error('请先结束战斗或结清在制单')
  if(!Object.hasOwn(sealOps,o.action))throw Error('无效工单')
  const q:SealQuote={order:o,title:sealOps[o.action],rows:[],cost:0,grade:o.grade??'白色',detail:'',loss:''}
  const inputs:Material[]=[]
  const w=s.work??={holds:{}}
  const j:SealJob={
    s,w,q,o,serial,author:sealMaker(),
    fee(label,rate,n=1){
      const v=sealFee(q.grade,rate)*n
      if(!Number.isSafeInteger(v)||v<=0)throw Error('报价无效')
      q.rows.push(label+' · '+v+' 乐园币');q.cost+=v
    },
    need(parts){
      if(!parts.length||parts.length>20)throw Error('工单用量无效')
      const selected=o.materials??sealStock(parts,o.grade??'白色').selected
      if(selected.length!==parts.length)throw Error('请重新核实用料数')
      const grades=parts.map((c,k)=>{
        const i=stock().find(x=>x.id===selected[k])
        if(!i||useEnhance.getState().session?.itemId===i.id||useSkillTree.getState().progress.B1?.miefa?.weapon===i.id||
          sealComponent(i)!==c)throw Error('缺少可用'+c+'，请先补料')
        gradeCheck(i.gradeDesc)
        inputs.push({itemId:i.id,name:i.name,itemFingerprint:materialFingerprint(i),qty:1,gradeDesc:i.gradeDesc,category:i.category})
        q.rows.push(i.name+'〔'+i.id+'〕 ×1 · '+i.gradeDesc)
        return gradeToNum(i.gradeDesc)
      })
      validateMaterials(inputs,false)
      if(o.action==='make')q.grade=ITEM_GRADES[Math.min(...grades)-1]
    },
  }
  const run=Object.hasOwn(caseOps,o.action)?custodyCase(j):o.action==='make'?fabricate(j):
    o.action==='buy'||o.action==='voucher'?procure(j):service(j)
  return {q,inputs,run,signature:JSON.stringify([q,j.author,inputs,sealWorldTier(),activeSealWorld()?.id])}
}
const refs=()=>[sealState(),stock(),useItems.getState().currency.乐园币,useCharacters.getState().characters.B1,usePlayer.getState().profile,useWorldRecord.getState().records]
const tickets=new WeakMap<SealQuote,{signature:string;rev:number;refs:unknown[];serial:string}>()
export function quoteSealWork(order:SealOrder){
  const s=sealDraft()
  const serial='sf-'+(globalThis.crypto?.randomUUID?.()??Date.now().toString(36)+'-'+Math.random().toString(36).slice(2))
  const {q,signature}=prepare(structuredClone(order),s,serial)
  tickets.set(q,{rev:s.revision,signature,serial,refs:refs()})
  return q
}
export function commitSealWork(q:SealQuote){
  const t=tickets.get(q);tickets.delete(q)
  if(!t)throw Error('工单已处理或失效，请重新核价')
  return sealTransaction('封印工坊',s=>{
    if(refs().some((r,k)=>r!==t.refs[k])||JSON.stringify(q)!==JSON.stringify(JSON.parse(t.signature)[0]))throw Error('工单、库存或角色已变化')
    const x=prepare(structuredClone(q.order),s,t.serial)
    if(x.signature!==t.signature)throw Error('授权或材料已改变，请重新核价')
    if(q.cost)payManufacturing('乐园币',-q.cost,'封印工坊 · '+q.title)
    if(x.inputs.length)consumeMaterials(x.inputs,false)
    x.run()
    return q.title+' · '+q.detail+(q.cost?' · 支付 '+q.cost+' 乐园币':'')
  },t.rev,q.order.action!=='buy')
}
export function sealWorkContext(s:SealState){
  if(!s.enrolled||s.pause||!s.work)return ''
  const w=s.work,items=stock()
  const records=Object.values(w.holds).slice(0,3).map(h=>{
    const d=items.find(i=>i.seal?.uid===h.uid)?.seal
    return d?.hold===h.id?samplesForLog(h)+' · '+marginLabel(holdMargin(d,h)):'争议单待复核'
  })
  const t=w.night
  const signed=items.filter(i=>i.seal?.signed).length
  return [records.length&&'保管中 '+records.join('、'),s.deployed&&'出战封具一件',signed&&'署名作品 '+signed,
    t&&sealWorldTier()>=9&&'隔离站《只保管一夜》'+caseStage[t.stage]+'，原有因果不转移，禁止从叙述直接更动保管状态',
    w.receipts?.length&&'有交接回执 '+w.receipts.length+' 条'].filter(Boolean).join('；')
}
function samplesForLog(h:SealHold){return '普通封件 '+h.id.slice(-6)+' 第 '+h.step+' 站'+(h.leaked?'，已渗漏':'')}
