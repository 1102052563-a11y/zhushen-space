import { useState } from 'react'
import type { BattleState, CombatStatBlock } from '../store/combatStore'
import { advanceTurn, assembleBattle, checkEnd, currentActorId, settleAction } from '../systems/combatEngine'
import { MOLIAN_PREFIX } from '../systems/molianCombat'
import { molianCombatSnapshot, molianDesk } from '../systems/molianRuntime'
import { MolianCombatPanel } from './MolianCombatPanel'

const hints = {
  blood:['先挂镰见血，再选「汲血·守势」，汲血选「取样开启」。','施展「黑焰替身」，观察替身受击时的生命代价。'],
  dance:['选「回响·候招」，押残影的下一手是直接攻击。','先挂镰，再用「灵魂武器·魔镰」绕后，或以「穿空避击」躲过直击。'],
  hunt:['先挂镰，再用「副钩救援」接住袭向落井人的一击。','先挂镰，再对残影挂「副镰」，以「交叉回钩」露出要害。'],
}
const rounds=8
const block = (name:string,side:'player'|'enemy'):CombatStatBlock => ({
  side,name,level:35,tier:'四阶',bioStrength:'',
  patk:24,pdef:0,matk:20,mdef:0,maxHp:side==='player'?1200:3200,maxEp:200,
  attrs:{str:20,agi:20,con:20,int:20,cha:10,luck:0},
})
type Match = {battle: BattleState; lines:string[]}
function currentTrial(token:string) {
  const {blocked,ready,actions}=molianDesk()
  const hero=molianCombatSnapshot(), trial=hero?.trial
  if(blocked || ready || !hero || !trial || trial.token!==token || !/^(blood|dance|hunt)\.try[12]$/.test(trial.id)
    || !actions.some(a=>a.id===trial.id && !a.lock)) throw Error(blocked || '试修条件已变化，请重新接取。')
  if(!hero.weaponReady)throw Error('请先将指定的镰装备到主手。')
  return hero
}

// 空庭只保留局部战斗快照。不进入正式战斗队列，不提交战报、消耗或试炼凭证。
export function beginPractice(token:string):Match {
  const hero=currentTrial(token)
  const battle=assembleBattle({
    B1:{...block('持镰人','player'),initHp:950,molianInput:hero},
    MLN_SHADOW:block('空庭残影','enemy'),
    MLN_WITNESS:block('落井人','player'),
  },{rules:'duel-v2',training:true,reason:'试修借招',location:'空庭',endConditions:['结束试修']})
  battle.order=['B1','MLN_SHADOW','MLN_WITNESS']
  battle.turn=0
  battle.stage='awaiting_player'
  const m=battle.participants.B1.molian
  if(!m?.s.practice?.startsWith('loan.'))throw Error('本次试炼无法借招。')
  if(m.s.practice==='loan.F')m.will=1
  return {battle,lines:[]}
}

const done=(b:BattleState)=>b.round>rounds || !!checkEnd(b) || b.participants.B1.curHp<=0
export function playPractice(token:string,match:Match,targets:string[],skill:string):Match {
  currentTrial(token)
  if(!match.battle.training || done(match.battle) || currentActorId(match.battle)!=='B1' || !skill.startsWith(MOLIAN_PREFIX))
    throw Error('演练已结束，请重新入场。')
  const probe={critical:false}
  const opening=settleAction({state:match.battle,actorId:'B1',kind:'skill',skillId:skill,targetIds:targets,probe})
  let battle=opening.state
  const lines=opening.logLines
  while(!done(battle)){
    battle=advanceTurn(battle)
    const actorId=currentActorId(battle)
    if(!actorId || actorId==='B1' || done(battle))break
    const enemy=actorId==='MLN_SHADOW'
    const aim=targets[0]==='MLN_WITNESS'?'MLN_WITNESS':'B1'
    const action=settleAction({state:battle,actorId,kind:enemy?'attack':'defend',targetIds:enemy?[aim]:[],probe})
    if(enemy)lines.push(...action.logLines)
    battle=action.state
  }
  return {battle,lines}
}

export function MolianPractice({token,armed}:{token:string;armed:boolean}) {
  const [match,setMatch]=useState<Match>()
  const [error,setError]=useState('')
  const play=(run:()=>Match)=>{
    try{setMatch(run());setError('')}
    catch(err){setMatch(undefined);setError(err instanceof Error?err.message:'演练已结束。')}
  }
  const b=match?.battle, actor=b?.participants.B1, m=actor?.molian, route=m?.s.route
  const second=m?.s.practice==='loan.F'
  return <div className="mln-practice">
    <div className="mf-controls">
      <button type="button" onClick={()=>play(()=>beginPractice(token))} disabled={!armed}>{b?'重新演练':'进入空庭借招'}</button>
      {b && <button type="button" onClick={()=>setMatch(undefined)}>离开空庭</button>}
      <span>{armed?'演练不消耗背包资源，不计入战果。试炼仍需在正文中完成。':'请先将指定的镰装备到主手。'}</span>
    </div>
    {error && <p role="alert">{error}</p>}
    {match && b && actor && route && <>
      <p className="mf-lock">{hints[route][second?1:0]}{second?'开局借一缕意志。':''}</p>
      <small>{done(b)?'演练结束':'第 '+b.round+' / '+rounds+' 回合'}　生命 {actor.curHp}　法力 {actor.curEp}</small>
      <div role="status">{match.lines.map((v,i)=><p key={i}>{v}</p>)}</div>
      {!done(b) && <MolianCombatPanel key={b.battleId} battle={b} actor={actor} target="MLN_SHADOW" silenced={false}
        cast={(targets,skill)=>play(()=>playPractice(token,match,targets,skill))}
        rehearse={patch=>{
          const next=structuredClone(b)
          Object.assign(next.participants.B1.molian!.plan,patch)
          setMatch({...match,battle:next})
        }}/>}
    </>}
  </div>
}
