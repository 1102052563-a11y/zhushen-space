import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useComposer } from '../store/composerStore'
import { useCraft } from '../store/craftStore'
import { useGame } from '../store/gameStore'
import { useItems, type InventoryItem } from '../store/itemStore'
import { useMisc } from '../store/miscStore'
import { usePlayer } from '../store/playerStore'
import { useSettings, readRecipeAiSettings } from '../store/settingsStore'
import { useSkillTree } from '../store/skillTreeStore'
import { subProfMastery, subProfTreeProgress, useSubProfTree } from '../store/subProfTreeStore'
import { drainSceneNotices, drainFacilityGranted, peekSceneNotices } from './allocNotice'
import * as api from './apiChat'
import * as reports from './combatHelpers'
import { assembleBattle, buildCombatant, settleAction } from './combatEngine'
import { finishCombat, type CombatSettlement } from './combatSettlement'
import { recipeParts } from './craftLearned'
import { createWorkshop } from './craftSession'
import { currentGrowthContext } from './growthContext'
import {
  enrollSmith, recordSmithBattle, smithActive, smithAvailablePlans, smithJob,
  smithRecipe, smithState, smithStory, SMITH_JOB, SMITH_TREE,
} from './smith'
import { generateSmithDesigns } from './smithAi'
import { smithBattleFacts } from './smithCombat'
import { smithPlanFor } from './smithCraft'
import { smithAct } from './smithStudy'

const tree=useSubProfTree.getState, bag=useItems.getState, craft=useCraft.getState
function resetStore<T>(store:{getState:()=>T;setState:(value:T,replace:true)=>void}){
  const initial=store.getState()
  return ()=>store.setState(initial,true)
}
const reset=[
  resetStore(useCharacters),resetStore(useCombat),resetStore(useComposer),resetStore(useCraft),
  resetStore(useGame),resetStore(useItems),resetStore(useMisc),resetStore(usePlayer),
  resetStore(useSettings),resetStore(useSkillTree),resetStore(useSubProfTree),
]
beforeEach(()=>{
  useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
  useSubProfTree.setState({progress:{}})
  usePlayer.getState().setProfile({name:'验收匠人',level:20,tier:'二阶'})
  useItems.setState({items:[],currency:{...bag().currency,乐园币:100000},panelEvents:[]})
  useSettings.setState({recipeAi:readRecipeAiSettings()})
  useGame.getState().refillPlayer(1000,1000)
  craft().clearCraft()
  vi.spyOn(Math,'random').mockReturnValue(.45)
  vi.spyOn(api,'apiChatFallback').mockRejectedValue(Error('标准件不应请求模型'))
  vi.spyOn(reports,'runBattleSummaryPhase').mockResolvedValue('')
})
afterEach(()=>{
  vi.restoreAllMocks()
  reset.forEach(f=>f())
  drainSceneNotices()
  drainFacilityGranted()
})

function legacy(){
  tree().setActiveTree('B1',SMITH_TREE)
  for(const id of ['core','r1','r2']){
    if(!subProfTreeProgress('B1',SMITH_TREE)?.ranks[id])expect(tree().rankUpNode('B1',id),id).toBe(true)
  }
  expect(smithRecipe('r2')).toBeDefined()
  expect(subProfMastery(SMITH_JOB).spent).toBe(5)
}
function learn(id:string){
  const act=(mode:string)=>smithAct(smithState()!.revision,'plan',id,mode)
  act('start')
  expect(smithState()?.research?.id).toBe(id)
  act('test')
  act('accept')
  expect(smithAvailablePlans().map(p=>p.id)).toContain(id)
  expect(smithState()?.research).toBeUndefined()
}
function stage(id:string){
  const recipe=smithRecipe(id)!
  const parts=recipeParts(recipe)
  expect(parts.length).toBeGreaterThan(0)
  const materials:InventoryItem[]=parts.map(({name,qty},index)=>({
    id:'raw-'+index,name,quantity:qty+2,category:'材料',gradeDesc:'白色',effect:'',tags:[],equipped:false,addedAt:1,
  }))
  useItems.setState({items:materials})
  expect(craft().prepareLearned(SMITH_JOB,recipe.id)).toBeUndefined()
  expect(craft().session.modeId).toBe('forge')
  return recipe
}
async function forge(id:string){
  const r=stage(id)
  const ws=createWorkshop()
  const coins=bag().currency.乐园币
  const stock=structuredClone(bag().items)
  expect(smithPlanFor(craft().session)?.plan.id).toBe(id)
  expect(await ws.runCraftPhase()).toEqual({ok:true})
  expect(bag().items).toEqual(stock)
  const cost=craft().session.cost
  expect(cost).toBeGreaterThan(0)
  expect(bag().currency.乐园币).toBe(coins-cost)
  expect(ws.confirmCraft()).toEqual({ok:true})
  expect(ws.confirmCraft().ok).toBe(false)
  expect(bag().currency.乐园币).toBe(coins-cost)
  for(const part of stock)expect(bag().items.find(i=>i.id===part.id)?.quantity).toBe(2)
  const made=bag().items.filter(i=>i.smith)
  expect(made).toHaveLength(1)
  expect(made[0].smith).toMatchObject({maker:'验收匠人',blueprintId:id,revision:1})
  expect(made[0].durability).toMatch(/^\d+\/\d+$/)
  expect(smithState()?.made[id]).toBe(1)
  expect(smithRecipe(id)?.progress).toBe((r.progress??0)+5)
  return made[0]
}

it('指定研究替代料保留品级与效果，按图锻造只跨同属性的多堆扣除',async()=>{
  enrollSmith()
  learn('forge-02')
  const old=smithRecipe('forge-02')!
  useCharacters.getState().bumpRecipe('B1',SMITH_JOB,old.id,40)
  useSubProfTree.setState(st=>({progress:{B1:{...st.progress.B1,bonusMastery:{锻造:50}}}}))
  const steel:InventoryItem={id:'steel',name:'回收坯',category:'材料',gradeDesc:'白色',effect:'防锈',quantity:1,equipped:false,tags:[],addedAt:1}
  const stock=[{...steel,id:'high',gradeDesc:'蓝色',quantity:4},{...steel,id:'magic',effect:'魔抗',quantity:4},
    steel,{...steel,id:'extra'},{...steel,id:'leather',name:'皮革'}]
  useItems.setState({items:stock})
  smithAct(smithState()!.revision,'research','forge-02','replace',steel.id)
  smithAct(smithState()!.revision,'research','forge-02','switch')
  const recipe=smithRecipe('forge-02')!
  expect(recipeParts(recipe)[0]).toMatchObject({name:'回收坯',qty:2,gradeDesc:'白色',effect:'防锈',category:'材料'})
  expect(craft().prepareLearned(SMITH_JOB,recipe.id)).toBeUndefined()
  const ws=createWorkshop()
  expect(await ws.runCraftPhase()).toEqual({ok:true})
  expect(ws.confirmCraft()).toEqual({ok:true})
  expect(bag().items).toMatchObject([stock[0],stock[1],{name:'折沿护肩',quantity:1,smith:{revision:2}}])
  const changes=bag().panelEvents.filter(e=>e.source==='合成入库').at(-1)!.items
  expect(changes.map(c=>[c.id,c.delta])).toEqual([['steel',-1],['extra',-1],['leather',-1],[bag().items[2].id,1]])
})
it('按图复现登记新匠印，不能把同蓝图的旧物当成这一炉成品',async()=>{
  enrollSmith()
  learn('forge-03')
  const old=await forge('forge-03')
  stage('forge-03')
  useItems.setState({items:[{...old,name:'前作·阿蓝'},...bag().items]})
  const ws=createWorkshop()
  expect(await ws.runCraftPhase()).toEqual({ok:true})
  expect(ws.confirmCraft()).toEqual({ok:true})
  expect(bag().items.filter(i=>i.smith).map(i=>i.name)).toEqual(['前作·阿蓝','活节带扣'])
  expect(smithState()?.notes[0]).toContain('「活节带扣」')
  expect(smithState()?.made['forge-03']).toBe(2)
})
it('未登记的既有锻造星图仍能备料，不接管旧工艺、不注入剧情、不写战斗履历',()=>{
  legacy()
  const before=structuredClone(smithRecipe('r2'))
  stage('r2')
  expect(smithPlanFor(craft().session)).toBeUndefined()
  expect(smithStory('去锻造工坊交付精铁长剑')).toBe('')
  expect(()=>smithAct(0,'plan','r2','start')).toThrow('登记')
  recordSmithBattle('B1','unused',[{effect:'精铁长剑',itemId:'0',detail:'未登记'}])
  expect(smithActive()).toBe(false)
  expect(smithState()).toBeUndefined()
  expect(smithRecipe('r2')).toEqual(before)
})

it('未登记的原工坊依旧按原生成接口确认入库，模型伪造的匠印不生效',async()=>{
  legacy()
  stage('r2')
  useCraft.setState(s=>({craftUseSharedApi:false,craftApi:{...s.craftApi,
    baseUrl:'https://example.invalid',apiKey:'test',modelId:'local'}}))
  const reply=[{slot:1,name:'精铁长剑',category:'武器',combatStat:'攻击力 +2',effect:'旧式工艺',
    smith:{effect:'屠龙巨刃',blueprintId:'r6',revision:1}}]
  vi.mocked(api.apiChatFallback).mockResolvedValue({api:craft().craftApi,content:JSON.stringify(reply)})
  const ws=createWorkshop()
  expect(await ws.runCraftPhase()).toEqual({ok:true})
  expect(ws.confirmCraft()).toEqual({ok:true})
  expect(api.apiChatFallback).toHaveBeenCalledTimes(1)
  expect(bag().items.find(i=>i.category==='武器')).toMatchObject({name:'精铁长剑'})
  expect(bag().items.some(i=>i.smith)).toBe(false)
  expect(smithState()).toBeUndefined()
})

it.each([['专家',50,190],['宗师',0,400]] as const)('仅有旧档职业等级 %s 时登记保留折算熟练', (tier,progress,total)=>{
  useCharacters.getState().addSubProfession('B1',{name:'锻造',tier,progress})
  expect(subProfMastery(SMITH_JOB).spent).toBe(total)
  enrollSmith()
  expect(subProfMastery(SMITH_JOB).spent).toBe(total)
  expect(smithJob()?.tier).toBe(tier)
  expect(useCharacters.getState().characters.B1.subProfessions).toHaveLength(1)
})

it('新号免费登记、零潜能研究器具、标准制作入库后有独立匠印和剧情',async()=>{
  expect(smithJob()).toBeUndefined()
  expect(smithActive()).toBe(false)
  enrollSmith()
  expect(smithActive()).toBe(true)
  expect(smithActive('C1')).toBe(false)
  expect(subProfMastery(SMITH_JOB).spent).toBe(0)
  expect(subProfTreeProgress('B1',SMITH_TREE)?.ranks.core).toBe(1)
  expect(()=>enrollSmith()).toThrow('已经登记')
  expect(()=>smithAct(smithState()!.revision,'plan','r2','start')).toThrow('原星图')
  learn('forge-03')
  const result=await forge('forge-03')
  expect(result).toMatchObject({name:'活节带扣',category:'饰品',smith:{effect:'活节带扣'}})
  expect(smithStory('验收活节带扣')).toContain('验收匠人造')
  smithAct(smithState()!.revision,'research','forge-03','verify')
  expect(smithState()?.verified).toEqual(['forge-03'])
  expect(smithState()?.slots).toBe(1)
  expect(smithState()?.receipts).toHaveLength(0)
  expect(()=>smithAct(smithState()!.revision,'research','forge-03','verify')).toThrow()
  expect(smithState()?.slots).toBe(1)
  expect(smithStory('去海边散步')).toBe('')
  expect(api.apiChatFallback).not.toHaveBeenCalled()
})

it('旧号保留星图进度，确认打造、装备、试刃、正式结算与剧情回执完整连通',async()=>{
  legacy()
  const old=structuredClone(smithRecipe('r2'))
  enrollSmith()
  expect(smithRecipe('r2')).toEqual(old)
  expect(subProfMastery(SMITH_JOB).spent).toBe(5)
  learn('r2')
  const sword=await forge('r2')
  expect(sword).toMatchObject({name:'精铁长剑',category:'武器',smith:{effect:'精铁长剑'}})
  expect(sword.combatStat).toContain('攻击力')
  expect(buildCombatant('B1','player').smithKit).toBeUndefined()
  bag().equipItem(sword.id,'weapon:main')
  const player=buildCombatant('B1','player')
  expect(player.smithKit?.[0]?.itemId).toBe(sword.id)
  const foe=buildCombatant('T1','enemy',{isTransient:true,name:'守门石像',tier:'一阶',maxHp:800})
  const b=assembleBattle({B1:player,T1:foe},{reason:'守桥',location:'桥头',endConditions:[]})
  b.participants.T1.curShield=10000
  const {state,logLines}=settleAction({state:b,actorId:'B1',kind:'attack',targetIds:['T1']})
  expect(logLines.join('')).toContain('试刃额外削盾')
  const facts=smithBattleFacts(state,bag().items)
  expect(facts).toHaveLength(1)
  expect(smithState()?.verified).toEqual([])
  const ctx:CombatSettlement={raidRef:{current:null},currentEncounterRef:{current:null},combatSettledRef:{current:null},
    applyRaidReward:vi.fn(),postBattleReportToChannel:vi.fn(),currentTurn:()=>1,fail:vi.fn()}
  useCombat.getState().setBattle({...state,training:true})
  finishCombat(null,ctx)
  expect(smithState()?.verified).toEqual([])
  useCombat.getState().setBattle({...state,retreat:true})
  finishCombat(null,ctx)
  expect(smithState()?.verified).toContain('r2')
  expect(smithState()?.receipts).toEqual([state.battleId])
  expect(useComposer.getState().value).toContain('锻造工艺实录')
  const saved=smithState()
  recordSmithBattle('B1',state.battleId,facts)
  expect(smithState()).toEqual(saved)
  expect(currentGrowthContext('把精铁长剑拿回锻造工坊复验',bag().items)).toContain('试刃额外削盾')
  expect(peekSceneNotices().join('')).toContain('锻造实战回执')
  expect(api.apiChatFallback).not.toHaveBeenCalled()
})

it('玩家构想由模型试拟，确认后关掉 AI 仍能在工坊离线造出命名武器',async()=>{
  enrollSmith()
  learn('forge-01')
  useSettings.setState(s=>({recipeAi:{...s.recipeAi,enabled:true},textUseSharedApi:false,apiRoutes:{},
    textApi:{...s.textApi,baseUrl:'https://example.invalid',apiKey:'test'}}))
  const row={name:'望潮',pattern:'forge-01',desc:'护手保留铜扣。',materials:[{name:'精铁锭',qty:2},{name:'硬木',qty:1}]}
  vi.mocked(api.apiChatFallback).mockResolvedValue({api:useSettings.getState().textApi,content:JSON.stringify({recipes:[row]})})
  const batch=await generateSmithDesigns('B1',{source:'custom',category:'武器',intent:'护手保留铜扣'},new AbortController().signal)
  expect(smithJob()?.recipes.some(r=>r.name===row.name)).toBe(false)
  expect(batch.accept([{index:0,draft:batch.drafts[0]}])).toEqual([row.name])
  const plan=smithState()!.blueprints.find(p=>p.name===row.name)!
  expect(plan.intent).toBe('护手保留铜扣')
  useSettings.getState().setRecipeAi({enabled:false})
  const result=await forge(plan.id)
  expect(result).toMatchObject({name:row.name,category:'武器',smith:{effect:'巡桥短剑'}})
  expect(api.apiChatFallback).toHaveBeenCalledTimes(1)
})
