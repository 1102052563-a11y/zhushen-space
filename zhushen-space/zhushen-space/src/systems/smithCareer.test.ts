import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { usePlayer } from '../store/playerStore'
import { useMisc } from '../store/miscStore'
import { useItems } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { useSettings } from '../store/settingsStore'
import { migrateSubProfTreeProgress, subProfMastery, useSubProfTree, subProfTreeProgress } from '../store/subProfTreeStore'
import { allTreePool } from './treePool'
import { enrollSmith, smithActive, smithDraft, smithJob, smithRecipe, smithState, smithStory, smithTier, SMITH_JOB, SMITH_TREE } from './smith'
import { smithAct, smithExam, smithStock, MENTORS, BRIDGE, MASTERPIECES } from './smithStudy'

const restore=[useCharacters,usePlayer,useItems,useSubProfTree,useCombat,useMisc,useSettings].map(st=>{
  const previous=st.getState()
  return ()=>st.setState(previous as never,true)
})
const state=()=>smithState()!
const money=()=>useItems.getState().currency
const spent=()=>subProfMastery(SMITH_JOB).spent
const act=(kind:string,key:string|number='',value:string|number='',extra='')=>
  smithAct(state().revision,kind,String(key),String(value),extra)
const shift=(n=5)=>useMisc.setState(s=>({turnCount:s.turnCount+n}))
const visit=(op:string,choice:string|number='')=>act('commission',op,choice)
const stock=()=>useItems.getState().items
const quiz=[0,1,0,0,1,0,1,1,0,0]
const guidance=[0,1,1,0,1,0,0,1,1]
const fees=[4000,12000,30000,80000]
const fee=()=>fees[smithTier()]
const learn=(id:string)=>['start','test','accept'].forEach(k=>act('plan',id,k))
function exam(n:number){
  const start=spent()
  const s=state()
  if(!smithExam(s,n).real&&!s.flags.includes('试台'+n))act('exam',n,'lab')
  act('exam',n,quiz[n])
  expect(spent()).toBe(start+20)
}
function career(){
  enrollSmith()
  for(const [ids,parts,next] of [
    [[0,1],1,60],[[2,3],2,140],[[4,5,6],3,260],[[7,8,9],4,400],
  ] as const){
    for(const i of ids)exam(i)
    for(let j=0;j<parts;j++){
      const cost=fee(), balance=money().乐园币, progress=spent()
      act('train','coin',cost)
      expect(money().乐园币).toBe(balance-cost)
      expect(spent()).toBe(progress+20)
    }
    expect(spent()).toBe(next)
  }
}
function mentor(n:number){
  const name=MENTORS[n][0]
  act('mentor',n)
  expect(state().mentors[name]).toBe(1)
  expect(()=>act('mentor',n,1-guidance[n])).toThrow()
  expect(state().mentors[name]).toBe(1)
  act('mentor',n,guidance[n])
  act('mentor',n)
  expect(state().mentors[name]).toBe(3)
  expect(state().flags).toContain(MENTORS[n][5])
  expect(()=>act('mentor',n)).toThrow()
}
function roundTrip(){
  const {progress,trees}=useSubProfTree.getState()
  const old=progress.B1, raw=JSON.parse(JSON.stringify(old))
  const restored=migrateSubProfTreeProgress(raw,trees)
  expect(restored.smith).toEqual(old.smith)
  useSubProfTree.setState({progress:{B1:restored}})
}
beforeEach(()=>{
  useCharacters.setState({characters:{}})
  useCharacters.getState().addSubProfession('B1',{name:'炼金术',tier:'熟练',progress:33})
  useSubProfTree.setState({progress:{}})
  useItems.setState({items:[],currency:{乐园币:438000,技能点:0,黄金技能点:0,灵魂钱币:0},panelEvents:[]})
  useSettings.setState(s=>({recipeAi:{...s.recipeAi,enabled:false}}))
  useMisc.setState({worldName:'旧城区',worldTime:'',paradiseTime:'',turnCount:0})
})
afterEach(()=>{vi.restoreAllMocks();restore.forEach(fn=>fn())})

it('不调用 AI、不花星图潜能，十项台架实作和十段进修从空白到宗师共 438,000',()=>{
  const pool=allTreePool('B1'),alchemy=subProfMastery('炼金术').spent
  const request=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('不应需要网络'))
  career()
  expect(state().exams).toEqual([0,1,2,3,4,5,6,7,8,9])
  expect(smithTier()).toBe(4)
  expect(money().乐园币).toBe(0)
  expect(stock()).toEqual([])
  expect(smithJob()?.recipes).toHaveLength(0)
  expect(allTreePool('B1')).toEqual(pool)
  expect(subProfMastery('炼金术').spent).toBe(alchemy)
  expect(subProfTreeProgress('B1',SMITH_TREE)?.treeSpent).toBe(0)
  expect(request).not.toHaveBeenCalled()
  expect(()=>act('train','coin',0)).toThrow()
  roundTrip()
  expect(spent()).toBe(400)
  for(let i=0;i<10;i++)expect(()=>exam(i)).toThrow()
  expect(spent()).toBe(400)
})
it('未登记、错答、越级、重复交卷、旧报价、货币不足与战中提交均不发奖励',()=>{
  expect(smithActive()).toBe(false)
  expect(smithStory('守桥人找里德修剑')).toBe('')
  expect(()=>smithAct(0,'exam','0','lab')).toThrow()
  expect(smithState()).toBeUndefined()
  enrollSmith()
  expect(()=>enrollSmith()).toThrow()
  expect(()=>act('exam',2,'lab')).toThrow()
  expect(()=>act('exam',0,0)).toThrow()
  act('exam',0,'lab')
  expect(()=>act('exam',0,1)).toThrow()
  const prev=state().revision
  act('exam',0,0)
  expect(()=>smithAct(prev,'exam','0','0')).toThrow()
  expect(()=>act('exam',0,0)).toThrow()
  expect(spent()).toBe(20)
  expect(()=>act('train','coin',12000)).toThrow()
  expect(()=>act('train','points',4000)).toThrow()
  useItems.setState({currency:{...money(),技能点:1,乐园币:3999}})
  expect(()=>act('train','coin',4000)).toThrow()
  const rev=state().revision
  act('train','points',4000)
  expect(money().技能点).toBe(0)
  expect(()=>smithAct(rev,'train','points','4000')).toThrow()
  useCombat.setState(s=>({battle:{...s.battle,active:true}}))
  expect(()=>act('exam',1,'lab')).toThrow()
  expect(spent()).toBe(40)
  expect(money().乐园币).toBe(3999)
})
it('旧副职、原树图纸专精与累计进度可补选，登记、再次读档均不洗点',()=>{
  const chars=useCharacters.getState()
  chars.addSubProfession('B1',{name:'锻造',tier:'大师',progress:40})
  chars.addRecipe('B1',SMITH_JOB,{name:'家传旧图',id:'before',progress:100,specialty:'economy'})
  const before=spent(),pool=allTreePool('B1'),recipe=structuredClone(smithJob()!.recipes[0])
  expect(before).toBe(310)
  expect(smithActive()).toBe(false)
  enrollSmith()
  expect(spent()).toBe(before)
  expect(allTreePool('B1')).toEqual(pool)
  expect(smithJob()!.recipes[0]).toEqual(recipe)
  roundTrip()
  expect(spent()).toBe(before)
  exam(0)
  expect(spent()).toBe(330)
  roundTrip()
  expect(smithJob()!.recipes[0]).toEqual(recipe)
  expect(()=>exam(0)).toThrow()
  expect(spent()).toBe(330)
})
it('原星图已投入 5 点的旧玩家可直接验收原图，不再扣潜能，不重置单图熟练',()=>{
  usePlayer.setState(s=>({profile:{...s.profile,level:45}}))
  const tree=useSubProfTree.getState()
  tree.setActiveTree('B1',SMITH_TREE)
  tree.grantBonusPP('B1',10)
  for(const id of ['core','r1','r2'])expect(tree.rankUpNode('B1',id)).toBe(true)
  const original=structuredClone(smithRecipe('r2'))
  expect(original?.progress).toBe(30)
  const before=allTreePool('B1')
  expect(spent()).toBe(5)
  enrollSmith()
  learn('r2')
  expect(smithRecipe('r2')).toEqual(original)
  expect(allTreePool('B1')).toEqual(before)
  expect(smithJob()?.recipes).toHaveLength(1)
  expect(()=>learn('r2')).toThrow()
  expect(()=>learn('r4')).toThrow()
  roundTrip()
  expect(spent()).toBe(5)
  expect(state().studied).toEqual(['r2'])
})
it('未达师承门槛不能抢先领取，送审、退改、复验三步完整通过九位师承课程',()=>{
  enrollSmith()
  expect(()=>act('mentor',0)).toThrow()
  exam(0)
  mentor(0)
  expect(()=>act('mentor',1)).toThrow()
  for(let n=1;n<10;n++){
    const target=[0,0,50,50,130,130,130,250,250,250][n]
    while(spent()<target)act('train','coin',fee())
    exam(n)
  }
  while(spent()<400)act('train','coin',fee())
  expect(()=>act('mentor',1)).toThrow()
  expect(()=>act('mentor',2)).toThrow()
  expect(()=>act('mentor',4)).toThrow()
  expect(()=>act('mentor',6)).toThrow()
  visit('bridge');visit('ask');visit('choose',0);visit('deliver');visit('visit')
  learn('forge-03')
  for(const i of [1,2,3,4,5])mentor(i)
  for(let n=0;n<3;n++)act('master',2)
  shift()
  act('master',2)
  for(const i of [6,7,8])mentor(i)
  roundTrip()
  expect(Object.values(state().mentors).filter(x=>x===3)).toHaveLength(9)
  expect(state().masters).toEqual(['交还'])
})
it.each([0,1,2,3])('守桥人分支 %i 的预付托管与净收入只结清一次，回访和验印不能重放',n=>{
  career()
  if(n===2)learn('forge-01')
  visit('bridge')
  expect(()=>visit('choose',n)).toThrow()
  visit('ask')
  visit('choose',n)
  expect(state().order).toMatchObject({stage:3,choice:BRIDGE[n][0],advance:n===3?0:800})
  expect(money().乐园币).toBe(0)
  act('pause')
  expect(()=>visit('deliver')).toThrow()
  expect(smithStory('锻造')).toBe('')
  act('pause')
  roundTrip()
  const rev=state().revision
  visit('deliver')
  expect(()=>smithAct(rev,'commission','deliver')).toThrow()
  expect(()=>visit('deliver')).toThrow()
  const expected=[910,660,750,0][n]
  expect(money().乐园币).toBe(expected)
  expect(visit('visit')).toContain(BRIDGE[n][1])
  expect(()=>visit('bridge')).toThrow()
  expect(state().flags).toContain(BRIDGE[n][0])
  const answer=visit('stamp','追偿')
  if(n===2)expect(answer).toContain('铜片转装')
  expect(()=>visit('stamp','追偿')).toThrow()
  expect(()=>visit('stamp','纠正')).toThrow()
  expect(money().乐园币).toBe(expected+300)
  expect(stock()).toHaveLength(0)
})
it('代工只给净服务费，不能冒领玩家改型与保名考核',()=>{
  enrollSmith()
  visit('bridge');visit('ask');visit('choose',1);visit('deliver')
  expect(money().乐园币).toBe(438250)
  expect(state().flags).not.toContain('reforge')
  expect(state().flags).not.toContain('保名')
  expect(stock()).toHaveLength(0)
})
it('三件代表作互斥在制，每份四步与三时段，跨日历旧档每五轮补足两时段且不叠加',()=>{
  career()
  for(let n=0;n<3;n++){
    act('master',n)
    expect(()=>act('master',(n+1)%3)).toThrow()
    for(let i=0;i<3;i++){
      if(!smithDraft().slots){
        const before=state().revision
        expect(()=>act('master',n)).toThrow('研究')
        roundTrip()
        shift(4)
        expect(smithDraft().slots).toBe(0)
        expect(()=>act('master',n)).toThrow()
        expect(state().revision).toBe(before)
        shift(1)
        expect(smithDraft().slots).toBe(2)
      }
      act('master',n)
    }
    expect(state().project).toBeUndefined()
    expect(state().masters).toContain(MASTERPIECES[n][0])
    expect(()=>act('master',n)).toThrow()
  }
  expect(stock().map(x=>x.name)).toEqual(['断潮芯','生息甲胚','旧主印鉴'])
  expect(stock().every(x=>x.quantity===1)).toBe(true)
  expect(state().credit).toBe(9)
  shift(25)
  expect(smithDraft().slots).toBe(2)
  roundTrip()
  expect(smithDraft().slots).toBe(2)
})
it('有日历时同日多轮不重置，切换世界不赠时段，次日才补足',()=>{
  useMisc.setState({worldTime:'第七天 08:00'})
  career()
  act('master',0);act('master',0);act('master',0)
  shift(12)
  expect(smithDraft().slots).toBe(0)
  expect(()=>act('master',0)).toThrow()
  useMisc.setState({worldTime:'第九天',worldName:'新世界'})
  act('pause');act('pause')
  expect(smithDraft().slots).toBe(0)
  useMisc.setState({worldTime:'第十天'})
  expect(smithDraft().slots).toBe(2)
  act('master',0)
  expect(state().slots).toBe(1)
  roundTrip()
  expect(state().slots).toBe(1)
  useMisc.setState({worldTime:'第九天'})
  expect(smithDraft().slots).toBe(1)
})
it('采购数量和单价重新核对，旧提交和过时价都不重复入库',()=>{
  enrollSmith()
  const {name,price}=smithStock(state(),0)[0]
  expect(()=>act('buy',name,2,String(price))).toThrow()
  expect(()=>act('buy',name,3,'1')).toThrow()
  const rev=state().revision
  act('buy',name,3,String(price))
  expect(()=>smithAct(rev,'buy',name,'3',String(price))).toThrow()
  expect(money().乐园币).toBe(438000-3*price)
  expect(stock().map(x=>[x.name,x.quantity])).toEqual([[name,3]])
})
