import {beforeEach,afterEach,it,expect} from 'vitest'
import {useCharacters} from '../store/characterStore'
import {useCombat} from '../store/combatStore'
import {useSubProfTree,subProfTreeProgress,MECH_TREE,MECH_PROF,subProfMastery} from '../store/subProfTreeStore'
import {useMisc} from '../store/miscStore'
import {mechActive,mechState,mechDraft,enrollMech,mechTier,mechJob,mechBase,mechTransaction,pauseMech,studyMech,type MechStudy} from './mechanic'
import {MECH_PLANS,mechLimits} from './mechanicCatalog'
import {inspectLearnedRecipe} from './craftLearned'
const reset=[useCharacters,useCombat,useSubProfTree,useMisc].map(st=>{
 const old=st.getState()
 return ()=>st.setState(old as never,true)
})
const tree=useSubProfTree.getState
const study=(id:string,action:MechStudy)=>studyMech(id,action,mechDraft().revision,mechBase(id)?.limit)
const learn=(id:string)=>{study(id,'claim');study(id,'sample');study(id,'verify')}
beforeEach(()=>{
 useSubProfTree.setState({progress:{}})
 useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
 useMisc.setState({turnCount:0,worldTime:'',paradiseTime:''})
})
afterEach(()=>reset.forEach(f=>f()))

it('仅预览、旧档同名、工坊出勤和直接点星均不会登记',()=>{
 const t=tree().trees[MECH_TREE]
 expect(t.nodes).toHaveLength(31)
 expect(t.nodes.filter(n=>n.grants?.recipe)).toHaveLength(15)
 tree().setActiveTree('B1',MECH_TREE)
 tree().grantBonusPP('B1',100)
 useCharacters.getState().addSubProfession('B1',{name:'机械师',tier:'新手'})
 expect(mechState()).toBeUndefined()
 expect(tree().rankUpNode('B1','mc_core')).toBe(false)
 mechTransaction('整备',s=>{s.deployed='01';return '出勤'})
 expect(mechActive()).toBe(false)
 expect(()=>study('s1','sample')).toThrow()
 expect(tree().rankUpNode('B1','mc_core')).toBe(false)
 enrollMech()
 expect(mechState()?.deployed).toBe('01')
 expect(subProfTreeProgress()?.ranks.mc_core).toBe(1)
 expect(subProfTreeProgress()?.spent).toBe(0)
 expect(mechState()?.known).toEqual(['b1','s1','r1'])
})
it('老档同名图保留原件，复核后继承且只入账一次，工程师独立',()=>{
 const c=useCharacters.getState(),b=c.characters.B1
 useCharacters.setState({characters:{B1:{...b,subProfessions:[
  {name:'工程师',addedAt:1,tier:'宗师',progress:0,recipes:[]},
  {name:'机械师',addedAt:1,tier:'新手',progress:10,recipes:[{id:'a',addedAt:1,name:'回巢蜂',progress:80}]},
  {name:'机械师',addedAt:2,tier:'大师',progress:20,recipes:[{id:'a',addedAt:2,name:'旧信标',progress:90}]},
 ]}}})
 enrollMech()
 expect(mechTier()).toBe(3)
 expect(subProfMastery(MECH_PROF).spent).toBe(280)
 expect(useCharacters.getState().characters.B1.subProfessions).toHaveLength(2)
 expect(()=>enrollMech()).toThrow()
 study('s1','restore');study('s1','sample')
 expect(()=>studyMech('s1','verify',mechDraft().revision,mechBase('s1')!.test)).toThrow()
 study('s1','verify')
 expect(mechState()?.learned.s1).toBe(80)
 const recipes=mechJob().recipes
 expect(recipes.map(r=>r.name)).toEqual(['旧信标','回巢蜂','回巢蜂·机心1'])
 expect(inspectLearnedRecipe(MECH_PROF,recipes[2],[]).ok).toBe(false)
 expect(recipes[1].mechanicId).toBeUndefined()
})
it('星图三次批注解锁已验收主图的改型，暂停时禁止投点、复练和过期工单',()=>{
 tree().grantBonusPP('B1',150)
 enrollMech()
 const nodes=tree().trees[MECH_TREE].nodes
 for(const n of ['支撑装配','折足撑架']){
  const node=nodes.find(x=>x.name===n)!
  for(let i=0;i<3;i++)expect(tree().rankUpNode('B1',node.id)).toBe(true)
 }
 expect(()=>study('b1b','claim')).toThrow()
 study('b1','sample')
 const rev=mechDraft().revision
 pauseMech(true,rev)
 expect(tree().rankUpNode('B1',nodes.find(n=>n.name==='近面勘察')!.id)).toBe(false)
 expect(()=>study('b1','verify')).toThrow()
 pauseMech(false,mechDraft().revision)
 expect(()=>studyMech('b1','verify',rev,mechBase('b1')!.limit)).toThrow()
 study('b1','verify');learn('b1b')
 expect(mechJob().recipes.filter(r=>r.mechanicId==='b1')).toHaveLength(1)
})
it('全三脉30图可通过验收，改型需复练或三星，所有档位电热足够单次出勤',()=>{
 enrollMech()
 expect(()=>study('r5','claim')).toThrow()
 tree().addSubProfMastery('B1',MECH_PROF,400)
 mechTransaction('借件',s=>{s.exams=Array.from({length:10},(_,i)=>i);s.masters=['r','s','b'];return '试验'})
 expect(MECH_PLANS).toHaveLength(30)
 for(const [i,p] of MECH_PLANS.entries()){
  const limits=mechLimits(p.tier,'standard')
  expect(p.cost<=limits.power&&p.heat<=limits.heat).toBe(true)
  learn(p.id)
  if(p.id.length===2){
   useMisc.setState({turnCount:5*(i+1)})
   study(p.id,'practice')
   expect(()=>study(p.id,'practice')).toThrow()
  }
 }
 expect(Object.keys(mechState()!.learned)).toHaveLength(30)
})
