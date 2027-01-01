import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useMisc } from '../store/miscStore'
import { useNpc } from '../store/npcStore'
import { useItems, type InventoryItem } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { subProfMastery, migrateSubProfTreeProgress, useSubProfTree } from '../store/subProfTreeStore'
import { masteryCoinCost } from './skillUpgrade'
import { allTreePool } from './treePool'
import { enchantDraft, enchantState, enchantTransaction, enrollEnchant, studyEt } from './enchant'
import { enchantCareerAct, examInfo, enchantContext, projectInfo, type CareerAction } from './enchantCareer'
import { ENCHANT_EXAMS, ENCHANT_MENTORS, ENCHANT_PROJECTS } from './enchantCareerLessons'
import { ferryChoices, storyTools } from './enchantCareerFerry'
import type { EnchantMark, EnchantBranch } from './enchantTypes'
import { commitEnchant, quoteEnchant } from './enchantWork'
import { enchantKit } from './enchantCombat'

const reset=[useItems,useCharacters,useSubProfTree,useCombat,useMisc,useNpc].map(store=>{
  const init=store.getState()
  return ()=>store.setState(init as never,true)
})
beforeEach(()=>{
  useCharacters.setState({characters:{}})
  useCharacters.getState().addSubProfession('B1',{name:'炼金术',tier:'熟练',progress:26})
  useSubProfTree.setState({progress:{}})
  useItems.setState({items:[],currency:{乐园币:438000,技能点:0,黄金技能点:0,灵魂钱币:0},panelEvents:[]})
  useMisc.setState({worldName:'营地',worldTime:'',paradiseTime:'',turnCount:0,weather:''})
  useNpc.setState({npcs:{}})
})
afterEach(()=>{vi.restoreAllMocks();reset.forEach(fn=>fn())})
const state=()=>enchantState()!
const act=(a:CareerAction)=>enchantCareerAct(state().revision,a)
const money=()=>useItems.getState().currency.乐园币
const spent=()=>subProfMastery('附魔').spent
const pass=(i:number,review=false)=>{
  if(!examInfo(state(),i).ready)act({type:'practice',index:i})
  return act({type:'exam',index:i,answer:ENCHANT_EXAMS[i].correct,review})
}
const ferry=(key:string)=>act({type:'ferry',key})
const route=(name:string)=>ferryChoices(state()).find(x=>x.id.startsWith(name+'|'))!.id
const shift=(n=5)=>useMisc.setState(m=>({turnCount:m.turnCount+n}))
function roundTrip(){
  const {progress,trees}=useSubProfTree.getState()
  const p=migrateSubProfTreeProgress(JSON.parse(JSON.stringify(progress.B1)),trees)
  expect(p.enchant).toEqual(state())
  useSubProfTree.setState({progress:{B1:p}})
}
function advance(){
  enrollEnchant()
  for(const [ids,pay,expected] of [
    [[0,1],1,60],[[2,3],2,140],[[4,5,6],3,260],[[7,8,9],4,400]
  ] as const){
    ids.forEach(i=>pass(i))
    for(let i=0;i<pay;i++)act({type:'train',pay:'coin',fee:masteryCoinCost(spent(),1)})
    expect(spent()).toBe(expected)
  }
}
function learn(id:string){
  if(!state().known.includes(id))studyEt(id,'claim',state().revision)
  studyEt(id,'sample',state().revision)
  studyEt(id,'verify',state().revision)
}
function equipment(id='刀'):InventoryItem{
  return {id,name:'同名钩刀',category:'武器',equipped:false,quantity:1,gradeDesc:'蓝色',durability:'30/30',effect:'无',tags:[],addedAt:0}
}
function setSeal(effect:string,extra:Partial<EnchantMark>={}){
  const seal:EnchantMark={id:effect,name:'试用签',author:'匠人',revision:1,effect,held:0,charges:1,active:true,bound:'签',...extra}
  useItems.setState({items:[{...equipment('签'),category:'饰品',name:'挂签',equipped:true,enchant:{seal}}]})
}
it('十项实作加十段进修到宗师，不占主树潜能，不发样品，不调用模型',()=>{
  const before=allTreePool('B1'),alchemy=subProfMastery('炼金术').spent
  const fetcher=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('不需要联网'))
  advance()
  roundTrip()
  expect(state().exams).toEqual([0,1,2,3,4,5,6,7,8,9])
  expect(spent()).toBe(400)
  expect(money()).toBe(0)
  expect(allTreePool('B1')).toEqual(before)
  expect(subProfMastery('炼金术').spent).toBe(alchemy)
  expect(useItems.getState().items).toEqual([])
  expect(fetcher).not.toHaveBeenCalled()
  expect(()=>pass(0)).toThrow()
  expect(()=>act({type:'train',fee:0,pay:'coin'})).toThrow()
})
it('无登记、错答、过期提交、战中、暂停和跨档均不能领奖',()=>{
  expect(enchantContext('附魔')).toBe('')
  expect(()=>enchantCareerAct(0,{type:'practice',index:0})).toThrow()
  enrollEnchant()
  expect(()=>pass(3)).toThrow()
  expect(()=>act({type:'mentor',index:0})).toThrow()
  act({type:'practice',index:0})
  const rev=state().revision
  expect(()=>act({type:'exam',index:0,answer:0})).toThrow()
  expect(()=>pass(0,true)).toThrow()
  expect(spent()).toBe(0)
  pass(0)
  expect(()=>enchantCareerAct(rev,{type:'exam',index:0,answer:1})).toThrow()
  expect(()=>act({type:'train',pay:'coin',fee:0})).toThrow()
  enchantTransaction('暂停研习',s=>{s.pause=true;return '暂停'})
  expect(enchantContext('委托')).toBe('')
  expect(()=>ferry('take')).toThrow()
  enchantTransaction('恢复研习',s=>{s.pause=false;return '恢复'})
  useCombat.setState(s=>({battle:{...s.battle,active:true}}))
  expect(()=>pass(1)).toThrow()
  expect(spent()).toBe(20)
})
it('旧档高熟练可以只复核原有技艺，不重复计入熟练与实作',()=>{
  useCharacters.getState().addSubProfession('B1',{name:'附魔',tier:'大师',progress:40})
  const old=spent()
  expect(old).toBe(310)
  enrollEnchant()
  for(let i=0;i<7;i++)pass(i,true)
  roundTrip()
  expect(spent()).toBe(old)
  expect(state().career?.waivers).toHaveLength(7)
  expect(()=>pass(0)).toThrow()
})
it('六门评议独立于师徒身份，需交作正确并回访',()=>{
  advance()
  ENCHANT_MENTORS.forEach((m,index)=>{
    act({type:'mentor',index})
    expect(()=>act({type:'mentor',index,answer:1-m.correct})).toThrow()
    act({type:'mentor',index,answer:m.correct})
    act({type:'mentor',index})
    expect(state().mentors[m.name]).toBe(3)
    expect(()=>act({type:'mentor',index})).toThrow()
  })
  expect(enchantContext('帮我铸造一件铁甲')).toBe('')
  expect(enchantContext('回访师承')).toContain('非亲传')
})
it('三脉封签终考分别解锁，复验扣时段，归宿与材料不能重复领',()=>{
  advance()
  const branches:EnchantBranch[]=['q','n','f']
  for(const [n,branch] of branches.entries()){
    expect(projectInfo(state(),branch).block).toContain('验收')
    shift()
    learn(branch+'4')
    act({type:'project',branch})
    expect(()=>act({type:'project',branch:branches[(n+1)%3]})).toThrow()
    for(const t of ENCHANT_PROJECTS[branch].tests){
      expect(()=>act({type:'project',branch,answer:1-t.correct})).toThrow()
      if(!enchantDraft().slots){
        expect(()=>act({type:'project',branch,answer:t.correct})).toThrow()
        shift()
      }
      act({type:'project',branch,answer:t.correct})
    }
    const grant=(['私藏','授徒','授权工会'] as const)[n]
    act({type:'project',branch,grant})
    expect(()=>act({type:'project',branch,grant})).toThrow()
    expect(state().known).toContain(branch+'5')
    roundTrip()
  }
  expect(state().masters).toEqual(branches)
  expect(useItems.getState().items.map(it=>it.name)).toEqual(['空白印芯'])
})
it('实物委托只动选中的刀与封格。再次消费过期工单被拒绝，剩余战斗格仍可用',()=>{
  enrollEnchant()
  learn('n1')
  useItems.setState({items:[equipment(),equipment('乙')]})
  commitEnchant(quoteEnchant({action:'inscribe',plan:'n1',body:'乙',reserve:1}))
  useItems.getState().updateItem('乙',{equipped:true})
  ferry('take');ferry('ask');ferry('enter')
  const key=route('cut')
  const stock=()=>useItems.getState().items
  const before=money(),rev=state().revision
  useItems.getState().updateItem('乙',{locked:true})
  expect(()=>ferry(key)).toThrow()
  useItems.getState().updateItem('乙',{locked:false})
  expect(ferry(key)).toContain('冻结')
  expect(money()).toBe(before+700)
  expect(()=>enchantCareerAct(rev,{type:'ferry',key})).toThrow()
  expect(()=>ferry(key)).toThrow()
  expect(stock()[0].enchant).toBeUndefined()
  expect(stock()[1].enchant?.foil).toMatchObject({held:0,charges:1})
  expect(enchantKit(stock()).enchantKit?.foil?.charges).toBe(1)
  roundTrip()
  ferry('refuse');ferry('review')
  expect(state().career?.ferry?.step).toBe('结单')
  expect(enchantContext('祁岑的委托')).toContain('冻结')
})
it('无材料的守闸要多一轮正文，退单不能冒领奖励',()=>{
  enrollEnchant()
  ferry('take');ferry('enter');ferry('crank')
  expect(()=>ferry('hold')).toThrow()
  shift(1)
  expect(ferry('hold')).toContain('迟到')
  expect(money()).toBe(438310)
  expect(()=>ferry('return')).toThrow()
})
it('受托人、天气、航图和原始存量全部复核',()=>{
  enrollEnchant()
  ferry('take');ferry('enter')
  setSeal('f2')
  expect(()=>route('guide')).toThrow()
  useMisc.setState({weather:'浓雾'})
  ferry('survey')
  const key=route('guide')
  useMisc.setState({weather:'晴'})
  expect(()=>ferry(key)).toThrow()
  setSeal('f3',{delegate:'旅客',stored:'ice'})
  expect(()=>route('agent')).toThrow()
  setSeal('f3b',{delegate:'祁岑',stored:'ice'})
  ferry(route('agent'))
  expect(state().flags).toContain('祁岑申请')
  expect(useItems.getState().items[0].enchant?.seal?.stored).toBeUndefined()
  expect(useItems.getState().items[0].enchant?.seal?.charges).toBe(0)
})
it('码头简本只许两位不同学徒复刻低灯，不能重复领、转传或复制实物',()=>{
  advance()
  enchantTransaction('此前工艺',s=>{s.learned.f2b=100;s.made.f2b=1;return '已有低灯'})
  setSeal('f5b',{charges:2})
  const teach=(pupil:string,source='f2b')=>act({type:'teach',key:storyTools()[0].key,source,pupil})
  expect(()=>teach('南岸见习生','f1')).toThrow()
  teach('南岸见习生')
  expect(()=>teach('南岸见习生')).toThrow()
  teach('船坞领班')
  expect(storyTools()).toEqual([])
  expect(useItems.getState().items).toHaveLength(1)
  expect(state().career?.pupils).toEqual(['南岸见习生','船坞领班'])
})
it('受托人离场或失去行动能力不能冒领，改走其他路线后保留未动用的封格',()=>{
  enrollEnchant()
  ferry('take');ferry('enter')
  setSeal('f3b',{delegate:'祁岑',stored:'fire'})
  const action=route('agent')
  useNpc.getState().upsertNpc('C210',{name:'祁岑',status:'重伤',onScene:true})
  expect(()=>ferry(action)).toThrow()
  useNpc.getState().upsertNpc('C210',{status:'一切正常',onScene:false})
  expect(()=>ferry(action)).toThrow()
  ferry('crank');ferry('transfer')
  expect(state().flags).not.toContain('祁岑申请')
  expect(useItems.getState().items[0].enchant?.seal).toMatchObject({charges:1,stored:'fire'})
  expect(money()).toBe(438000)
})
it.each([['n1b',2,'cut'],['n2b',1,'light'],['n5b',1,'relay']] as const)('特殊封箔 %s 在战后能启用并只消耗预留格', (effect,held,key)=>{
  enrollEnchant()
  const foil:EnchantMark={id:effect,name:'工坊印',effect,revision:2,bound:'刀',held,charges:0,used:true,active:false,author:'匠人',target:'shield',weather:'rain'}
  useItems.setState({items:[{...equipment(),equipped:true,enchant:{foil}}]})
  ferry('take');ferry('enter')
  ferry(route(key))
  expect(useItems.getState().items[0].enchant?.foil).toMatchObject({revision:3,held:0,charges:0})
  expect(storyTools()).toEqual([])
  expect(state().flags).toContain('出勤:'+effect)
})
it('同名旧单、锁定、重复编号或寄件被换后均不能核销，门岗收据不能冒充人物身份证明',()=>{
  enrollEnchant();ferry('take')
  setSeal('f1b')
  const key=route('sign')
  const item=useItems.getState().items[0]
  // 物品 facade 对同一编号会在 setState 后立即去重，工单只见到单件。
  useItems.setState({items:[item,{...item}]})
  expect(storyTools()).toHaveLength(1)
  useItems.setState({items:[{...item,id:'同名替身'}]})
  expect(()=>ferry(key)).toThrow()
  useItems.setState({items:[{...item,archived:true}]})
  expect(()=>ferry(key)).toThrow()
  useItems.setState({items:[item]})
  ferry(key);ferry('enter');ferry('crank');shift(1);ferry('hold')
  setSeal('f4b')
  expect(()=>route('guest')).toThrow()
  ferry(route('cargo'))
  expect(state().career?.ferry?.audit).toContain('货物来路')
  expect(useItems.getState().items[0].enchant?.seal?.charges).toBe(0)
})
it('海雾传本可传本人已复验的自创场景图，原版与稿件分开核验',()=>{
  advance()
  enchantTransaction('手绘作品',s=>{
    s.prints.push({id:'my-lamp',slot:'饰品',name:'叩浪灯',effect:'f2',tier:1,description:'雾中发青光',materials:[],author:'印者',source:'manual',version:1})
    s.learned['my-lamp']=100
    s.made.f2=1
    return '手绘已验收'
  })
  setSeal('f5')
  const teach=()=>act({type:'teach',key:storyTools()[0].key,source:'my-lamp',pupil:'南岸见习生'})
  expect(()=>teach()).toThrow()
  enchantTransaction('同版制作',s=>{s.made['my-lamp']=1;return '已制成品'})
  expect(teach()).toContain('叩浪灯')
  expect(storyTools()).toEqual([])
})
