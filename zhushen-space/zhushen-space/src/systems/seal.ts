import { SEAL_PROF, SEAL_TREE, subProfMastery, subProfTreeProgress, useSubProfTree } from '../store/subProfTreeStore'
import { SUBPROF_TIERS, nameEq, sameProf, useCharacters, type SubProfession } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { useMisc } from '../store/miscStore'
import { usePlayer } from '../store/playerStore'
import { parseWorldTime } from './evoGuard'
import { runStateTransaction } from './stateTransaction'
import { recordPanelFact } from './panelHistory'
import { pushSceneNotice } from './allocNotice'
import { SEAL_PLANS } from './sealCatalog'
import type { SealBranch, SealPlan, SealState } from './sealTypes'

export const sealJobs=(id='B1')=>useCharacters.getState().characters[id]?.subProfessions?.filter(j=>sameProf(j.name,SEAL_PROF))??[]
export const sealJob=(id='B1')=>sealJobs(id)[0]
export const sealTier=(id='B1')=>subProfMastery(SEAL_PROF,id).idx
export const sealMaker=()=>usePlayer.getState().profile.name||'契约者'
export function sealState(id='B1'){
 const s=useSubProfTree.getState().progress[id]?.seal
 return s?.version===1?s:undefined
}
export function sealActive(id='B1'){
 return id==='B1'&&sealState(id)?.enrolled===true&&sealJobs(id).length===1
}
function clockNow(){
 const m=useMisc.getState()
 const d=parseWorldTime(m.worldTime||m.paradiseTime||'')
 return {world:String(useWorldRecord.getState().activeId||m.sourceRulesAt||m.worldName||'乐园'),
  turn:m.turnCount||0,day:d.seq??(d.md?Date.UTC(d.year??2000,d.md.month-1,d.md.day)/86400000:null)}
}
export function sealPeriod(){
 const c=clockNow()
 return c.world+'/'+(c.day??('轮'+Math.floor(c.turn/5)))
}
export const sealPlans=(s:SealState):SealPlan[]=>[...SEAL_PLANS,...s.prints]
export const sealBase=(id:string)=>SEAL_PLANS.find(p=>p.id===id)
export function sealDraft():SealState{
 const prev=sealState(),clock=clockNow()
 if(!prev)return {version:1,enrolled:false,strain:0,revision:0,pause:false,clock,slots:2,flags:[],exams:[],masters:[],
   known:[],learned:{},made:{},receipts:[],notes:[],prints:[]}
 const s=structuredClone(prev)
 if(s.clock.world!==clock.world){s.clock=clock;s.practice={};s.slots=2}
 else if(clock.day!==null&&s.clock.day!==null?clock.day>s.clock.day:clock.turn-s.clock.turn>=5){
   s.clock=clock;s.practice={};s.slots=2
 }else if(clock.day!==null&&s.clock.day===null)s.clock.day=clock.day
 return s
}

// 只有图纸验收能写入工艺记录。旧档里的同名自由配方仍保留自己的编号。
function syncPrints(s:SealState){
 const old=sealState()
 for(const p of sealPlans(s)){
  const progress=s.learned[p.id]
  if(!(progress>=40)||progress===old?.learned[p.id])continue
  const job=sealJob()
  if(!job)throw Error('封印职业记录已变化')
  const prev=job.recipes.find(r=>r.sealId===p.id)
  let id=prev?.id??'SEAL_'+p.id
  if(!prev)for(let n=1;job.recipes.some(r=>r.id===id);n++) id='SEAL_'+p.id+'_'+n
  let name=prev?.name??p.name
  for(let i=1;job.recipes.some(r=>r.id!==id&&nameEq(r.name,name));i++)name=p.name+'·印谱'+i
  useCharacters.getState().addRecipe('B1',job.name,{...prev,id,name,sealId:p.id,tier:SUBPROF_TIERS[p.tier],
    progress,materials:p.materials,desc:p.limit,output:p.description})
  if(!sealJob()?.recipes.some(r=>r.id===id&&r.sealId===p.id&&r.progress===progress))throw Error('图纸未能写入，未扣料')
 }
}
export function saveSeal(s:SealState,note:string,story=false){
 const old=sealState()
 if(!old && !s.enrolled)throw Error('未登记封印师')
 if(old&&old.revision!==s.revision)throw Error('封印记录已变更，请重新核对')
 syncPrints(s)
 s.revision++
 s.notes=[note.slice(0,300),...s.notes].slice(0,60)
 const p=subProfTreeProgress()??{byTree:{},ranks:{},treeSpent:0,aiBonusPP:0,spent:0}
 useSubProfTree.setState(st=>({progress:{...st.progress,B1:{...p,seal:s}}}))
 if(story&&s.enrolled&&!s.pause)pushSceneNotice('【封印工坊·已结算】'+note.slice(0,350)+'。只承接实物和已发生的事，勿再次授职、加点、发物或扣费。封签试样不是真货。')
}
export function sealTransaction(label:string,fn:(s:SealState)=>string,rev?:number,story=false){
 return runStateTransaction('封印研习',()=>{
  if(!sealActive())throw Error('请先在副职业界面登记封印师')
  const s=sealDraft()
  if(rev!==undefined&&rev!==s.revision)throw Error('工单或角色已经变化，请重新核对')
  const note=fn(s)
  saveSeal(s,note,story)
  recordPanelFact('封印研习',label+' · '+note)
  return note
 })
}
const order=(j:SubProfession)=>SUBPROF_TIERS.indexOf(j.tier as typeof SUBPROF_TIERS[number])*101+Math.min(100,Math.max(0,j.progress||0))
export function sealLegacy(){
 const [best,...others]=sealJobs().sort((a,b)=>order(b)-order(a))
 if(!best)return
 const recipes=[...(best.recipes??[])]
 for(const job of others)for(const recipe of job.recipes??[]){
  const prev=recipes.find(r=>r.id===recipe.id&&nameEq(r.name,recipe.name))
  if(prev){if((recipe.progress??0)>(prev.progress??0))recipes[recipes.indexOf(prev)]={...prev,progress:recipe.progress};continue}
  let name=recipe.name
  for(let i=1;recipes.some(r=>nameEq(r.name,name));i++)name=recipe.name+'·旧档'+i
  let id=recipe.id
  for(let i=1;recipes.some(r=>r.id===id);i++)id=recipe.id+'_legacy'+i
  recipes.push({...recipe,id,name})
 }
 return {...best,recipes,name:SEAL_PROF,category:'制造',recipeLabel:'封印图'}
}
export function enrollSeal(){
 return runStateTransaction('封印研习',()=>{
  if(useCombat.getState().battle.active)throw Error('战斗中不能登记')
  const c=useCharacters.getState(),owner=c.characters.B1
  if(!owner)throw Error('请先创建角色')
  if(sealActive())throw Error('已登记封印师')
  const old=sealLegacy()
  if(old){
    const rest=(owner.subProfessions??[]).filter(j=>!sameProf(j.name,SEAL_PROF))
    useCharacters.setState({characters:{...c.characters,B1:{...owner,subProfessions:[...rest,old]}}})
  }else c.addSubProfession('B1',{name:SEAL_PROF,tier:'新手',category:'制造',recipeLabel:'封印图'})
  if(sealJobs().length!==1)throw Error('未能登记封印工艺')
  const s=sealDraft()
  s.enrolled=true
  s.pause=false
  s.known=[...new Set([...s.known,'a1','b1','c1'])]
  const note='登记封印师 · 识封。三脉各领一份入门图，保留旧图与 '+subProfMastery(SEAL_PROF).spent+' 熟练。'
  saveSeal(s,note,true)
  const tree=useSubProfTree.getState()
  if(tree.trees[SEAL_TREE]&&!subProfTreeProgress('B1',SEAL_TREE)?.ranks.seal_core){
   tree.setActiveTree('B1',SEAL_TREE)
   if(!tree.rankUpNode('B1','seal_core'))throw Error('识封星未能开启，请检查是否有待归属的旧星图')
  }
  recordPanelFact('封印研习',note)
  return note
 })
}
export function sealBlock(s:SealState,p:SealPlan){
 if(!s.enrolled)return '请先在副职业界面登记封印师'
 if(s.pause)return '已暂停封印研习'
 const base=sealBase(p.effect)
 if(!base||p.tier<base.tier||base.branch!==p.branch)return '图纸工艺未受支持'
 if(sealTier()<p.tier)return '需达到'+SUBPROF_TIERS[p.tier]
 for(let i=0;i<[0,2,4,7,10][p.tier];i++)if(!s.exams.includes(i))return '请先完成实作 '+(i+1)
 const route=p.effect[0] as SealBranch
 if(p.tier===4&&!s.masters.includes(route))return '先在「宗师与授徒」通过本脉终考'
 if(base.tier>0&&!(s.learned[route+base.tier]>=40))return '先验收'+sealBase(route+base.tier)?.name
 if(p.effect.endsWith('b')){
  const id=p.effect.slice(0,-1)
  if(!(s.learned[id]>=70||(s.learned[id]>=40&&s.flags.includes('星图3:'+id))))return '主图熟练达 70 或验收后钻研至三星'
 }
 return ''
}
export function sealProgress(s:SealState,p:SealPlan){
 if(!(s.learned[p.id]>=40))throw Error('先完成图纸验收')
 const next=Math.min(100,s.learned[p.id]+Math.round(10*subProfMastery(SEAL_PROF).growthMul))
 for(const q of sealPlans(s))if(q.effect===p.effect&&(q.kit??'standard')===(p.kit??'standard')&&s.learned[q.id]>=40)s.learned[q.id]=Math.max(s.learned[q.id],next)
}
export type SealStudy='claim'|'sample'|'verify'|'practice'|'restore'|'stop'
export function studySeal(id:string,action:SealStudy,rev:number,answer?:string){
 assertSealStudy()
 return sealTransaction('图谱研习',s=>{
  if(action==='stop'){
   if(!s.research)throw Error('没有在研试样')
   delete s.research;return '归还工会试样，未动用私人物品。'
  }
  const p=sealPlans(s).find(p=>p.id===id)
  if(!p)throw Error('请选择已有图样')
  const reason=sealBlock(s,p)
  if(reason)throw Error(reason)
  const old=sealJob()?.recipes.find(r=>!r.sealId&&nameEq(r.name,p.name))
  if(!sealBase(id)&&action!=='practice')throw Error('自创术在试印通过后直接入册')
  if(action==='claim'||action==='restore'){
   if(action==='restore'&&!old)throw Error('未见同名旧图')
   if(!s.known.includes(id))s.known.push(id)
   if(action==='restore'&&old&&!s.flags.includes('旧图:'+id))s.flags.push('旧图:'+id)
   return p.name+(old&&action==='restore'?' · 保留旧图原件，复核后继承单图熟练。':' · 已领取，可用封签试样研究。')
  }
  if(!s.known.includes(id))throw Error('请先领取工会图样')
  if(action==='practice'){
   const key=p.effect+'/'+(p.kit??'standard')
   if(!(s.learned[id]>=40&&s.learned[id]<100)||s.practice?.[key]||s.practice?.[id])throw Error('该图尚未验收、已练习或已满熟练')
   if(s.slots<=0)throw Error('练习用完了，次日或无日历时五轮后再来')
   s.slots--;(s.practice??={})[key]='复练';s.practice[id]='复练';sealProgress(s,p)
   return p.name+' · 单图熟练 '+s.learned[id]+'，试样不入包。'
  }
  if(action==='sample'&&!s.research&&!(s.learned[id]>=40)){
   s.research=id
   return p.name+' · 正样已试，检查这份反例再验收。'
  }
  if(action==='verify'&&s.research===id){
   if(answer!==p.limit)throw Error('试样不支持这项判断，请核对适用范围。未扣除实物。')
   delete s.research
   const previous=old&&s.flags.includes('旧图:'+id)&&Number.isFinite(old.progress)?old.progress!:0
   s.learned[id]=Math.max(40,Math.min(100,previous))
   return p.name+' · 对照通过，已开放工单。原物未扣。'
  }
  throw Error('请先核对研究顺序')
 },rev)
}
export function assertSealStudy(){
 if(!sealActive())throw Error('请先在副职业界面登记封印师')
 if(sealState()?.pause)throw Error('请恢复封印研习')
 if(useCombat.getState().battle.active)throw Error('战斗中只能查阅封印图')
}
export function pauseSeal(pause:boolean,rev:number){
 if(!sealActive()||useCombat.getState().battle.active)throw Error('须在战斗外调整已登记职业')
 return sealTransaction('研习设置',s=>{
  if(s.pause===pause)throw Error('研习状态未变化')
  s.pause=pause
  if(pause)delete s.deployed
  return pause?'已暂停封印研习，保留保管记录及已完成的图纸。':'已恢复封印研习。'
 },rev)
}
