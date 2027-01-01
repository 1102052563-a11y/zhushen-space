import { MECH_PROF, MECH_TREE, subProfMastery, subProfTreeProgress, useSubProfTree } from '../store/subProfTreeStore'
import { SUBPROF_TIERS, nameEq, sameProf, useCharacters, type SubProfession } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { useMisc } from '../store/miscStore'
import { usePlayer } from '../store/playerStore'
import { parseWorldTime } from './evoGuard'
import { runStateTransaction } from './stateTransaction'
import { recordPanelFact } from './panelHistory'
import { pushSceneNotice } from './allocNotice'
import { MECH_PLANS } from './mechanicCatalog'
import type { MechBranch, MechPlan, MechState } from './mechanicTypes'

export const mechJobs=(id='B1')=>useCharacters.getState().characters[id]?.subProfessions?.filter(j=>sameProf(j.name,MECH_PROF))??[]
export const mechJob=(id='B1')=>mechJobs(id)[0]
export const mechTier=(id='B1')=>subProfMastery(MECH_PROF,id).idx
export const mechMaker=()=>usePlayer.getState().profile.name||'契约者'
export function mechState(id='B1'){
 const s=useSubProfTree.getState().progress[id]?.mechanic
 return s?.version===1?s:undefined
}
export function mechActive(id='B1'){
 return id==='B1'&&mechState(id)?.enrolled===true&&mechJobs(id).length===1
}
function clockNow(){
 const m=useMisc.getState()
 const d=parseWorldTime(m.worldTime||m.paradiseTime||'')
 return {world:String(useWorldRecord.getState().activeId||m.sourceRulesAt||m.worldName||'乐园'),
  turn:m.turnCount||0,day:d.seq??(d.md?Date.UTC(d.year??2000,d.md.month-1,d.md.day)/86400000:null)}
}
export function mechPeriod(){
 const c=clockNow()
 return c.world+'/'+(c.day??('轮'+Math.floor(c.turn/5)))
}
export const mechPlans=(s:MechState):MechPlan[]=>[...MECH_PLANS,...s.prints]
export const mechBase=(id:string)=>MECH_PLANS.find(p=>p.id===id)
export function mechDraft():MechState{
 const prev=mechState(),clock=clockNow()
 if(!prev)return {version:1,enrolled:false,heart:false,stationed:{},revision:0,pause:false,clock,slots:2,flags:[],exams:[],masters:[],
   known:[],learned:{},made:{},receipts:[],notes:[],prints:[]}
 const s=structuredClone(prev)
 if(s.clock.world!==clock.world)s.clock=clock
 else if(clock.day!==null&&s.clock.day!==null?clock.day>s.clock.day:clock.turn-s.clock.turn>=5){
   s.clock=clock;s.practice={};s.slots=2
 }else if(clock.day!==null&&s.clock.day===null)s.clock.day=clock.day
 return s
}

// 只有图纸验收能写入工艺记录。旧档里的同名自由配方仍保留自己的编号。
function syncPrints(s:MechState){
 const old=mechState()
 for(const p of mechPlans(s)){
  const progress=s.learned[p.id]
  if(!(progress>=40)||progress===old?.learned[p.id])continue
  const job=mechJob()
  if(!job)throw Error('机械职业记录已变化')
  const prev=job.recipes.find(r=>r.mechanicId===p.id)
  const id=prev?.id??'MC_'+p.id
  if(!prev&&job.recipes.some(r=>r.id===id))throw Error('图号已被占用')
  let name=prev?.name??p.name
  for(let i=1;job.recipes.some(r=>r.id!==id&&nameEq(r.name,name));i++)name=p.name+'·机心'+i
  useCharacters.getState().addRecipe('B1',job.name,{...prev,id,name,mechanicId:p.id,tier:SUBPROF_TIERS[p.tier],
    progress,materials:p.materials,desc:p.limit,output:p.description})
  if(!mechJob()?.recipes.some(r=>r.id===id&&r.mechanicId===p.id&&r.progress===progress))throw Error('图纸未能写入，未扣料')
 }
}
export function saveMech(s:MechState,note:string,story=false){
 const old=mechState()
 if(old&&old.revision!==s.revision)throw Error('机械记录已变更，请重新核对')
 syncPrints(s)
 s.revision++
 s.notes=[note.slice(0,300),...s.notes].slice(0,60)
 const p=subProfTreeProgress()??{byTree:{},ranks:{},treeSpent:0,aiBonusPP:0,spent:0}
 useSubProfTree.setState(st=>({progress:{...st.progress,B1:{...p,mechanic:s}}}))
 if(story&&s.enrolled&&!s.pause)pushSceneNotice('【机械工坊·已结算】'+note.slice(0,350)+'。只承接实物和已发生的事，勿再次授职、加点、发物或扣费。封签试样不是真货。')
}
export function mechTransaction(label:string,fn:(s:MechState)=>string,rev?:number,story=false){
 return runStateTransaction('机械研习',()=>{
  const s=mechDraft()
  if(rev!==undefined&&rev!==s.revision)throw Error('工单或角色已经变化，请重新核对')
  const note=fn(s)
  saveMech(s,note,story)
  recordPanelFact('机械研习',label+' · '+note)
  return note
 })
}
const order=(j:SubProfession)=>SUBPROF_TIERS.indexOf(j.tier as typeof SUBPROF_TIERS[number])*101+Math.min(100,Math.max(0,j.progress||0))
export function mechLegacy(){
 const [best,...others]=mechJobs().sort((a,b)=>order(b)-order(a))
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
 return {...best,recipes,name:MECH_PROF,category:'制造',recipeLabel:'机械图'}
}
export function enrollMech(){
 return runStateTransaction('机械研习',()=>{
  if(useCombat.getState().battle.active)throw Error('战斗中不能登记')
  const c=useCharacters.getState(),owner=c.characters.B1
  if(!owner)throw Error('请先创建角色')
  if(mechActive())throw Error('已登记机械师')
  const old=mechLegacy()
  if(old){
    const rest=(owner.subProfessions??[]).filter(j=>!sameProf(j.name,MECH_PROF))
    useCharacters.setState({characters:{...c.characters,B1:{...owner,subProfessions:[...rest,old]}}})
  }else c.addSubProfession('B1',{name:MECH_PROF,tier:'新手',category:'制造',recipeLabel:'机械图'})
  if(mechJobs().length!==1)throw Error('未能登记机械工艺')
  const s=mechDraft()
  s.enrolled=true
  s.known=[...new Set([...s.known,'b1','s1','r1'])]
  const note='登记机械师 · 识机。三脉各领一份入门图，保留旧图与 '+subProfMastery(MECH_PROF).spent+' 熟练。'
  saveMech(s,note,true)
  const tree=useSubProfTree.getState()
  if(tree.trees[MECH_TREE]&&!subProfTreeProgress('B1',MECH_TREE)?.ranks.mc_core){
   tree.setActiveTree('B1',MECH_TREE)
   if(!tree.rankUpNode('B1','mc_core'))throw Error('识机星未能开启，请检查是否有待归属的旧星图')
  }
  recordPanelFact('机械研习',note)
  return note
 })
}
export function mechBlock(s:MechState,p:MechPlan){
 if(!s.enrolled)return '请先在副职业界面登记机械师'
 if(s.pause)return '已暂停机械研习'
 const base=mechBase(p.effect)
 if(!base||p.tier<base.tier||base.branch!==p.branch)return '图纸工艺未受支持'
 if(mechTier()<p.tier)return '需达到'+SUBPROF_TIERS[p.tier]
 for(let i=0;i<[0,2,4,7,10][p.tier];i++)if(!s.exams.includes(i))return '请先完成实作 '+(i+1)
 const route=p.effect[0] as MechBranch
 if(p.tier===4&&!s.masters.includes(route))return '先在传世页通过本脉终考'
 if(base.tier>0&&!(s.learned[route+base.tier]>=40))return '先验收'+mechBase(route+base.tier)?.name
 if(p.effect.endsWith('b')){
  const id=p.effect.slice(0,-1)
  if(!(s.learned[id]>=70||(s.learned[id]>=40&&s.flags.includes('星图3:'+id))))return '主图熟练达 70 或验收后钻研至三星'
 }
 return ''
}
export function mechProgress(s:MechState,p:MechPlan){
 if(!(s.learned[p.id]>=40))throw Error('先完成图纸验收')
 s.learned[p.id]=Math.min(100,s.learned[p.id]+Math.round(10*subProfMastery(MECH_PROF).growthMul))
}
export type MechStudy='claim'|'sample'|'verify'|'practice'|'restore'|'stop'
export function studyMech(id:string,action:MechStudy,rev:number,answer?:string){
 assertMechStudy()
 return mechTransaction('图谱研习',s=>{
  if(action==='stop'){
   if(!s.research)throw Error('没有在研试样')
   delete s.research;return '归还工会试样，未动用私人物品。'
  }
  const p=mechPlans(s).find(p=>p.id===id)
  if(!p)throw Error('请选择已有图样')
  const reason=mechBlock(s,p)
  if(reason)throw Error(reason)
  const old=mechJob()?.recipes.find(r=>!r.mechanicId&&nameEq(r.name,p.name))
  if(!mechBase(id)&&action!=='practice')throw Error('自创图通过试机后直接入册')
  if(action==='claim'||action==='restore'){
   if(action==='restore'&&!old)throw Error('未见同名旧图')
   if(!s.known.includes(id))s.known.push(id)
   if(old&&!s.flags.includes('旧图:'+id))s.flags.push('旧图:'+id)
   return p.name+(old?' · 保留旧图原件，复核后继承单图熟练。':' · 已领取，可用封签试样研究。')
  }
  if(!s.known.includes(id))throw Error('请先领取工会图样')
  if(action==='practice'){
   if(!(s.learned[id]>=40&&s.learned[id]<100)||s.practice?.[id])throw Error('该图尚未验收、已练习或已满熟练')
   if(s.slots<=0)throw Error('练习用完了，次日或无日历时五轮后再来')
   s.slots--;(s.practice??={})[id]='复练';mechProgress(s,p)
   return p.name+' · 单图熟练 '+s.learned[id]+'，试样不入包。'
  }
  if(action==='sample'&&!s.research&&!(s.learned[id]>=40)){
   s.research=id
   return p.name+' · 正样已试，检查这份反例再验收。'
  }
  if(action==='verify'&&s.research===id){
   if(answer!==p.limit)throw Error('试样不支持这项判断，请核对适用范围。未扣除实物。')
   delete s.research
   const previous=old&&Number.isFinite(old.progress)?old.progress!:0
   s.learned[id]=Math.max(40,Math.min(100,previous))
   return p.name+' · 对照通过，已开放工单。原物未扣。'
  }
  throw Error('请先核对研究顺序')
 },rev)
}
export function assertMechStudy(){
 if(!mechActive())throw Error('请先在副职业界面登记机械师')
 if(mechState()?.pause)throw Error('请恢复机械研习')
 if(useCombat.getState().battle.active)throw Error('战斗中只能查阅机械图')
}
export function pauseMech(pause:boolean,rev:number){
 if(!mechActive()||useCombat.getState().battle.active)throw Error('须在战斗外调整已登记职业')
 return mechTransaction('研习设置',s=>{
  s.pause=pause
  return pause?'已暂停机械研习，保留工号及已完成的图纸。':'已恢复机械研习。'
 },rev)
}
