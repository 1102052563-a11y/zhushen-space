import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useMisc } from '../store/miscStore'
import { useNpc } from '../store/npcStore'
import { useItems, type InventoryItem, type SocketedGem } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { subProfMastery, migrateSubProfTreeProgress, useSubProfTree } from '../store/subProfTreeStore'
import { allTreePool } from './treePool'
import { enrollJewel, jewelState, jewelTransaction, studyJewel } from './jewel'
import { jewelCareerAct, jewelCareerContext, jewelOffer, type JewelCareerAction } from './jewelCareer'
import { JEWEL_EXAMS, JEWEL_CASES, JEWEL_TEACHERS, JEWEL_PATHS, JEWEL_PROJECTS } from './jewelCareerLessons'
import { lampChoices } from './jewelCareerLamp'
import { convertJewelRough } from './jewelRough'
import { fee } from './jewelWorkCommon'
import type { JewelBranch } from './jewelTypes'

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
const state=()=>jewelState()!
const act=(a:JewelCareerAction)=>jewelCareerAct(state().revision,a)
const money=()=>useItems.getState().currency.乐园币
const spent=()=>subProfMastery('宝石工艺').spent
const items=()=>useItems.getState().items
const pass=(i:number,review=false)=>{
  if(state().career?.lab!==i)act({type:'practice',index:i})
  return act({type:'exam',index:i,answer:JEWEL_EXAMS[i].correct,review})
}
const lamp=(key:string)=>act({type:'lamp',key})
const choice=(kind:string)=>lampChoices(state()).find(x=>x.kind===kind)?.key
function roundTrip(){
  const {progress,trees}=useSubProfTree.getState()
  const p=migrateSubProfTreeProgress(JSON.parse(JSON.stringify(progress.B1)),trees)
  expect(p.jewel).toEqual(state())
  useSubProfTree.setState({progress:{B1:p}})
}
function learn(id:string){
  if(!state().known.includes(id))studyJewel(id,'claim',state().revision)
  studyJewel(id,'sample',state().revision)
  studyJewel(id,'verify',state().revision)
}
function advance(branch:JewelBranch){
  enrollJewel()
  for(let tier=0;tier<4;tier++){
    JEWEL_EXAMS.forEach((e,i)=>{if(e.tier===tier)pass(i)})
    learn(branch+(tier+1))
    JEWEL_CASES.forEach((j,index)=>{
      if(j.tier!==tier)return
      const answer=jewelOffer(index,branch).correct
      act({type:'take',index,branch})
      act({type:'deliver',index,branch,answer})
    })
    expect(spent()).toBe([60,140,260,400][tier])
  }
}
function prepareLamp(){
  enrollJewel()
  pass(0)
  useSubProfTree.getState().addSubProfMastery('B1','宝石工艺',380)
  lamp('take')
}
function socket(effect:string):SocketedGem{
  return {gemId:'A'+effect,name:'生命石',tier:'蓝色',slot:'防具',attr:'生命',statText:'生命+90',high:false,
    jewel:{uid:'石'+effect,kind:'stone',author:'学徒',effect}}
}
function armor(gem:SocketedGem):InventoryItem{
  return {id:'甲',name:'旧甲',category:'防具',equipped:true,gradeDesc:'蓝色',quantity:1,
    tags:[],addedAt:0,effect:'无',durability:'30/30',gems:[gem]}
}
it.each(JEWEL_PATHS)('走单脉 %s 即可十项实作、十次首验到宗师，不发封签件、不花钱、不占主树点',branch=>{
  const old=money(),pool=allTreePool('B1'),alchemy=subProfMastery('炼金术').spent
  const fetcher=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('不需要联网'))
  advance(branch)
  roundTrip()
  expect(state().masters).toEqual([])
  expect(state().exams).toHaveLength(10)
  expect(Object.values(state().career!.first!)).toEqual(Array(10).fill(branch))
  expect(money()).toBe(old)
  expect(allTreePool('B1')).toEqual(pool)
  expect(subProfMastery('炼金术').spent).toBe(alchemy)
  expect(items()).toEqual([])
  expect(fetcher).not.toHaveBeenCalled()
  expect(()=>pass(0)).toThrow()
  expect(()=>act({type:'take',index:0,branch})).toThrow()
})
it('无登记、错答、过期、未验主图、退件后提交、战中与暂停不进度',()=>{
  expect(jewelCareerContext('宝石')).toBe('')
  expect(()=>jewelCareerAct(0,{type:'practice',index:0})).toThrow()
  enrollJewel()
  expect(()=>pass(3)).toThrow()
  expect(()=>act({type:'mentor',index:0})).toThrow()
  act({type:'practice',index:0})
  const rev=state().revision
  expect(()=>act({type:'exam',index:0,answer:0})).toThrow()
  expect(()=>pass(0,true)).toThrow()
  pass(0)
  expect(()=>jewelCareerAct(rev,{type:'exam',index:0,answer:1})).toThrow()
  pass(1)
  expect(()=>act({type:'take',index:0,branch:'c'})).toThrow()
  learn('c1')
  act({type:'take',index:0,branch:'c'})
  expect(()=>act({type:'deliver',index:0,branch:'c',answer:1-jewelOffer(0,'c').correct})).toThrow()
  act({type:'returnCase'})
  expect(()=>act({type:'deliver',index:0,branch:'c',answer:jewelOffer(0,'c').correct})).toThrow()
  jewelTransaction('暂停研习',s=>{s.pause=true;return '暂停'})
  expect(jewelCareerContext('宝石')).toBe('')
  expect(()=>lamp('take')).toThrow()
  jewelTransaction('恢复研习',s=>{s.pause=false;return '恢复'})
  useCombat.setState(s=>({battle:{...s.battle,active:true}}))
  expect(()=>lamp('take')).toThrow()
  expect(spent()).toBe(40)
})
it('旧档可补实作，只复核旧艺时保留原熟练',()=>{
  useCharacters.getState().addSubProfession('B1',{name:'宝石工艺',tier:'大师',progress:40})
  const old=spent()
  expect(jewelCareerContext('宝石')).toBe('')
  enrollJewel()
  pass(0,true)
  expect(spent()).toBe(old)
  expect(state().career?.waived).toEqual([0])
  expect(()=>pass(0)).toThrow()
})
it('六位师承需各自答卷回访，三脉分考，正式制作前不可传艺',()=>{
  advance('c')
  expect(()=>act({type:'project',branch:'c'})).toThrow()
  JEWEL_TEACHERS.forEach((t,index)=>{
    act({type:'mentor',index})
    expect(()=>act({type:'mentor',index,answer:99})).toThrow()
    act({type:'mentor',index,answer:t.correct})
    act({type:'mentor',index})
    expect(state().mentors[t.name]).toBe(3)
    expect(()=>act({type:'mentor',index})).toThrow()
  })
  expect(()=>act({type:'protect',answers:[2,3]})).toThrow()
  act({type:'protect',answers:[3]})
  expect(()=>act({type:'protect',answers:[3]})).toThrow()
  expect(()=>act({type:'display',answer:1})).toThrow()
  JEWEL_PATHS.forEach(branch=>{
    if(branch!=='c')for(let i=1;i<=4;i++)learn(branch+i)
    const plan=branch+'5'
    expect(()=>learn(plan)).toThrow()
    act({type:'project',branch})
    expect(()=>act({type:'project',branch,grant:'隐名'})).toThrow()
    JEWEL_PROJECTS[branch].tests.forEach(t=>act({type:'project',branch,answer:t.correct}))
    act({type:'project',branch,grant:'隐名'})
    learn(plan)
    expect(()=>act({type:'teach',branch,plan})).toThrow()
    jewelTransaction('模拟工坊已交货',s=>{s.made[plan]=1;return '已完成一件'})
    act({type:'teach',branch,plan})
    expect(()=>act({type:'teach',branch,plan})).toThrow()
  })
  act({type:'display',answer:1})
  expect(()=>act({type:'display',answer:1})).toThrow()
  expect(jewelCareerContext('查师承')).toContain('潮痕之眼')
  expect(jewelCareerContext('路过广场')).toBe('')
  roundTrip()
})
it('远灯要授权、付拆费和装回，酬金与原石不可重复领取。佩戴回声记录不同事件',()=>{
  prepareLamp()
  useItems.setState({items:[armor(socket('s5'))]})
  const old=money()
  expect(()=>lamp('wrong')).toThrow()
  lamp('copy')
  lamp('identify')
  expect(()=>lamp('transfer')).toThrow()
  lamp('ask')
  lamp('transfer')
  expect(money()).toBe(old-fee('蓝色',.70))
  lamp('map')
  lamp('guide')
  lamp('trace')
  expect(()=>lamp('omit')).toThrow()
  lamp('repeat')
  lamp('sign-私传')
  expect(()=>lamp('cash')).toThrow()
  lamp('restore')
  lamp('cash')
  lamp('after')
  expect(money()).toBe(old-fee('蓝色',.70)+1200)
  expect(items()[0].gems?.[0].jewel?.echo).toEqual(['守约','复作','归还'])
  expect(()=>lamp('rough')).toThrow()
  expect(()=>lamp('cash')).toThrow()
  expect(jewelCareerContext('雾港')).toContain('已收 1200')
  roundTrip()
})
it('备用灯芯按原石和晶脂指纹实扣，余额不足原样保留，见证需要另过一轮',()=>{
  prepareLamp()
  const rough=convertJewelRough({name:'蓝石',gradeDesc:'蓝色',category:'宝石',gemAttr:'生命',gemSlot:'防具',
    effect:'生命+90',equipped:false,quantity:1,tags:['宝石']})
  const resin:InventoryItem={id:'脂',name:'晶脂',quantity:2,category:'材料',gradeDesc:'蓝色',effect:'透镜介质',equipped:false,tags:[],addedAt:0}
  useItems.setState({items:[{...rough,id:'备',addedAt:0},resin]})
  lamp('identify')
  const stale=choice('spare')!
  expect(stale).toBeTruthy()
  useItems.getState().updateItem('脂',{quantity:1})
  expect(()=>lamp(stale)).toThrow()
  const key=choice('spare')!
  const currency=useItems.getState().currency
  useItems.setState({currency:{...currency,乐园币:0}})
  expect(()=>lamp(key)).toThrow()
  expect(items()).toHaveLength(2)
  useItems.setState({currency})
  lamp(key)
  expect(items()).toHaveLength(0)
  expect(money()).toBe(currency.乐园币-fee('蓝色',.2))
  lamp('dark')
  lamp('wait')
  expect(()=>lamp('witness')).toThrow()
  useMisc.setState({turnCount:1})
  lamp('witness')
  lamp('repeat')
  lamp('sign-隐名')
  lamp('rough')
  expect(items()).toHaveLength(1)
  expect(items()[0].jewel?.kind).toBe('rough')
  expect(()=>lamp('rough')).toThrow()
})
it('快拆托只能借一枚真石，存档后暂停仍可取回，托架不返还',()=>{
  prepareLamp()
  lamp('identify')
  const g=socket('c1')
  useItems.setState({items:[{...armor({...g,jewelTray:'quick'}),equipped:false}]})
  lamp(choice('quick')!)
  expect(items()[0].gems??[]).toHaveLength(0)
  expect(state().career?.lamp?.loan?.jewel?.uid).toBe(g.jewel?.uid)
  roundTrip()
  jewelTransaction('暂停研习',s=>{s.pause=true;return '暂停'})
  lamp('takeBack')
  expect(items().filter(it=>it.jewel?.uid===g.jewel?.uid)).toHaveLength(1)
  expect(()=>lamp('takeBack')).toThrow()
  expect(state().career?.lamp?.step).toBe('点灯')
})
it('隐灯需要航图、灯号、在身、正确折损及唯一的有效宝石',()=>{
  prepareLamp()
  lamp('identify')
  lamp('clip')
  const stone=socket('c3')
  stone.jewel={...stone.jewel!,facet:'lamp',face:'lamp',normal:'生命+90',delta:18}
  stone.statText='生命+72'
  useItems.setState({items:[armor(stone)]})
  lamp('map')
  expect(choice('reflect')).toBeUndefined()
  lamp('signal')
  const exact=choice('reflect')
  expect(exact).toBeTruthy()
  useItems.getState().updateItem('甲',{equipped:false})
  expect(()=>lamp(exact!)).toThrow()
  useItems.setState({items:[armor({...stone,statText:'生命+90'})]})
  expect(choice('reflect')).toBeUndefined()
  useItems.setState({items:[armor(stone)]})
  lamp(choice('reflect')!)
  expect(state().flags).toContain('年轮:隐灯')
  expect(choice('reflect')).toBeUndefined()
  lamp('stop')
  lamp('take')
  lamp('identify')
  lamp('clip')
  lamp('map')
  lamp('signal')
  expect(choice('reflect')).toBeUndefined()
})
it('双段透镜护航后才取得回声母晶，可用实际补芯和换脂委托记满，原委托不重复发奖',()=>{
  prepareLamp()
  const lens:InventoryItem={id:'镜',name:'澄明透镜',quantity:1,category:'工具',gradeDesc:'蓝色',equipped:false,tags:[],addedAt:0,
    effect:'两段侵蚀防护',jewel:{kind:'lens',uid:'镜1',effect:'c4',uses:2,author:'学徒'}}
  useItems.setState({items:[lens]})
  lamp('copy')
  lamp('identify')
  lamp(choice('lens')!)
  expect(items()).toHaveLength(0)
  expect(choice('escort')).toBeUndefined()
  lamp('map')
  lamp('signal')
  lamp('escort')
  expect(state().career?.lamp?.route).toContain('两段')
  lamp('trace')
  lamp('repeat')
  lamp('sign-工会公版')
  lamp('rough')
  lamp('after')
  const before=money()
  useItems.setState({items:[armor(socket('s5')),...items(),{id:'脂',name:'晶脂',quantity:1,category:'材料',
    gradeDesc:'蓝色',effect:'透镜介质',equipped:false,tags:[],addedAt:0}]})
  const key=choice('wick')!
  expect(key).toBeTruthy()
  expect(choice('oil')).toBeUndefined()
  lamp(key)
  expect(()=>lamp(key)).toThrow()
  lamp(choice('oil')!)
  lamp(choice('checkLamp')!)
  expect(items()).toHaveLength(1)
  expect(items()[0].gems?.[0].jewel?.echo).toEqual(['补芯','换脂','校灯'])
  expect(money()).toBe(before)
  expect(lampChoices(state())).toEqual([])
})
