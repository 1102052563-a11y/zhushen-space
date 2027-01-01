import { beforeEach, afterEach, expect, it } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useItems, type InventoryItem } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { useCraft } from '../store/craftStore'
import { usePlayer } from '../store/playerStore'
import { useMisc } from '../store/miscStore'
import { useSubProfTree, ENCHANT_TREE,subProfMastery } from '../store/subProfTreeStore'
import { enchantActive,enchantState,enchantJob,enrollEnchant,studyEt,enchantTransaction } from './enchant'
import { quoteEnchant,commitEnchant,etCapacity,type EtOrder } from './enchantWork'
import { ENCHANT_PLANS } from './enchantCatalog'
import { enchantContext } from './enchantCareer'
import { drainSceneNotices } from './allocNotice'
import { prepareSubProfEvolution } from './subProfEvolution'
import { buildProfessions } from './mvu/professions'

const tree=useSubProfTree.getState,bag=useItems.getState
const reset=[useCharacters,useItems,useCombat,useCraft,usePlayer,useSubProfTree,useMisc].map(st=>{
 const init=st.getState()
 return ()=>st.setState(init as never,true)
})
const make=(id:string,category:InventoryItem['category']='武器',name='钩刀'):InventoryItem=>({
 addedAt:1,id,name,gradeDesc:'史诗级',quantity:1,equipped:false,effect:'原词条',tags:[],category,durability:'80/100',enhanceLevel:7
})
const item=(id:string)=>bag().items.find(i=>i.id===id)!
const go=(o:EtOrder)=>commitEnchant(quoteEnchant(o))
const rev=()=>enchantState()!.revision
const slots=()=>enchantState()!.slots
function frost(){
 enrollEnchant()
 studyEt('n1','sample',rev())
 studyEt('n1','verify',rev())
}
function skilled(){
 enrollEnchant()
 tree().addSubProfMastery('B1','附魔',400)
 enchantTransaction('台架预置',s=>{
  s.exams=Array.from({length:10},(_,i)=>i)
  s.masters=['q','n','f']
  for(const p of ENCHANT_PLANS){s.learned[p.id]=100;s.known.push(p.id)}
  return '已验收'
 })
}
beforeEach(()=>{
 useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
 useSubProfTree.setState({progress:{}})
 usePlayer.getState().setProfile({level:24,tier:'二阶',name:'学徒'})
 useItems.setState({items:[make('one'),make('two'),make('armor','防具','旧衣'),make('ring','饰品','挂坠')],currency:{...bag().currency,乐园币:1000000}})
})
afterEach(()=>{reset.forEach(f=>f());drainSceneNotices()})
it('三脉 31 节点。浏览、通用入树和发图均不登记',()=>{
 const t=tree().trees[ENCHANT_TREE]
 expect(t.nodes).toHaveLength(31)
 expect(t.branches.map(b=>b.name)).toEqual(['器纹师','赋能师','符契师'])
 tree().setActiveTree('B1',ENCHANT_TREE)
 expect(tree().rankUpNode('B1','et_core')).toBe(false)
 expect(()=>go({action:'inscribe',body:'one',plan:'n1'})).toThrow(/登记/)
 useCharacters.getState().addSubProfession('B1',{name:'附魔师',tier:'专家',progress:25})
 const old=subProfMastery('附魔').spent
 expect(old).toBeGreaterThan(130)
 useCharacters.getState().addRecipe('B1','附魔术',{id:'legacy',name:'留霜箔',progress:80,desc:'旧图'})
 expect(enchantActive()).toBe(false)
 expect(enchantContext('附魔')).toBe('')
 frost()
 expect(subProfMastery('附魔').spent).toBe(old)
 expect(enchantJob()?.recipes.find(r=>r.id==='legacy')).toMatchObject({progress:80,desc:'旧图'})
 expect(enchantJob()?.recipes).toHaveLength(2)
 expect(enchantState()?.learned.n1).toBe(80)
 expect(()=>enrollEnchant()).toThrow()
})
it('已登记后星图与工坊共用研究权，不能用未定型的星图直接造物',()=>{
 enrollEnchant()
 tree().grantBonusPP('B1',100)
 const active=tree().trees[ENCHANT_TREE]
 const path=active.nodes.filter(n=>n.branch==='q').sort((a,b)=>(a.layer||0)-(b.layer||0))
 expect(tree().progress.B1.ranks.et_core).toBe(1)
 for(const n of path.slice(1,3))expect(tree().rankUpNode('B1',n.id)).toBe(true)
 expect(enchantState()?.known).toContain('q1')
 expect(()=>go({action:'inscribe',body:'armor',plan:'q1'})).toThrow(/定型/)
 studyEt('q1','sample',rev());studyEt('q1','verify',rev())
 expect(enchantJob()?.recipes.filter(r=>r.enchantId==='q1')).toHaveLength(1)
 go({action:'inscribe',body:'armor',plan:'q1'})
 expect(item('armor').enchant?.rune?.author).toBe('学徒')
})
it('一图一次对照、时段和复练，不允许绕过熟练门槛',()=>{
 frost()
 expect(slots()).toBe(1)
 expect(()=>studyEt('n1','verify',rev())).toThrow()
 expect(()=>studyEt('n1b','claim',rev())).toThrow(/70/)
 studyEt('n1','practice',rev())
 expect(slots()).toBe(0)
 expect(enchantJob()?.recipes[0].progress).toBe(45)
 expect(()=>studyEt('n1','practice',rev())).toThrow()
})
it('同名装备精确选择，实际材料优先，报价失效不收费，重复提交只生效一次',()=>{
 frost()
 bag().addItem({...make('salt','材料','寒盐'),quantity:2},'production')
 const order:EtOrder={action:'inscribe',body:'two',plan:'n1',reserve:1}
 const a=quoteEnchant(order)
 expect(a.cost).toBe(180)
 bag().updateItem('one',{name:'改名'})
 expect(()=>commitEnchant(a)).toThrow(/变/)
 expect(item('salt').quantity).toBe(2)
 const b=quoteEnchant(order)
 commitEnchant(b)
 expect(()=>commitEnchant(b)).toThrow()
 expect(item('salt')).toBeUndefined()
 expect(item('one').enchant).toBeUndefined()
 expect(item('two')).toMatchObject({name:'钩刀',enhanceLevel:7,effect:'原词条',enchant:{foil:{charges:1,held:1,bound:'two'}}})
 expect(bag().currency.乐园币).toBe(999820)
})
it('同名异品级、异效果不混扣，低品级同批次优先，报价可识别',()=>{
 frost()
 for(const [id,gradeDesc,effect] of [['rare','史诗级','稀有'],['other','白色','变异'],['plain','白色','普通']]){
  bag().addItem({...make(id,'材料','寒盐'),gradeDesc,effect,quantity:id==='other'?1:2},'production')
 }
 const q=quoteEnchant({action:'inscribe',body:'two',plan:'n1'})
 expect(q.rows.join(' ')).toContain('〔plain〕 · 白色 · 普通')
 expect(q.cost).toBe(180)
 commitEnchant(q)
 expect(item('plain')).toBeUndefined()
 expect(item('other').quantity).toBe(1)
 expect(item('rare').quantity).toBe(2)
})
it('选材后同编号属性被原地替换需要重新报价，原币和材料不动',()=>{
 frost()
 bag().addItem({...make('salt','材料','寒盐'),quantity:2},'production')
 const q=quoteEnchant({action:'inscribe',body:'two',plan:'n1'})
 item('salt').enhanceLevel=8
 expect(()=>commitEnchant(q)).toThrow(/变/)
 expect(item('salt').quantity).toBe(2)
 expect(item('two').enchant).toBeUndefined()
 expect(bag().currency.乐园币).toBe(1000000)
})
it('批量封装按件分开，未登记持有人能装卸，不会触发研习',()=>{
 frost()
 go({action:'package',plan:'n1',count:2})
 const packs=bag().items.filter(i=>i.enchant?.packet)
 expect(packs).toHaveLength(2)
 useSubProfTree.setState({progress:{}})
 go({action:'install',body:'one',packet:packs[0].id,reserve:2})
 expect(item('one').enchant?.foil).toMatchObject({held:2,charges:0})
 expect(item(packs[0].id)).toBeUndefined()
 expect(enchantActive()).toBe(false)
 go({action:'remove',body:'one',channel:'foil'})
 expect(bag().items.filter(i=>i.enchant?.packet)).toHaveLength(2)
 expect(enchantState()).toBeUndefined()
})
it('破损、锁定、承载溢出和战斗拒绝，旧件可无损验材',()=>{
 skilled()
 bag().updateItem('one',{durability:undefined})
 expect(etCapacity(item('one'))).toBe(-1)
 go({action:'inspect',body:'one'})
 expect(etCapacity(item('one'))).toBe(4)
 expect(item('one').durability).toBeUndefined()
 go({action:'inscribe',body:'one',plan:'q3'})
 expect(()=>go({action:'inscribe',body:'one',plan:'n5'})).toThrow(/承载/)
 for(const patch of [{locked:true},{locked:false,durability:'0/30'},{durability:'5/5',equipped:true}]){
  bag().updateItem('two',patch)
  expect(()=>go({action:'inscribe',body:'two',plan:'n1'})).toThrow()
 }
 useCombat.setState({battle:{...useCombat.getState().battle,active:true}})
 expect(()=>go({action:'package',plan:'f1'})).toThrow(/战斗/)
})
it('成对器纹、切换和大师转写保持原匠与单一出战',()=>{
 skilled()
 go({action:'inscribe',body:'armor',plan:'q5'})
 go({action:'switch',body:'armor',channel:'rune'})
 expect(item('armor').enchant?.rune?.mode).toBe('rescue')
 go({action:'inscribe',body:'one',plan:'q3'})
 expect(item('armor').enchant?.rune?.active).toBe(false)
 go({action:'transfer',body:'two',from:'one',plan:'q3'})
 expect(item('one').enchant?.rune).toBeUndefined()
 expect(item('two').enchant?.rune).toMatchObject({active:true,bound:'two',effect:'q3'})
})
it('归还扣只转移一格，不可重复归还',()=>{
 skilled()
 go({action:'inscribe',body:'one',plan:'n1',reserve:1})
 go({action:'inscribe',body:'ring',plan:'f3b',donor:'one'})
 expect(item('one').enchant?.foil).toMatchObject({charges:0,held:1})
 expect(item('ring').enchant?.seal).toMatchObject({delegate:'祁岑',stored:'ice'})
 go({action:'return',body:'ring',channel:'seal'})
 expect(item('one').enchant?.foil?.charges).toBe(1)
 expect(()=>go({action:'return',body:'ring',channel:'seal'})).toThrow()
})
it('耗尽后当期重附计入一次耐久损耗，衬片可替代',()=>{
 frost()
 go({action:'inscribe',body:'one',plan:'n1'})
 const spent=()=>{bag().updateItem('one',{enchant:{foil:{...item('one').enchant!.foil!,used:true,charges:0}}});go({action:'remove',body:'one',channel:'foil'})}
 spent()
 go({action:'inscribe',body:'one',plan:'n1'})
 expect(item('one').durability).toBe('79/100')
 spent()
 go({action:'inscribe',body:'one',plan:'n1',lining:true})
 expect(item('one').durability).toBe('79/100')
})
it('正文与通用配方质变不能二次发放附魔熟练或改写工坊原图',()=>{
 frost()
 tree().addSubProfMastery('B1','附魔',50)
 expect(prepareSubProfEvolution('我制作了留霜箔，练习附魔')).toBeUndefined()
 expect(JSON.stringify(buildProfessions().data)).toContain('只读，实作由合成工坊结算')
 useCharacters.getState().bumpRecipe('B1','附魔','留霜箔',30)
 expect(enchantJob()?.recipes[0].progress).toBe(40)
})
it.each(ENCHANT_PLANS)('正式工单 $id · $name 适配目标并保持本体',p=>{
 skilled()
 const body=p.slot==='饰品'?'ring':p.slot==='武器'?'two':'armor'
 if(p.id.startsWith('f3'))go({action:'inscribe',plan:'n1',body:'one'})
 const prior=bag().currency.乐园币
 go({action:'inscribe',plan:p.id,body,donor:'one'})
 const ch=p.id[0]==='q'?'rune':p.id[0]==='f'?'seal':'foil'
 expect(item(body).enchant?.[ch]).toMatchObject({effect:p.id,bound:body,active:true})
 expect(bag().currency.乐园币).toBeLessThan(prior)
 expect(item(body).enhanceLevel).toBe(7)
 expect(enchantState()?.made[p.id]).toBe(1)
})
