import { useCraft } from '../store/craftStore'
import { useCombat } from '../store/combatStore'
import { useCharacters } from '../store/characterStore'
import { useItems } from '../store/itemStore'
import { useGemSets } from '../store/gemSetStore'
import { consumeMaterials, payManufacturing, validateMaterials } from './manufacturingCommon'
import { runStateTransaction } from './stateTransaction'
import { recordPanelFact } from './panelHistory'
import { jewelActive, jewelBase, jewelBlock, jewelDraft, jewelMaker, jewelPlans, jewelProgress, jewelState, jewelTier, jewelTransaction } from './jewel'
import type { JewelState } from './jewelTypes'
import { stock, type JewelOrder,type JewelQuote,type Run,type Task } from './jewelWorkCommon'
import { cutting,supplies } from './jewelWorkCut'
import { echoEnd,fusion } from './jewelWorkFuse'
import { drill,mount,releaseClip,removal,switchFace,transfer } from './jewelWorkMount'
import { layout } from './jewelWorkLayout'

export type {JewelOrder,JewelQuote}
export const jewelCeiling=()=>[4,8,11,14,14][jewelTier()]??4
function pick(t:Task):Run{
 const {o,s}=t
 if(useCombat.getState().battle.active)throw Error('战斗期间无法操作工单')
 // 切面是成品能力，无职业或暂停者也能使用，不应为此创建职业记录。
 if(o.action==='switch')return switchFace(t)
 if(!jewelActive())throw Error('请先在副职业界面主动登记宝石师')
 if(o.action==='return'||o.action==='unclip')return releaseClip(t)
 if(s.pause)throw Error('当前已暂停研习')
 if(useCraft.getState().session.phase!=='idle')throw Error('请先结清或取消合成工坊的在制单')
 switch(o.action){
  case 'buy':return supplies(t)
  case 'safe':case 'remove':return removal(t)
  case 'drill':return drill(t)
  case 'echo':return echoEnd(t)
  case 'discard':case 'releaseArray':case 'recall':case 'scatter':return layout(t)
  case 'make':break
  default:throw Error('工单类型无法识别')
 }
 const plan=jewelPlans(s).find(x=>x.id===o.plan)
 if(!plan||!jewelBase(plan.effect))throw Error('请从图册选择工艺')
 const reason=jewelBlock(s,plan)
 if(reason)throw Error(reason)
 if(!(s.learned[plan.id]>=40))throw Error('请先在图册验收此图')
 t.p=plan
 t.q.title=plan.name+' · '+t.author
 switch(plan.effect){
  case 'm1':case 'm2':case 'm2b':return mount(t)
  case 'm1b':return drill(t)
  case 'm3':case 'm3b':return transfer(t)
  case 'm4':case 'm4b':case 'm5':case 'm5b':return layout(t)
  default:return plan.effect.startsWith('c')?cutting(t):fusion(t)
 }
}

function prepare(o:JewelOrder,s:JewelState){
 const q:JewelQuote={order:o,title:'宝石工坊',rows:[],cost:0,detail:'',loss:''}
 const t:Task={s,o,q,author:jewelMaker(),max:jewelCeiling(),inputs:[],proof:[],checked:new Set()}
 const run=pick(t)
 if(t.inputs.length)validateMaterials(t.inputs,false)
 if(!Number.isSafeInteger(q.cost)||q.cost<0)throw Error('总价异常')
 return {t,run,signature:JSON.stringify([q,t.proof,t.inputs,t.p,t.author,t.max])}
}

const snapshot=()=>[stock(),useGemSets.getState().sets,useItems.getState().currency['乐园币'],
 jewelState(),useCharacters.getState().characters.B1]
const tickets=new WeakMap<JewelQuote,{signature:string;rev:number;snapshot:unknown[]}>()

export function quoteJewelWork(order:JewelOrder){
 const s=jewelDraft()
 const {t,signature}=prepare(structuredClone(order),s)
 tickets.set(t.q,{signature,rev:s.revision,snapshot:snapshot()})
 return t.q
}

function progress(t:Task){
 const {p,s,o}=t
 if(!p||t.ignoreProgress)return
 if(p.effect[0]==='m'||p.effect.startsWith('s1')){
  const work=s.work??={}
  const history=work.artifacts??=[]
  // 倒装、切换同一份配置、拿同两枚试合不能反复记功。
  const source=p.effect.startsWith('s1')?o.stones?.slice(0,2).sort().join('/'):
    p.effect==='m5'?o.layout:o.placements?.map(r=>r.body+'#'+r.slot).sort().join('/')??o.body
  const key=p.effect+'/'+source
  if(history.includes(key)||history.length>=400)return
  history.push(key)
 }
 for(const id of new Set([p.effect,p.id]))s.made[id]=(s.made[id]??0)+1
 jewelProgress(s,p)
}
export function commitJewelWork(q:JewelQuote):string{
 const ticket=tickets.get(q)
 tickets.delete(q)
 if(!ticket)throw Error('工单已失效，请重新核价')
 if(q.preview)throw Error('纸面预览不扣料，不能重复提交')
 const o=structuredClone(q.order)
 const settle=(s:JewelState)=>{
  if(snapshot().some((ref,i)=>ref!==ticket.snapshot[i])||JSON.stringify(q)!==JSON.stringify(JSON.parse(ticket.signature)[0]))
   throw Error('工单、背包或角色已变更，请重新核价')
  const {t,signature,run}=prepare(o,s)
  if(signature!==ticket.signature)throw Error('工单内容已变更，请重新核价')
  if(o.action!=='drill'&&q.cost)payManufacturing('乐园币',-q.cost,'宝石工坊 · '+q.title)
  if(t.inputs.length)consumeMaterials(t.inputs,false)
  const result=run()
  progress(t)
  return [q.title,q.detail,result,q.cost?'支付 '+q.cost+' 乐园币':''].filter(Boolean).join(' · ')
 }
 if(o.action==='switch')return runStateTransaction('宝石切面',()=>{
  const note=settle(jewelDraft())
  recordPanelFact('宝石切面',note)
  return note
 })
 const label=o.action==='unclip'?'夹具归位':o.action==='return'?'取回封存':'宝石工坊'
 return jewelTransaction(label,settle,ticket.rev,o.action==='make'||o.action==='echo')
}
