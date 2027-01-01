import { useCombat, newLogId, type CombatStatBlock } from '../store/combatStore'
import { useMp } from '../store/multiplayerStore'
import { assembleBattle, buildCombatant } from './combatEngine'
import { tierReference } from './combatTactics'
import { daomoBattleNeeded } from './daomoStory'
import { miefaDesk } from './miefaRuntime'
import { resetCombatResources } from './playerVitals'
import { runStateTransaction } from './stateTransaction'

// 未建战斗实例的正文可在试炼卡手动开战。沿用正式战斗与存档，敌人只存在于本次实例。
export function startDaomoBattle(revision:number) {
  return runStateTransaction('第三声钟 · 守门战',()=>{
    const {s,c,actions,blocked}=miefaDesk()
    if(blocked)throw Error(blocked)
    const t=s.trial,quest=actions.find(a=>a.id===t?.id)
    if(!t||!quest||s.revision!==revision||!daomoBattleNeeded(s))throw Error('试炼已变化，请重新核对委托')
    if(quest.lock)throw Error(quest.lock)
    if(t.since!==c.daomo?.world)throw Error('试炼已离开原世界，须重新接取')
    if(['connecting','connected'].includes(useMp.getState().status))throw Error('守门支线限单人。联机中请在房主发起的正式战斗中完成委托')
    const hero=buildCombatant('B1','player')
    if(!hero.miefaInput?.bladeReady)throw Error('需可用的本命主手与刃内魔灵')
    const params=tierReference(hero),a=params.standard
    const foe=buildCombatant('gatekeeper','enemy',{
      isTransient:true,name:'第三声钟·守门人',level:hero.level,tier:hero.tier,maxHp:params.hp*3,
      attrs:{str:Math.ceil(a*.7),agi:Math.ceil(a*.65),con:a,int:Math.ceil(a*.5),cha:10,luck:5}
    })
    const blocks:Record<string,CombatStatBlock>={B1:hero,gatekeeper:foe}
    const target=s.daomo?.escort?.targetId
    if(target&&!target.startsWith('box-')){
      if(!c.daomo?.party?.some(v=>v.id===target))throw Error('登记同伴已离队，请放弃委托后改护信匣')
      blocks[target]=buildCombatant(target,'player')
    }
    if(Object.values(blocks).some(b=>(b.initHp??b.maxHp)<=0))throw Error('有人已倒下，请治疗后再进入')
    const battle=assembleBattle(blocks,{reason:'第三声钟 · '+t.title,location:'封锁闸口',endConditions:['完成目标后主动撤离，或结束交战'],rules:'duel-v2'},useCombat.getState().config.manualAllyControl)
    battle.context.daomoGate='gatekeeper'
    const guard=battle.participants.gatekeeper
    guard.maxShield=guard.curShield=Math.round(params.hp*.35)
    battle.log=[{id:newLogId(),round:0,type:'opening',text:'',timestamp:Date.now(),
      narration:'闸下拖着半截断绳。守门人提盾拦路。'+t.text}]
    resetCombatResources()
    useCombat.setState({battle,apiBusy:false,apiStatus:'',undoSnapshot:null,
      selectedAction:null,selectedSkillId:null,selectedItemId:null,selectedTargetIds:[],actionInput:''})
  })
}
