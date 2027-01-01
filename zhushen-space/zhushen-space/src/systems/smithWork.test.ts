import { beforeEach,afterEach,it,expect,vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { useItems, type InventoryItem as Item } from '../store/itemStore'
import { useCraft } from '../store/craftStore'
import { useCombat } from '../store/combatStore'
import { useLocks,lkItemField } from '../store/lockStore'
import { useSkillTree } from '../store/skillTreeStore'
import { useMisc } from '../store/miscStore'
import { newMiefa } from './miefa'
import { enrollSmith, smithDraft, saveSmith, smithState } from './smith'
import { smithAct, smithStock } from './smithStudy'
import { smithKit } from './smithCombat'
import { craftInputOf } from './craftRecipes'
import { quoteSmithWork, commitSmithWork, consumeSmithWear, diagnoseSmithDurability, type SmithWorkOrder } from './smithWork'
import { gradeMidPark } from './itemPricing'

const inventory = () => useItems.getState()
const main = () => inventory().items.find(it => it.id === 'A')!
function item(id:string, extra: Partial<Item> = {}):Item {
  return {id,name:'铜短剑',category:'武器',gradeDesc:'紫色',effect:'守桥',quantity:1,equipped:false,
    durability:'46/80',tags:[],addedAt:1,enhanceLevel:8,maxEnhanceLevel:9,combatStat:'攻击力 +100',
    affix:'【强韧】抗冲击\n【精准】精准 +2',craft:{potUsed:3}, ...extra}
}
const stamp = (effect='巡桥短剑') => ({blueprintId:'forge-01',effect,maker:'原匠',history:['初铸'],revision:1})
const material = (name='精铁锭',quantity=1) => item('M',{name,category:'材料',quantity})
const reset=[useCharacters,useItems,useSubProfTree,useLocks,useCombat,useCraft,useSkillTree,useMisc].map(st=>{
  const orig=st.getState()
  return ()=>st.setState(orig as never,true)
})
beforeEach(()=>{
  useCharacters.setState({characters:{}})
  useSubProfTree.setState({progress:{}})
  useCharacters.getState().addSubProfession('B1',{name:'锻造',tier:'新手'})
  useItems.setState({items:[item('A'),material()],currency:{...inventory().currency,乐园币:100_000,灵魂钱币:0},panelEvents:[]})
  useCraft.getState().clearCraft()
})
afterEach(()=>{vi.restoreAllMocks();reset.forEach(fn=>fn())})
function learn(xp=400) {
  enrollSmith()
  const s=smithDraft()
  s.studied=['forge-01','forge-04','forge-05','forge-07']
  saveSmith(s,'研习')
  useSubProfTree.setState(st=>({progress:{B1:{...st.progress.B1,bonusMastery:{锻造:xp}}}}))
}
const work=(o:Partial<SmithWorkOrder>={})=>quoteSmithWork('B1',{mode:'repair',itemId:'A',...o})

it('副职老档没有自动启用，工单不能替玩家登记，其他角色不能处理同一背包',()=>{
  expect(()=>work()).toThrow('登记')
  expect(smithState()).toBeUndefined()
  learn(0)
  expect(()=>quoteSmithWork('C1',{mode:'repair',itemId:'A'})).toThrow('登记')
  expect(()=>work({target:67})).toThrow('熟练')
  const q=work()
  expect(q.cost).toBe(Math.ceil(gradeMidPark(4,'武器') * .06 / 4))
  expect(main().durability).toBe('46/80')
  commitSmithWork(q)
  expect(main()).toMatchObject({durability:'66/80',maxEnhanceLevel:9,enhanceLevel:8,craft:{potUsed:3}})
  expect(smithState()?.works.repair).toEqual(['A'])
  expect(()=>commitSmithWork(q)).toThrow()
  expect(inventory().currency.乐园币).toBe(100_000-q.cost)
})
it('耐久上限一、满耐久、非整数、零耐久、损毁及无明确旧记录',()=>{
  learn()
  for (const durability of ['1/1','0/0','0','已损坏','85/80','已报废','99.5/100','1/10000000',undefined]) {
    inventory().updateItem('A',{durability})
    expect(()=>work()).toThrow()
  }
  inventory().updateItem('A',{durability:'0／1',effect:'保留文本【已损坏】'})
  expect(()=>work({target:.5,supplyId:'M'})).toThrow()
  expect(()=>work()).toThrow('结构')
  commitSmithWork(work({supplyId:'M'}))
  expect(main()).toMatchObject({durability:'1/1',equipped:false,effect:'保留文本'})
  expect(inventory().items).toHaveLength(1)
  expect(diagnoseSmithDurability(item('old',{durability:'已破损',numeric:{maxDurability:54}}))).toEqual({current:0,max:54})
})
it('维修允许用魂币补差找零，金钱、库存或战局变化后拒绝旧报价',()=>{
  learn()
  const old=work()
  useItems.setState({currency:{...inventory().currency,乐园币:0,灵魂钱币:1}})
  expect(()=>commitSmithWork(old)).toThrow('报价')
  const blocked=work()
  useCombat.setState(st=>({battle:{...st.battle,active:true}}))
  expect(()=>commitSmithWork(blocked)).toThrow('战斗')
  useCombat.setState(st=>({battle:{...st.battle,active:false}}))
  const stale=work()
  inventory().updateItem('A',{durability:'41/80'})
  expect(()=>commitSmithWork(stale)).toThrow('变化')
  const q=work()
  commitSmithWork(q)
  expect(inventory().currency).toMatchObject({乐园币:150000-q.cost,灵魂钱币:0})
})
it('保养与临时衬片不加当前值或上限，只保护一次。刀鞘优先且不消耗双份',()=>{
  learn(50)
  inventory().updateItem('M',{name:'战地衬片',quantity:2})
  commitSmithWork(work({mode:'maintain',supplyId:'M'}))
  expect(main().durability).toBe('46/80')
  expect(()=>work({mode:'maintain',supplyId:'M'})).toThrow('叠加')
  const a=consumeSmithWear(main(),30,true)
  expect(a.blocked).toBe(30)
  const b=consumeSmithWear(a.item,30)
  expect(b.blocked).toBe(16)
  expect(b.item.durability).toBe('32/80')
  expect(main().durability).toBe('46/80')
  const c=consumeSmithWear({...b.item,equipped:true,equipSlot:'weapon:main'},50)
  expect(c.item).toMatchObject({durability:'0/80',equipped:false})
  expect(c.item.equipSlot).toBeUndefined()
})
it('旧装备需指定覆盖词缀，改型不重算强化、潜力递减且新工艺能随实物进入战斗',()=>{
  learn(130)
  const o:SmithWorkOrder={mode:'reforge',itemId:'A',supplyId:'M',effect:'叩盾锤'}
  expect(()=>work(o)).toThrow('词缀')
  expect(()=>work({...o,effect:'静海断锋',replaceIndex:1})).toThrow('工艺')
  commitSmithWork(work({...o,replaceIndex:1}))
  expect(main()).toMatchObject({id:'A',enhanceLevel:8,maxEnhanceLevel:9,durability:'46/80',
    combatStat:'攻击力 +100',affix:'【强韧】抗冲击',craft:{potUsed:6},smith:{effect:'叩盾锤'}})
  expect(smithKit([{...main(),equipped:true}])?.smithKit?.[0]).toMatchObject({effect:'叩盾锤',itemId:'A'})
})
it('双件熔锻核验副件，保留主件身份、套装、宝石、潜力履历并且只扣一份',()=>{
  learn(250)
  const a=item('A',{smith:stamp(),equipSet:'set1',gems:[{gemId:'g',name:'晶体',tier:'白色',slot:'通用',attr:'敏捷',statText:'敏捷+1',high:false}]})
  const b=item('B',{smith:stamp('回钩短槊'),gradeDesc:'蓝色'})
  const o = {mode:'fuse' as const,supplyId:'B'}
  for (const patch of [{gradeDesc:'绿色'},{gradeDesc:'暗紫色'},{equipSet:'s'},{gems:a.gems},{locked:true},{equipped:true},
      {molianBinding:'relic' as const},{durability:'0/8'},{craft:{corrupted:true}},{category:'饰品' as const}]) {
    useItems.setState({items:[a,{...b,...patch}]})
    expect(()=>work(o)).toThrow()
  }
  useItems.setState({items:[a,b]})
  const q=work(o)
  expect(q.cost).toBe(Math.ceil((gradeMidPark(4,'武器')+gradeMidPark(3,'武器'))*.08))
  commitSmithWork(q)
  expect(inventory().items).toHaveLength(1)
  expect(main()).toMatchObject({equipSet:'set1',gems:a.gems,smith:{maker:'原匠',effect:'回钩短槊'},craft:{potUsed:8},durability:'46/80'})
  expect(inventory().recentlyDeleted).toHaveLength(0)
  expect(()=>commitSmithWork(q)).toThrow()
})
it('已绑定本命、字段锁定、投料中物品均受保护',()=>{
  learn()
  useLocks.getState().lock(lkItemField('A','durability'))
  expect(()=>work()).toThrow('锁定')
  useLocks.getState().clearLocks()
  const miefa=newMiefa()
  miefa.weapon='A'
  useSkillTree.setState({progress:{B1:{...useSkillTree.getState().progress.B1,miefa}}})
  expect(()=>work({mode:'salvage'})).toThrow('本命')
  expect(()=>work({mode:'reforge',effect:'巡桥短剑',replaceIndex:0,supplyId:'M'})).toThrow('本命')
  useCraft.setState(st=>({session:{...st.session,inputs:[{itemId:'A',qty:1,maxQty:1,name:'铜短剑'}]}}))
  expect(()=>work()).toThrow('投料')
})
it('回收与熔炼分步扣料，不返精髓、不退旧件、不跨档和重复领取',()=>{
  learn(50)
  useItems.setState({items:[item('A'),item('B'),item('C')]})
  for(const id of ['A','B','C'])commitSmithWork(work({mode:'salvage',itemId:id}))
  const [stack]=inventory().items
  expect(stack).toMatchObject({quantity:3,name:'废钢',gradeDesc:'紫色'})
  const q=work({mode:'melt',itemId:stack.id})
  commitSmithWork(q)
  expect(inventory().items).toHaveLength(1)
  expect(inventory().items[0]).toMatchObject({quantity:1,name:'回收坯',gradeDesc:'紫色'})
  expect(()=>commitSmithWork(q)).toThrow()
})
it('写回失败回滚扣费、耗材及职业进度',()=>{
  learn()
  inventory().updateItem('A',{durability:'0/22'})
  const q=work({supplyId:'M'})
  const before=inventory()
  vi.spyOn(before,'updateItem').mockImplementation(()=>{})
  expect(()=>commitSmithWork(q)).toThrow()
  expect(inventory().items).toEqual(before.items)
  expect(inventory().currency).toEqual(before.currency)
  expect(smithState()?.works.repair).toBeUndefined()
})
it('原伤只按存根和同源料复原，不改耐久或添加额外工艺',()=>{
  learn()
  expect(()=>work({mode:'restore'})).toThrow('原伤')
  inventory().updateItem('A',{smith:{...stamp(''),scar:{name:'裂纹',material:'精铁锭',effect:'巡桥短剑'}}})
  commitSmithWork(work({mode:'restore',supplyId:'M'}))
  expect(main().smith?.effect).toBe('巡桥短剑')
  expect(main().smith?.scar).toBeUndefined()
  expect(main().durability).toBe('46/80')
})
it('同档分堆逐项预览，跳过锁定和低档材料，不会混用具名核心',()=>{
  learn()
  useItems.setState({items:[material('金属碎片'),{...material('金属碎片',3),id:'L',locked:true},
    {...material('金属碎片',3),id:'D',gradeDesc:'白色'},{...material('金属碎片',3),id:'N'}]})
  const q = work({mode:'melt',itemId:'M'})
  expect(q.remove).toBe('金属碎片〔M〕 × 1、金属碎片〔N〕 × 2')
  commitSmithWork(q)
  expect(inventory().items.map(it=>it.quantity)).toEqual([3,3,1,1])
  expect(inventory().items.at(-1)).toMatchObject({name:'回收坯',gradeDesc:'紫色'})
})
it('熔炼优先指定堆，跳过同档异效、不同品级标记与已锁批次，回执逐个编号记录',()=>{
  learn()
  const first=material('金属碎片')
  const stock=[{...first,id:'E',effect:'供任务触发',quantity:4},{...first,id:'G',gradeDesc:'紫色·限定',quantity:2},
    {...first,id:'F',quantity:2},{...first,id:'P',quantity:1},{...first,id:'Q',quantity:3},first]
  useLocks.getState().lock(lkItemField('F','quantity'))
  useItems.setState({items:stock})
  const q=work({mode:'melt',itemId:'M'})
  expect(q.remove).toBe('金属碎片〔M〕 × 1、金属碎片〔P〕 × 1、金属碎片〔Q〕 × 1')
  commitSmithWork(q)
  const rows=inventory().items
  expect(rows.slice(0,3)).toEqual(stock.slice(0,3))
  expect(rows.slice(3)).toMatchObject([{id:'Q',quantity:2},{name:'回收坯',gradeDesc:'紫色',quantity:1}])
  expect(inventory().panelEvents.at(-1)?.items.map(r=>[r.id,r.delta,r.left]))
    .toEqual([['P',-1,0],['Q',-1,2],['M',-1,0],[rows.at(-1)!.id,1,1]])
  expect(()=>commitSmithWork(q)).toThrow()
})
it('公用工坊已预留的第二堆也不能进入锻造炉，未预留的后续堆可用',()=>{
  learn()
  const first=material('废钢')
  const stock=[first,{...first,id:'second',quantity:3},{...first,id:'third',quantity:3}]
  useItems.setState({items:stock})
  useCraft.setState(s=>({session:{...s.session,inputs:[craftInputOf(first,3)]}}))
  expect(()=>work({mode:'melt',itemId:'second'})).toThrow('投料')
  commitSmithWork(work({mode:'melt',itemId:'third'}))
  expect(inventory().items).toMatchObject([stock[0],stock[1],{name:'回收坯',quantity:1}])
})
it('同属性回料不足不能挪用同名异效材料，不发货、不记进度',()=>{
  learn()
  const first=material('废钢',2)
  useItems.setState({items:[first,{...first,id:'Y',effect:'免疫火焰'}]})
  const before=inventory()
  expect(()=>work({mode:'melt',itemId:'M'})).toThrow('3 份')
  expect(inventory()).toBe(before)
  expect(smithState()?.works.melt).toBeUndefined()
})
it('工单预览后材料被原位换效不能沿用旧报价',()=>{
  learn()
  const first=material('废钢',3)
  useItems.setState({items:[first]})
  const q=work({mode:'melt',itemId:'M'})
  first.effect='剧情委托'
  expect(()=>commitSmithWork(q)).toThrow()
  expect(inventory().items).toEqual([first])
  expect(smithState()?.works.melt).toBeUndefined()
})
it('采购只显示同款可用库存，补满原组后另开编号，费用和收据各记一次',()=>{
  learn()
  const supply=()=>smithStock(smithState()!,0)[0]
  const {name,price}=supply()
  const raw:Item={id:'old',name,gradeDesc:'白色',category:'材料',quantity:9998,addedAt:1,equipped:false,
    effect:'锻造工坊用料',tags:['锻造用料']}
  const stock=[{...raw,id:'high',gradeDesc:'紫色'},{...raw,id:'other',effect:'古代锻造'}, {...raw,id:'key',locked:true},raw]
  useItems.setState({items:stock})
  expect(supply().available).toBe(9998)
  const rev=smithState()!.revision
  const buy=()=>smithAct(rev,'buy',name,'3',String(price))
  buy()
  expect(()=>buy()).toThrow()
  expect(supply().available).toBe(10001)
  expect(inventory().items).toMatchObject([...stock.slice(0,3),{id:'old',quantity:9999},{name,gradeDesc:'白色',quantity:2}])
  const receipt=inventory().panelEvents.at(-1)!
  expect(receipt.items.map(i=>[i.id,i.delta])).toEqual([['old',1],[inventory().items.at(-1)!.id,2]])
  expect(receipt.coins).toMatchObject([{name:'乐园币',delta:-3*price,left:100000-3*price}])
})
it('熔炼成品保留同名异品级和已满堆，写入失败回滚全部材料和回执',()=>{
  learn()
  const first=material('废钢',2)
  const old:Item={id:'full',name:'回收坯',category:'材料',gradeDesc:'紫色',quantity:9999,
    effect:'同档破损复原或改型使用，不能替代命名核心。',tags:['锻造回收'],equipped:false,addedAt:1}
  const stock=[old,{...old,id:'other',gradeDesc:'白色',quantity:8},first,{...first,id:'second'}]
  useItems.setState({items:stock})
  const make=()=>commitSmithWork(work({mode:'melt',itemId:'M'}))
  const before=inventory()
  const add=vi.spyOn(before,'addItem').mockImplementationOnce(()=>{})
  expect(make).toThrow()
  expect(inventory().items).toEqual(stock)
  expect(inventory().panelEvents).toEqual(before.panelEvents)
  expect(smithState()?.works.melt).toBeUndefined()
  add.mockRestore()
  make()
  expect(inventory().items).toMatchObject([stock[0],stock[1],{id:'second',quantity:1},{name:'回收坯',gradeDesc:'紫色',quantity:1}])
})
it('领取宗师原伤样件，按工会存根完成无损复原，写回执且不能重复领取',()=>{
  learn()
  smithAct(smithState()!.revision,'commission','scar')
  const shoulder=inventory().items.find(it=>it.smith?.scar)!
  const part=inventory().items.find(it=>it.name==='同源肩片')!
  const q=work({mode:'restore',itemId:shoulder.id,supplyId:part.id})
  commitSmithWork(q)
  const repaired=inventory().items.find(i=>i.id===shoulder.id)!
  expect(repaired.smith?.effect).toBe('折沿护肩')
  expect(repaired.durability).toBe(shoulder.durability)
  expect(inventory().items.find(i=>i.id===part.id)).toBeUndefined()
  expect(inventory().panelEvents.at(-1)?.facts?.[0].text).toContain('原伤修复')
  expect(()=>smithAct(smithState()!.revision,'commission','scar')).toThrow()
})
it('锻造物真实养护后穿戴，耐候委托只结算一次，护油不能重复使用',()=>{
  learn()
  inventory().updateItem('A',{smith:stamp()})
  inventory().updateItem('M',{name:'刃油'})
  commitSmithWork(work({mode:'maintain',supplyId:'M'}))
  inventory().equipItem('A','weapon:main')
  expect(smithAct(smithState()!.revision,'commission','load','A')).toContain('抵消 5')
  expect(main().durability).toBe('46/80')
  expect(main().smith?.care).toBeUndefined()
  expect(()=>smithAct(smithState()!.revision,'commission','load','A')).toThrow()
})
