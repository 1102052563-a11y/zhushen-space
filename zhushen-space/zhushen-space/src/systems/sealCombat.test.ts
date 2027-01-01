import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {useCombat,type BattleState} from '../store/combatStore'
import {useItems,type InventoryItem} from '../store/itemStore'
import {useSubProfTree} from '../store/subProfTreeStore'
import {useCharacters} from '../store/characterStore'
import {useGame} from '../store/gameStore'
import {usePlayer} from '../store/playerStore'
import {useComposer} from '../store/composerStore'
import {useMisc} from '../store/miscStore'
import {enrollSeal,sealState,sealBase,sealTransaction} from './seal'
import {sealEscort} from './sealCustody'
import {SEAL_ORDER,sealOrderIssue,sealPresent,sealRound} from './sealCombat'
import {settleSealBattle} from './sealCombatSettlement'
import {sealStoryAction,sealStoryContext,sealStoryQuote,storyOptions} from './sealStory'
import {startSealBattle} from './sealStoryBattle'
import {assembleBattle,buildCombatant,settleAction,inferItemEffect,advanceTurn} from './combatEngine'
import {applyCombatHand} from './combatTurns'
import {applyDuelStatus} from './combatStatus'
import {finishCombat,type CombatSettlement} from './combatSettlement'
import * as reports from './combatHelpers'

const reset=[useCombat,useItems,useSubProfTree,useCharacters,useGame,usePlayer,useComposer,useMisc].map(st=>{
 const old=st.getState()
 return ()=>st.setState(old as never,true)
})
beforeEach(()=>{
 useSubProfTree.setState({progress:{}})
 useCharacters.setState({characters:{B1:{id:'B1',traits:[],skills:[]}}})
 usePlayer.getState().setProfile({name:'值班员',tier:'二阶',level:20})
 useItems.setState({items:[],recentlyDeleted:[],currency:{乐园币:0,灵魂钱币:0,技能点:0,黄金技能点:0}})
 useGame.getState().refillPlayer(1000,1000)
 vi.spyOn(reports,'runBattleSummaryPhase').mockResolvedValue('')
})
afterEach(()=>{vi.restoreAllMocks();reset.forEach(f=>f())})
const state=()=>sealState()!
const stock=()=>useItems.getState().items[0].seal!
const job=()=>state().story!
function device(effect:string,id='夹具'):InventoryItem{
 const p=sealBase(effect)!
 return {id,name:'无声针'+id,category:'工具',quantity:1,gradeDesc:'白色',addedAt:1,
   equipped:false,tags:[],effect:'造成爆炸，恢复生命 500',seal:{uid:id,plan:p.id,effect,tier:p.tier,kit:'standard',branch:p.branch,
     charges:2,damage:0,version:1,box:'bronze',medium:'wax',layers:3,maker:'值班员',history:[]}}
}
function init(effect='c2',escort=true){
 enrollSeal()
 const item=device(effect),caseItem=device('a1','保管'),target:InventoryItem={id:'药笺',name:'旧药笺',category:'材料',gradeDesc:'白色',
   addedAt:1,quantity:1,equipped:false,tags:[],effect:''}
 caseItem.seal!.hold='单'
 useItems.setState({items:escort?[item,caseItem]:[item]})
 sealTransaction('派出',s=>{
   s.exams=[0];s.known.push(effect);s.learned[effect]=40;s.deployed='夹具'
   if(escort)s.work={escort:'单',holds:{单:{id:'单',uid:'保管',item:target,sample:'paper',pressure:2,erosion:2,step:0,
     route:'road',spent:false,leaked:false,isolated:false}}}
   return '派出'
 })
}
function battle(){
 const me=buildCombatant('B1','player')
 const foe=buildCombatant('X','enemy',{name:'回锁偶',tier:'一阶',isTransient:true,maxHp:5000})
 const b=assembleBattle({B1:me,X:foe},{reason:'护送',location:'渡船',endConditions:[],rules:'duel-v2'})
 b.order=['B1','X'];b.turn=0;b.stage='awaiting_player'
 return b
}
function act(b:BattleState,key:string,target='B1'){
 return settleAction({state:b,actorId:'B1',kind:'item',targetIds:[target],itemId:SEAL_ORDER+key})
}
const story=(action:string)=>sealStoryAction(state().revision,action,sealStoryQuote())
function ferry(){
 story('查验');story('磨痕');story('停钟');story('hear');story('go')
}

it('仅持物无自动登记，通用物品行动不能使用封具或在押物',()=>{
 const d=device('c2')
 useItems.setState({items:[d]})
 const b=battle()
 expect(b.seal).toBeUndefined();expect(sealState()).toBeUndefined()
 expect(inferItemEffect(d).kind).toBe('none')
 expect(inferItemEffect({...d,seal:undefined,sealHold:'单'}).kind).toBe('none')
 useCombat.getState().setBattle(b)
 for(const itemId of [d.id,d.name,SEAL_ORDER+'patch']){
   const command={kind:'item' as const,itemId,targetIds:['X']}
   expect(settleAction({state:b,actorId:'B1',...command}).skipped).toBe(true)
   applyCombatHand(b,'B1',command)
   expect(useCombat.getState().battle).toBe(b)
 }
})
it('只有真标签可拦，下一轮免疫，不处理本体或改变上一手',()=>{
 init()
 const b=battle()
 expect(sealPresent()).toBeDefined()
 expect(sealEscort(state())?.margin).toBe(6)
 expect(act(b,'c2','X').skipped).toBe(true)
 b.seal!.marks.X=['泄口','外纹']
 const out=act(b,'c2','X').state
 expect(out.seal?.charges).toBe(1);expect(b.seal?.charges).toBe(2)
 expect(out.participants.X.curHp).toBe(b.participants.X.curHp)
 out.turn=1
 const next=advanceTurn(out)
 expect(next.seal?.escort?.margin).toBe(5)
 expect(sealOrderIssue(next,'B1','item',['X'],SEAL_ORDER+'c2')).toContain('免疫')
 expect(stock().charges).toBe(2)
 const note=settleSealBattle(next,'player')
 expect(note).toContain('印材');expect(stock().charges).toBe(1)
 expect(stock().witness).toContain('战斗')
 expect(sealEscort(state())?.erosion).toBe(3)
 expect(settleSealBattle(next,'player')).toBe('')
 expect(stock().charges).toBe(1)
})
it('拒绝伪造、自动、多人、取消部署、在押和暂停',()=>{
 init()
 const b=battle()
 expect(sealOrderIssue(b,'B1','item',['B1'],SEAL_ORDER+'patch',true)).toBeTruthy()
 expect(act(b,'c5','B1').skipped).toBe(true)
 b.participants.MP_8=b.participants.X;expect(act(b,'patch').skipped).toBe(true)
 delete b.participants.MP_8
 stock().hold='单';expect(act(b,'patch').skipped).toBe(true)
 delete stock().hold;stock().version++
 expect(act(b,'patch').skipped).toBe(true)
 sealTransaction('暂停',s=>{s.pause=true;return '暂停'})
 expect(battle().seal).toBeUndefined()
})
it('实战行为扣一手，撤退也只结算一次；训练及预演不消耗',()=>{
 init()
 const b=battle();useCombat.getState().setBattle(b)
 applyCombatHand(b,'B1',{kind:'item',targetIds:['B1'],itemId:SEAL_ORDER+'patch'})
 const out=useCombat.getState().battle
 expect(out.seal?.escort?.erosion).toBe(0);expect(out.turn).toBe(1)
 expect(settleSealBattle({...out,training:true},null)).toBe('');expect(stock().charges).toBe(2)
 useCombat.getState().setBattle({...out,retreat:true})
 const ctx:CombatSettlement={raidRef:{current:null},currentEncounterRef:{current:null},combatSettledRef:{current:null},
   applyRaidReward:vi.fn(),postBattleReportToChannel:vi.fn(),currentTurn:()=>1,fail:vi.fn()}
 finishCombat(null,ctx)
 expect(stock().charges).toBe(1);expect(sealEscort(state())?.erosion).toBe(0)
 expect(useComposer.getState().value).toContain('封印实录')
 finishCombat(null,ctx);expect(stock().charges).toBe(1)
})
it('护裙一次裂损，未命中不退料',()=>{
 init('a3b')
 const b=battle();b.seal!.marks.X=['撞匣']
 const q=act(b,'a3b').state
 sealRound(q);sealRound(q)
 expect(q.seal?.escort?.damage).toBe(0)
 q.round++;sealRound(q);expect(q.seal?.escort?.damage).toBe(1)
 const pending=act(b,'a3b').state
 expect(settleSealBattle(pending,'enemy')).toContain('不退')
 expect(stock().charges).toBe(1);expect(stock().witness).toBeUndefined()
})
it('守夜庭只挡每轮一次脉冲，断锚中止，过载破封转入隔离',()=>{
 init('c5')
 const b=battle();b.seal!.marks.X=['脉冲','脉冲']
 expect(act(b,'c5').skipped).toBe(true)
 b.seal!.marks.B1=['可落锚']
 const q=act(b,'c5').state
 expect(q.seal?.charges).toBe(0)
 sealRound(q);expect(q.seal?.escort?.margin).toBe(5)
 q.round++;q.seal!.marks.X=['断锚','脉冲','泄口','共振','外纹']
 sealRound(q)
 expect(q.seal?.escort?.margin).toBe(-1)
 settleSealBattle(q,'enemy')
 expect(state().work?.holds.单.isolated).toBe(true)
 expect(sealEscort(state())).toBeUndefined()
})
it.each([['a3','a','换胆接塔'],['b5','b','只断外扣'],['c2','c','临时隔离后交班'],['c2','call','原钥匙']])('第四声 · %s / %s', (effect,key,method)=>{
 init(effect,false);ferry()
 const rev=state().revision,quote=sealStoryQuote()
 story(key)
 expect(()=>sealStoryAction(rev,key,quote)).toThrow()
 expect(stock().charges).toBe(key==='call'?2:1)
 story('finish');expect(job().method).toBe(method)
 expect(job().saved).toBe(true);expect(job().handed).toBe(true)
 story('pay');story('visit');const coins=useItems.getState().currency.乐园币
 expect(coins).toBe(key==='call'?300:400)
 expect(()=>story('pay')).toThrow()
 expect(sealStoryContext(state())).toContain(method)
 expect(storyOptions(state()).some(v=>v.id==='trace')).toBe(false)
 story('replay');story('同拍');story('磨痕');story('go');story('b');story('finish');story('pay');story('visit');story('stop')
 expect(useItems.getState().currency.乐园币).toBe(coins);expect(job().method).toBe(method)
 usePlayer.getState().setProfile({tier:'六阶',level:60})
 story('trace');story('rush');expect(job().traced).toBeFalsy()
 story('ledger');story('complete')
 expect(job().traced).toBe(true);expect(useItems.getState().items.length).toBe(1)
})
it('误判有救援窗口，拒绝未授权的外窗和过期实物',()=>{
 init('b3',false);story('原样');story('磨痕');expect(()=>story('go')).toThrow()
 story('同拍');story('go');expect(()=>story('b')).toThrow()
 story('wrong');expect(job().phase).toBe('断讯')
 story('aid');expect(job().saved).toBe(true)
})
it('渡船正式战第一轮末推进一次，回写战术封具但不误伤另一张保管单',()=>{
 init('c1');ferry()
 startSealBattle(state().revision,sealStoryQuote())
 const b=useCombat.getState().battle
 expect(b.seal?.story).toBe('船')
 const out=act(b,'c1','ferryWarden').state
 sealRound(out);sealRound(out)
 expect(out.seal?.escort?.margin).toBe(3)
 expect(settleSealBattle(out,'player')).toContain('值班员')
 expect(job().actions).toBe(1)
 expect(sealEscort(state())?.margin).toBe(6)
 expect(settleSealBattle(out,'player')).toBe('')
 useCombat.getState().endBattle('player','完成')
 story('c');expect(job().saved).toBe(true)
})
it('隔纹针只停用一个外纹，不能沉默首领，本战同部位一次',()=>{
 init('b3b')
 const b=battle()
 b.seal!.marks.X=['外纹','脉冲'];b.initialState.X.bossPhases=[{hpPct:.8,strength:2,announce:'护舷升起'}]
 const out=act(b,'b3b','X').state
 sealRound(out);out.round++
 expect(out.seal?.escort?.margin).toBe(5)
 expect(out.participants.X.status).toEqual(b.participants.X.status)
 expect(act(out,'b3b','X').skipped).toBe(true)
})
it('双锚拦截共振，战后工号版本不符时不覆盖',()=>{
 init('c4')
 const b=battle();b.seal!.marks.X=['共振']
 expect(act(b,'c4','X').skipped).toBe(true)
 b.seal!.marks.B1=['双锚位']
 const out=act(b,'c4','X').state
 sealRound(out);expect(out.seal?.escort?.margin).toBe(6)
 stock().version++
 expect(settleSealBattle(out,'player')).toContain('变更');expect(stock().charges).toBe(2)
})
it('未传授首课和未部署不能自行验窗，合同与工号变更使旧选项失效',()=>{
 enrollSeal();expect(()=>story('查验')).toThrow()
 sealTransaction('首课',s=>{s.exams.push(0);return '通过首课'})
 ferry();expect(()=>story('a')).toThrow()
 const quote=sealStoryQuote()
 useMisc.setState({worldName:'雨雾码头'})
 expect(()=>sealStoryAction(state().revision,'call',quote)).toThrow()
})
it('疏散失败后可手动进入真实钟塔救援，不能重复启动',()=>{
 init('c2',false);ferry();story('wrong')
 startSealBattle(state().revision,sealStoryQuote())
 expect(()=>startSealBattle(state().revision,sealStoryQuote())).toThrow()
 const b=useCombat.getState().battle
 expect(b.seal?.story).toBe('塔')
 expect(settleSealBattle(b,'player')).toContain('钟塔救援')
 expect(job().phase).toBe('交接');expect(job().saved).toBe(true)
})
it.each([
 ['货舱','a3b','B1',4],['锚台','c4','ferryWarden',4],['泵房','c2','ferryWarden',4],['舷窗','b3b','ferryWarden',3]
] as const)('可选择实际守位 %s，事件仅取决于守位并能实际拦截',(position,effect,target,margin)=>{
 init(effect,false);ferry()
 startSealBattle(state().revision,sealStoryQuote(),position)
 const out=act(useCombat.getState().battle,effect,target).state
 sealRound(out)
 expect(out.seal?.escort?.margin).toBe(margin)
 expect(out.seal?.applied).toBe(true)
 expect(stock().charges).toBe(2)
})
it('撤离原合同后不可拿沙盘公证，工号改动须重新确认',()=>{
 init('a3',false);ferry()
 const old=sealStoryQuote()
 stock().version++
 expect(()=>sealStoryAction(state().revision,'a',old)).toThrow()
 expect(stock().charges).toBe(2)
 expect(job().actions).toBe(2)
 story('wrong');story('abandon');story('pay');story('visit')
 expect(job().payout).toBe(0)
 story('replay');story('磨痕');story('停钟');story('hear');story('go')
 expect(()=>startSealBattle(state().revision,sealStoryQuote())).toThrow()
 story('a');story('finish');story('pay')
 expect(stock().witness).toBeUndefined()
 expect(job().saved).toBe(false)
 expect(job().replay?.saved).toBe(true)
})
it('一人庭能在无护送物时保护本人，不能拦不可清除状态或再挡第二次',()=>{
 init('c5b',false)
 const b=battle(),out=act(b,'c5b').state
 const toxin=(removable:boolean)=>applyDuelStatus(out,'X','B1',{tag:'poison',resistType:'none',chance:1,removable},'毒雾',
   ()=>({name:'中毒',emoji:'',tone:'debuff',effect:'毒雾',mod:{poisonStacks:1,poisonUnit:1},toEnemy:true}),()=>0,false,[],()=>0)
 expect(out.seal?.personal).toBe(true)
 expect(toxin(false)).toBe(true)
 expect(out.seal?.personal).toBe(true)
 const before=structuredClone(out.participants.B1.status)
 expect(toxin(true)).toBe(false)
 expect(out.participants.B1.status).toEqual(before)
 expect(out.seal?.personal).toBeUndefined()
 expect(toxin(true)).toBe(true)
 expect(out.seal?.charges).toBe(1)
})
it('入门不造封具也能请值班员拿钥匙，照实结算代办费',()=>{
 enrollSeal()
 sealTransaction('首课',s=>{s.exams.push(0);return '识别原封'})
 story('原样');story('磨痕');story('停钟');story('go')
 story('call');story('finish');story('pay')
 expect(job().saved).toBe(true)
 expect(job().payout).toBe(300)
 expect(useItems.getState().items).toEqual([])
})
it('只有外观拓片的解封师请人补验，双层证据不足',()=>{
 init('b3',false)
 sealTransaction('留底',s=>{s.learned.a1=40;return '拓片'})
 story('查验');story('磨痕');story('停钟');story('拓片');story('go')
 story('b');story('finish')
 expect(job().method).toBe('请值班员协助验扣')
 expect(job().saved).toBe(true)
 expect(job().evidence).toBe(false)
})
it('医术不能凭空认人，核实并获准后可为塔下救援留下定位',()=>{
 init('a1',false)
 useCharacters.getState().addRecipe('B1','医术',{id:'probe',name:'能量探诊',output:'观察外泄波动'})
 story('查验');story('磨痕');story('停钟')
 expect(()=>story('维生波动')).toThrow()
 story('hear');story('维生波动');story('go');story('wrong')
 startSealBattle(state().revision,sealStoryQuote())
 settleSealBattle(useCombat.getState().battle,'enemy')
 useCombat.getState().endBattle('enemy','撤退')
 story('triage')
 expect(job().saved).toBe(true)
 expect(job().method).toBe('按维生波动接应')
})
