import { afterEach,beforeEach,expect,it,vi } from 'vitest'
import { useCharacters } from '../store/characterStore'
import type { BattleState,CombatActionKind } from '../store/combatStore'
import { useCombat } from '../store/combatStore'
import { useSkillTree } from '../store/skillTreeStore'
import { usePlayer } from '../store/playerStore'
import { buildCombatant,assembleBattle,settleAction,tickRoundStart } from './combatEngine'
import { newRoam,type RoamRoute } from './roam'
import { roamMoves,roamRound,type RoamPlan } from './roamCombat'
import { settleRoamBattle } from './roamCombatRuntime'
import * as api from './roamRuntime'
import * as story from './roamJourney'

const start=useCharacters.getState()
const combat=useCombat.getState()
const progress=useSkillTree.getState()
const player=usePlayer.getState()
const profile=newRoam()
beforeEach(()=>{
  useCharacters.setState({characters:{
    B1:{id:'B1',traits:[],skills:[]},
    X:{id:'X',traits:[],skills:[{id:'heavy',name:'蓄力斩',level:'Lv.1',desc:'蓄力一手',skillType:'主动',effect:'斩击敌人，造成物理伤害',addedAt:1}]}
  }})
  Object.assign(profile,newRoam(),{enrolled:true,eligible:true,stage:7})
  vi.spyOn(api,'roamActive').mockReturnValue(true)
  vi.spyOn(api,'roamRead').mockImplementation(()=>structuredClone(profile))
  vi.spyOn(api,'roamWorld').mockReturnValue('test')
  vi.spyOn(api,'roamTier').mockReturnValue(7)
  vi.spyOn(api,'roamHidden').mockReturnValue(false)
  vi.spyOn(story,'roamSite').mockReturnValue(undefined)
})
afterEach(()=>{
  vi.restoreAllMocks()
  useCharacters.setState(start,true)
  useCombat.setState(combat,true)
  useSkillTree.setState(progress,true)
  usePlayer.setState(player,true)
})

function fight(route:RoamRoute='trace',duel=false){
  profile.route=route
  profile.nodes=['A0','A1','A3','B3','C3','C4','D1','D3','E1','E3','F1','F3','G1',route+'.E',route+'.F',route+'.G']
  const me={...buildCombatant('B1','player'),maxHp:5000,initHp:5000,initEp:83,maxEp:83,patk:100,pdef:0}
  const x={...buildCombatant('X','enemy',{name:'行者',isTransient:true,tier:'一阶',maxHp:5000}),patk:80,pdef:0,maxEp:1000}
  const ally=buildCombatant('A','player',{name:'药师',isTransient:true,maxHp:5000})
  const b=assembleBattle({B1:me,X:x,Y:{...x,name:'追兵'},A:ally},{reason:'护送',location:'山路',endConditions:[],
    rules:duel?'duel-v2':undefined})
  b.turn=0;b.order=['B1','X','Y','A'];b.stage='awaiting_player'
  return b
}
function move(b:BattleState,name:string,p:Partial<RoamPlan>={}){
  const m=roamMoves(b,{enemy:'X',ally:'B1',line:b.roam?.lines[0]?.id??0,first:false,keepNew:false,...p}).find(x=>x.name===name)
  expect(m,name).toBeDefined()
  return m!
}
function act(b:BattleState,name:string,p:Partial<RoamPlan>={}){
  const m=move(b,name,p)
  expect(m.reason,name).toBe('')
  const out=settleAction({state:b,actorId:'B1',kind:'skill',skillId:m.id,targetIds:[m.plan.enemy]})
  expect(out.skipped,out.logLines.join(' ')).toBeFalsy()
  return out.state
}
function npc(b:BattleState,kind:CombatActionKind='attack',target='B1',actorId='X'){
  return settleAction({state:b,actorId,kind,targetIds:[target],skillId:kind==='skill'?'heavy':undefined}).state
}
function next(b:BattleState){roamRound(b);b.round++;return b}

it('真实存档补选后只开放已学招式，战后凭证只登记一次，换主修即停用',()=>{
  vi.restoreAllMocks()
  usePlayer.getState().setProfile({tier:'一阶',level:10,profession:'漫游猎人'})
  useSkillTree.setState({progress:{}})
  const db=useSkillTree.getState
  db().setActiveTree('B1','tree_jianshi_v1')
  expect(fight().roam).toBeUndefined()
  expect(db().enrollRoam(db().progress.B1,'守门')).toBe(true)
  const b=fight()
  expect(roamMoves(b,{enemy:'X',ally:'B1',line:0,first:false,keepNew:false}).map(m=>m.name)).toEqual(['踏线'])
  const direct=useCharacters.getState().characters.B1.skills.find(s=>s.name==='踏线')!
  expect(settleAction({state:b,actorId:'B1',kind:'skill',skillId:direct.id,targetIds:['X']}).skipped).toBe(true)
  const out=npc(act(b,'踏线'))
  expect(settleRoamBattle(out,'player')).toContain('确证')
  expect(api.roamRead().evidence).toContain('proof')
  expect(settleRoamBattle(out,'player')).toBe('')
  db().setActiveTree('B1','tree_jianshi_v1')
  expect(fight().roam).toBeUndefined()
})

it('默认关闭、自动战斗、过期命令或异目标不扣费不出手',()=>{
  const b=fight(),m=move(b,'踏线')
  const opts={state:b,actorId:'B1',kind:'skill' as const,skillId:m.id,targetIds:['X']}
  expect(settleAction({...opts,automatic:true}).skipped).toBe(true)
  expect(settleAction({...opts,targetIds:['Y']}).skipped).toBe(true)
  expect(settleAction({...opts,itemId:'bad'}).skipped).toBe(true)
  expect(settleAction({...opts,state:act(b,'错肩')}).skipped).toBe(true)
  vi.mocked(api.roamActive).mockReturnValue(false)
  expect(fight().roam).toBeUndefined()
  expect(settleAction(opts).state).toEqual(b)
})
it.each([true,false])('踏线经真实攻击减伤，且确证只给同源回击一次，决斗 %s',duel=>{
  const b=fight('trace',duel)
  const base=b.participants.B1.curHp-npc(b).participants.B1.curHp
  const first=act(b,'踏线')
  expect(first.participants.X.curHp).toBeLessThan(b.participants.X.curHp)
  expect(move(first,'踏线').reason).toBeTruthy()
  const second=npc(first)
  expect(second.participants.B1.curHp).toBe(b.participants.B1.curHp-Math.round(base*.75))
  expect(move(second,'错肩',{enemy:'Y'}).power).toBe(1)
  expect(move(second,'错肩').power).toBe(1.45)
  const end=act(second,'错肩')
  expect(end.participants.B1.curEp).toBe(80)
  expect(end.roam?.proof).toBeUndefined()
  expect(move(end,'错肩').power).toBe(1)
})
it('护送线认代挡后的实际对象，落空后改押才记实绩，确证到第二手结束失效',()=>{
  let b=act(fight(),'护送线',{ally:'A'})
  b.participants.A.guardedBy='B1'
  b=npc(b,'attack','A')
  expect(b.roam?.proof).toBeUndefined()
  b=npc(act(next(b),'踏线'),'attack','A')
  expect(b.roam?.evidence).toContain('missThenProof')
  b=act(next(b),'错肩',{enemy:'Y'})
  expect(b.roam?.proof?.target).toBe('B1')
  expect(act(next(b),'错肩',{enemy:'Y'}).roam?.proof).toBeUndefined()
})
it('听脚必须看到真实蓄力，拆势只打断可打断目标',()=>{
  const b=npc(act(fight(),'听脚'),'skill')
  expect(b.participants.X.charging).toBeDefined()
  expect(b.roam?.proof?.event).toBe('蓄力')
  const c=act(next(b),'拆势')
  expect(c.participants.X.charging).toBeUndefined()
  expect(c.roam?.evidence).toContain('interrupt')
  b.participants.X.controlWard=true
  const d=act(b,'拆势')
  expect(d.participants.X.charging).toBeDefined()
  expect(d.roam?.blocked?.rate).toBe(.15)
})
it('追问须同源动作重演，双源失活则合形指令失效；射源只拦截一次真实再生',()=>{
  let b=npc(act(fight(),'踏线'))
  b.roam!.tags.X=['再生寄体','元素源']
  b.roam!.tags.Y=['深渊源']
  b.roam!.stage=9
  b=npc(act(next(b),'追问'))
  const replay=move(b,'复现·合形')
  expect(replay.power).toBe(1.95)
  const gone=structuredClone(b)
  gone.participants.Y.left=true
  expect(settleAction({state:gone,actorId:'B1',kind:'skill',targetIds:['X'],skillId:replay.id}).skipped).toBe(true)
  expect(act(b,'复现·合形').roam?.evidence).toContain('dual')
  b=act(next(b),'旧事重演·射源')
  expect(b.roam?.evidence).toContain('ultimate')
  const x=b.participants.X,hp=x.curHp
  x.status.push({id:'test',name:'再生',startTurn:1,addedAt:1,combat:{hotPerRound:10}})
  tickRoundStart(b)
  expect(b.roam?.evidence).toContain('regen')
  expect(x.curHp).toBe(hp)
  tickRoundStart(b)
  expect(x.curHp).toBe(hp+10)
})
it('留门识别真实拆线，移扣不续时，双目标终技分别计算伤害',()=>{
  let b=fight('snare')
  b.roam!.tags.X=['剪绳']
  b=npc(act(b,'留门'),'defend')
  expect(b.roam?.proof?.event).toBe('拆线')
  expect(b.roam!.lines[0].clasp).toBeDefined()
  const solo=act(next(b),'返绳')
  expect(act(next(solo),'空出一道门').roam?.ward).toBe(.3)
  b=act(b,'留门',{enemy:'Y',first:true})
  const end=b.roam!.lines[0].end
  expect(act(b,'移扣',{ally:'A'}).roam?.lines[0].end).toBe(end)
  b=npc(b,'attack','B1','Y')
  const out=act(next(b),'空出一道门')
  expect(out.participants.X.curHp).toBeLessThan(b.participants.X.curHp)
  expect(out.participants.Y.curHp).toBeLessThan(b.participants.Y.curHp)
  expect(out.roam?.lines).toHaveLength(0)
  expect(out.roam?.proof).toBeUndefined()
})
it('系返和弃载处理真实拖离，保留确证可配合回程锚救援',()=>{
  let b=fight('dive')
  b.roam!.tags.X=['拖离']
  b=npc(act(b,'系返'))
  expect(b.roam?.proof?.event).toBe('牵引')
  expect(b.roam?.tether).toBeUndefined()
  b=npc(act(next(b),'返绳'))
  expect(b.roam?.tether).toBeTruthy()
  expect(act(b,'弃载').roam?.tether).toBeUndefined()
  const rescued=act(b,'把人带回来')
  expect(rescued.roam?.tether).toBeUndefined()
  expect(rescued.roam?.lines).toHaveLength(0)
  expect(rescued.roam?.evidence).toContain('ultimate')
})
it('双潮现场保留槽、预告与委托结算证据，训练无写入',()=>{
  vi.mocked(story.roamSite).mockReturnValue({id:'well',slots:1,pulse:1,bias:2})
  let b=npc(act(fight('balance'),'踏线'))
  b=act(next(b),'听潮')
  b=act(next(b),'静潮一息')
  next(b)
  expect(b.roam?.site).toMatchObject({intercepted:true,bias:1,slots:0,adjusted:1})
  expect(move(b,'偏流').reason).toBeTruthy()
  const save=vi.spyOn(api,'roamSettle').mockImplementation((_r,_id,fn)=>fn(profile))
  const field=vi.spyOn(story,'settleRoamSite').mockReturnValue('交阵成功')
  expect(settleRoamBattle({...b,training:true},'player')).toBe('')
  expect(save).not.toHaveBeenCalled()
  expect(settleRoamBattle(b,'player')).toContain('交阵成功')
  expect(field).toHaveBeenCalledWith(profile,'well',{adjusted:1,intercepted:true,pulseFired:true,endBias:1,won:true})
  expect(profile.evidence).toContain('proof')
})
