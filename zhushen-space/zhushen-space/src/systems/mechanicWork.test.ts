import { afterEach, beforeEach, expect, it } from 'vitest'
import { useSubProfTree, MECH_PROF } from '../store/subProfTreeStore'
import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useCraft } from '../store/craftStore'
import { useNpc } from '../store/npcStore'
import { moveNpcItemToPlayer, movePlayerItemToNpc } from './itemTransfer'
import { transferOwnedItem } from './ownedTransfer'
import { useItems, type InventoryItem as Item } from '../store/itemStore'
import { itemPatch } from './mvu/inventory'
import { inspectLearnedRecipe } from './craftLearned'
import { isMaterialAvailable } from './materialStock'
import { enrollMech, mechActive, mechBase, mechJob, mechState, mechTransaction } from './mechanic'
import { mechComponent, mechReadyIssue } from './mechanicWorkParts'
import { MECH_PLANS, mechLimits } from './mechanicCatalog'
import { commitMechWork, quoteMechWork, workNeeds, type MechOrder } from './mechanicWork'

const reset=[useSubProfTree,useCharacters,useItems,useCombat,useCraft,useNpc].map(store=>{
 const initial=store.getState()
 return ()=>store.setState(initial as never,true)
})
beforeEach(()=>{
 useSubProfTree.setState({progress:{}})
 useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
 useItems.setState({items:[],currency:{乐园币:200000,灵魂钱币:0,技能点:0,黄金技能点:0}})
})
afterEach(()=>reset.forEach(fn=>fn()))
const bag=()=>useItems.getState()
const stock=()=>bag().items
const units=()=>stock().filter(i=>i.mechanic)
const first=()=>units()[0]
const m=()=>first().mechanic!
const money=()=>bag().currency.乐园币
const settle=(o:MechOrder)=>commitMechWork(quoteMechWork(o))
const service=(o:MechOrder)=>settle({machine:first().id,...o})
function teach(...plans:string[]){
 enrollMech()
 useSubProfTree.getState().addSubProfMastery('B1',MECH_PROF,400)
 mechTransaction('工会借件',s=>{
   s.exams=Array.from({length:10},(_,i)=>i);s.masters=['b','s','r']
   for(const key of plans){s.learned[key]=70;s.known.push(key)}
   return '通过'
 })
}
function order(o:MechOrder){
 const bundle=workNeeds(o,o.plan?mechBase(o.plan):undefined)
 settle({action:'buy',bundle})
 return {...o,materials:bundle.map(c=>stock().find(i=>mechComponent(i)===c)!.id)}
}
const make=(plan:string)=>settle(order({action:'make',plan}))
function patch(p:Partial<NonNullable<Item['mechanic']>>){
 bag().updateItem(first().id,{mechanic:{...m(),...p}})
}
it('默认关闭，只有登记、完成验收的拥有者可按图新造',()=>{
 expect(()=>quoteMechWork({action:'buy',component:'结构件'})).toThrow(/登记/)
 expect(mechState()).toBeUndefined()
 enrollMech()
 expect(()=>quoteMechWork({action:'make',plan:'s1'})).toThrow(/验收/)
 expect(stock()).toHaveLength(0)
})
it('空载试机、作废、重复点按、读档与手改报价均不会多扣',()=>{
 teach('s1')
 const o=order({action:'make',plan:'s1'})
 const q=quoteMechWork(o)
 const before=money()
 expect(q.cost).toBe(114)
 expect(units()).toHaveLength(0)
 expect(()=>commitMechWork(structuredClone(q))).toThrow()
 q.cost=0
 expect(()=>commitMechWork(q)).toThrow()
 const q2=quoteMechWork(o)
 useItems.setState({items:[...stock()]})
 expect(()=>commitMechWork(q2)).toThrow()
 const q3=quoteMechWork(o)
 commitMechWork(q3)
 expect(()=>commitMechWork(q3)).toThrow()
 expect(money()).toBe(before-114)
 expect(stock()).toHaveLength(1)
 expect(m()).toMatchObject({branch:'s',plan:'s1',power:3,condition:3})
 expect(mechState()!.made.s1).toBe(1)
 expect(mechState()!.deployed).toBeUndefined()
 const r=mechJob().recipes.find(x=>x.mechanicId==='s1')!
 expect(inspectLearnedRecipe(MECH_PROF,r,[]).ok).toBe(false)
})
it('错误用量、受锁材料、余额不足和交付失败均整单撤回',()=>{
 teach('b1','b2')
 const o=order({action:'make',plan:'b2'})
 const key=o.materials![0]
 bag().updateItem(key,{quantity:1})
 expect(()=>quoteMechWork(o)).toThrow(/不足/)
 bag().updateItem(key,{quantity:2,locked:true})
 expect(()=>quoteMechWork(o)).toThrow(/锁/)
 bag().updateItem(key,{locked:false})
 useItems.setState({currency:{...bag().currency,乐园币:1}})
 expect(()=>settle(o)).toThrow(/乐园币/)
 useItems.setState({currency:{...bag().currency,乐园币:1000},addItem:()=>{throw Error('交付失败')}})
 const before=stock()
 expect(()=>settle(o)).toThrow(/交付失败/)
 expect(stock()).toEqual(before)
 expect(money()).toBe(1000)
 expect(mechState()!.made.b2).toBeUndefined()
})
it('同名不叠加，工号出勤切换、驻站拒绝、战中拒绝与 MVU 数量限制',()=>{
 teach('s1')
 make('s1');make('s1');bag().dedupeByName()
 expect(units()).toHaveLength(2)
 expect(m().uid).not.toBe(units()[1].mechanic!.uid)
 expect(isMaterialAvailable(first())).toBe(false)
 expect(()=>itemPatch({数量:2},first())).toThrow()
 service({action:'deploy'})
 expect(mechState()!.deployed).toBe(m().uid)
 settle({action:'deploy',machine:units()[1].id})
 expect(mechState()!.deployed).toBe(units()[1].mechanic!.uid)
 patch({stationed:'北站'})
 expect(()=>service({action:'salvage'})).toThrow(/驻站/)
 bag().removeItem(first().id)
 expect(units()).toHaveLength(2)
 useCombat.setState({battle:{...useCombat.getState().battle,active:true}})
 expect(()=>settle({action:'recall'})).toThrow(/战斗/)
})
it('暂停研习与未登记持有人可管理成品。听针夹免一次检查费，保养不升熟练',()=>{
 teach('r1');make('r1')
 patch({power:1,condition:2,waiveDiagnosis:true})
 const learned=mechState()!.learned.r1
 mechTransaction('暂停',s=>{s.pause=true;return '暂停'})
 expect(()=>service({action:'salvage'})).toThrow()
 const before=money()
 service({action:'charge'})
 service({action:'repair'})
 expect(money()).toBe(before-6-17)
 expect(m().waiveDiagnosis).toBeUndefined()
 expect(m().power).toBe(3)
 expect(m().condition).toBe(3)
 expect(mechState()!.learned.r1).toBe(learned)
 useSubProfTree.setState({progress:{}})
 service({action:'deploy'})
 expect(mechActive()).toBe(false)
 expect(mechState()!.deployed).toBe(m().uid)
})
it('原机逐档升级、工作头返还与换回、动力件损失预览、拆机只返原件',()=>{
 teach('b1','b2','b3','s1')
 make('b1')
 const uid=m().uid, head=m().parts!.head.uid
 patch({power:1,condition:2})
 expect(()=>service({action:'upgrade',plan:'b3'})).toThrow(/下一档/)
 service(order({action:'upgrade',plan:'b2'}))
 expect(m()).toMatchObject({uid,tier:1,power:4,condition:2})
 const old=stock().find(i=>i.mechPart?.uid===head)!
 expect(stock().find(i=>i.mechPart?.kind==='cell')?.mechPart).toMatchObject({power:1})
 service(order({action:'upgrade',plan:'b3'}))
 service({action:'change',part:old.id})
 expect(m().parts!.head.uid).toEqual(head)
 expect(m().effect).toBe('b1')
 expect(stock().some(i=>i.id===old.id)).toBe(false)
 settle(order({action:'head',plan:'s1'}))
 expect(()=>service({action:'change',part:stock().find(i=>i.mechPart?.kind==='head'&&i.mechPart.branch==='s')!.id})).toThrow()
 settle(order({action:'pack',kit:'cooling'}))
 const pack=stock().find(i=>i.mechPart?.kind==='pack')!
 const q=quoteMechWork({action:'change',machine:first().id,part:pack.id})
 expect(q.loss).toMatch(/溢出电量 1/)
 commitMechWork(q)
 expect(m().power).toBe(4)
 service({action:'standard'})
 expect(m().power).toBe(4)
 expect(stock().filter(i=>i.mechPart?.uid===pack.mechPart?.uid)).toHaveLength(1)
 service({action:'salvage'})
 expect(units()).toHaveLength(0)
 expect(stock().filter(i=>i.mechPart?.uid===head)).toHaveLength(1)
 expect(mechState()!.work?.archive?.[0]).toContain(uid)
})
it('外接只挂单件，检查穿戴，保护原有属性并可暂停卸挂',()=>{
 teach('r1','r2')
 make('r2')
 const gear:Item={id:'W1',name:'镜座载体',category:'武器',gradeDesc:'白色',quantity:2,equipped:false,addedAt:1,effect:'旧词条',tags:[]}
 useItems.setState({items:[...stock(),gear]})
 expect(mechReadyIssue(first(),stock())).toMatch(/挂载/)
 service({action:'mount',gear:gear.id})
 const body=()=>stock().find(i=>i.id===gear.id)!
 expect(body()).toMatchObject({quantity:1,effect:'旧词条',mechMount:m().uid})
 expect(stock().filter(i=>i.category==='武器')).toHaveLength(2)
 expect(stock().filter(i=>i.mechMount)).toHaveLength(1)
 expect(isMaterialAvailable(body())).toBe(false)
 expect(()=>service({action:'deploy'})).toThrow(/穿戴/)
 bag().updateItem(gear.id,{equipped:true})
 service({action:'deploy'})
 expect(mechReadyIssue(first(),stock())).toBe('')
 bag().removeItem(gear.id)
 expect(body()).toBeDefined()
 mechTransaction('暂停',s=>{s.pause=true;return '暂停'})
 service({action:'detach'})
 expect(mechState()!.deployed).toBeUndefined()
 expect(body().mechMount).toBeUndefined()
 expect(m().mount).toBeUndefined()
})
it('原始带附魔装备及孔位挂载卸回后原样保留',()=>{
 teach('r1','r2')
 make('r2')
 const gear:Item={id:'W1',name:'镜座载体',category:'武器',gradeDesc:'白色',quantity:1,equipped:false,addedAt:1,effect:'旧词条',tags:[],
  sockets:2,enchant:{rune:{}} as Item['enchant'],gems:[{gemId:'g',name:'蓝晶'}] as Item['gems']}
 useItems.setState({items:[...stock(),gear]})
 service({action:'mount',gear:gear.id})
 service({action:'detach'})
 expect(stock().find(i=>i.id===gear.id)).toEqual(gear)
})
it('三脉五档主图和改型均能用实料制造并单独记功',()=>{
 teach(...MECH_PLANS.map(p=>p.id))
 for(const p of MECH_PLANS){
   make(p.id)
   const item=units().find(i=>i.mechanic?.plan===p.id)
   expect(item?.mechanic).toMatchObject({branch:p.branch,effect:p.effect,tier:p.tier,power:mechLimits(p.tier,'standard').power})
   expect(mechState()!.made[p.id]).toBe(1)
 }
 expect(new Set(units().map(i=>i.mechanic!.uid)).size).toBe(30)
},30000)
it('个人稿保留署名、版次与外观，选配动力消耗实料，旧机不随改稿变更',()=>{
 teach('s1','s2','s3')
 const p={...mechBase('s3')!,name:'铁燕',shape:'铜翼',id:'own1',author:'作者',version:1,intent:'值夜',parent:'s3',source:'manual' as const,kit:'cooling' as const}
 mechTransaction('自创图',s=>{s.prints.push(p);s.learned[p.id]=40;return '试机通过'})
 const bundle=workNeeds({action:'make'},p)
 expect(bundle).toContain('传动件')
 settle({action:'buy',bundle})
 settle({action:'make',plan:p.id,materials:bundle.map(c=>stock().find(i=>mechComponent(i)===c)!.id)})
 expect(stock()).toHaveLength(1)
 expect(first()).toMatchObject({name:'铁燕',appearance:'铜翼'})
 expect(m()).toMatchObject({plan:'own1',effect:'s3',version:1,power:4,kit:'cooling'})
 expect(mechState()!.made.own1).toBe(1)
 expect(mechState()!.made.s3).toBe(1)
 mechTransaction('新稿',s=>{s.prints.push({...p,id:'own2',version:2,shape:'银翼'});return '通过'})
 expect(m().version).toBe(1)
 expect(first().appearance).toBe('铜翼')
})
it('机件转给同伴再取回，保留原工号及剩余电量，不能从回收站复制',()=>{
 teach('b1')
 useNpc.getState().upsertNpc('C1',{id:'C1',name:'值守员',favor:90})
 make('b1')
 const uid=m().uid
 patch({power:1,stationed:'北站'})
 expect(movePlayerItemToNpc('C1',first().id).ok).toBe(false)
 patch({stationed:undefined})
 expect(movePlayerItemToNpc('C1',first().id).ok).toBe(true)
 expect(units()).toHaveLength(0)
 const owned=()=>useNpc.getState().npcs.C1.items??[]
 expect(moveNpcItemToPlayer('C1',owned()[0].id).ok).toBe(true)
 expect(m()).toMatchObject({uid,power:1})
 transferOwnedItem({from:'B1',to:'C1',itemId:first().id})
 expect(units()).toHaveLength(0)
 expect(bag().recentlyDeleted.some(i=>i.mechanic?.uid===uid)).toBe(false)
 transferOwnedItem({from:'C1',to:'B1',itemId:owned()[0].id})
 expect(m()).toMatchObject({uid,power:1})
})
