import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useItems, type InventoryItem } from '../store/itemStore'
import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { MECH_PROF, subProfMastery, migrateSubProfTreeProgress, useSubProfTree } from '../store/subProfTreeStore'
import { enrollMech, mechState, mechBase, mechMaker, mechTransaction, pauseMech, studyMech } from './mechanic'
import type { MechBranch } from './mechanicTypes'
import { mechCareerAct, mechCareerContext, type MechCareerAction } from './mechanicCareer'
import { EXAMS, PATHS, CASES, MENTORS, PROJECTS, HEART, caseQuestion } from './mechanicCareerLessons'
import { heatOptions } from './mechanicCareerStation'
import { currentGrowthContext } from './growthContext'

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
const state=()=>mechState()!
const act=(a:MechCareerAction)=>mechCareerAct(state().revision,a)
const spent=()=>subProfMastery(MECH_PROF).spent
const survey=(key:string)=>act({type:'order',key})
const item=()=>useItems.getState().items[0]
function pass(i:number){
  act({type:'sample',index:i})
  act({type:'exam',index:i,answer:EXAMS[i].correct})
}
function learn(id:string){
  if(!state().known.includes(id))studyMech(id,'claim',state().revision)
  studyMech(id,'sample',state().revision)
  studyMech(id,'verify',state().revision,mechBase(id)!.limit)
}
function qualify(branch:MechBranch){
  enrollMech()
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
function machine(branch:MechBranch,tier=0){
  const effect=branch+(tier+1)
  const it:InventoryItem={id:'M1',name:'夜燕',category:'工具',quantity:1,equipped:false,tags:[],addedAt:0,gradeDesc:'白色',effect:'封签',
    mechanic:{uid:'07',power:3+tier,condition:3,branch,plan:effect,effect,kit:'standard',maker:mechMaker(),tier}}
  useItems.setState({items:[it]})
  mechTransaction('装机',s=>{s.deployed='07';s.made[effect]=1;return '已出勤'})
}
it('正式遭遇只在有可用出勤机时交代机械标记，闲聊、未登记和暂停不注入',()=>{
  expect(mechCareerContext('准备交战')).toBe('')
  enrollMech()
  expect(mechCareerContext('准备交战')).toBe('')
  machine('s')
  const message=mechCareerContext('准备交战')
  expect(message).toContain('工作头 回巢蜂')
  expect(message).toContain('普通护盾不算机械外壳')
  expect(mechCareerContext('休息一会')).toBe('')
  pauseMech(true,state().revision)
  expect(mechCareerContext('准备交战')).toBe('')
})
function roundtrip(){
  const {progress,trees}=useSubProfTree.getState()
  const p=migrateSubProfTreeProgress(JSON.parse(JSON.stringify(progress.B1)),trees)
  expect(p.mechanic).toEqual(state())
  useSubProfTree.setState({progress:{B1:p}})
}
it.each(PATHS)('单修 %s 从新手完成全部实作、首验、终考与传世，关 AI 不用私料',branch=>{
  const fetcher=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('无需联网'))
  const wallet=useItems.getState().currency,before=subProfMastery('炼金术').spent
  qualify(branch)
  roundtrip()
  expect(state().masters).toEqual([])
  expect(state().exams).toHaveLength(10)
  expect(Object.values(state().career!.first!)).toEqual(Array(10).fill(branch))
  expect(useItems.getState().currency).toEqual(wallet)
  expect(subProfMastery('炼金术').spent).toBe(before)
  expect(useItems.getState().items).toEqual([])
  expect(fetcher).not.toHaveBeenCalled()
  expect(()=>pass(0)).toThrow()
  expect(()=>act({type:'take',index:0,branch})).toThrow()
  expect(()=>learn(branch+'5')).toThrow()
  PROJECTS[branch].tests.forEach(q=>act({type:'project',branch,answer:q.correct}))
  expect(state().masters).toEqual([branch])
  expect(state().known).toContain(branch+'5')
  expect(()=>act({type:'project',branch,answer:0})).toThrow()
  learn(branch+'5')
  machine(branch,4)
  act({type:'sign',branch,uid:'07',mode:'留机'})
  expect(state().deployed).toBeUndefined()
  expect(state().stationed['07']).toBe(item().mechanic?.stationed)
  act({type:'visit',branch})
  expect(()=>act({type:'visit',branch})).toThrow()
  act({type:'recall',branch})
  expect(item().mechanic?.stationed).toBeUndefined()
  expect(()=>act({type:'teach',branch,plan:branch+'1',answer:0})).toThrow()
  mechTransaction('留图',s=>{s.learned[branch+'1']=100;return '练满'})
  act({type:'teach',branch,plan:branch+'1',answer:0})
  act({type:'teach',branch,plan:branch+'1',answer:1})
  expect(state().career?.pupils?.[branch]?.plan).toBe(branch+'1')
  expect(()=>act({type:'teach',branch,plan:branch+'1',answer:1})).toThrow()
  expect(useItems.getState().items).toHaveLength(1)
})
it('无登记、战斗、过期、暂停、退件与错答不会误加熟练',()=>{
  expect(mechCareerContext('机械师')).toBe('')
  expect(()=>mechCareerAct(0,{type:'sample',index:0})).toThrow()
  enrollMech()
  expect(()=>pass(3)).toThrow()
  act({type:'sample',index:0})
  const rev=state().revision
  expect(()=>act({type:'exam',index:0,answer:0})).toThrow()
  expect(()=>act({type:'exam',index:0,answer:1,review:true})).toThrow()
  act({type:'exam',index:0,answer:1})
  expect(()=>mechCareerAct(rev,{type:'sample',index:1})).toThrow()
  pass(1)
  expect(()=>act({type:'take',index:0,branch:'b'})).toThrow()
  learn('b1')
  act({type:'take',index:0,branch:'b'})
  act({type:'cancel'})
  expect(()=>act({type:'deliver',index:0,branch:'b',answer:caseQuestion(0,'b').correct})).toThrow()
  expect(spent()).toBe(40)
  pauseMech(true,state().revision)
  expect(()=>act({type:'take',index:0,branch:'b'})).toThrow()
  expect(mechCareerContext('机械师')).toBe('')
  pauseMech(false,state().revision)
  useCombat.setState(st=>({battle:{...st.battle,active:true}}))
  expect(()=>act({type:'take',index:0,branch:'b'})).toThrow()
})
it('师承、机械之心、北站双报价和合同撤销均写入实际状态',()=>{
  enrollMech()
  expect(()=>act({type:'heart',answer:0})).toThrow()
  for(let i=0;i<7;i++){
    if(i===2||i===4)useSubProfTree.getState().addSubProfMastery('B1',MECH_PROF,80)
    pass(i)
  }
  for(const [index,t] of MENTORS.entries()){
    act({type:'mentor',index})
    expect(()=>act({type:'mentor',index,answer:1-t.correct})).toThrow()
    act({type:'mentor',index,answer:t.correct})
    expect(state().career?.mentors?.[t.name]).toBe(true)
  }
  HEART.forEach(q=>act({type:'heart',answer:q.correct}))
  expect(state().heart).toBe(true)
  expect(()=>act({type:'heart',answer:0})).toThrow()
  machine('r')
  act({type:'start',uid:'07'})
  survey('meter')
  survey('survey')
  survey('clinic')
  expect(state().career?.heat?.hours).toBe(4)
  pauseMech(true,state().revision)
  act({type:'withdraw'})
  expect(item().mechanic?.stationed).toBeUndefined()
  expect(state().career?.heat?.result).toBe('安全停机')
})
it.each(PATHS)('北站 %s 支线可独立完成，工号同步驻站、收回并保留剧情事实',branch=>{
  qualify(branch)
  machine(branch)
  act({type:'start',uid:'07'})
  expect(state().deployed).toBeUndefined()
  expect(item().mechanic?.power).toBe(2)
  expect(item().mechanic?.stationed).toBe('北站热房')
  expect(()=>act({type:'start',uid:'07'})).toThrow()
  expect(()=>survey('build')).toThrow()
  ;['survey','permit','stay','build','test','teach','visit'].forEach(survey)
  expect(state().stationed['07']).toBeUndefined()
  expect(item().mechanic?.power).toBe(2)
  expect(item().mechanic?.stationed).toBeUndefined()
  expect(heatOptions(state())).toEqual([])
  roundtrip()
  expect(currentGrowthContext('回访北站',useItems.getState().items)).toContain('接班工自行换过一次件')
  expect(mechCareerContext('去喝杯水')).toBe('')
})
it('北站误判有代价，强撑损坏机况后仍可次日补修',()=>{
  qualify('r')
  machine('r')
  act({type:'start',uid:'07'})
  ;['meter','survey','clinic','stay'].forEach(survey)
  expect(()=>survey('build')).toThrow()
  ;['overload','visit','rework'].forEach(survey)
  expect(item().mechanic?.condition).toBe(2)
  expect(item().mechanic?.stationed).toBeUndefined()
  expect(state().career?.heat?.phase).toBe('归档')
  expect(spent()).toBe(400)
})
