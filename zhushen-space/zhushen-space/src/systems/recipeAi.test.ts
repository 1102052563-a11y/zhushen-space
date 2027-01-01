import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useItems, type InventoryItem } from '../store/itemStore'
import { useSettings, readRecipeAiSettings } from '../store/settingsStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { useCombat } from '../store/combatStore'
import { useCraft } from '../store/craftStore'
import { alchemyState, BASE, PHARM, register } from './alchemy'
import { commitStudy } from './alchemyStudy'
import { recipeParts } from './craftLearned'
import { createWorkshop } from './craftSession'
import { buildGlobalConfig, importGlobalConfig } from './configExport'
import { generateRecipes, recipeDirections } from './recipeAi'
import * as api from './apiChat'

const reset = [useCharacters, useSubProfTree, useItems, useSettings, useCombat, useCraft].map(store => {
  const before = store.getState()
  return () => store.setState(before as never, true)
})
const cfg = useSettings.getState
const bag = useItems.getState
const char = useCharacters.getState
const request = { profession: PHARM, kind: '恢复药剂', tier: '新手', wish: '供探索用' }
const run = (signal = new AbortController().signal) => generateRecipes(request, signal)
const material: InventoryItem = {
  name:'霜灯花', id:'herb', category:'材料', quantity:4, equipped:false, tags:[], addedAt:1, effect:'保密字段', gradeDesc:'白色',
}
const row = {name:'雪霁', materials:[{name:material.name, qty:2}], effect:'在寒夜短暂缓解疲劳', desc:'旅途补给'}
const reply = (...recipes: unknown[]) => ({api:cfg().textApi, content:JSON.stringify({recipes})})
const mock = () => vi.mocked(api.apiChatFallback)
const start = () => {
  cfg().setRecipeAi({enabled:true})
  commitStudy('mentor', 0)
}
beforeEach(() => {
  useCharacters.setState({characters:{}})
  useSubProfTree.setState({progress:{}})
  useItems.setState({items:[material], currency:{...bag().currency, 乐园币:50000}, panelEvents:[]})
  useSettings.setState({recipeAi:readRecipeAiSettings(), textUseSharedApi:false, apiRoutes:{},
    textApi:{...cfg().textApi, baseUrl:'https://example.invalid', apiKey:'local-test'}})
  useCraft.getState().clearCraft()
  vi.spyOn(api,'apiChatFallback').mockResolvedValue(reply(row))
})
afterEach(() => { vi.restoreAllMocks(); reset.forEach(f => f()) })

it('旧设置无此项时关闭，约束生成数量和背包许可', () => {
  expect(readRecipeAiSettings()).toEqual({enabled:false,count:2,inventory:false,instruction:''})
  expect(readRecipeAiSettings({enabled:'true',inventory:1,count:100})).toMatchObject({enabled:false,inventory:false,count:4})
  cfg().setRecipeAi({count:-1,instruction:'花'.repeat(500)})
  expect(cfg().recipeAi).toMatchObject({count:1,instruction:'花'.repeat(400)})
})

it('全局配置只迁移数量与常用要求，不从导入包开启生成或背包访问', () => {
  cfg().setRecipeAi({enabled:true,inventory:true,count:3,instruction:'随身药盒'})
  const data = buildGlobalConfig(false)
  const fields = data.stores['drpg-settings'].recipeAi
  expect(fields).toEqual({count:3,instruction:'随身药盒'})
  cfg().setRecipeAi(readRecipeAiSettings())
  const pack = {...data,stores:{'drpg-settings':{recipeAi:{...fields,enabled:true,inventory:true}}}}
  expect(importGlobalConfig(JSON.stringify(pack)).ok).toBe(true)
  expect(cfg().recipeAi).toEqual({...fields,enabled:false,inventory:false})
})

it('关闭、未选职业、未解锁方向、越级或战斗都不能发起请求或创建职业', async () => {
  await expect(run()).rejects.toThrow('开启')
  cfg().setRecipeAi({enabled:true})
  await expect(run()).rejects.toThrow('选择')
  expect(register()).toHaveLength(0)
  commitStudy('enter',0)
  expect(recipeDirections(BASE)).toContain('炼金图纸')
  expect(recipeDirections(BASE)).not.toContain('恢复药剂')
  const ctrl = new AbortController()
  const base = {...request, profession:BASE}
  await expect(generateRecipes(base, ctrl.signal)).rejects.toThrow('方向')
  await expect(generateRecipes({...base,kind:'炼金图纸',tier:'宗师'},ctrl.signal)).rejects.toThrow('档位')
  useCombat.setState(st => ({battle:{...st.battle,active:true}}))
  await expect(generateRecipes({...base,kind:'炼金图纸'},ctrl.signal)).rejects.toThrow('战斗')
  expect(mock()).not.toHaveBeenCalled()
})

it('药剂见习可独立生成，限制条数，忽略越权字段，只在选择后入簿', async () => {
  start()
  const before = alchemyState()
  cfg().setRecipeAi({instruction:'设定在夜晚'})
  mock().mockResolvedValue(reply({...row, name:'药方：雪霁', id:'other', progress:100, tier:'宗师',
    alchemyId:'低级炼金秘药',specialty:'economy',craftSpec:{inputs:[]},coins:1000}, {...row,name:'晨露'}, {...row,name:'第三份'}))
  const batch = await run()
  const [,messages,opts] = mock().mock.calls[0]
  expect(opts).toMatchObject({promptTask:'recipeDraft',preExpanded:true})
  expect(JSON.parse(messages[1].content)).toEqual({...request, count:2, instruction:'设定在夜晚'})
  expect(batch.previews).toHaveLength(2)
  expect(register()[0].recipes).toEqual([])
  expect(() => batch.accept([])).toThrow('选择')
  batch.previews[0].name='修改预览'
  const [saved] = batch.accept([0,0])
  expect(saved).toMatchObject({name:row.name, progress:0, tier:'新手', materials:'霜灯花 ×2',output:row.name+'：'+row.effect})
  expect(saved.id).toMatch(/^RAI_/)
  for (const key of ['alchemyId','specialty','craftSpec','coins']) expect(saved).not.toHaveProperty(key)
  expect(recipeParts(saved)).toEqual(row.materials)
  expect(register()).toHaveLength(1)
  expect(register()[0].recipes).toHaveLength(1)
  expect(bag().panelEvents.at(-1)?.facts?.[0].target).toMatchObject({kind:'配方',name:row.name,profession:PHARM})
  expect(alchemyState()).toBe(before)
  expect(before?.original).toBe(false)
  expect(bag().currency.乐园币).toBe(50000)
  expect(bag().items).toEqual([material])
  expect(() => batch.accept([1])).toThrow('变更')
})

it('启用背包时只提供可用材料名和数量，跳过不合格配比并在收录前复核', async () => {
  start()
  cfg().setRecipeAi({inventory:true})
  useItems.setState({items:[{...material,locked:true}]})
  await expect(run()).rejects.toThrow('背包')
  expect(mock()).not.toHaveBeenCalled()
  useItems.setState({items:[material,{...material,id:'x',name:'隐藏',locked:true},{...material,id:'s',name:'隐私',category:'重要物品'}]})
  mock().mockResolvedValue(reply({...row,materials:[{name:material.name,qty:9}]},row))
  const batch = await run()
  expect(JSON.parse(mock().mock.calls[0][1][1].content).stock).toEqual([{name:material.name,qty:4}])
  expect(batch.skipped).toHaveLength(1)
  useItems.setState({items:[]})
  expect(() => batch.accept([0])).toThrow('还缺')
  expect(register()[0].recipes).toEqual([])
})

it('同批重名、旧配方产物、星图与原典保留名不能覆盖', async () => {
  start()
  char().addRecipe('B1',PHARM,{name:'旧方',id:'r1',output:'青月：临时照明'})
  cfg().setRecipeAi({count:4})
  mock().mockResolvedValue(reply({...row,name:'图纸：低级炼金秘药配方'},{...row,name:'青·月'},row,{...row,name:'雪 霁'}))
  const batch = await run()
  expect(batch.skipped).toHaveLength(3)
  expect(batch.previews[0].name).toBe(row.name)
  batch.accept([0])
  expect(register()[0].recipes.map(r=>r.name)).toEqual(['旧方',row.name])
  const node = Object.values(useSubProfTree.getState().trees).flatMap(t=>t.nodes).find(n=>n.grants?.recipe)
  expect(node?.grants?.recipe?.name).toBeTruthy()
  mock().mockResolvedValue(reply({...row,name:node?.grants?.recipe?.name}))
  await expect(run()).rejects.toThrow('重名')
})

it.each([0,-1,1.5,'2',100])('用量 %s 不能写入配方簿',async qty => {
  start()
  mock().mockResolvedValue(reply({...row,materials:[{name:'雪香',qty}]}))
  await expect(run()).rejects.toThrow('用量')
  expect(register()[0].recipes).toHaveLength(0)
})

it('无接口或回复缺少配方列表时只报错，不写角色', async () => {
  start()
  const owner = char().characters.B1
  cfg().setTextApi({apiKey:''})
  await expect(run()).rejects.toThrow('共用接口')
  expect(mock()).not.toHaveBeenCalled()
  cfg().setTextApi({apiKey:'local-test'})
  mock().mockResolvedValue({api:cfg().textApi,content:'{"grants":{"currency":8000}}'})
  await expect(run()).rejects.toThrow('配方列表')
  expect(char().characters.B1).toBe(owner)
  expect(bag().currency.乐园币).toBe(50000)
})

it('一批原典自研图纸可同时收录，保持课程与可用材料不变',async () => {
  cfg().setRecipeAi({enabled:true})
  commitStudy('enter',0)
  const state=alchemyState()
  mock().mockResolvedValue(reply({...row,name:'图纸：浮光图纸配方'},{...row,name:'流星仪'}))
  const batch=await generateRecipes({...request,kind:'炼金图纸',profession:BASE},new AbortController().signal)
  expect(batch.previews.map(p=>p.name)).toEqual(['浮光','流星仪'])
  const saved=batch.accept([0,1])
  expect(saved.map(r=>r.name)).toEqual(['浮光','流星仪'])
  expect(register()[0].recipes).toHaveLength(2)
  expect(alchemyState()).toBe(state)
  expect(bag().items).toEqual([material])
})

it('接口延迟时取消、切档、关开关均不写入', async () => {
  start()
  const ctrl=new AbortController()
  const pending=run(ctrl.signal)
  ctrl.abort()
  await expect(pending).rejects.toThrow('取消')
  const stale=run()
  useCharacters.setState({characters:structuredClone(char().characters)})
  await expect(stale).rejects.toThrow('变更')
  const batch=await run()
  cfg().setRecipeAi({enabled:false})
  expect(()=>batch.accept([0])).toThrow('开启')
  expect(register()[0].recipes).toHaveLength(0)
})

it('已有的锻造职业可独立研制图纸，不触发炼金入门',async () => {
  cfg().setRecipeAi({enabled:true})
  char().addSubProfession('B1',{name:'锻造',tier:'新手',category:'制造',recipeLabel:'图纸'})
  mock().mockResolvedValue(reply({...row,name:'星夜甲',effect:'月下行走时颜色变暗'}))
  const batch=await generateRecipes({...request,kind:'防具图纸',profession:'锻造'},new AbortController().signal)
  batch.accept([0])
  expect(register().map(p=>p.name)).toEqual(['锻造'])
  expect(register()[0].recipes[0].name).toBe('星夜甲')
  expect(alchemyState()).toBeUndefined()
})

it('自研图纸走已有工坊的备料、扣费、制作和熟练度机制',async () => {
  start()
  const [recipe]=(await run()).accept([0])
  useCraft.getState().setCraftUseSharedApi(false)
  useCraft.getState().setCraftApi({apiKey:'test',baseUrl:'https://example.invalid'})
  mock().mockResolvedValue({api:cfg().textApi, content:JSON.stringify([{name:row.name, effect:row.effect, category:'消耗品'}])})
  vi.spyOn(Math,'random').mockReturnValue(.45)
  expect(useCraft.getState().prepareLearned(PHARM,recipe.id)).toBeUndefined()
  const ws=createWorkshop()
  expect(await ws.runCraftPhase()).toEqual({ok:true})
  expect(ws.confirmCraft()).toEqual({ok:true})
  expect(bag().items.find(it=>it.name===material.name)?.quantity).toBe(2)
  expect(bag().items.find(it=>it.name===row.name)?.alchemy).toBeUndefined()
  expect(bag().items.find(it=>it.name===row.name)?.quantity).toBe(1)
  expect(bag().currency.乐园币).toBeLessThan(50000)
  expect(register()[0].recipes[0].progress).toBeGreaterThan(0)
})
