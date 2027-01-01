import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useCraft } from '../store/craftStore'
import { useItems, type InventoryItem } from '../store/itemStore'
import { usePlayer } from '../store/playerStore'
import { useSettings, readRecipeAiSettings } from '../store/settingsStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import * as api from './apiChat'
import { recipeParts } from './craftLearned'
import { createWorkshop } from './craftSession'
import { enrollSmith, smithActive, smithDraft, smithJob, smithRecipe, smithState, saveSmith } from './smith'
import { generateSmithDesigns, startManualBlueprint, type SmithDesignRequest } from './smithAi'
import { smithDraftIssue } from './smithAiRules'
import type { SmithDraft } from './smithCatalog'

const reset = [useCharacters,useCombat,useItems,useSettings,useSubProfTree,usePlayer,useCraft].map(store => {
  const before = store.getState()
  return () => store.setState(before as never, true)
})
const cfg = useSettings.getState
const bag = useItems.getState
const base:SmithDesignRequest = {source:'custom',category:'武器',intent:'守桥时留一处铜扣'}
const run = (patch: Partial<SmithDesignRequest> = {}, signal = new AbortController().signal) =>
  generateSmithDesigns('B1',{...base,...patch},signal)
const metal:InventoryItem = { id:'metal', name:'精铁锭', category:'材料', quantity:4,
  gradeDesc:'白色', effect:'隐私字段', tags:[], addedAt:1, equipped:false }
const wood = {...metal,id:'wood',name:'硬木'}
const row = {name:'守潮',pattern:'forge-01',desc:'握柄嵌有铜扣。守势下格挡更稳。',materials:[{name:'精铁锭',qty:2},{name:'硬木',qty:1}]}
const reply = (...recipes:unknown[]) => ({api:cfg().textApi,content:JSON.stringify({recipes})})
const mock = () => vi.mocked(api.apiChatFallback)
function learn() {
  enrollSmith()
  const s = smithDraft()
  s.studied = ['forge-01','forge-02','forge-03']
  saveSmith(s,'完成低阶试样')
}
beforeEach(() => {
  useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
  useSubProfTree.setState({progress:{}})
  usePlayer.getState().setProfile({name:'试验匠人'})
  useItems.setState({items:[metal,wood],currency:{...bag().currency,乐园币:10000},panelEvents:[]})
  useSettings.setState({recipeAi:readRecipeAiSettings(),textUseSharedApi:false,apiRoutes:{},
    textApi:{...cfg().textApi,baseUrl:'https://example.invalid',apiKey:'local-test'}})
  vi.spyOn(api,'apiChatFallback').mockResolvedValue(reply(row))
})
afterEach(() => { vi.restoreAllMocks(); reset.forEach(f => f()) })

it('自创蓝图确认后关闭 AI 仍可按图打造，工坊只沿用本人选择的正式工艺', async () => {
  learn()
  cfg().setRecipeAi({enabled:true})
  const batch = await run()
  batch.accept([{index:0,draft:batch.drafts[0]}])
  const blueprint = smithState()!.blueprints[0]
  const recipe = smithRecipe(blueprint.id)!
  expect(recipe).toBeDefined()
  cfg().setRecipeAi({enabled:false})
  useCraft.getState().clearCraft()
  expect(useCraft.getState().prepareLearned('锻造',recipe.id)).toBeUndefined()
  vi.spyOn(Math,'random').mockReturnValue(.45)
  const workshop = createWorkshop()
  expect(await workshop.runCraftPhase()).toEqual({ok:true})
  expect(workshop.confirmCraft()).toEqual({ok:true})
  expect(mock()).toHaveBeenCalledTimes(1)
  const item = bag().items.find(it => it.name === row.name)
  expect(item?.smith).toMatchObject({effect:'巡桥短剑',maker:'试验匠人',blueprintId:blueprint.id})
  expect(item?.category).toBe('武器')
  expect(bag().items.find(it => it.id===metal.id)?.quantity).toBe(2)
  expect(bag().items.find(it => it.id===wood.id)?.quantity).toBe(3)
  expect(smithState()!.made[blueprint.id]).toBe(1)
  expect(smithRecipe(blueprint.id)?.progress).toBe(5)
})

it('生成和手绘均不能替代玩家主动登记，旧职业仍需登记', async () => {
  useCharacters.getState().addSubProfession('B1',{name:'锻造',tier:'新手'})
  cfg().setRecipeAi({enabled:true})
  await expect(run()).rejects.toThrow('登记')
  expect(() => startManualBlueprint('B1','巡桥短剑')).toThrow('登记')
  expect(smithActive()).toBe(false)
  learn()
  await expect(run({intent:''})).rejects.toThrow('构想')
  await expect(run({effect:'屠龙巨刃'})).rejects.toThrow('工艺')
  await expect(run({category:'防具',effect:'巡桥短剑'})).rejects.toThrow('工艺')
  cfg().setRecipeAi({enabled:false})
  await expect(run()).rejects.toThrow('开启')
  expect(mock()).not.toHaveBeenCalled()
})

it('关闭 AI 也能手绘，独立署名，不额外加技能点、发装备或覆盖原图', () => {
  learn()
  const batch = startManualBlueprint('B1','巡桥短剑')
  const draft: SmithDraft = {...batch.drafts[0], name:'青桑', description:'短柄便于坐姿防御'}
  expect(() => batch.accept([{index:0,draft:{...draft,name:'精·铁长剑'}}])).toThrow('重名')
  expect(() => batch.accept([{index:0,draft:{...draft,effect:'静海断锋'}}])).toThrow('变更')
  expect(batch.accept([{index:0,draft}])).toEqual(['青桑'])
  const saved = smithState()!.blueprints[0]
  expect(saved).toMatchObject({name:'青桑',maker:'试验匠人',source:'manual',effect:'巡桥短剑'})
  expect(recipeParts(smithRecipe(saved.id)!)).toEqual(draft.materials)
  expect(() => batch.accept([{index:0,draft}])).toThrow('已收录')
  expect(mock()).not.toHaveBeenCalled()
  expect(bag().items).toEqual([metal,wood])
  expect(bag().currency.乐园币).toBe(10000)
})

it('AI 自创蓝图保留构想，只发送必要字段；模型无权发放效果、图纸编号、品阶或签名', async () => {
  learn()
  cfg().setRecipeAi({enabled:true,count:4,instruction:'避免塑料'})
  mock().mockResolvedValue(reply({...row,name:'蓝图：青潮图纸',id:'bad',tier:4,maker:'里德',effect:'屠龙巨刃',extra:100},
    {...row,pattern:'forge-13'},{...row,name:'青·潮'}, {...row,name:'龙庭',materials:[{name:'黑钢',qty:0}]}))
  const batch = await run()
  expect(batch.drafts).toHaveLength(1)
  expect(batch.skipped).toHaveLength(3)
  const [,messages,opts] = mock().mock.calls[0]
  expect(opts).toMatchObject({promptTask:'recipeDraft',preExpanded:true})
  const user=JSON.parse(messages[1].content)
  expect(user).toMatchObject({intent:base.intent,category:'武器',instruction:'避免塑料',tier:'新手',count:4})
  expect(user.stock).toBeUndefined()
  expect(messages[1].content).not.toMatch(/试验匠人|隐私字段|精铁锭|屠龙巨刃/)
  expect(smithState()?.blueprints).toHaveLength(0)
  expect(batch.drafts[0]).toMatchObject({name:'青潮',effect:'巡桥短剑',source:'custom',description:row.desc})
  const draft = {...batch.drafts[0],source:'manual' as const, intent:'伪造',name:'青潮改'}
  batch.accept([{index:0,draft}])
  expect(smithState()?.blueprints[0]).toMatchObject({name:'青潮改',intent:base.intent,source:'custom',maker:'试验匠人',version:1})
  expect(smithJob()!.recipes).toHaveLength(1)
})

it('原图改稿只传选中稿并保名，采纳前不登记；可一次收录多份方案', async () => {
  learn()
  cfg().setRecipeAi({enabled:true,count:2})
  mock().mockResolvedValue(reply(row,{...row,name:'青峰'}))
  const first = await run({source:'ai',intent:''})
  mock().mockResolvedValue(reply({...row,name:'强制改名',desc:'加入短握柄'}))
  const second = await run({source:'ai',intent:'',previous:first.drafts[1],revision:'换短柄'})
  const payload = JSON.parse(mock().mock.calls[1][1][1].content)
  expect(payload).toMatchObject({count:1,previous:{name:'青峰',pattern:row.pattern},revision:'换短柄'})
  expect(JSON.stringify(payload)).not.toContain('守潮')
  expect(second.drafts[0]).toMatchObject({name:'青峰',description:'加入短握柄'})
  expect(smithState()!.blueprints).toHaveLength(0)
  expect(first.accept([{index:0,draft:first.drafts[0]},{index:1,draft:second.drafts[0]}])).toEqual(['守潮','青峰'])
  expect(smithState()!.blueprints.map(b => b.source)).toEqual(['ai','ai'])
  expect(() => second.accept([{index:0,draft:second.drafts[0]}])).toThrow('变更')
})

it('玩家指定成品名和主材，命名稿只绘一份，拒绝替换材料与未知主材', async () => {
  learn()
  cfg().setRecipeAi({enabled:true,inventory:true,count:4})
  await expect(run({title:'铁甲胸铠'})).rejects.toThrow('重名')
  await expect(run({core:'星屑锭'})).rejects.toThrow('授权')
  expect(mock()).not.toHaveBeenCalled()
  const title='冬汛', core='精铁锭'
  const batch = await run({title,core})
  expect(JSON.parse(mock().mock.calls[0][1][1].content)).toMatchObject({title,core,count:1})
  expect(batch.drafts[0]).toMatchObject({name:title,source:'custom'})
  await expect(run({title,core:'硬木'})).rejects.toThrow('指定主材')
  expect(smithState()?.blueprints).toHaveLength(0)
})

it('授权只发送最多24种材料名和同属性合计数量，提交再查库存与修改后的配比', async () => {
  learn()
  cfg().setRecipeAi({enabled:true,inventory:true})
  useItems.setState({items:[metal,{...wood,locked:true}]})
  await expect(run()).rejects.toThrow('背包')
  expect(mock()).not.toHaveBeenCalled()
  const items=[{...metal,quantity:1},{...metal,id:'second',quantity:1},wood,
    {...wood,id:'locked',name:'寄存材料',locked:true},
    ...Array.from({length:28}, (_,i) => ({...metal,id:'m'+i,name:'金属'+i}))]
  useItems.setState({items})
  const batch = await run()
  const stock = JSON.parse(mock().mock.calls[0][1][1].content).stock
  expect(stock).toHaveLength(24)
  expect(stock[0]).toEqual({name:'精铁锭',qty:2})
  expect(JSON.stringify(stock)).not.toMatch(/寄存材料|隐私字段|金属27/)
  const draft = batch.drafts[0]
  expect(() => batch.accept([{index:0,draft:{...draft,materials:[row.materials[0],{name:'星金',qty:1}]}}])).toThrow('授权清单')
  useItems.setState({items:[metal]})
  expect(() => batch.accept([{index:0,draft}])).toThrow('还缺')
  expect(smithState()!.blueprints).toHaveLength(0)
})

it('切档、撤回背包授权、战斗与取消生成都会阻止迟到的结果',async () => {
  learn()
  cfg().setRecipeAi({enabled:true,inventory:true})
  const ctrl = new AbortController()
  const cancelled = run({},ctrl.signal)
  ctrl.abort()
  await expect(cancelled).rejects.toThrow('取消')
  const stale = run()
  useCharacters.setState(s => ({characters:structuredClone(s.characters)}))
  await expect(stale).rejects.toThrow('变更')
  const batch = await run()
  cfg().setRecipeAi({inventory:false})
  expect(() => batch.accept([{index:0,draft:batch.drafts[0]}])).toThrow('授权')
  const fighting = run()
  useCombat.setState(s => ({battle:{...s.battle,active:true}}))
  await expect(fighting).rejects.toThrow('战斗')
  expect(smithState()!.blueprints).toHaveLength(0)
})

it('撤回背包授权会立即中止在途请求，重新授权也不能收录旧回复', async () => {
  learn()
  cfg().setRecipeAi({enabled:true,inventory:true})
  const pending = run()
  const signal = mock().mock.calls[0][2]?.signal
  expect(signal?.aborted).toBe(false)
  cfg().setRecipeAi({inventory:false})
  expect(signal?.aborted).toBe(true)
  cfg().setRecipeAi({inventory:true})
  await expect(pending).rejects.toThrow('授权')
  expect(smithState()?.blueprints).toHaveLength(0)
})

it.each([0,1.2,'2',-1,100])('材料数量 %s 不可写入蓝图', qty => {
  expect(smithDraftIssue({...base,effect:'巡桥短剑',name:'夜雨',description:'护手防滑',
    materials:[row.materials[0],{name:'硬木',qty:qty as number}]})).toContain('整数')
})
