import { afterEach,beforeEach,expect,it,vi } from 'vitest'
import { useCombat } from '../store/combatStore'
import { useItems,type InventoryItem,type SocketedGem } from '../store/itemStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { useCharacters } from '../store/characterStore'
import { useGame } from '../store/gameStore'
import { usePlayer } from '../store/playerStore'
import { useComposer } from '../store/composerStore'
import { enrollJewel,jewelState } from './jewel'
import { jewelKit,jewelMitigate,jewelPierce } from './jewelCombat'
import { settleJewelBattle } from './jewelCombatSettlement'
import { assembleBattle,buildCombatant,settleAction } from './combatEngine'
import { finishCombat,type CombatSettlement } from './combatSettlement'
import * as reports from './combatHelpers'

const reset=[useCombat,useItems,useSubProfTree,useCharacters,useGame,usePlayer,useComposer].map(st=>{
 const old=st.getState()
 return ()=>st.setState(old as never,true)
})
beforeEach(()=>{
 useSubProfTree.setState({progress:{}})
 useCharacters.setState({characters:{B1:{id:'B1',traits:[],skills:[]}}})
 usePlayer.getState().setProfile({name:'守灯人',tier:'二阶',level:20})
 useGame.getState().refillPlayer(1000,1000)
 vi.spyOn(reports,'runBattleSummaryPhase').mockResolvedValue('')
})
afterEach(()=>{vi.restoreAllMocks();reset.forEach(f=>f())})
function gem(id:string,guard=false):SocketedGem{
 const attr=guard?'生命':'基础攻击',facet=guard?'guard':'pierce'
 return {name:'折光'+id,gemId:id,attr,tier:'蓝色',slot:guard?'防具':'武器',high:false,
  statText:attr+(guard?'+80':'+12'),jewel:{uid:id,kind:'stone',effect:'c3',author:'岑',
    delta:guard?20:3,facet,face:facet,normal:attr+(guard?'+100':'+15')}}
}
function gear(...gems:SocketedGem[]):InventoryItem{
 const id=gems[0].gemId
 return {name:'旧'+id,id,category:gems[0].slot==='防具'?'防具':'武器',tags:[],addedAt:1,quantity:1,
  durability:'70/100',equipped:true,effect:'',gradeDesc:'蓝色',sockets:gems.length,gems}
}
function battle(...items:InventoryItem[]){
 useItems.setState({items})
 const me=buildCombatant('B1','player'),foe=buildCombatant('F1','enemy',{name:'船匪',tier:'一阶',isTransient:true,maxHp:2000})
 const b=assembleBattle({B1:me,F1:foe},{reason:'守灯',location:'雾港',endConditions:[]})
 b.turn=0;b.order=['B1','F1'];b.stage='awaiting_player'
 b.participants.F1.curShield=20000
 return b
}
it('未登记的成品持有者可以护身。按实际余伤检查阈值和上限，不能重复触发或写入职业',()=>{
 const b=battle(gear(gem('甲',true)))
 const me=b.participants.B1,log:string[]=[]
 b.initialState.B1.maxHp=500
 expect(jewelMitigate(b,me,99,true,log)).toBe(99)
 expect(jewelMitigate(b,me,100,true,log)).toBe(80)
 expect(jewelMitigate(b,me,100,true,log)).toBe(100)
 expect(settleJewelBattle(b)).toContain('护身')
 expect(jewelState()).toBeUndefined()
})
it('禁用错部位、假值、重复工艺号、坏装、常态面和残缺挡潮配列',()=>{
 const g=gem('甲',true),a=gear(g)
 expect(jewelKit([a]).jewelKit?.guard?.delta).toBe(20)
 for(const row of [{...a,equipped:false},{...a,durability:'0/100'},gear(g,g),
   gear({...g,slot:'通用'}),gear({...g,statText:'生命+83'}),
   gear({...g,jewel:{...g.jewel!,face:'normal'}}),gear({...g,jewel:{...g.jewel!,effect:'m4'}})]){
  expect(jewelKit([row]).jewelKit).toBeUndefined()
 }
})
it('三石挡潮只护指定出战同伴，群伤不耗，封顶同伴生命的4%',()=>{
 const g=gem('甲',true)
 g.jewelArray={active:true,units:['甲','乙','丙'],ally:'N2'}
 const b=battle(gear(g,gem('乙',true),gem('丙',true)))
 const me=b.participants.B1
 const friend=b.participants.N2={...me,id:'N2',curHp:300}
 b.initialState.N2={...b.initialState.B1,maxHp:300,name:'灯匠'}
 expect(jewelMitigate(b,me,1000,true,[])).toBe(1000)
 expect(jewelMitigate(b,friend,80,false,[])).toBe(80)
 expect(jewelMitigate(b,friend,80,true,[])).toBe(68)
 expect(me.jewel?.facts[0].kind).toBe('挡潮')
})
it('开缝须等到吸收后仍有余盾，最多削去2倍折损且不穿盾扣血',()=>{
 const b=battle(gear(gem('刀'))),{B1:me,F1:foe}=b.participants
 const hp=foe.curHp
 expect(jewelPierce(b,me,foe,0,[])).toBe(0)
 foe.curShield=4
 expect(jewelPierce(b,me,foe,3,[])).toBe(4)
 expect(foe.curHp).toBe(hp)
 foe.curShield=50
 expect(jewelPierce(b,me,foe,3,[])).toBe(0)
})
it('普攻快照可回退，训练不留痕，正式结算回声与战斗报告各一次',()=>{
 enrollJewel()
 const echo=gem('母晶')
 echo.jewel={uid:'母晶',kind:'stone',author:'守灯人',effect:'s5',echo:[]}
 const b=battle(gear(gem('刀'),echo))
 const out=settleAction({state:b,kind:'attack',actorId:'B1',targetIds:['F1']})
 expect(b.participants.B1.jewel?.facts).toHaveLength(0)
 expect(out.state.participants.B1.jewel?.facts[0]?.kind).toBe('开缝')
 const echoes=()=>useItems.getState().items[0].gems?.[1].jewel?.echo
 expect(echoes()).toEqual([])
 const ctx:CombatSettlement={raidRef:{current:null},currentEncounterRef:{current:null},combatSettledRef:{current:null},
  applyRaidReward:vi.fn(),postBattleReportToChannel:vi.fn(),currentTurn:()=>1,fail:vi.fn()}
 useCombat.getState().setBattle({...out.state,training:true})
 finishCombat(null,ctx)
 expect(echoes()).toEqual([])
 useCombat.getState().setBattle({...out.state,retreat:true})
 finishCombat(null,ctx)
 expect(echoes()).toEqual(['削盾'])
 expect(useComposer.getState().value).toContain('宝石实录')
 expect(jewelState()?.flags).toContain('实战:开缝')
 expect(settleJewelBattle(out.state)).toBe('')
 expect(jewelState()?.receipts).toEqual([b.battleId])
})
