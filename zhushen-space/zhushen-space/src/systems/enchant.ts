import { useSubProfTree, subProfTreeProgress, subProfMastery, ENCHANT_TREE } from '../store/subProfTreeStore'
import { useCharacters, sameProf, nameEq, SUBPROF_TIERS } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useMisc } from '../store/miscStore'
import { usePlayer } from '../store/playerStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { parseWorldTime } from './evoGuard'
import { runStateTransaction } from './stateTransaction'
import { recordPanelFact } from './panelHistory'
import { pushSceneNotice } from './allocNotice'
import { ENCHANT_PLANS } from './enchantCatalog'
import type { EnchantState, EnchantPlan, EnchantBranch } from './enchantTypes'

const jobs=(id='B1')=>useCharacters.getState().characters[id]?.subProfessions?.filter(j=>sameProf(j.name,'附魔'))??[]
export const enchantJob=(id='B1')=>jobs(id)[0]
export const enchantTier=(id='B1')=>subProfMastery('附魔',id).idx
export const enchantMaker=()=>usePlayer.getState().profile.name||'契约者'
export function enchantState(id='B1'){
 const s=useSubProfTree.getState().progress[id]?.enchant
 return s?.version===1?s:undefined
}
export function enchantActive(id='B1'){return id==='B1'&&!!enchantState(id)&&jobs(id).length===1}
function clockNow(){
 const m=useMisc.getState(),d=parseWorldTime(m.worldTime||m.paradiseTime||'')
 return {world:String(useWorldRecord.getState().activeId||m.sourceRulesAt||m.worldName||'乐园'),turn:m.turnCount||0,
  day:d.seq??(d.md?Date.UTC(d.year??2000,d.md.month-1,d.md.day)/86400000:null)}
}
export function enchantPeriod(){
 const c=clockNow()
 return c.world+'/'+(c.day??('轮'+Math.floor(c.turn/5)))
}
export function enchantDraft():EnchantState{
 const clock=clockNow(), prev=enchantState()
 if(!prev)return {version:1,revision:0,pause:false,notes:[],flags:[],receipts:[],exams:[],mentors:{},masters:[],
   prints:[],known:[],learned:{},made:{},clock,slots:2}
 const s=structuredClone(prev)
 if(s.clock.world!==clock.world)s.clock=clock
 else if(clock.day!==null&&s.clock.day!==null?clock.day>s.clock.day:clock.turn-s.clock.turn>=5){
   s.slots=2;s.clock=clock;s.practice={}
 }else if(s.clock.day===null&&clock.day!==null)s.clock.day=clock.day
 return s
}
export const enchantPlans=(s:EnchantState):EnchantPlan[]=>[...ENCHANT_PLANS,...s.prints]
export const etMaterials=(p:EnchantPlan)=>p.materials.map(m=>m.name+' ×'+m.qty).join('、')
export const etBase=(id:string)=>ENCHANT_PLANS.find(p=>p.id===id)
export function etDetails(p:Pick<EnchantPlan,'effect'|'weather'|'target'|'reserve'>){
 const weather=p.weather&&({rain:'雨幕',snow:'霜天',scorch:'灼日',fog:'迷雾',storm:'狂风'})[p.weather]
 const target=p.target&&({burn:'燃烧',poison:'中毒',shield:'有盾'})[p.target]
 return [etBase(p.effect)?.description,weather&&'仅限'+weather,target&&'目标须'+target,p.reserve!=null?'保留 '+p.reserve+' 格':''].filter(Boolean).join(' · ')
}
// 旧档同名图另存，不能靠别名或剧情发图得到实装资格。
function syncCertified(s:EnchantState){
 const old=enchantState()
 for(const p of enchantPlans(s)){
   const progress=s.learned[p.id]
   if(!(progress>=40)||progress===old?.learned[p.id])continue
   const j=enchantJob()
   if(!j)throw Error('附魔履历已不在当前角色')
   const prev=j.recipes.find(r=>r.enchantId===p.id)
   const id=prev?.id??'ET_'+p.id
   if(!prev&&j.recipes.some(r=>r.id===id))throw Error('图号已被占用')
   let name=prev?.name??p.name
   for(let i=1;j.recipes.some(r=>r.id!==id&&nameEq(r.name,name));i++)name=p.name+'·秘纹'+i
   useCharacters.getState().addRecipe('B1',j.name,{...prev,id,name,enchantId:p.id,tier:SUBPROF_TIERS[p.tier],
    progress,materials:etMaterials(p),desc:p.description,output:etDetails(p)})
   if(!enchantJob()?.recipes.some(r=>r.id===id&&r.enchantId===p.id))throw Error('附魔图未写入')
 }
}
export function saveEnchant(s:EnchantState,note:string,story=false){
 syncCertified(s)
 s.revision++
 s.notes=[note.slice(0,300),...s.notes].slice(0,60)
 const p=subProfTreeProgress()??{byTree:{},ranks:{},treeSpent:0,aiBonusPP:0,spent:0}
 useSubProfTree.setState(st=>({progress:{...st.progress,B1:{...p,enchant:s}}}))
 if(story&&!s.pause)pushSceneNotice('【附魔工坊·已结算】'+note+'。仅承接实际结果，不重复发物、扣费或授职，演练不计为真实事件。')
}
export function enchantTransaction(label:string,fn:(s:EnchantState)=>string,rev?:number,story=false){
 return runStateTransaction('附魔研习',()=>{
  if(!enchantActive())throw Error('请先在副职业界面主动登记附魔师')
  if(useCombat.getState().battle.active)throw Error('请先结束战斗')
  const s=enchantDraft()
  if(rev!==undefined&&rev!==s.revision)throw Error('记录已更新，请重新核对')
  if(s.pause&&label!=='恢复研习')throw Error('已暂停，请在副职业界面恢复研习')
  const note=fn(s)
  saveEnchant(s,note,story)
  recordPanelFact('附魔研习',label+' · '+note)
  return note
 })
}
export function enrollEnchant(){
 return runStateTransaction('附魔研习',()=>{
  if(useCombat.getState().battle.active)throw Error('战斗中不能登记')
  const c=useCharacters.getState()
  if(!c.characters.B1)throw Error('请先创建角色')
  if(jobs().length>1)throw Error('请先合并同名附魔职业')
  if(enchantActive())throw Error('已经登记')
  if(!enchantJob())c.addSubProfession('B1',{name:'附魔',tier:'新手',category:'制造',recipeLabel:'附魔图'})
  if(!enchantJob())throw Error('未能登记')
  const s=enchantDraft(),tree=useSubProfTree.getState()
  if(!s.known.includes('n1'))s.known.push('n1')
  if(!s.flags.includes('旧图:n1')&&enchantJob()?.recipes.some(r=>!r.enchantId&&nameEq(r.name,'留霜箔')))s.flags.push('旧图:n1')
  const note='登记附魔学徒，领取留霜箔教案。现有熟练 '+subProfMastery('附魔').spent+'，保留原有图纸和星图。'
  saveEnchant(s,note,true)
  if(tree.trees[ENCHANT_TREE]&&!subProfTreeProgress('B1',ENCHANT_TREE)?.ranks.et_core){
   tree.setActiveTree('B1',ENCHANT_TREE)
   tree.rankUpNode('B1','et_core')
  }
  recordPanelFact('附魔研习',note)
  return note
 })
}
export function etBlock(s:EnchantState,p:EnchantPlan){
 if(s.pause)return '研习已暂停'
 if(enchantTier()<p.tier)return '需达到'+SUBPROF_TIERS[p.tier]
 const count=[0,2,4,7,10][p.tier]
 for(let i=0;i<count;i++)if(!s.exams.includes(i))return '请完成或复核实作 '+(i+1)
 if(p.tier===4&&!s.masters.includes(p.effect[0] as EnchantBranch))return '请先完成该脉宗师代表作'
 if(p.id.endsWith('b')&&p.id===p.effect){
  const id=p.id.slice(0,-1)
  if(!((s.learned[id]??0)>=70||((s.learned[id]??0)>=40&&s.flags.includes('星图3:'+id))))return '母图须达 70 或验收后钻研至三星'
 }
 return ''
}
export function etProgress(s:EnchantState,p:EnchantPlan){
 const gain=Math.round(5*subProfMastery('附魔').growthMul)
 s.learned[p.id]=Math.min(100,s.learned[p.id]+gain)
}
export type StudyAction='claim'|'sample'|'verify'|'stop'|'practice'|'restore'
export function studyEt(id:string,act:StudyAction,rev:number){
 return enchantTransaction('图谱研究',s=>{
  if(act==='stop'){
    if(!s.research)throw Error('没有在研试样')
    delete s.research;return '已归还试样，不扣私人材料。'
  }
  const p=enchantPlans(s).find(x=>x.id===id)
  if(!p)throw Error('图样不存在')
  const block=etBlock(s,p)
  if(block)throw Error(block)
  const consume=()=>{if(!s.slots)throw Error('本期研究已用完，次日或无日历时每五轮补至两次');s.slots--}
  if(act==='claim'||act==='restore'){
    if(s.known.includes(id)||p.id!==p.effect)throw Error('请核对教案')
    const old=enchantJob()?.recipes.find(r=>!r.enchantId&&nameEq(r.name,p.name))
    if(act==='restore'&&!old)throw Error('没有可复核的同名旧图')
    const extra=!p.id.endsWith('b')&&s.known.some(k=>k!== 'n1'&&k.length===2&&etBase(k)?.tier===p.tier)
    if(extra&&act!=='restore')consume()
    s.known.push(id)
    if(act==='restore')s.flags.push('旧图:'+id)
    return p.name+(act==='restore'?' · 对照原件补绘，不改变旧图。':extra?' · 完成旁支台架练习，取得研究权。':' · 收录教案，可开始试刻。')
  }
  if(!s.known.includes(id))throw Error('先领取教案或从星图解锁')
  if(act==='practice'){
    if(!(s.learned[id]>=40&&s.learned[id]<100)||s.practice?.[id])throw Error('本期已练习、未定型或已满熟练')
    consume();(s.practice??={})[id]='练习';etProgress(s,p)
    return p.name+' · 工会练习，单图 '+s.learned[id]+'，未产出实物。'
  }
  if(act==='sample'&&!s.research&&!(s.learned[id]>=40)){
    consume();s.research={id,step:1}
    return p.name+' · 正样完成 20/40。封签件不入包。'
  }
  if(act==='verify'&&s.research?.id===id){
    delete s.research
    const old=s.flags.includes('旧图:'+id)?enchantJob()?.recipes.find(r=>!r.enchantId&&nameEq(r.name,p.name)):undefined
    s.learned[id]=Math.max(40,Math.min(100,old?.progress??0))
    return p.name+' · 对照合格，已定型。可去工坊按图制作。'
  }
  throw Error('请核对当前研究步骤')
 },rev)
}
