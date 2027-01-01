import { JEWEL_PROF, JEWEL_TREE, subProfMastery, subProfTreeProgress, useSubProfTree } from '../store/subProfTreeStore'
import { SUBPROF_TIERS, nameEq, sameProf, useCharacters, type SubProfession } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { useMisc } from '../store/miscStore'
import { usePlayer } from '../store/playerStore'
import { parseWorldTime } from './evoGuard'
import { runStateTransaction } from './stateTransaction'
import { recordPanelFact } from './panelHistory'
import { pushSceneNotice } from './allocNotice'
import { JEWEL_PLANS } from './jewelCatalog'
import type { JewelBranch, JewelPlan, JewelState } from './jewelTypes'

export const jewelJobs=(id='B1')=>useCharacters.getState().characters[id]?.subProfessions?.filter(j=>sameProf(j.name,JEWEL_PROF))??[]
export const jewelJob=(id='B1')=>jewelJobs(id)[0]
export const jewelTier=(id='B1')=>subProfMastery(JEWEL_PROF,id).idx
export const jewelMaker=()=>usePlayer.getState().profile.name||'契约者'
export function jewelState(id='B1'){
 const s=useSubProfTree.getState().progress[id]?.jewel
 return s?.version===1?s:undefined
}
export function jewelActive(id='B1'){
 return id==='B1'&&!!jewelState(id)&&jewelJobs(id).length===1
}
function clockNow(){
 const m=useMisc.getState()
 const d=parseWorldTime(m.worldTime||m.paradiseTime||'')
 return {world:String(useWorldRecord.getState().activeId||m.sourceRulesAt||m.worldName||'乐园'),
  turn:m.turnCount||0,day:d.seq??(d.md?Date.UTC(d.year??2000,d.md.month-1,d.md.day)/86400000:null)}
}
export function jewelPeriod(){
 const c=clockNow()
 return c.world+'/'+(c.day??('轮'+Math.floor(c.turn/5)))
}
export const jewelPlans=(s:JewelState):JewelPlan[]=>[...JEWEL_PLANS,...s.prints]
export const jewelBase=(id:string)=>JEWEL_PLANS.find(p=>p.id===id)
export function jewelDraft():JewelState{
 const prev=jewelState(),clock=clockNow()
 if(!prev)return {version:1,revision:0,pause:false,clock,slots:2,flags:[],exams:[],masters:[],mentors:{},
   known:[],learned:{},made:{},receipts:[],notes:[],prints:[]}
 const s=structuredClone(prev)
 if(s.clock.world!==clock.world)s.clock=clock
 else if(clock.day!==null&&s.clock.day!==null?clock.day>s.clock.day:clock.turn-s.clock.turn>=5){
   s.clock=clock;s.practice={};s.slots=2
 }else if(clock.day!==null&&s.clock.day===null)s.clock.day=clock.day
 return s
}

// 只有图纸验收能写入工艺记录。旧档里的同名自由配方仍保留自己的编号。
function syncPrints(s:JewelState){
 const old=jewelState()
 for(const p of jewelPlans(s)){
  const progress=s.learned[p.id]
  if(!(progress>=40)||progress===old?.learned[p.id])continue
  const job=jewelJob()
  if(!job)throw Error('宝石职业记录已变化')
  const prev=job.recipes.find(r=>r.jewelId===p.id)
  const id=prev?.id??'JW_'+p.id
  if(!prev&&job.recipes.some(r=>r.id===id))throw Error('图号已被占用')
  let name=prev?.name??p.name
  for(let i=1;job.recipes.some(r=>r.id!==id&&nameEq(r.name,name));i++)name=p.name+'·千面'+i
  useCharacters.getState().addRecipe('B1',job.name,{...prev,id,name,jewelId:p.id,tier:SUBPROF_TIERS[p.tier],
    progress,materials:p.materials,desc:p.limit,output:p.description})
  if(!jewelJob()?.recipes.some(r=>r.id===id&&r.jewelId===p.id&&r.progress===progress))throw Error('图纸未能写入，未扣料')
 }
}
export function saveJewel(s:JewelState,note:string,story=false){
 const old=jewelState()
 if(old&&old.revision!==s.revision)throw Error('宝石记录已变更，请重新核对')
 syncPrints(s)
 s.revision++
 s.notes=[note.slice(0,300),...s.notes].slice(0,60)
 const p=subProfTreeProgress()??{byTree:{},ranks:{},treeSpent:0,aiBonusPP:0,spent:0}
 useSubProfTree.setState(st=>({progress:{...st.progress,B1:{...p,jewel:s}}}))
 if(story&&!s.pause)pushSceneNotice('【宝石工坊·已结算】'+note.slice(0,350)+'。只承接实物和已发生的事，勿再次授职、加点、发物或扣费。封签试样不是真货。')
}
export function jewelTransaction(label:string,fn:(s:JewelState)=>string,rev?:number,story=false){
 return runStateTransaction('宝石研习',()=>{
  if(!jewelActive())throw Error('请先在副职业界面主动登记宝石师')
  if(useCombat.getState().battle.active)throw Error('战斗中不能更改宝石研习')
  const s=jewelDraft()
  if(rev!==undefined&&rev!==s.revision)throw Error('工单或角色已经变化，请重新核对')
  if(s.pause&&!['恢复研习','取回封存','夹具归位','取回灯芯'].includes(label))throw Error('请先在副职业界面恢复宝石研习')
  const note=fn(s)
  saveJewel(s,note,story)
  recordPanelFact('宝石研习',label+' · '+note)
  return note
 })
}
const order=(j:SubProfession)=>SUBPROF_TIERS.indexOf(j.tier as typeof SUBPROF_TIERS[number])*101+Math.min(100,Math.max(0,j.progress||0))
export function jewelLegacy(){
 const [best,...others]=jewelJobs().sort((a,b)=>order(b)-order(a))
 if(!best)return
 const recipes=[...(best.recipes??[])]
 for(const job of others)for(const recipe of job.recipes??[]){
  const prev=recipes.find(r=>r.id===recipe.id)
  if(prev){if((recipe.progress??0)>(prev.progress??0))recipes[recipes.indexOf(prev)]={...prev,progress:recipe.progress};continue}
  let name=recipe.name
  for(let i=1;recipes.some(r=>nameEq(r.name,name));i++)name=recipe.name+'·旧档'+i
  recipes.push({...recipe,name})
 }
 return {...best,recipes,name:JEWEL_PROF,category:'制造',recipeLabel:'宝石图'}
}
export function enrollJewel(){
 return runStateTransaction('宝石研习',()=>{
  if(useCombat.getState().battle.active)throw Error('战斗中不能登记')
  const c=useCharacters.getState(),owner=c.characters.B1
  if(!owner)throw Error('请先创建角色')
  if(jewelActive())throw Error('已登记宝石学徒')
  const old=jewelLegacy()
  if(old){
    const rest=(owner.subProfessions??[]).filter(j=>!sameProf(j.name,JEWEL_PROF))
    useCharacters.setState({characters:{...c.characters,B1:{...owner,subProfessions:[...rest,old]}}})
  }else c.addSubProfession('B1',{name:JEWEL_PROF,tier:'新手',category:'制造',recipeLabel:'宝石图'})
  if(jewelJobs().length!==1)throw Error('未能登记宝石工艺')
  const s=jewelDraft()
  s.known=[...new Set([...s.known,'c1','s1','m1'])]
  const note='登记宝石学徒 · 识石。三脉各领一份入门图，保留旧图与 '+subProfMastery(JEWEL_PROF).spent+' 熟练。'
  saveJewel(s,note,true)
  const tree=useSubProfTree.getState()
  if(tree.trees[JEWEL_TREE]&&!subProfTreeProgress('B1',JEWEL_TREE)?.ranks.jw_core){
   tree.setActiveTree('B1',JEWEL_TREE)
   if(!tree.rankUpNode('B1','jw_core'))throw Error('识石星未能开启，请检查是否有待归属的旧星图')
  }
  recordPanelFact('宝石研习',note)
  return note
 })
}
export function jewelBlock(s:JewelState,p:JewelPlan){
 if(s.pause)return '已暂停宝石研习'
 const base=jewelBase(p.effect)
 if(!base||p.tier<base.tier)return '图纸工艺未受支持'
 if(jewelTier()<p.tier)return '需达到'+SUBPROF_TIERS[p.tier]
 for(let i=0;i<[0,2,4,7,10][p.tier];i++)if(!s.exams.includes(i))return '请先完成实作 '+(i+1)
 const route=p.effect[0] as JewelBranch
 if(p.tier===4&&!s.masters.includes(route))return '先在传世页通过本脉终考'
 if(base.tier>0&&!(s.learned[route+base.tier]>=40))return '先验收'+jewelBase(route+base.tier)?.name
 if(p.effect.endsWith('b')){
  const id=p.effect.slice(0,-1)
  if(!(s.learned[id]>=70||(s.learned[id]>=40&&s.flags.includes('星图3:'+id))))return '主图熟练达 70 或验收后钻研至三星'
 }
 return ''
}
export function jewelProgress(s:JewelState,p:JewelPlan){
 if(!(s.learned[p.id]>=40))throw Error('先完成图纸验收')
 s.learned[p.id]=Math.min(100,s.learned[p.id]+Math.round(10*subProfMastery(JEWEL_PROF).growthMul))
}
export type JewelStudy='claim'|'sample'|'verify'|'practice'|'restore'|'stop'
export function studyJewel(id:string,action:JewelStudy,rev:number){
 return jewelTransaction('图谱研习',s=>{
  if(action==='stop'){
   if(!s.research)throw Error('没有在研试样')
   delete s.research;return '归还工会试样，未动用私人物品。'
  }
  const p=jewelBase(id)
  if(!p)throw Error('请选择工会图样')
  const reason=jewelBlock(s,p)
  if(reason)throw Error(reason)
  const old=jewelJob()?.recipes.find(r=>!r.jewelId&&nameEq(r.name,p.name))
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
   s.slots--;(s.practice??={})[id]='复练';jewelProgress(s,p)
   return p.name+' · 单图熟练 '+s.learned[id]+'，试样不入包。'
  }
  if(action==='sample'&&!s.research&&!(s.learned[id]>=40)){
   s.research=id
   return p.name+' · 正样已试，检查这份反例再验收。'
  }
  if(action==='verify'&&s.research===id){
   delete s.research
   s.learned[id]=Math.max(40,Math.min(100,old?.progress??0))
   return p.name+' · 对照通过，已开放工单。原物未扣。'
  }
  throw Error('请先核对研究顺序')
 },rev)
}
