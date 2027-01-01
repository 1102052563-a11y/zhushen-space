import { afterEach,beforeEach,expect,it,vi } from 'vitest'
import { useCombat,type BattleState } from '../store/combatStore'
import { useItems,type InventoryItem } from '../store/itemStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { useCharacters } from '../store/characterStore'
import { useGame } from '../store/gameStore'
import { usePlayer } from '../store/playerStore'
import { useComposer } from '../store/composerStore'
import { enrollMech,mechState,mechTransaction } from './mechanic'
import { MECH_PLANS } from './mechanicCatalog'
import { mountKind } from './mechanicWorkParts'
import { MECH_COMMAND,mechOrderIssue,mechPresent,mechanicChoices } from './mechanicCombat'
import { settleMechanicBattle } from './mechanicCombatSettlement'
import { assembleBattle,buildCombatant,settleAction,inferItemEffect } from './combatEngine'
import { applyCombatHand } from './combatTurns'
import { finishCombat,type CombatSettlement } from './combatSettlement'
import { mechDrillBattle,mechDrillStep } from '../components/MechanicDrill'
import * as reports from './combatHelpers'

const reset=[useCombat,useItems,useSubProfTree,useCharacters,useGame,usePlayer,useComposer].map(st=>{
 const old=st.getState()
 return ()=>st.setState(old as never,true)
})
beforeEach(()=>{
 useSubProfTree.setState({progress:{}})
 useCharacters.setState({characters:{B1:{id:'B1',traits:[],skills:[]}}})
 usePlayer.getState().setProfile({name:'试机员',tier:'二阶',level:20})
 useGame.getState().refillPlayer(1000,1000)
 vi.spyOn(reports,'runBattleSummaryPhase').mockResolvedValue('')
})
afterEach(()=>{vi.restoreAllMocks();reset.forEach(f=>f())})
function stock(effect='b3'){
 const plan=MECH_PLANS.find(x=>x.id===effect)!
 const kind=mountKind(effect)
 const item:InventoryItem={id:'机体',name:'操作试样',category:'工具',quantity:1,gradeDesc:'白色',addedAt:1,
  equipped:false,tags:[],effect:'攻击造成火焰爆炸，恢复生命 500',mechanic:{uid:'07',plan:effect,effect,
  tier:4,power:7,condition:3,kit:'standard',branch:plan.branch,maker:'工会',mount:kind?'gear':undefined}}
 const items=[item]
 if(kind)items.push({id:'gear',mechanic:undefined,mechMount:'07',equipped:true,category:kind,quantity:1,gradeDesc:'白色',
   name:'镜座挂件',addedAt:1,tags:[],effect:'',durability:'80/100'})
 useItems.setState({items})
 return item
}
function prep(effect='b3',heart=false){
 const item=stock(effect)
 if(heart)enrollMech()
 mechTransaction('出勤',s=>{s.heart=heart;s.deployed='07';return '工会样机'})
 return item
}
function battle(){
 const me=buildCombatant('B1','player')
 const foe=buildCombatant('X','enemy',{name:'铁壳',tier:'一阶',isTransient:true,maxHp:5000})
 const b=assembleBattle({B1:me,X:foe},{reason:'试机',location:'北站',endConditions:[],rules:'duel-v2'})
 b.order=['B1','X'];b.turn=0;b.stage='awaiting_player'
 b.participants.X.curShield=90
 return b
}
function run(b:BattleState,key:string,target='B1'){
 return settleAction({state:b,actorId:'B1',kind:'item',targetIds:[target],itemId:MECH_COMMAND+key})
}
function swipe(b:BattleState){
 return settleAction({state:b,actorId:'X',kind:'attack',targetIds:['B1'],probe:{critical:false}})
}
it('持有成机不代为登记，按名称或物品编号不能将机械当消耗品',()=>{
 const i=stock(),b=battle()
 expect(b.mechanic).toBeUndefined()
 expect(mechState()).toBeUndefined()
 expect(inferItemEffect(i).kind).toBe('none')
 expect(inferItemEffect({...i,mechanic:undefined,mechPart:{}}).kind).toBe('none')
 useCombat.getState().setBattle(b)
 for(const id of [i.id,i.name,MECH_COMMAND+'b3']){
  const action={kind:'item' as const,itemId:id,targetIds:['X']}
  expect(settleAction({state:b,actorId:'B1',...action}).skipped).toBe(true)
  applyCombatHand(b,'B1',action)
  expect(useCombat.getState().battle).toBe(b)
 }
})
it.each(MECH_PLANS)('$name · 出勤图耗电、发热、试算不扣实物',p=>{
 const item=prep(p.id),b=mechDrillBattle()!
 const opt=mechanicChoices(b.mechanic!)[0]
 const target=opt.role==='enemy'?'MDK':opt.role==='ally'?'MTR':'B1'
 if(p.id==='r3')b.mechanic!.marks.MTR.push('断路')
 expect(mechOrderIssue(b,'B1','item',[target],opt.id)).toBe('')
 const out=run(b,p.id,target)
 expect(out.skipped).toBeFalsy()
 expect(out.state.mechanic?.power).toBe(7-p.cost)
 expect(out.state.mechanic?.heat).toBe(p.heat)
 expect(out.state.mechanic?.facts[0]).toContain(p.name)
 expect(out.consumedItem).toBeUndefined()
 expect(settleMechanicBattle(out.state)).toBe('')
 expect(item.mechanic?.power).toBe(7)
 expect(mechState()?.enrolled).toBe(false)
})
it('训练用同一引擎压测，不写正式战斗',()=>{
 prep('b1')
 const live=useCombat.getState().battle
 const b=mechDrillBattle()!
 const r=mechDrillStep(b,'B1',MECH_COMMAND+'b1')
 expect(r.battle.round).toBe(2)
 expect(r.battle.mechanic?.condition).toBe(2)
 expect(useCombat.getState().battle).toBe(live)
 expect(mechState()?.receipts).toEqual([])
})
it('过热保留回合，散热后破壳不溢伤，相同敌人的普通护盾不可当外壳',()=>{
 const i=prep()
 i.mechanic!.tier=2;i.mechanic!.power=5
 const b=battle()
 expect(run(b,'b3','X').skipped).toBe(true)
 b.mechanic!.marks.X=['外壳','扫击']
 const protectedState=swipe(run(b,'guard').state).state
 expect(protectedState.mechanic?.condition).toBe(3)
 expect(run(protectedState,'b3','X').skipped).toBe(true)
 const cooled=settleAction({state:protectedState,actorId:'B1',kind:'defend',targetIds:[]}).state
 expect(cooled.mechanic?.heat).toBe(0)
 cooled.participants.X.curShield=1
 const hit=run(cooled,'b3','X').state
 expect(hit.participants.X.curHp).toBe(cooled.participants.X.curHp)
 expect(hit.participants.X.curShield).toBe(0)
 expect(hit.mechanic?.power).toBe(2)
 expect(swipe(hit).state.mechanic?.condition).toBe(2)
})
it('撤离、训练、重复结算和读档不会扣两次',()=>{
 prep('r1')
 const b=battle()
 b.mechanic!.marks.B1=['断路']
 const out=run(b,'r1').state
 const ctx:CombatSettlement={raidRef:{current:null},currentEncounterRef:{current:null},combatSettledRef:{current:null},
  applyRaidReward:vi.fn(),postBattleReportToChannel:vi.fn(),currentTurn:()=>1,fail:vi.fn()}
 const machine=()=>useItems.getState().items[0].mechanic
 useCombat.getState().setBattle({...out,training:true})
 finishCombat(null,ctx)
 expect(machine()?.power).toBe(7)
 useCombat.getState().setBattle({...JSON.parse(JSON.stringify(out)),retreat:true})
 finishCombat(null,ctx)
 expect(machine()?.power).toBe(6)
 expect(machine()?.waiveDiagnosis).toBe(true)
 expect(useComposer.getState().value).toContain('机械实录')
 expect(settleMechanicBattle(out)).toBe('')
 expect(mechState()?.receipts).toHaveLength(1)
 expect(mechState()?.enrolled).toBe(false)
})
it('驻站、挂载松脱、自动、对手代用及错误工号全被拒绝',()=>{
 prep('r2')
 const b=battle(),cmd=MECH_COMMAND+'guard'
 expect(mechPresent()).toBeDefined()
 expect(mechOrderIssue(b,'X','item',['B1'],cmd)).toBeTruthy()
 expect(mechOrderIssue(b,'B1','item',['B1'],cmd,true)).toBeTruthy()
 b.context.arena=true
 expect(run(b,'guard').skipped).toBe(true)
 delete b.context.arena
 const order=run(b,'guard').state
 useItems.getState().updateItem('gear',{equipped:false})
 expect(mechPresent()).toBeUndefined()
 expect(run(b,'guard').skipped).toBe(true)
 expect(settleMechanicBattle(order)).toContain('变动')
 useItems.getState().updateItem('gear',{equipped:true})
 mechTransaction('驻站',s=>{s.stationed['07']='病房';return '留守'})
 expect(mechPresent()).toBeUndefined()
})
it('机械之心共用预付位，触发仅一次，不能展开连环防护',()=>{
 prep('b4',true)
 const b=battle()
 b.mechanic!.marks.X=['扫击']
 const armed=run(b,'safe').state
 expect(armed.mechanic?.pending?.type).toBe('护机')
 expect(run(armed,'b4').skipped).toBe(true)
 const first=swipe(armed).state
 expect(first.mechanic?.pending).toBeUndefined()
 expect(first.mechanic?.condition).toBe(3)
 expect(swipe(first).state.mechanic?.condition).toBe(2)
})
it('看不清时只报观测受限，未见不保证安全',()=>{
 prep('s1')
 const b=battle()
 b.mechanic!.marks.X=['扫击','遮挡']
 const out=run(b,'s1','X')
 expect(out.state.mechanic?.reading).toContain('未知')
 expect(out.state.mechanic?.reading).not.toContain('扫击')
})

it('出勤主图只在主动发令后起效，撤回恢复电热；角色特性只认完整标记',()=>{
 prep('b3')
 const chars=useCharacters.getState().characters
 const traits=['机械·外壳','不带机械·扫击'].map(name=>({name,desc:'',rarity:'D',effect:'',addedAt:1}))
 useCharacters.setState({characters:{...chars,X:{id:'X',skills:[],traits}}})
 const b=battle()
 expect(b.mechanic?.marks.X).toEqual(['外壳'])
 const hand={battle:b,reverse:[]}
 useCombat.getState().setBattle(b)
 applyCombatHand(b,'B1',{kind:'item',targetIds:['X'],itemId:MECH_COMMAND+'b3'},hand)
 expect(useCombat.getState().battle.mechanic?.power).toBe(5)
 expect(b.mechanic?.power).toBe(7)
 expect(useItems.getState().items[0].mechanic?.power).toBe(7)
})
it('普通掩护只拦一次，延迟护机逾期后不再挡损伤',()=>{
 prep('b1',true)
 const b=battle()
 b.mechanic!.marks.X=['扫击']
 const cover=run(b,'cover').state
 const guarded=swipe(cover)
 expect(guarded.state.mechanic?.cover).toBeUndefined()
 expect(guarded.state.mechanic?.facts.some(f=>f.includes('拦下'))).toBe(true)
 const armed=run(b,'safe').state
 function wait(state:BattleState){return settleAction({state,actorId:'B1',kind:'defend',targetIds:[]}).state}
 const once=wait(armed)
 expect(once.mechanic?.pending).toBeDefined()
 const twice=wait(once)
 expect(twice.mechanic?.pending).toBeUndefined()
 expect(swipe(twice).state.mechanic?.condition).toBe(2)
})
it('有裂缝才允许额外削壳，额外伤害不扣生命',()=>{
 prep('s3b')
 const b=battle()
 b.participants.X.curShield=3000
 b.mechanic!.marks.X=['外壳']
 expect(run(b,'s3b','X').skipped).toBe(true)
 b.mechanic!.marks.X.push('裂缝')
 const ready=run(b,'s3b','X').state
 const hit=(state:BattleState)=>settleAction({state,actorId:'B1',kind:'attack',targetIds:['X'],probe:{critical:false}}).state
 const original=3000-hit(b).participants.X.curShield
 const marked=hit(ready)
 expect(3000-marked.participants.X.curShield).toBe(original+Math.floor(.15*original))
 expect(marked.participants.X.curHp).toBe(b.participants.X.curHp)
 expect(marked.mechanic?.seam).toBeUndefined()
})
it('值更轮只反击一次，训练和重复结算不返回电量',()=>{
 prep('b4b')
 const b=battle()
 const first=swipe(run(b,'b4b').state).state
 expect(first.mechanic?.pending).toBeUndefined()
 expect(first.participants.X.curShield).toBeLessThan(90)
 const second=swipe(first).state
 expect(second.mechanic?.power).toBe(5)
 expect(second.participants.X.curShield).toBe(first.participants.X.curShield)
})
