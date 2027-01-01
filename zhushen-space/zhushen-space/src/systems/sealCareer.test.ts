import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useItems } from '../store/itemStore'
import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { SEAL_PROF, subProfMastery, useSubProfTree } from '../store/subProfTreeStore'
import { enrollSeal, sealState, sealBase, sealTransaction, pauseSeal, studySeal } from './seal'
import type { SealBranch } from './sealTypes'
import { sealCareerAct, sealCareerContext, type SealCareerAction } from './sealCareer'
import { EXAMS, CASES, MENTORS, PROJECTS, TEACHING, caseQuestion } from './sealCareerLessons'
import { SEAL_PATHS, SEAL_PLANS } from './sealCatalog'


const reset=[useItems,useCharacters,useCombat,useSubProfTree].map(store=>{
  const init=store.getState()
  return ()=>store.setState(init as never,true)
})
beforeEach(()=>{
  useCharacters.setState({characters:{}})
  useCharacters.getState().addSubProfession('B1',{name:'炼金术',tier:'熟练',progress:26})
  useSubProfTree.setState({progress:{}})
  useItems.setState({items:[],currency:{乐园币:438000,技能点:0,黄金技能点:0,灵魂钱币:0},panelEvents:[]})
})
afterEach(()=>{vi.restoreAllMocks();reset.forEach(fn=>fn())})
const state=()=>sealState()!
const act=(a:SealCareerAction)=>sealCareerAct(state().revision,a)
const spent=()=>subProfMastery(SEAL_PROF).spent
function pass(i:number){
  act({type:'sample',index:i})
  act({type:'exam',index:i,answer:EXAMS[i].correct})
}
function learn(id:string){
  if(!state().known.includes(id))studySeal(id,'claim',state().revision)
  studySeal(id,'sample',state().revision)
  studySeal(id,'verify',state().revision,sealBase(id)!.limit)
}
function qualify(branch:SealBranch){
  enrollSeal()
  for(let tier=0;tier<4;tier++){
    EXAMS.forEach((e,i)=>{if(e.tier===tier)pass(i)})
    learn(branch+(tier+1))
    CASES.forEach((c,index)=>{
      if(c.tier!==tier)return
      act({type:'take',index,branch})
      act({type:'deliver',index,branch,answer:caseQuestion(index,branch).correct})
    })
    expect(spent()).toBe([60,140,260,400][tier])
  }
}

for(const branch of SEAL_PATHS)it(branch+' 单修从零到宗师、终考授徒不发实体',()=>{
 qualify(branch)
 expect(state().career?.voucher).toBe(branch)
 expect(spent()).toBe(400)
 expect(()=>learn(branch+'5')).toThrow()
 for(const t of PROJECTS[branch].tests)act({type:'project',branch,answer:t.correct})
 expect(state().masters).toEqual([branch])
 learn(branch+'5')
 expect(state().learned[branch+'5']).toBe(40)
 expect(()=>act({type:'take',index:0,branch})).toThrow()
 expect(()=>act({type:'teach',branch,plan:branch+'5',answer:0})).toThrow()
 sealTransaction('练熟',s=>{s.learned[branch+'5']=100;return '练熟'})
 for(const t of TEACHING)act({type:'teach',branch,plan:branch+'5',answer:t.correct})
 expect(state().career?.pupils?.[branch]?.plan).toBe(branch+'5')
 expect(()=>act({type:'teach',branch,plan:branch+'5',answer:0})).toThrow()
 expect(useItems.getState().items).toHaveLength(0)
 expect(useItems.getState().currency.乐园币).toBe(438000)
})
it('三十图的正样和反例逐项验收，主图熟练 70 才放开改型',()=>{
 enrollSeal()
 useSubProfTree.getState().addSubProfMastery('B1',SEAL_PROF,400)
 sealTransaction('工会终考',s=>{s.exams=EXAMS.map((_,i)=>i);s.masters=[...SEAL_PATHS];return '练熟'})
 expect(new Set(SEAL_PLANS.map(p=>p.id)).size).toBe(30)
 for(const p of SEAL_PLANS){
  if(p.id.length===3){
   expect(()=>studySeal(p.id,'claim',state().revision)).toThrow('70')
   studySeal(p.id.slice(0,-1),'practice',state().revision)
  }
  studySeal(p.id,'claim',state().revision)
  studySeal(p.id,'sample',state().revision)
  expect(()=>studySeal(p.id,'verify',state().revision,p.test)).toThrow()
  expect(state().research).toBe(p.id)
  studySeal(p.id,'verify',state().revision,p.limit)
  expect(state().learned[p.id]).toBe(40)
  sealTransaction('复练期',s=>{s.slots=2;s.practice={};return '下一期'})
 }
 expect(useItems.getState().items).toHaveLength(0)
})
it('复核旧课与复交沙盘不给重复分数，第一张兑换券不能被换走',()=>{
 qualify('a')
 learn('b1')
 act({type:'take',branch:'b',index:0})
 expect(()=>act({type:'deliver',branch:'b',index:0,answer:1-caseQuestion(0,'b').correct})).toThrow()
 act({type:'deliver',branch:'b',index:0,answer:caseQuestion(0,'b').correct})
 expect(state().career?.voucher).toBe('a')
 expect(spent()).toBe(400)
 expect(state().career?.cases?.[0]).toEqual(['a','b'])
})
it('战斗中、未登记、暂停和旧版本都不能写入工会状态',()=>{
 expect(()=>sealCareerAct(0,{type:'sample',index:0})).toThrow()
 enrollSeal()
 const prev=state().revision
 act({type:'sample',index:0})
 expect(()=>sealCareerAct(prev,{type:'exam',index:0,answer:EXAMS[0].correct})).toThrow()
 pauseSeal(true,state().revision)
 expect(()=>act({type:'sample',index:1})).toThrow()
 expect(sealCareerContext(state())).toBe('')
 pauseSeal(false,state().revision)
 useCombat.setState(st=>({battle:{...st.battle,active:true}}))
 expect(()=>act({type:'sample',index:1})).toThrow()
 expect(state().exams).toEqual([])
})
it('借阅上限、馆藏复盘、静默课受认知限制',()=>{
 qualify('c')
 for(const t of PROJECTS.c.tests)act({type:'project',branch:'c',answer:t.correct})
 act({type:'borrow',index:0})
 expect(()=>act({type:'borrow',index:1})).toThrow()
 MENTORS.forEach((t,index)=>{
  act({type:'mentor',index})
  act({type:'mentor',index,answer:t.correct})
 })
 act({type:'borrow',index:6})
 act({type:'read',index:0})
 expect(()=>act({type:'read',index:0})).toThrow()
 act({type:'read',index:1})
 expect(()=>act({type:'read',index:2})).toThrow()
 act({type:'rest'})
 expect(()=>act({type:'rest'})).toThrow()
 act({type:'read',index:2})
 act({type:'return',index:6})
 expect(state().career?.read).toEqual([0,1,2])
 expect(state().strain).toBe(2)
 expect(sealCareerContext(state())).toContain('未认定亲传')
})
