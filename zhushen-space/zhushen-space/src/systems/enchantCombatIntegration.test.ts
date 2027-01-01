import { afterEach,beforeEach,expect,it,vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useComposer } from '../store/composerStore'
import { useGame } from '../store/gameStore'
import { useItems, type InventoryItem } from '../store/itemStore'
import { useMisc } from '../store/miscStore'
import { usePlayer } from '../store/playerStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { drainSceneNotices,drainFacilityGranted } from './allocNotice'
import * as reports from './combatHelpers'
import { assembleBattle, buildCombatant, settleAction } from './combatEngine'
import { finishCombat, type CombatSettlement } from './combatSettlement'
import { applyCombatHand } from './combatTurns'
import { restoreCombatHand } from './combatUndo'
import { enchantState,enrollEnchant,studyEt } from './enchant'
import { quoteEnchant,commitEnchant } from './enchantWork'
import { ENCHANT_HIT } from './enchantCombat'
import { enchantContext } from './enchantCareer'
import { storyTools,spendStoryTool } from './enchantCareerFerry'

const reset=[useCombat,useCharacters,useGame,useMisc,usePlayer,useItems,useSubProfTree,useComposer].map(store=>{
  const s=store.getState()
  return ()=>store.setState(s as never,true)
})
const bag=useItems.getState
const id='hook'
const foil=()=>bag().items.find(i=>i.id===id)?.enchant?.foil
const ctx:CombatSettlement={
  raidRef:{current:null},currentEncounterRef:{current:null},combatSettledRef:{current:null},
  applyRaidReward:vi.fn(),postBattleReportToChannel:vi.fn(),currentTurn:()=>1,fail:vi.fn(),
}
beforeEach(()=>{
  useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
  useSubProfTree.setState({progress:{}})
  usePlayer.getState().setProfile({name:'船工',level:20,tier:'二阶'})
  useGame.getState().refillPlayer(1000,1000)
  vi.spyOn(reports,'runBattleSummaryPhase').mockResolvedValue('')
  const hook:InventoryItem={addedAt:1,id,name:'旧钩刀',gradeDesc:'蓝色',tags:[],category:'武器',durability:'100/100',effect:'',quantity:1,equipped:false}
  useItems.setState({items:[hook],currency:{...bag().currency,乐园币:10000}})
  enrollEnchant()
  studyEt('n1','sample',enchantState()!.revision)
  studyEt('n1','verify',enchantState()!.revision)
  const q=quoteEnchant({action:'inscribe',plan:'n1',body:id,reserve:1})
  expect(q.cost).toBe(360)
  commitEnchant(q)
  expect(foil()).toMatchObject({bound:id,active:true,charges:1,held:1})
  expect(buildCombatant('B1','player').enchantKit).toBeUndefined()
  bag().equipItem(id,'weapon:main')
})
afterEach(()=>{
  vi.restoreAllMocks()
  reset.forEach(f=>f())
  drainSceneNotices();drainFacilityGranted()
})

function fight(){
  const player=buildCombatant('B1','player')
  expect(player.enchantKit?.foil).toMatchObject({effect:'n1',charges:1})
  const foe=buildCombatant('C1','enemy',{isTransient:true,name:'假人',tier:'一阶',maxHp:8000})
  const state=assembleBattle({B1:player,C1:foe},{reason:'渡船',location:'水闸',endConditions:[]})
  state.turn=0;state.order=['B1','C1'];state.stage='awaiting_player'
  return state
}
it('工坊附霜实物经演练、正式战斗、撤离结算和剧情使用后只清掉各自的格数一次',()=>{
  const b=fight()
  const turn=settleAction({state:b,kind:'attack',actorId:'B1',targetIds:['C1'],itemId:ENCHANT_HIT})
  expect(turn.state.participants.B1.enchant?.hits).toBe(1)
  useCombat.getState().setBattle({...turn.state,training:true})
  finishCombat(null,ctx)
  expect(foil()).toMatchObject({active:true,charges:1,held:1})
  expect(enchantState()?.receipts).toHaveLength(0)
  useCombat.getState().setBattle({...turn.state,retreat:true})
  finishCombat(null,ctx)
  expect(foil()).toMatchObject({used:true,active:false,charges:0,held:1})
  expect(enchantState()?.receipts).toEqual([b.battleId])
  expect(useComposer.getState().value).toContain('附魔实录')
  expect(enchantContext('回访旧钩刀')).toContain('实战回执')
  finishCombat(null,ctx)
  expect(enchantState()?.receipts).toHaveLength(1)
  const key=storyTools().find(t=>t.item.id===id)?.key
  expect(key).toBeTruthy()
  spendStoryTool(key!)
  expect(foil()?.held).toBe(0)
  expect(()=>spendStoryTool(key!)).toThrow()
  expect(bag().currency.乐园币).toBe(9640)
})
it('正常战斗指令与撤销使用战斗快照，在战后确认前不写回背包',()=>{
  const b=fight(), hand={battle:b,reverse:[]}
  useCombat.getState().setBattle(b)
  const ep=b.participants.B1.curEp
  applyCombatHand(b,'B1',{kind:'attack',targetIds:['C1'],itemId:ENCHANT_HIT},hand)
  expect(useCombat.getState().battle.participants.B1.enchant?.remaining).toBe(0)
  expect(foil()?.charges).toBe(1)
  const old=restoreCombatHand(hand)
  expect(old?.participants.B1.enchant?.remaining).toBe(1)
  expect(old?.participants.B1.curEp).toBe(ep)
  expect(enchantState()?.receipts).toHaveLength(0)
})
