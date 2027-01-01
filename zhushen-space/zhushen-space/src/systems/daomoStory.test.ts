import { beforeEach, afterEach, describe, it, expect } from 'vitest'
import { useCombat, emptyBattle } from '../store/combatStore'
import { useCharacters } from '../store/characterStore'
import { useItems } from '../store/itemStore'
import { useGame } from '../store/gameStore'
import { useMisc } from '../store/miscStore'
import { usePlayer } from '../store/playerStore'
import { useSkillTree } from '../store/skillTreeStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { TIERS } from './derivedStats'
import { MIEFA_TREE_ID } from './miefaTree'
import { makeMiefaFight, miefaReports } from './miefaCombat'
import { settleAction } from './combatEngine'
import { pickEnemyAction } from './enemyAI'
import { acceptMiefaStory, finishMiefaBattle, getMiefaCombat, miefaDesk, miefaStory, runMiefaAction } from './miefaRuntime'
import { daomoCredits, daomoLessons } from './daomoLessons'
import { daomoBattleNeeded, daomoHandoff, daomoJournal, daomoStoryActions, recordDaomoBattle } from './daomoStory'
import { startDaomoBattle } from './daomoStoryBattle'
import { newMiefa, type MiefaState, type MiefaContext } from './miefa'
import { heritageActions, heritageSkillActive } from './miefaHeritage'

const restore=[useSkillTree,useCharacters,useItems,usePlayer,useSubProfTree,useMisc,useCombat,useWorldRecord,useGame].map(store=>{
  const before=store.getState()
  return ()=>store.setState(before as never,true)
})
const tree=useSkillTree.getState
const s=()=>tree().progress.B1?.miefa!
const tier=(n:number)=>usePlayer.getState().setProfile({level:n<13?n*10:n===13?140:155,tier:TIERS[n-1]})
const rank=(...ids:string[])=>ids.forEach(id=>expect(tree().rankUpNode('B1',id),id).toBe(true))
const micro=(id:string)=>rank(id,id,id)
const run=(id:string,confirm=true)=>runMiefaAction(id,s()?.revision??0,confirm)
const action=(id:string)=>miefaDesk().actions.find(a=>a.id===id)
const marker=()=> '【试炼通过·'+s().trial!.token+'】'
const input=()=> '我继续进行灭法试炼「'+s().trial!.title+'」。'+s().trial!.text
const witness=(ok=true)=>{
  const tag=marker(),command=input(),turn=s().trial!.round+1
  expect(miefaStory(command).includes(tag),s().trial?.id).toBe(ok)
  const sign=daomoHandoff(s())
  if(sign&&ok){
    const recall='我只回忆试炼「'+s().trial!.title+'」的实战记录，不交接。'
    expect(miefaStory(recall)).not.toContain(sign)
    expect(acceptMiefaStory(sign+'\n'+tag,turn,recall)).toBe(false)
    expect(miefaStory(command)).toContain(sign)
    expect(acceptMiefaStory('【安全区签收·空箱】\n'+tag,turn,command)).toBe(false)
    expect(acceptMiefaStory(tag,turn,command)).toBe(false)
  }
  expect(acceptMiefaStory('交接完成。\n'+sign+'\n'+tag,turn,command)).toBe(ok)
  expect(acceptMiefaStory(tag,turn+1,command)).toBe(false)
}
const learn=(...ids:string[])=>ids.forEach(id=>{
  const a=action(id)
  expect(a,id).toBeDefined()
  expect(a?.lock,id).toBeFalsy()
  run(id)
  if(a!.trial){witness();run(id)}
})
const report=(id:string)=>makeMiefaFight(getMiefaCombat()!,id,1000).report
function enroll(){
  learn('init','blue.1');rank('A1');micro('A2');rank('A3')
  tier(2);learn('bind.w');rank('A4');micro('B1');rank('B2');learn('blue.2');rank('B3')
}
function choose(){
  learn('daomo.trace','daomo.smoke')
  tier(3);learn('blue.3','space','try.daomo');rank('C1','C2');micro('C3');rank('C4')
  tier(4);learn('blue.4','vessel.blade','daomo.seal');micro('D1');rank('D2','D3')
  tier(5);learn('blue.5','control','daomo.hear')
  expect(()=>run('choose.daomo.',false)).toThrow()
  expect(s().route).toBeUndefined()
  learn('choose.daomo.');rank('E1');micro('daomo.R1');rank('daomo.R2')
}
function escort(id:string){
  run(id)
  const trial=s().trial!,box=s().daomo!.escort!.targetId
  expect(daomoBattleNeeded(s())).toBe(true)
  witness(false)
  const r=report(id),proof=r.daomo!
  Object.assign(proof,{targetId:box,protected:[box],alive:true,safe:true,responded:true,escaped:true})
  proof.actions=[
    {step:3,name:'开路',enemy:'E',before:32,after:40,success:true,beneficiary:box},
    {step:4,name:'应讯撤离',enemy:'',before:40,after:40,success:true}
  ]
  r.corruption=40
  if(id==='daomo.keep'){
    finishMiefaBattle({...r,battleId:'别人的',charId:'MP_4'})
    finishMiefaBattle({...r,battleId:'安全区代签',daomo:{...proof,safe:false}})
    finishMiefaBattle({...r,battleId:'前一次战报',daomo:{...proof,trialId:'撤销'}})
    finishMiefaBattle({...r,battleId:'同名世界',daomo:{...proof,world:'world.2'}})
    finishMiefaBattle({...r,battleId:'追兵倒下',daomo:{...proof,responded:false}})
    finishMiefaBattle({...r,battleId:'空箱',daomo:{...proof,protected:['box-other']}})
    expect(s().reports).not.toContain('别人的')
    witness(false)
  }
  finishMiefaBattle(r);finishMiefaBattle(r)
  expect(s().daomo?.receipt?.token).toBe(trial.token)
  expect(s().reports.filter(v=>v===id)).toHaveLength(1)
  expect(s().evidence).not.toContain(id)
  witness()
  run(id)
  expect(s().daomo?.escort).toBeUndefined()
}
function realGate(stop:boolean) {
  usePlayer.getState().setProfile({attrs:{str:5500,agi:6500,con:6500,int:5600,cha:50,luck:20}})
  useGame.setState(g=>({player:{...g.player,hp:600000,maxHp:600000,mp:400000,maxMp:400000}}))
  startDaomoBattle(s().revision)
  let battle=useCombat.getState().battle
  battle.battleId=stop?'临界关口':'终试关口'
  const hero=()=>battle.participants.B1.miefa!
  const action=(name:string,target='gatekeeper')=>{
    const result=settleAction({state:battle,actorId:'B1',kind:'skill',skillId:'mf:'+name,targetIds:[target]})
    battle=result.state
    expect(hero().report.daomo?.actions.at(-1)?.name,name+' '+result.logLines.join('/')).toBe(name)
  }
  if(stop)hero().plan.heart='魔影'
  action('借刃')
  action('续刀')
  expect(hero().daomo?.layers).toBe(2)
  if(stop){
    expect(hero().report.corruption).toBe(62)
    hero().plan.heart='收势'
    action('回鞘','B1')
    expect(hero().report.daomo?.stopped).toBe(true)
  }else{
    action('开路')
    const intercept=pickEnemyAction(battle,'gatekeeper')
    expect(intercept).toMatchObject({kind:'attack',targetIds:['B1']})
    battle=settleAction({state:battle,actorId:'gatekeeper',...intercept}).state
    expect(hero().report.daomo?.protected).toEqual([s().trial!.target])
    action('应讯撤离','B1')
    expect(battle.retreat).toBe(true)
  }
  const r=miefaReports(battle,null)[0]
  useCombat.setState({battle:emptyBattle()})
  finishMiefaBattle(r)
  expect(s().daomo?.receipt?.battleId).toBe(r.battleId)
}
beforeEach(()=>{
  useCharacters.setState({characters:{}})
  usePlayer.getState().setProfile({profession:'灭法之影',tier:'一阶',level:10})
  useItems.setState({items:[{id:'w',name:'一柄刀',effect:'',tags:[],category:'武器',gradeDesc:'白色',quantity:1,equipped:true,addedAt:1}]})
  useSubProfTree.setState({progress:{}})
  useSkillTree.setState({progress:{}})
  useWorldRecord.setState({activeId:'井台-1'})
  useMisc.setState({worldTime:'第1天',worldName:'井台',turnCount:1})
  useCombat.setState({battle:emptyBattle()})
  tree().setActiveTree('B1',MIEFA_TREE_ID)
})
afterEach(()=>restore.forEach(reset=>reset()))
describe('刀魔 · 第三声钟',()=>{
  it('二阶仅留自愿入口。中断、跨世界和过期凭据不能显形，听令者后仍能反悔',()=>{
    enroll()
    expect(s().daomo).toBeUndefined()
    expect(daomoJournal(s())).toEqual([])
    expect(miefaStory('回家')).not.toContain('第三声钟')
    expect(miefaDesk().actions.filter(a=>a.id.includes('daomo')).map(a=>a.id)).toEqual(['daomo.trace'])
    learn('daomo.trace','daomo.smoke')
    expect(action('try.daomo')?.lock).toBeTruthy()
    tier(3);learn('blue.3');run('try.daomo')
    const tag=marker()
    useWorldRecord.setState({activeId:'井台-2'})
    witness(false)
    run('cancel');run('try.daomo')
    expect(acceptMiefaStory(tag,2,input())).toBe(false)
    witness();run('try.daomo')
    expect(s().daomo?.revealed).toBe(true)
    expect(s().route).toBeUndefined()
    expect(getMiefaCombat()?.daomoWorld).toBeUndefined()
  })
  it('初醒至无上，实战和交接分开核验，终试不再要求临界，越线保留历史',()=>{
    enroll();choose()
    tier(6);learn('blue.6','talent','king.20','daomo.mid');micro('F1');rank('F2','daomo.R3')
    tier(7);learn('blue.7','king.30','daomo.final');micro('daomo.R4');rank('daomo.R5')
    expect(tree().progress.B1.spent).toBe(109)
    learn('tier.7','daomo.bell.备用钟')
    run('daomo.gate')
    startDaomoBattle(s().revision)
    const battle=useCombat.getState().battle
    expect(battle.active).toBe(true)
    expect(battle.training).toBeFalsy()
    expect(battle.participants.B1.miefa?.report.daomo?.trialId).toBe(s().trial?.token)
    expect(battle.initialState.gatekeeper.tier).toBe(TIERS[6])
    useCombat.setState({battle:emptyBattle()})
    run('cancel')
    escort('daomo.gate')
    tier(8);learn('blue.8','king.40','tier.8','path.preview.daomo')
    tier(9);learn('thunder','blue.9','tier.9','king.近战')
    expect(action('path.daomo.承雷反斩')?.lock).toContain('复仇')
    learn('tablet.page.revenge1','path.daomo.承雷反斩')
    tier(10);learn('blue.10','tier.10','tablet.page.revenge2','path.daomo.黑蓝烟幕','daomo.falseBell')
    expect(s().slots).toContain('黑蓝烟幕')
    expect(s().points).toBe(29)
    tier(11);learn('blue.11','tier.11','path.daomo.破壁一刀')
    tier(12);learn('tier.12','core.吞噬','blue.12','daomo.repair','path.daomo.合刃·不逐')
    tier(13);learn('blue.13','heart','will','tier.13','path.daomo.返听','mentor.blade.meet','mentor.blade.lesson','mentor.blade.断后收势','daomo.signal')
    expect(s().loadout).toEqual(['错拍回刀','断后收势'])
    escort('daomo.keep')
    expect(action('daomo.recognize')?.lock).toContain('知其止')
    run('daomo.stop')
    const stop=report('临界')
    stop.corruption=40
    stop.daomo!.actions=[{step:6,name:'回鞘',enemy:'E',before:60,after:60,success:true}]
    finishMiefaBattle({...stop,battleId:'自动'})
    witness(false)
    realGate(true)
    witness();run('daomo.stop')
    learn('daomo.recognize','rest')
    expect(s().corruption).toBe(42)
    run('daomo.return');realGate(false);witness();run('daomo.return')
    expect(()=>run('daomo.awake',false)).toThrow()
    learn('daomo.awake')
    expect(s().daomo?.awake).toBe(true)
    expect(action('daomo.awake')).toBeUndefined()
    tier(14);learn('blue.14','tier.14','path.daomo.开路·最后一人','research.start.daomo')
    expect(getMiefaCombat()?.skills).toContain('开路·最后一人')
    const cross=report('越线')
    cross.corruption=100
    finishMiefaBattle(cross)
    expect(s().daomo).toMatchObject({awake:false,onceAwake:true,crossed:true})
    learn('daomo.stay','daomo.memory.旧友')
    expect(action('daomo.echo')).toBeUndefined()
    expect(action('daomo.stay')).toBeUndefined()
    learn('daomo.memory.旧物','daomo.echo')
    expect(getMiefaCombat()).toMatchObject({daomoSoloUsed:true,daomoEcho:true})
    expect(action('daomo.echo')).toBeUndefined()
    expect(action('daomo.part')).toBeUndefined()
    learn('daomo.memory.旧地','daomo.part','daomo.stayBack')
    expect(action('daomo.ending')).toBeUndefined()
    expect(()=>run('daomo.part',false)).toThrow()
    const history={points:s().points,heart:s().heart,corruption:s().corruption,route:s().route}
    learn('daomo.part')
    expect(()=>run('daomo.ending',false)).toThrow()
    learn('daomo.ending')
    expect(action('daomo.ending')).toBeUndefined()
    expect(()=>run('daomo.ending')).toThrow()
    expect(s()).toMatchObject(history)
    expect(JSON.parse(JSON.stringify(s())).daomo.ending).toEqual(s().daomo?.ending)
    expect(s().daomo?.ending?.scene).toContain('敲响第三声')
    expect(miefaStory('回到主线')).toContain('告别只存在于独立战例')
    expect(miefaStory('回到主线')).not.toContain(s().daomo!.ending!.scene)
    expect(s().corruption).toBe(100)
    expect(getMiefaCombat()?.state.route).toBe('daomo')
    useWorldRecord.setState({activeId:'井台-2'})
    expect(getMiefaCombat()?.daomoSoloUsed).toBe(false)
    expect(action('daomo.echo')).toBeDefined()
  },30000)
  it('旧道精研可抵费，正式封禁只能旁修，已融合的错拍不补发也不阻断后收势',()=>{
    const c:MiefaContext={tier:14,level:155,world:'井台',round:1,skills:[],rest:true,daomo:{world:'w',equipped:true,finishedWorld:false,transfer:{desc:'转入'}}}
    const old:MiefaState={...newMiefa(),eligible:true,daomo:{revealed:true,awake:false},route:'pokong',daomoLegacy:true,qStage:14,vessel:'blade',weapon:'w',
      nodes:['A0','A1','A4','B2','D2','D3'],done:['daomo.trace','daomo.smoke','try.daomo','daomo.seal','control','daomo.hear','path.pokong.截阵三步','path.pokong.破空止步'],
      learned:['截阵三步','破空止步'],slots:['破空止步'],traits:{'已失去·错拍回刀':1}}
    expect(daomoCredits(old)).toEqual([1,10])
    const choose=()=>daomoLessons(old,c).find(r=>r.id==='choose.daomo.')
    expect(choose()?.lock).toContain('正式世界')
    c.daomo!.finishedWorld=true
    old.choice.seal='封禁'
    expect(choose()).toBeUndefined()
    delete old.choice.seal
    choose()!.apply(old)
    expect(old.slots).toEqual([])
    expect(heritageSkillActive(old,'破空止步')).toBe(false)
    expect(heritageActions(old,c).some(a=>a.id==='mentor.blade.断后收势')).toBe(true)
    expect(heritageActions(old,c).some(a=>a.id==='mentor.blade.lesson')).toBe(false)
    expect(daomoStoryActions(old,c).some(a=>a.id==='daomo.awake')).toBe(false)
  })
  it('斩压研究不拼接不同世界的记录，100%时已付的法力仍算真实代价',()=>{
    const s:MiefaState={...newMiefa(),eligible:true,route:'daomo',daomo:{revealed:true,awake:false},choice:{'研究·daomo':'斩压·自研版'},done:['try.daomo']}
    const sample=makeMiefaFight({state:s,skills:[],nodes:[],charId:'B1',day:0,bladeReady:true},'守门战',1000).report
    function test(world:string,success:boolean){
      sample.daomo!.world=world
      sample.daomo!.actions=[{step:3,name:'斩压·自研版',cost:60,enemy:'E',success,before:100,after:100}]
      recordDaomoBattle(s,sample,world)
    }
    test('w',true);test('w2',false)
    expect(s.daomo?.research?.success).toBeFalsy()
    test('w2',true)
    expect(s.daomo?.research).toMatchObject({world:'w2',success:true,failed:true,paid:true})
  })
})
