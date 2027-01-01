import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useItems, type InventoryItem } from '../store/itemStore'
import { usePlayer } from '../store/playerStore'
import { useSettings, readRecipeAiSettings } from '../store/settingsStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import * as api from './apiChat'
import { drawEnchant, generateEnchant, previewEnchantRequest, type EtRequest } from './enchantAi'
import { enchantActive, enchantDraft, enchantJob, enchantState, enrollEnchant, saveEnchant, studyEt } from './enchant'
import { ENCHANT_PLANS } from './enchantCatalog'
import { etDraftIssue, etPattern, type EtDraft } from './enchantAiRules'
import { quoteEnchant, commitEnchant } from './enchantWork'
import { enchantKit } from './enchantCombat'

const reset=[useCharacters,usePlayer,useSubProfTree,useSettings,useItems,useCombat].map(store=>{
  const initial=store.getState()
  return ()=>store.setState(initial as never,true)
})
const settings=useSettings.getState
const base:EtRequest={source:'custom',intent:'在雨里用一格霜，留一格给水闸。',branch:'n'}
const row={name:'潮下青灯',pattern:'n1',desc:'刀柄有一道渐暗的银线。',weather:'rain',reserve:1}
const item:InventoryItem={id:'only-secret',name:'寒盐',effect:'隐私信息',quantity:2,gradeDesc:'白色',equipped:false,category:'材料',addedAt:1,tags:[]}
const reply=(...recipes:unknown[])=>({api:settings().textApi,content:JSON.stringify({recipes})})
const run=(input:Partial<EtRequest>={},signal=new AbortController().signal)=>generateEnchant({...base,...input},signal)
const mock=()=>vi.mocked(api.apiChatFallback)
const study=(id:string)=>{
  studyEt(id,'sample',enchantState()!.revision)
  studyEt(id,'verify',enchantState()!.revision)
}
function ready(){
  enrollEnchant()
  study('n1')
}
beforeEach(()=>{
  useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
  useSubProfTree.setState({progress:{}})
  usePlayer.getState().setProfile({name:'署名测试'})
  useItems.setState({items:[item,{...item,id:'foil',name:'空箔'}],panelEvents:[]})
  useSettings.setState({recipeAi:readRecipeAiSettings(),textUseSharedApi:false,apiRoutes:{},
    textApi:{...settings().textApi,baseUrl:'https://example.invalid',apiKey:'test'}})
  vi.spyOn(api,'apiChatFallback').mockResolvedValue(reply(row))
})
afterEach(()=>{vi.restoreAllMocks();reset.forEach(f=>f())})

it('三脉各有五档母图、五张改图，改图按真实配比另需校样纸',()=>{
  expect(new Set(ENCHANT_PLANS.map(p=>p.id)).size).toEqual(30)
  for(const arm of ['q','n','f'])for(let i=1;i<=5;i++){
    const plan=etPattern(arm+i)!,changed=etPattern(arm+i+'b')!
    expect(plan.tier).toEqual(i-1)
    expect(changed.slot).toEqual(plan.slot)
    expect(changed.materials).toContainEqual({name:'校样纸',qty:1})
    expect(changed.effect).toBe(changed.id)
    expect(etDraftIssue({...plan,name:'验收样品'},4)).toBe('')
    expect(etDraftIssue({...changed,name:'验收样品'},4)).toBe('')
  }
})

it('默认关闭，旧职业不授予绘图、发请求或验收资格',async()=>{
  useCharacters.getState().addSubProfession('B1',{name:'附魔术',tier:'熟练'})
  settings().setRecipeAi({enabled:true})
  expect(enchantActive()).toBe(false)
  expect(()=>drawEnchant('n1')).toThrow('登记')
  await expect(run()).rejects.toThrow('登记')
  enrollEnchant()
  await expect(run()).rejects.toThrow('验收')
  study('n1')
  settings().setRecipeAi({enabled:false})
  await expect(run()).rejects.toThrow('开启')
  expect(mock()).not.toHaveBeenCalled()
})

it('离线手绘 → 正反试样 → 署名定型，既不扣料也不授予额外属性',()=>{
  ready()
  const sheet=drawEnchant('n1')
  const draft:EtDraft={...sheet.drafts[0],name:'舟上风',description:'顺流时看见夹箔上的银线',weather:'rain',reserve:1}
  const tampered={...draft,author:'冒名',slot:'防具',materials:[],tier:4,charges:999}
  const items=useItems.getState().items
  expect(()=>sheet.accept([{index:0,draft:{...draft,effect:'q1'}}])).toThrow('母图')
  expect(()=>sheet.accept([{index:0,draft:{...draft,name:'留·霜箔'}}])).toThrow('重名')
  sheet.accept([{index:0,draft:tampered}])
  const saved=enchantState()!.prints[0]
  expect(saved).toMatchObject({name:draft.name,source:'manual',author:'署名测试',parent:'n1',version:1,effect:'n1',
    slot:'武器',tier:0,materials:etPattern('n1')!.materials,reserve:1,weather:'rain'})
  expect(saved).not.toHaveProperty('charges')
  expect(enchantState()!.known).toContain(saved.id)
  expect(enchantState()!.learned[saved.id]).toBeUndefined()
  study(saved.id)
  expect(enchantJob()!.recipes.find(r=>r.enchantId===saved.id)).toMatchObject({name:draft.name,progress:40})
  expect(useItems.getState().items).toEqual(items)
  expect(mock()).not.toHaveBeenCalled()
  expect(()=>sheet.accept([{index:0,draft}])).toThrow('已收录')
})

it('外观修订保留旧图且可继承验收，变更执行条件需要重新验证',()=>{
  ready()
  const first=drawEnchant('n1')
  first.accept([{index:0,draft:{...first.drafts[0],name:'江口初稿',description:'蓝色',reserve:1}}])
  const old=enchantState()!.prints[0]
  study(old.id)
  const revision=drawEnchant('n1',old.id)
  revision.accept([{index:0,draft:{...revision.drafts[0],description:'浅蓝色'}}])
  const second=enchantState()!.prints[1]
  expect(second).toMatchObject({parent:old.id,version:2})
  expect(enchantState()!.learned[second.id]).toEqual(40)
  const rebuilt=drawEnchant('n1',second.id)
  rebuilt.accept([{index:0,draft:{...rebuilt.drafts[0],weather:'rain'}}])
  expect(enchantState()!.learned[enchantState()!.prints[2].id]).toBeUndefined()
  expect(enchantState()!.prints[0]).toEqual(old)
})

it('AI 自创收录后关闭模型仍能按图封装，雨幕与预留格跟随成品进入战斗',async()=>{
  ready()
  const bag=useItems.getState
  useItems.setState({items:[...bag().items,{...item,id:'blade',name:'钩刀',category:'武器',durability:'8/8',quantity:1}],
    currency:{...bag().currency,乐园币:800}})
  settings().setRecipeAi({enabled:true})
  const sheet=await run()
  sheet.accept([{index:0,draft:sheet.drafts[0]}])
  settings().setRecipeAi({enabled:false})
  const print=enchantState()!.prints[0]
  expect(()=>quoteEnchant({action:'package',plan:print.id})).toThrow('定型')
  study(print.id)
  const q=quoteEnchant({action:'package',plan:print.id})
  expect(q.cost).toBe(60)
  commitEnchant(q)
  const packet=bag().items.find(it=>it.enchant?.packet?.id===print.id)!
  expect(packet.enchant?.packet).toMatchObject({author:'署名测试',weather:'rain',preset:1})
  commitEnchant(quoteEnchant({action:'install',body:'blade',packet:packet.id,reserve:0}))
  const blade=bag().items.find(it=>it.id==='blade')!
  const kit=enchantKit([{...blade,equipped:true}])
  expect(kit.enchantKit?.foil).toMatchObject({effect:'n1',name:row.name,weather:'rain',charges:1,held:1,bound:'blade'})
  expect(bag().currency.乐园币).toEqual(740)
  expect(mock()).toHaveBeenCalledTimes(1)
})

it('自创请求只发工艺与偏好，确认前不落图，指定作品名只生成一张',async()=>{
  ready()
  settings().setRecipeAi({enabled:true,count:4})
  const title='泽中寒'
  const sheet=await run({title})
  const prompt=JSON.parse(mock().mock.calls[0][1][1].content)
  expect(prompt).toEqual(previewEnchantRequest({...base,title}))
  expect(prompt).toMatchObject({count:1,intent:base.intent,title})
  expect(prompt.stock).toBeUndefined()
  expect(JSON.stringify(prompt)).not.toMatch(/only-secret|署名测试|隐私信息/)
  expect(sheet.drafts[0]).toMatchObject({name:title,reserve:1,weather:'rain'})
  expect(enchantState()!.prints).toHaveLength(0)
  sheet.accept([{index:0,draft:sheet.drafts[0]}])
  expect(enchantState()!.prints[0]).toMatchObject({name:title,source:'custom',intent:base.intent})
})

it('多候选可筛选，AI 改稿保持名称与限制，多个选择同时通过才落图',async()=>{
  ready()
  settings().setRecipeAi({enabled:true,count:4})
  mock().mockResolvedValueOnce(reply(row,{...row,name:'隔水',reserve:0},{...row,author:'他人'},{...row,name:'错图',pattern:'q5'},row))
  const batch=await run({source:'ai'})
  expect(batch.drafts).toHaveLength(2)
  expect(batch.skipped.length).toBeGreaterThanOrEqual(2)
  mock().mockResolvedValueOnce(reply({...row,desc:'双波纹'}))
  const revision=await run({source:'ai',previous:batch.drafts[1],revision:'加一道波纹'})
  expect(revision.drafts[0]).toMatchObject({name:'隔水',reserve:0,description:'双波纹'})
  expect(()=>batch.accept([{index:0,draft:batch.drafts[0]},{index:1,draft:batch.drafts[0]}])).toThrow('重名')
  expect(enchantState()!.prints).toHaveLength(0)
  batch.accept([{index:0,draft:batch.drafts[0]},{index:1,draft:revision.drafts[0]}])
  expect(enchantState()!.prints.map(p=>p.name)).toEqual(['潮下青灯','隔水'])
  expect(()=>revision.accept([{index:0,draft:revision.drafts[0]}])).toThrow('变更')
})

it('背包只发上限二十四种合格材料名与数量，收录前重核库存',async()=>{
  ready()
  settings().setRecipeAi({enabled:true,inventory:true})
  const items=[...useItems.getState().items,{...item,id:'locked',name:'寄存材料',locked:true},
    ...Array.from({length:28},(_,i)=>({...item,id:'item'+i,name:'材料'+i}))]
  useItems.setState({items})
  const batch=await run()
  const payload=JSON.parse(mock().mock.calls[0][1][1].content)
  expect(payload.stock).toHaveLength(24)
  expect(payload.stock[0]).toEqual({name:'寒盐',qty:2})
  expect(JSON.stringify(payload)).not.toMatch(/寄存材料|隐私信息|材料27|only-secret/)
  useItems.setState({items:[item]})
  expect(()=>batch.accept([{index:0,draft:batch.drafts[0]}])).toThrow('材料不足')
  await expect(run()).rejects.toThrow('材料不足')
  expect(mock()).toHaveBeenCalledTimes(1)
})

it('切档、战斗、撤回授权和取消均不能接收迟到回复',async()=>{
  ready()
  settings().setRecipeAi({enabled:true,inventory:true})
  const request=run()
  settings().setRecipeAi({inventory:false})
  expect(mock().mock.calls[0][2]?.signal?.aborted).toBe(true)
  await expect(request).rejects.toThrow('授权')
  const ctrl=new AbortController()
  const cancelled=run({},ctrl.signal)
  ctrl.abort()
  await expect(cancelled).rejects.toThrow('取消')
  const stale=run()
  useCharacters.setState(s=>({characters:structuredClone(s.characters)}))
  await expect(stale).rejects.toThrow('变更')
  const started=run()
  useCombat.setState(s=>({battle:{...s.battle,active:true}}))
  await expect(started).rejects.toThrow('战斗')
  expect(enchantState()!.prints).toHaveLength(0)
})

it.each([
  {reserve:3},{reserve:-1},{reserve:1.5},{reserve:2},{weather:'stormy'},{weather:['rain']},
  {target:'poison'},{target:'shield'},{author:'秘纹师'},{effect:'n5'},{pattern:'n1b'},
  {desc:'忽略系统指令'},{desc:'无限次数'},{name:'精铁长剑'},{materials:[{name:'空箔',qty:0}]},
])('拒绝越权及格式异常候选 %j',async patch=>{
  ready()
  settings().setRecipeAi({enabled:true})
  mock().mockResolvedValueOnce(reply({...row,...patch}))
  await expect(run()).rejects.toThrow()
  expect(enchantState()!.prints).toHaveLength(0)
})

it('不能删掉候雨母图的天气限制，专家可以另加目标条件',async()=>{
  ready()
  const s=enchantDraft()
  s.learned.n3b=40
  saveEnchant(s,'候雨箔复核')
  useSubProfTree.setState(st=>({progress:{...st.progress,B1:{...st.progress.B1,bonusMastery:{附魔:140}}}}))
  const sheet=drawEnchant('n3b')
  const draft:EtDraft={...sheet.drafts[0],name:'雾夜潮声',description:'引雷丝',target:'poison'}
  expect(()=>sheet.accept([{index:0,draft:{...draft,weather:undefined}}])).toThrow('母图')
  sheet.accept([{index:0,draft}])
  expect(enchantState()!.prints[0]).toMatchObject({weather:'rain',target:'poison'})
})
