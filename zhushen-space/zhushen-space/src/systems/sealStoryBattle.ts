import {useCombat,newLogId} from '../store/combatStore'
import {assembleBattle,buildCombatant} from './combatEngine'
import {tierReference} from './combatTactics'
import {runStateTransaction} from './stateTransaction'
import {resetCombatResources} from './playerVitals'
import {prepareSeal} from './sealCombat'
import {ferryBattleSite,ferryMargin,sealStoryQuote} from './sealStory'
import {sealDraft} from './seal'

// 选择防守位置决定本场真实的场景冲击，敌人和封具有无互相独立。
export const ferryPositions={
  船舷:'回声与普通脉冲，各消耗 1 余量',
  货舱:'装卸臂撞匣，一次新增 1 裂损，扣 2 余量',
  锚台:'锚链共振，一次消耗 2 余量，可借两处锚位',
  泵房:'泄口喷发，一次侵蚀 2 点',
  舷窗:'可拆外纹与回声，各消耗 1 余量'
} as const
export type FerryPosition=keyof typeof ferryPositions
export function startSealBattle(revision:number,quote:string,position:FerryPosition='船舷'){
 return runStateTransaction('雾渡 · 第四声',()=>{
   const s=sealDraft(),site=ferryBattleSite(s),j=s.story
   if(!site||!j||s.revision!==revision||quote!==sealStoryQuote()||!Object.hasOwn(ferryPositions,position))throw Error('请核对原地委托和出战封具')
   const hero=buildCombatant('B1','player')
   if((hero.initHp??hero.maxHp)<=0)throw Error('请先治疗再出战')
   const ref=tierReference(hero),a=ref.standard,boat=site==='船'
   const foe=buildCombatant('ferryWarden','enemy',{name:boat?'船舷回声偶':'钟塔回锁偶',isTransient:true,
     level:hero.level,tier:hero.tier,maxHp:ref.hp,
     attrs:{str:Math.ceil(a*.52),agi:Math.ceil(a*.45),con:Math.ceil(a*.6),int:Math.ceil(a*.4),cha:8,luck:4}})
   const blocks={B1:hero,ferryWarden:foe}
   const combat=useCombat.getState()
   const battle=assembleBattle(blocks,{reason:'第四声 · '+(boat?'护送渡船':'赶到钟塔'),location:boat?'雾渡药船':'雾渡钟塔',
      rules:'duel-v2',endConditions:[boat?'击退船舷回声偶，守住 17 号匣':'击退回锁偶，解救守夜人']},combat.config.manualAllyControl)
   const f=prepareSeal(blocks,{site,target:{id:'ferry-17',uid:'ferry-17',name:'17 号药匣',
       margin:ferryMargin(j),erosion:j.erosion,damage:j.damage,fit:0}})
   if(!f)throw Error('无法准备单人护送战')
   f.marks.B1=['双锚位','可落锚']
   f.marks.ferryWarden=!boat?['外纹','泄口']:position==='货舱'?['撞匣']:position==='锚台'?['共振']:
      position==='泵房'?['泄口']:position==='舷窗'?['外纹','回声']:['回声','脉冲']
   battle.seal=f
   battle.log=[{id:newLogId(),round:0,type:'opening',text:'',timestamp:Date.now(),
      narration:boat?position+'的传动木偶已苏醒。每轮威胁 · '+ferryPositions[position]+'。首个轮末消耗一次委托动作，战后不再计时。':
      '塔门旁的回锁偶连着一道泄口。击退它，给救援队留出通道。'}]
   resetCombatResources()
   useCombat.setState({battle,apiBusy:false,apiStatus:'',undoSnapshot:null,
      selectedAction:null,selectedSkillId:null,selectedItemId:null,selectedTargetIds:[],actionInput:''})
   return '第四声 · '+battle.context.location+'已开战'
 })
}
