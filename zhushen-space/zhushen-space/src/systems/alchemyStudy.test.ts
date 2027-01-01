import { beforeEach, afterEach, vi, expect, it } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { usePlayer } from '../store/playerStore'
import { useMisc } from '../store/miscStore'
import { useItems,type InventoryItem } from '../store/itemStore'
import { useLocks,lkItemField } from '../store/lockStore'
import { useCraft } from '../store/craftStore'
import { useGame } from '../store/gameStore'
import { subProfMastery, useSubProfTree, migrateSubProfTreeProgress } from '../store/subProfTreeStore'
import { alchemyDraft,alchemyState,alchemyStory,entryFor,saveAlchemy,BASE,PHARM,alchemyCertified,recordAlchemyBattle } from './alchemy'
import { studyOptions,commitStudy } from './alchemyStudy'
import { createWorkshop } from './craftSession'
import { playerMaxEp } from './playerVitals'
import { allTreePool } from './treePool'

const reset=[useCharacters,useItems,useSubProfTree,useGame,useMisc,useCraft,usePlayer,useLocks].map(st=>{
  const orig=st.getState()
  return ()=>st.setState(orig as never,true)
})
beforeEach(()=>{
  vi.spyOn(Math,'random').mockReturnValue(.5)
  useCharacters.setState({characters:{}})
  useSubProfTree.setState({progress:{}})
  useItems.setState({items:[],currency:{...useItems.getState().currency,乐园币:10_000_000},panelEvents:[]})
  usePlayer.setState(st=>({profile:{...st.profile,level:35}}))
  useGame.getState().refillPlayer(150,playerMaxEp())
  useCraft.getState().clearCraft()
})
afterEach(()=>{vi.restoreAllMocks();reset.forEach(f=>f())})
const act=(id:string)=>commitStudy(id,alchemyState()?.revision??0)
const turn=(n=5)=>useMisc.setState(st=>({turnCount:st.turnCount+n}))
const r=(id:string)=>entryFor(id,alchemyDraft())!
async function make(id:string){
  const w=createWorkshop(), x=r(id)
  expect(useCraft.getState().prepareLearned(x.prof,x.r.id)).toBeUndefined()
  expect(await w.runCraftPhase()).toEqual({ok:true})
  expect(w.confirmCraft()).toEqual({ok:true})
}
const first='低级精神力炸弹'
const raw=(id:string,gradeDesc='白色',qty=2):InventoryItem=>({
  id,name:'灵魂结晶（小）',category:'材料',gradeDesc,quantity:qty,equipped:false,addedAt:1,
  effect:'工坊材料 · 炼金原典',tags:['炼金材料'],
})
function paidCourse(items:InventoryItem[]){
  act('enter')
  const s=alchemyDraft()
  s.flags.push('择敌','撤销指令')
  saveAlchemy(s,'第二层')
  useItems.setState({items})
  return studyOptions().actions.find(a=>a.id==='second:true')!
}
it('研习同名材料先选品级与实际编号，锁定、异名和装备不能冒充材料',()=>{
  useLocks.getState().lock(lkItemField('field','effect'),'不可动')
  const a=paidCourse([raw('first','蓝色'),raw('selected'),raw('field'),{...raw('lock'),locked:true},
    {...raw('alt'),name:'灵魂结晶（-小）'},{...raw('sword'),category:'武器'}])
  expect(a.candidates?.map(i=>i.id)).toEqual(['first','selected'])
  expect(()=>act('second:true')).toThrow(/选择/)
  const before=useItems.getState().currency.乐园币
  const item=useItems.getState().items[1]
  commitStudy(a.id,alchemyState()!.revision,item)
  expect(useItems.getState().items.map(i=>i.quantity)).toEqual([2,1,2,2,2,2])
  expect(useItems.getState().currency.乐园币).toBe(before-10000)
})
it.each(['替换','锁定','重复'])('研习选择后实物发生%s，不能换扣另一组或扣费',change=>{
  const a=paidCourse([raw('first'),raw('old')])
  const original=a.candidates![1]
  if(change==='替换')useItems.getState().updateItem('old',{gradeDesc:'蓝色'})
  if(change==='锁定')useLocks.getState().lock(lkItemField('old','quantity'),2)
  // 直接注入损坏旧档，绕过常规写入时的重复编号整理。
  if(change==='重复')useItems.getState().items.push({...original})
  const before=useItems.getState()
  expect(()=>commitStudy(a.id,alchemyState()!.revision,original)).toThrow()
  expect(useItems.getState().currency).toEqual(before.currency)
  expect(useItems.getState().items).toEqual(before.items)
  expect(alchemyState()?.flags).not.toContain('药剂基础')
})
it('领料能跨越满组，并且只填同品级同效果组',()=>{
  act('enter');act('primer');act('learn:'+first)
  const old={...raw('white','白色',9998),name:'念辉'}
  useItems.setState({items:[{...old,id:'blue',gradeDesc:'蓝色'},{...old,id:'effect',effect:'试料'},old]})
  act('gift:'+first)
  const rows=useItems.getState().items.filter(i=>i.name==='念辉')
  expect(rows.map(i=>i.quantity)).toEqual([9998,9998,9999,1])
  expect(new Set(rows.map(i=>i.id)).size).toBe(4)
  expect(rows[3]).toMatchObject({gradeDesc:'白色',effect:old.effect})
})
it('购买一炉时第二项入库失败，完整撤销已收材料与费用',()=>{
  act('enter');act('primer');act('learn:'+first)
  const before=useItems.getState()
  const add=before.addItem
  useItems.setState({addItem:(item,...args)=>{if(item.name!=='念辉')add(item,...args)}})
  expect(()=>act('buy:1:'+first)).toThrow(/入库/)
  expect(useItems.getState().items).toEqual(before.items)
  expect(useItems.getState().currency).toEqual(before.currency)
})
it('旧档空白预览、剧情与战斗均不入职，课程指令不能跳过手选',()=>{
  expect(studyOptions().actions.map(a=>a.id)).toEqual(['enter','mentor'])
  expect(alchemyStory('请药师翻开炼金秘典')).toBe('')
  recordAlchemyBattle(['造物出战'])
  expect(()=>act('primer')).toThrow()
  expect(useSubProfTree.getState().progress.B1).toBeUndefined()
  expect(useCharacters.getState().characters.B1).toBeUndefined()
})
it('从空白账号打通点亮 → 领料 → 工坊 → 靶场 → 第二层，重复与过期提交被拒绝',async()=>{
  const before=allTreePool('B1')
  act('enter')
  expect(()=>commitStudy('enter',0)).toThrow()
  expect(()=>act('learn:'+first)).toThrow()
  act('primer');act('learn:'+first)
  expect(allTreePool('B1').spent).toBe(before.spent+5)
  expect(subProfMastery(BASE).spent).toBe(5)
  act('gift:'+first)
  await make(first)
  const it=useItems.getState().items.find(i=>i.alchemy)!
  expect(alchemyCertified(it)).toBe(true)
  expect(r(first).r.progress).toBe(35)
  act('target');act('abort');act('second:false')
  act('learn:低级炼金秘药');act('pass:0')
  expect(subProfMastery(BASE).spent).toBe(25)
  expect(()=>act('pass:0')).toThrow()
  expect(useItems.getState().items.filter(i=>i.alchemy)).toHaveLength(0)
  const stored=useSubProfTree.getState()
  expect(migrateSubProfTreeProgress(JSON.parse(JSON.stringify(stored.progress.B1)),stored.trees).alchemy).toEqual(alchemyState())
  expect(alchemyStory('药剂学')).toContain('低级炼金秘药')
})
it('老角色可复核，无需炸弹，不吞旧图纸或专精，另一棵树不受影响',()=>{
  const c=useCharacters.getState()
  c.addRecipe('B1',BASE,{id:'old',name:'初级治疗药剂',progress:100,specialty:'economy'})
  c.addRecipe('B1','锻造',{id:'iron',name:'旧刀'})
  const before=useCharacters.getState().characters.B1.subProfessions
  act('enter');act('review:old');act('learn:低级炼金秘药')
  expect(useCharacters.getState().characters.B1.subProfessions?.[0].recipes[0]).toEqual(before![0].recipes[0])
  expect(useCharacters.getState().characters.B1.subProfessions?.[1]).toEqual(before![1])
  expect(alchemyState()?.pp).toBe(0)
  expect(()=>act('learn:炼金渡鸦')).toThrow()
})
it('随师路线可从零拿药方，药剂学独立进修，母树不登记',async()=>{
  act('mentor');act('learn:低级炼金秘药');act('gift:低级炼金秘药')
  await make('低级炼金秘药')
  act('exam:0:0');act('study:药剂学coin')
  expect(subProfMastery(PHARM).spent).toBe(40)
  expect(subProfMastery(BASE).spent).toBe(0)
  expect(r('低级炼金秘药').prof).toBe(PHARM)
  expect(()=>act('learn:'+first)).toThrow()
  expect(()=>act('split')).toThrow()
})
it('借书不发图，首段需五天，442 只能整合，末印方可学造物',()=>{
  act('enter')
  useSubProfTree.getState().addSubProfMastery('B1',BASE,400)
  const s=alchemyDraft()
  s.flags.push('借阅秘典','树贤者','生物进阶','药剂进阶','植物调和篇')
  s.made['活力药液']=1;s.bomb='精密操控'
  saveAlchemy(s,'复核')
  act('read:1:32')
  turn(20)
  expect(()=>act('read:1:93')).toThrow()
  turn()
  act('read:1:93')
  for(const step of ['1:198','1:275','2:1','3:120','3:327','4:230','4:527','5:212','5:442']){
    turn();act('read:'+step)
  }
  turn()
  expect(()=>act('read:5:680')).toThrow()
  act('course:整合')
  expect(()=>act('learn:沉默仆从')).toThrow()
  act('read:5:680');turn();act('read:5:853');act('learn:沉默仆从')
  expect(r('沉默仆从').r.progress).toBe(15)
  expect(()=>act('learn:隧掘仆从')).toThrow()
})
it('造物激活与召回使用同一批号，实战和外勤共扣三次，不能双持',async()=>{
  act('enter')
  useSubProfTree.getState().addSubProfMastery('B1',BASE,50)
  const s=alchemyDraft();s.flags.push('树贤者');saveAlchemy(s,'授业')
  act('learn:炼金渡鸦');act('buy:2:炼金渡鸦');await make('炼金渡鸦')
  const item=useItems.getState().items.find(i=>i.alchemy)!
  act('equip:'+item.id);act('scout');act('reconnect')
  const stocked=useItems.getState().items
  useItems.setState({items:[...stocked,{...item,id:'conflict'}]})
  expect(()=>act('recall')).toThrow(/批号/)
  expect(alchemyState()?.companion?.uses).toBe(1)
  useItems.setState({items:stocked})
  act('recall')
  const after=useItems.getState().items.filter(i=>i.alchemy)
  expect(after.length).toBe(1)
  expect(after[0].alchemy?.batch).toBe(item.alchemy?.batch)
  expect(after[0].alchemy?.uses).toBe(1)
  act('equip:'+after[0].id);recordAlchemyBattle(['造物出战 · 炼金渡鸦'])
  expect(alchemyState()?.active).toBeUndefined()
})
it('无图纸、属性不符、代币不足的失败操作不扣款或白领',()=>{
  act('enter')
  usePlayer.setState(st=>({profile:{...st.profile,level:1}}))
  const s=alchemyState()
  expect(()=>act('primer')).toThrow()
  expect(()=>act('course:植物调和篇')).toThrow()
  expect(alchemyState()).toEqual(s)
})
it('随师零炸弹零生物，五族、独立药学、鲜红母方到四次评审和 EX，全程不写炼金术',async()=>{
  act('mentor')
  useItems.setState(st=>({currency:{...st.currency,乐园币:1_000_000_000_000}}))
  const course=(name:string)=>{turn();act('course:'+name)}
  const learn=(name:string)=>act('learn:'+name)
  async function prepare(name:string,grade:number,times=1) {
    for(let i=0;i<times;i++){
      turn()
      useGame.getState().refillPlayer(150,playerMaxEp())
      useCraft.getState().clearCraft()
      act('buy:'+grade+':'+name)
      await make(name)
    }
  }
  async function build(name:string,g:number,times=1){
    learn(name);await prepare(name,g,times)
  }
  await build('低级炼金秘药',1,2)
  act('exam:0:0')
  for(let i=0;i<2;i++)act('study:药剂学coin')
  act('exam:1:0')
  for(let i=0;i<2;i++)act('study:药剂学coin')
  await prepare('低级炼金秘药',1,3)
  await build('中级炼金秘药',2,2)
  await build('高级炼金秘药',4)
  for(const [id,grade] of [['林荫药剂',2],['龙之力',2],['1号药剂',4],['燃烧药剂',4]] as const)await build(id,grade)
  act('case:true');course('药剂进阶');act('split');turn();act('exam:2:0')
  while(subProfMastery(PHARM).idx<3)act('study:药剂学coin')
  course('书库节选');course('进阶篇')
  await build('灵魂甘露',7,2)
  act('exam:3:0')
  act('name:白塔药师');course('短课');course('留样');course('同行复验')
  while(subProfMastery(PHARM).idx<4)act('study:药剂学coin')
  await build('鲜红秘药',10)
  course('原创方');act('exam:4:0')
  for(const [i,id] of ['鲜红秘药','太阳秘药','灵魂秘药','古龙秘药'].entries()){
    if(!entryFor(id,alchemyDraft()))learn(id)
    await prepare(id,14,4)
    act('log:'+id)
    const sample=useItems.getState().items.find(it=>it.alchemy?.id===id&&it.gradeDesc==='永恒')!
    expect(sample).toBeTruthy()
    for(let j=0;j<3;j++){turn();act('quality:'+sample.id+':'+j)}
    act('break:'+(95+i))
  }
  expect(alchemyState()?.rank).toBe(99)
  turn()
  for(let i=0;i<5;i++)act('duel:'+i+':0')
  act('apex:体壳承载')
  await build('极之体壳',10)
  const final=useItems.getState().items.find(it=>it.alchemy?.id==='极之体壳')!
  act('scene:'+final.id)
  expect(alchemyState()?.rank).toBe(100)
  expect(subProfMastery(BASE).spent).toBe(0)
  expect(alchemyState()?.original).toBe(false)
  expect(()=>act('scene:'+final.id)).toThrow()
},60000)
it('正式方不能被补录、剧情质变或同名自建方重写，手工改图时保留两份',async()=>{
  const c=useCharacters.getState()
  c.addRecipe('B1',BASE,{name:first,id:'archive',progress:91,materials:'旧材 ×1'})
  act('enter');act('primer')
  expect(()=>act('learn:'+first)).toThrow(/同名方/)
  c.addRecipe('B1',BASE,{name:first+'旧藏',id:'archive',progress:91})
  act('learn:'+first)
  const expected=r(first).r
  c.addRecipe('B1',BASE,{name:first,id:'other',progress:100,materials:'不用材料'})
  const {buildProfessions,planProfessions}=await import('./mvu/professions')
  const {data}=buildProfessions()
  const after=structuredClone(data) as {副职业:Record<string,{配方:Record<string,{材料:string;基础增量:number}>}>}
  after.副职业[BASE].配方[first].材料='伪造的改良记录'
  after.副职业[BASE].配方[first].基础增量=20
  planProfessions(data,after,'改良低级精神力炸弹')()
  expect(r(first).r).toEqual(expected)
  expect(useCharacters.getState().characters.B1.subProfessions![0].recipes[0].progress).toBe(91)
})
it('主修、撤离与师承只在本人确认后记录，剧情复读不重新发奖',()=>{
  act('enter')
  useSubProfTree.getState().addSubProfMastery('B1',BASE,250)
  act('main:药剂')
  act('order:研究');act('halt')
  expect(()=>act('escape')).toThrow()
  recordAlchemyBattle(['投掷 低级精神力炸弹'])
  act('escape')
  const reputation=alchemyState()!.reputation
  expect(alchemyState()!.flags).toContain('矿权')
  expect(()=>act('escape')).toThrow()
  expect(alchemyStory('撤离')).toContain('车队归来')
  expect(alchemyState()?.reputation).toBe(reputation)
  act('pause')
  expect(alchemyStory('我开始炼金')).toBe('')
})
it('改良阿波罗需真实原型、改型实作和评审，过期版本不得冒充新批次',async()=>{
  act('enter');act('primer')
  useSubProfTree.getState().addSubProfMastery('B1',BASE,400)
  const s=alchemyDraft();s.bomb='精密操控';saveAlchemy(s,'授课')
  for(const name of [first,'中级精神力炸弹','高级精神力炸弹','特级精神力炸弹']){
    act('learn:'+name)
    useCharacters.getState().bumpRecipe('B1',BASE,r(name).r.id,60)
  }
  const ap='太阳神·阿波罗'
  act('learn:'+ap)
  expect(()=>act('learn:烈阳之怒·阿波罗')).toThrow(/改型/)
  for(let i=0;i<5;i++){
    turn()
    if(i===4){act('log:'+ap);act('improve:'+ap)}
    useGame.getState().refillPlayer(150,playerMaxEp())
    act('buy:4:'+ap)
    await make(ap)
  }
  expect(useItems.getState().items.filter(i=>i.alchemy?.variant)).toHaveLength(1)
  act('course:改型评审');act('learn:烈阳之怒·阿波罗')
  expect(r('烈阳之怒·阿波罗').r.progress).toBe(15)
},30000)
