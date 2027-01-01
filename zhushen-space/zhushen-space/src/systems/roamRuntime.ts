import { useSkillTree, acquiredRoam, activeRoamTree, writeRoam } from '../store/skillTreeStore'
import { usePlayer } from '../store/playerStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { useMisc } from '../store/miscStore'
import { useCombat } from '../store/combatStore'
import { useMp } from '../store/multiplayerStore'
import { runStateTransaction } from './stateTransaction'
import { recordPanelFact } from './panelHistory'
import { effectiveTierName, tierIdxOf } from './skillTree'
import { isAbyssLocked } from './derivedStats'
import { newRoam, hasRoam, roamTrials, type RoamState, type RoamRoute } from './roam'
import { ROAM_NODES, ROAM_STAGES, ROAM_ROUTES, roamRoute } from './roamCatalog'
import { roamJourneyBusy, roamJourneyContext } from './roamJourney'
import { roamLessonBusy, roamLessonContext } from './roamLessons'

const multiplayer=()=>['connecting','connected'].includes(useMp.getState().status)
export function roamActive() { return !!acquiredRoam() && !multiplayer() }
export function roamRead():RoamState {
  return structuredClone({...newRoam(),...useSkillTree.getState().progress.B1?.roam})
}
export function roamTier(){
  const p=usePlayer.getState().profile
  return tierIdxOf(effectiveTierName(p.tier,p.level))+1
}
export function roamHidden(){ return isAbyssLocked(usePlayer.getState().profile) || roamTier()<5 }
export function roamWorld(){
  const m=useMisc.getState()
  return 'world.'+(useWorldRecord.getState().activeId||m.sourceRulesAt||m.worldName||'乐园')
}
export function roamBusy(s:RoamState){return roamLessonBusy(s)||roamJourneyBusy(s.journey)||''}
type Change=(s:RoamState)=>string

function commit(rev:number,fn:Change,battleId?:string) {
  return runStateTransaction('漫游猎人',()=>{
    if(!activeRoamTree()||!acquiredRoam())throw Error('请在技能树亲自点亮踏线')
    if(multiplayer())throw Error('联机期间暂停个人委托与修习')
    if(!battleId&&useCombat.getState().battle.active)throw Error('请在战斗结束后操作')
    const before=useSkillTree.getState().progress.B1, s=roamRead()
    if(battleId && s.battles.includes(battleId))return ''
    if(rev!==s.revision)throw Error('手记已更新，旧操作未执行')
    const world=roamWorld()
    const note=fn(s)
    if(before!==useSkillTree.getState().progress.B1||world!==roamWorld())throw Error('角色或世界已变化，请重新查看手记')
    if(battleId){
      s.battles.push(battleId)
      s.lastBattle=note.slice(0,460)
      s.reports=[s.lastBattle,...s.reports].slice(0,16)
    }
    s.busy=roamBusy(s)||undefined
    if(note)s.log=[note.slice(0,400),...s.log].slice(0,48)
    if(!writeRoam(s))throw Error('手记已变化，未重复提交')
    if(note)recordPanelFact('漫游猎人',roamHidden()?note.replace(/深渊/g,'暗流'):note)
    return note
  })
}
export const roamRun=(rev:number,fn:Change)=>commit(rev,fn)
export function roamSettle(rev:number,battleId:string,fn:Change){
  if(!battleId)throw Error('缺少实战编号')
  return commit(rev,fn,battleId)
}
export function roamRouteLock(s:RoamState) {
  if(!hasRoam(s,'D3'))return '先在共通主干点亮拆势'
  if(roamTrials(s)<2)return '先体验两种不同的试修'
  if(!s.done.includes('fourth'))return '完成第四课《第三次是假动作》'
  if(roamHidden())return '五阶且资料解封后可定道'
  return roamBusy(s)
}
export function setRoamRoute(rev:number,route:RoamRoute) {
  return roamRun(rev,s=>{
    const why=roamRouteLock(s)
    if(why)throw Error(why)
    const to=roamRoute(route)
    if(!to||s.route===route)throw Error('请重新核对主道')
    if(s.route&&!s.done.includes('trial.'+route))throw Error('请先在教场体验目标路线')
    s.route=route
    return '选定'+to.name+'。'+(s.done.includes(route+'.entry')?'已恢复本路的修习记录。':'请在师承页完成本路入门课。')
  })
}
export function roamWeapon(s:RoamState) {
  if(!hasRoam(s,'E3'))return hasRoam(s,'D1')?'卸扣 · 可撤线反击':'绳扣 · 实有武器或徒手'
  const form=s.stage>=7?roamRoute(s.route)?.form:'合形'
  const phase=s.stage>=14?'归途公证':s.stage>=13?'接阵':s.stage>=12?'深潜漫游':s.stage>=11?'截断回生':s.stage>=10?'测深':s.stage>=9?'分检':s.stage>=8?'复盘':s.stage>=7?'定形':'双源合形'
  return phase+' · '+form
}

// 正文只读当前主修与本世界的实绩。按提及的技能补充细节，避免把整棵预览树写进提示词。
export function roamStory(input:string) {
  if(!roamActive())return ''
  const s=roamRead(), hidden=roamHidden(), route=roamRoute(s.route)
  const skills=ROAM_NODES.filter(([key,,,,,,attr])=>!attr && hasRoam(s,key))
  const lines=['【漫游猎人 · 已学】'+(route?.name??'共通主干')+' · '+roamWeapon(s),
    skills.map(n=>n[2]).join('、')+'。仅预判实际动作，未发生、换人、诱饵都可能落空。确证与锚不跨场。',
    ...skills.filter(n=>input.includes(n[2])).slice(0,3).map(n=>n[2]+' · '+n[5])]
  if(hasRoam(s,'E3'))lines.push('因果武器须同场双源与本人确证，只维持一击，不入库，和终极各算一次。')
  if(!hidden && /战|委托|交手|辨源|再生|敌|猎物|诱饵|拖离/.test(input))lines.push('已有明确剧情依据时，可为现场登记的敌人标注对应特性「漫游·深渊源」「漫游·元素源」「漫游·再生寄体」「漫游·本源」「漫游·诱饵」「漫游·剪绳」「漫游·拖离」或「漫游·禁断」（不得断源）。不得凭名字、玩家猜测或台词补齐来源。')
  if(s.stage>=8 && route) {
    const idx=ROAM_ROUTES.indexOf(route)
    for(const l of ROAM_STAGES.slice(7,s.stage)) {
      const name=l.ways[idx].split('。')[0]
      lines.push(l.common+' · '+(input.includes(name)||input.includes(l.common)?l.ways[idx]:name))
    }
  }
  if(s.lastBattle&&hasRoam(s,'C1'))lines.push('最近实战见证 · '+s.lastBattle.slice(0,200))
  lines.push(roamLessonContext(s,roamWorld(),hidden),roamJourneyContext(s),
    '按实际战报和委托回执续写。演练不发奖励，联合行动各守其职。不可代选、授技、扣费、交货或重复结算。')
  const text=lines.filter(Boolean).join('\n')
  return hidden?text.replace(/深渊/g,'暗流'):text
}
