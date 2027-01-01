import { useCharacters } from '../store/characterStore'
import type { BattleState, CombatStatBlock, Side } from '../store/combatStore'
import { useMp } from '../store/multiplayerStore'
import { roamEvidence } from './roam'
import { roamActive, roamHidden, roamRead, roamSettle, roamTier, roamWorld } from './roamRuntime'
import { roamSite, settleRoamSite } from './roamJourney'
import type { RoamFight } from './roamCombat'

// 来源必须是已登记的现场或参战对象的结构化特性。描述、场景名字和行动台词不能生成双源。
const TAGS=['深渊源','元素源','再生寄体','本源','诱饵','剪绳','拖离','禁断']
function alone(){
  return !['connecting','connected'].includes(useMp.getState().status)
}
export function prepareRoam(blocks:Record<string,CombatStatBlock>,training?:boolean):RoamFight|undefined{
  const a=blocks.B1
  if(!a||a.side!=='player'||a.isTransient||a.miefaInput||a.molianInput||!alone()||
     Object.keys(blocks).some(k=>k.startsWith('MP_'))||!roamActive())return
  const s=roamRead(),tags:RoamFight['tags']={}
  const deep=!roamHidden()&&roamTier()>=5
  const site=!training&&deep&&s.nodes.includes('E1')?roamSite(s):undefined
  for(const [id,b] of Object.entries(blocks)){
    const traits=b.isTransient?undefined:useCharacters.getState().characters[id]?.traits
    tags[id]=TAGS.filter(tag=>(deep||!tag.endsWith('源'))&&traits?.some(v=>v.name==='漫游·'+tag))
  }
  return {
    rev:s.revision,world:roamWorld(),route:s.route,stage:s.stage,nodes:s.nodes.slice(),tags,
    ...(site&&{site:{...site,adjusted:0}}),lines:[],actions:0,serial:0,used:[],facts:[],
    evidence:[],observations:{},verified:[],checked:[],
  }
}

export function roamCurrent(b:BattleState){
  const f=b.roam
  return !!f&&alone()&&roamActive()&&roamRead().revision===f.rev&&roamWorld()===f.world
}

export function settleRoamBattle(b:BattleState,victor:Side|null){
  const f=b.roam
  if(!f||b.training||!roamCurrent(b)||(!f.facts.length&&!f.site&&!f.evidence.length&&!f.serial&&!f.used.length))return ''
  return roamSettle(f.rev,b.battleId,s=>{
    for(const key of f.evidence)roamEvidence(s,key)
    const site=f.site
    const change=site&&settleRoamSite(s,site.id,{adjusted:site.adjusted,intercepted:!!site.intercepted,
      pulseFired:!!site.pulseFired,endBias:site.bias,won:victor==='player'&&!b.retreat})
    const witnessed=f.nodes.includes('C1')&&f.facts.find(v=>v.includes(' → '))
    return [b.retreat?'已撤离':victor==='player'?'胜出':'战斗结束',witnessed&&'留签 · '+witnessed,
      ...f.facts.filter(v=>v!==witnessed).slice(-4),change,'临时锚、合形与确证已清除。'].filter(Boolean).join(' ')
  })
}
