import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {useCharacters} from '../store/characterStore'
import {useCombat} from '../store/combatStore'
import {useItems,type InventoryItem} from '../store/itemStore'
import {usePlayer} from '../store/playerStore'
import {useSettings,readRecipeAiSettings} from '../store/settingsStore'
import {useSubProfTree,JEWEL_PROF} from '../store/subProfTreeStore'
import * as api from './apiChat'
import {drawJewel,generateJewel,previewJewelRequest,openJewelDraft,discardJewelDraft,type JewelRequest} from './jewelAi'
import {jewelState,jewelJob,enrollJewel,studyJewel,jewelTransaction} from './jewel'
import {jewelPattern,jewelTrial,jewelDesignIssue,jewelFacetChoices} from './jewelAiRules'
import {JEWEL_PLANS} from './jewelCatalog'
import {convertJewelRough} from './jewelRough'
import {quoteJewelWork,commitJewelWork} from './jewelWork'

const reset=[useCharacters,usePlayer,useSubProfTree,useSettings,useItems,useCombat].map(store=>{
  const initial=store.getState()
  return ()=>store.setState(initial as never,true)
})
const settings=useSettings.getState
const base:JewelRequest={source:'custom',intent:'保留腰线',branch:'c'}
const row={name:'雾港余光',pattern:'c1',desc:'幽蓝腰线',color:'青黛'}
const item:InventoryItem={id:'only-secret',name:'私藏',effect:'生命+90',gemSlot:'防具',gemAttr:'生命',gemSet:'bulwark',quantity:1,gradeDesc:'蓝色',equipped:false,category:'宝石',addedAt:1,tags:[]}
const rough={...item,...convertJewelRough(item),id:'rough-only-secret'}
const reply=(...recipes:unknown[])=>({api:settings().textApi,content:JSON.stringify({recipes})})
const run=(input:Partial<JewelRequest>={},signal=new AbortController().signal)=>generateJewel({...base,...input},signal)
const mock=()=>vi.mocked(api.apiChatFallback)
const design={name:'夜潮',effect:'c1',description:'保留原来的腰线。'}
const pick={index:0,draft:design}
function ready(){
  enrollJewel()
  studyJewel('c1','sample',jewelState()!.revision)
  studyJewel('c1','verify',jewelState()!.revision)
}
function facets(){
  ready()
  useSubProfTree.getState().addSubProfMastery('B1',JEWEL_PROF,250)
  jewelTransaction('试样',s=>{
    s.exams=[0,1,2,3]
    s.learned.c2=s.learned.c3=40
    s.known.push('c2','c3')
    return '备样'
  })
}

beforeEach(()=>{
  useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
  useSubProfTree.setState({progress:{}})
  usePlayer.getState().setProfile({name:'署名测试'})
  useItems.setState({items:[item,rough],panelEvents:[]})
  useSettings.setState({recipeAi:readRecipeAiSettings(),textUseSharedApi:false,apiRoutes:{},
    textApi:{...settings().textApi,baseUrl:'https://example.invalid',apiKey:'test'}})
  vi.spyOn(api,'apiChatFallback').mockResolvedValue(reply(row))
})
afterEach(()=>{vi.restoreAllMocks();reset.forEach(f=>f())})

it('三脉五阶的母图和改图各有正反试样',()=>{
  expect(JEWEL_PLANS).toHaveLength(30)
  expect(new Set(JEWEL_PLANS.map(x=>x.name)).size).toBe(30)
  for(const arm of ['c','s','m'])for(let i=1;i<=5;i++)for(const suffix of ['','b']){
    const id=arm+i+suffix
    const p=jewelPattern(id)!
    expect(p).toMatchObject({tier:i-1,effect:id})
    expect(p.limit&&p.materials&&p.description).toBeTruthy()
    const d={...design,effect:id,facet:jewelFacetChoices(id)[0]}
    expect(jewelDesignIssue(d)).toBe('')
    const trial=jewelTrial(d)
    expect(trial[0]).not.toBe('缺失试样')
    expect(trial[1]).toBeTruthy()
  }
})

it('未登记、未验收或共用开关关闭时不请求模型',async()=>{
  settings().setRecipeAi({enabled:true})
  await expect(run()).rejects.toThrow('登记')
  expect(()=>drawJewel('c1')).toThrow('登记')
  enrollJewel()
  await expect(run()).rejects.toThrow('验收')
  expect(()=>drawJewel('c1')).toThrow('验收')
  settings().setRecipeAi({enabled:false})
  await expect(run()).rejects.toThrow('开启')
  expect(mock()).not.toHaveBeenCalled()
})

it('手绘要先验样，只署名收图，不扣料、不生成实物、不沿用伪造字段',()=>{
  ready()
  const stock=useItems.getState().items
  const sheet=drawJewel('c1')
  expect(()=>sheet.accept([pick])).toThrow('试样')
  expect(()=>sheet.test({...pick,draft:{...design,effect:'c5'}})).toThrow('母图')
  const forged={...pick,draft:{...design,author:'匿名',tier:4,source:'ai',materials:'自拟零消耗'}}
  sheet.test(forged)
  sheet.accept([forged])
  const s=jewelState()!
  expect(s.prints).toHaveLength(1)
  const print=s.prints[0]
  expect(print).toMatchObject({...design,author:'署名测试',source:'manual',tier:0,materials:jewelPattern('c1')!.materials,parent:'c1',version:1})
  expect(s.known).toContain(print.id)
  expect(s.learned[print.id]).toBe(40)
  expect(jewelJob()!.recipes.find(r=>r.jewelId===print.id)?.name).toBe(design.name)
  expect(useItems.getState().items).toEqual(stock)
  expect(()=>sheet.accept([pick])).toThrow('已收录')
  expect(mock()).not.toHaveBeenCalled()
})

it('草图跨开关可继续手绘，未署名不计入可制作图谱',()=>{
  ready()
  drawJewel('c1').storeDraft(pick)
  expect(jewelState()?.drafts).toHaveLength(1)
  expect(jewelState()?.prints).toHaveLength(0)
  expect(()=>drawJewel('c1').storeDraft(pick)).toThrow('同名')
  const next=openJewelDraft(0)
  expect(next.drafts[0]).toMatchObject(design)
  next.test(pick)
  next.accept([pick])
  discardJewelDraft(0,jewelState()!.revision)
  expect(jewelState()?.drafts).toHaveLength(0)
  expect(jewelState()?.prints[0]).toMatchObject(design)
})

it('改稿保留旧版和母图，外观继承试样，换切面重新验收',()=>{
  facets()
  const d={...design,effect:'c3',facet:'guard' as const}
  const sheet=drawJewel('c3')
  expect(sheet.test({index:0,draft:d})[0]).toContain('102')
  sheet.accept([{index:0,draft:d}])
  const old=jewelState()!.prints[0]
  const next=drawJewel('c3',old.id)
  expect(next.passed(0,next.drafts[0])).toBe(true)
  const changed={index:0,draft:{...next.drafts[0],facet:'pierce' as const}}
  expect(()=>next.accept([changed])).toThrow('试样')
  expect(next.test(changed)[0]).toContain('削')
  next.accept([changed])
  expect(jewelState()!.prints[0]).toEqual(old)
  expect(jewelState()!.prints[1]).toMatchObject({facet:'pierce',parent:old.id,version:2})
  expect(jewelDesignIssue({...d,effect:'c3b'})).toContain('切面')
})

it('生成和预览只发授权摘要，验收时复核实物',async()=>{
  ready()
  settings().setRecipeAi({enabled:true,inventory:false,count:4})
  const req={...base,stockIds:[rough.id]}
  expect(previewJewelRequest(req).stock).toBeUndefined()
  settings().setRecipeAi({inventory:true})
  expect(()=>previewJewelRequest(base)).toThrow('手选')
  expect(()=>previewJewelRequest({...base,stockIds:[rough.id,rough.id]})).toThrow('不足')
  expect(()=>previewJewelRequest({...base,stockIds:[item.id]})).toThrow('手选样石')
  const preview=previewJewelRequest(req)
  expect(preview.maxGrade).toBe('紫色')
  expect(preview.stock?.stones).toMatchObject([{kind:'原石',grade:'蓝色',attr:'生命',slot:'防具'}])
  expect(mock()).not.toHaveBeenCalled()
  const sheet=await run(req)
  const sent=mock().mock.calls[0][1][1].content
  expect(sent).toBe(JSON.stringify(preview))
  expect(sent).not.toMatch(/only-secret|私藏|生命\+90|署名测试|见证线|已验材/)
  const first={index:0,draft:sheet.drafts[0]}
  sheet.test(first)
  useItems.setState({items:[{...rough,locked:true}]})
  expect(()=>sheet.accept([first])).toThrow('不可用')
  expect(jewelState()!.prints).toHaveLength(0)
})

it('按实物授权核价，签名后离线按图制作。仅确认工单才扣原石和工费',async()=>{
  ready()
  useItems.setState(s=>({currency:{...s.currency,乐园币:5000}}))
  settings().setRecipeAi({enabled:true,inventory:true})
  const sheet=await run({stockIds:[rough.id]})
  const p={index:0,draft:sheet.drafts[0]}
  sheet.test(p)
  const bill=sheet.estimate(p)
  expect(bill).toContain('顺纹 90')
  sheet.accept([p])
  settings().setRecipeAi({enabled:false,inventory:false})
  const print=jewelState()!.prints[0]
  const order=quoteJewelWork({action:'make',plan:print.id,stones:[rough.id]})
  expect(bill).toContain('试算 '+order.cost+' 乐园币')
  expect(useItems.getState().items).toHaveLength(2)
  expect(useItems.getState().currency.乐园币).toBe(5000)
  commitJewelWork(order)
  const items=useItems.getState().items
  expect(items.some(it=>it.id===rough.id)).toBe(false)
  expect(items.find(it=>it.jewel?.plan===print.id)).toMatchObject({
    name:row.name,category:'宝石',effect:item.effect,quantity:1,
    jewel:{author:'署名测试',kind:'stone',effect:'c1',version:1,design:row.name,color:row.color},
  })
  expect(useItems.getState().currency.乐园币).toBe(5000-order.cost)
  expect(()=>commitJewelWork(order)).toThrow()
  expect(mock()).toHaveBeenCalledTimes(1)
})

it('封签场景走实战抵扣判定，不污染实际战场',()=>{
  const live=structuredClone(useCombat.getState().battle)
  const guard=jewelTrial({...design,effect:'c3',facet:'guard'})
  const team=jewelTrial({...design,effect:'m4'})
  const pierce=jewelTrial({...design,effect:'c5',facet:'pierce'})
  expect(guard[1]).toContain('实际 99')
  expect(team[0]).toContain('同伴上限 500，单体余伤 120 抵去 18')
  expect(team[1]).toContain('实际 120')
  expect(pierce[0]).toContain('额外削 8，剩 4')
  expect(pierce[1]).toContain('额外削 0')
  expect(useCombat.getState().battle).toEqual(live)
})

it('批量生成过滤越权和重名，全部勾选方案都通过试样后才入库',async()=>{
  ready()
  settings().setRecipeAi({enabled:true,count:4})
  mock().mockResolvedValueOnce(reply(row,{...row,pattern:'m1'},row,{...row,name:'海上微光'},row))
  const page=await run({source:'ai',intent:''})
  expect(page.drafts).toHaveLength(2)
  expect(page.skipped).toHaveLength(3)
  const picks=page.drafts.map((draft,index)=>({draft,index}))
  page.test(picks[0])
  expect(()=>page.accept(picks)).toThrow('试样')
  expect(jewelState()!.prints).toHaveLength(0)
  page.test(picks[1])
  page.accept(picks)
  expect(jewelState()!.prints).toHaveLength(2)
  expect(jewelState()!.prints[0]).toMatchObject({source:'ai',name:row.name})
})

it('AI 自创指定名称，改稿锁外观、切面并限制实物方向',async()=>{
  facets()
  settings().setRecipeAi({enabled:true,count:4,inventory:true})
  const req={...base,stockIds:[item.id],effect:'c3',title:'鸣钟'}
  expect(previewJewelRequest(req).patterns[0].facets).toEqual(['guard','lamp'])
  expect(previewJewelRequest({...req,presetFacet:'lamp'}).patterns[0].facets).toEqual(['lamp'])
  expect(()=>previewJewelRequest({...req,presetFacet:'pierce'})).toThrow('切面')
  mock().mockResolvedValueOnce(reply({...row,pattern:'c3',facet:'guard'}))
  const first=await run(req)
  const previous=first.drafts[0]
  expect(previous.name).toBe('鸣钟')
  mock().mockResolvedValueOnce(reply({...row,pattern:'c3',facet:'lamp',color:'黑色',desc:'灯笼'}))
  const changed=await run({...req,previous,revision:'保留切面',lockLook:true})
  expect(changed.drafts[0]).toEqual(previous)
  const p={index:0,draft:previous}
  changed.test(p)
  expect(()=>changed.test({...p,draft:{...previous,facet:'pierce'}})).toThrow('实物')
  changed.accept([p])
  expect(jewelState()!.prints[0]).toMatchObject({source:'custom',facet:'guard',intent:base.intent,color:row.color})
})

it('取消、切档、战斗、撤回授权时丢弃迟到响应',async()=>{
  ready()
  settings().setRecipeAi({enabled:true,inventory:true})
  const pending=run({stockIds:[rough.id]})
  settings().setRecipeAi({inventory:false})
  expect(mock().mock.calls[0][2]?.signal?.aborted).toBe(true)
  await expect(pending).rejects.toThrow('授权')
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
  expect(jewelState()!.prints).toHaveLength(0)
})

it.each([
  {pattern:'c3'}, {pattern:'c1b'}, {pattern:'m1'}, {facet:'guard'}, {color:35},
  {author:'冒名'}, {tier:3}, {stats:'攻击+1'}, {desc:'生命 +100'}, {name:'星界宝石'},
  {name:'【断魂影之石】'}, {desc:'永久免死'}, {desc:'无限次数'}, {price:1},
])('拒绝越权和异常候选 %j',async patch=>{
  ready()
  settings().setRecipeAi({enabled:true})
  mock().mockResolvedValueOnce(reply({...row,...patch}))
  await expect(run()).rejects.toThrow()
  expect(jewelState()!.prints).toHaveLength(0)
})
