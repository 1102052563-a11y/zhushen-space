import { currentProgressAction } from './continuity/progressAction'
import { acquiredMolian, activeMolianTree, skillTreeProgress, switchMolianRoute, updateMolian, useSkillTree } from '../store/skillTreeStore'
import { usePlayer } from '../store/playerStore'
import { useCharacters } from '../store/characterStore'
import { useMisc } from '../store/miscStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { useItems } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { runStateTransaction } from './stateTransaction'
import { availableForCraft } from './craftRecipes'
import { recordPanelFact } from './panelHistory'
import { effectiveTierName, tierIdxOf } from './skillTree'
import { isAbyssLocked } from './derivedStats'
import { MOLIAN_TREE_ID, newMolian, type MolianState } from './molian'
import { molianGate } from './molianTree'
import { MOLIAN_STAGES } from './molianCatalog'
import { mark, lessons, progression, remember, scope, routeOf, type MolianAction, type MolianContext } from './molianLessons'
import { equipActions, relicActions, allowedWeapon, contracts, refuseRelic } from './molianHeritage'
import type { MolianBattleReport } from './molianCombat'
export type { MolianAction, MolianContext } from './molianLessons'

const account=()=>useSkillTree.getState().progress.B1?.molian
const read=():MolianState=>structuredClone({...newMolian(),...account()})
const inBattle=()=>useCombat.getState().battle.active
const pack=()=>useItems.getState().items
const liveSkills=()=>useCharacters.getState().characters.B1?.skills??[]
const media=()=>pack().filter(i=>i.name==='灵魂晶魄'&&i.category!=='武器'&&availableForCraft(i))
const countCrystals=()=>media().reduce((n,i)=>n+i.quantity,0)
function pay(qty:number){
  if(countCrystals()<qty)throw Error('灵魂晶魄不足，请核对背包')
  let left=qty
  for(const i of media()){
    if(!left)break
    const use=Math.min(left,i.quantity)
    useItems.getState().consumeItem(i.id,use)
    left-=use
  }
  if(left)throw Error('灵魂晶魄扣除未完成')
}
function key(){
  const m=useMisc.getState()
  return 'world.'+(useWorldRecord.getState().activeId||m.sourceRulesAt||m.worldName||'乐园')
}
function context(s:MolianState):MolianContext {
  const p=usePlayer.getState().profile,m=useMisc.getState()
  const ended=useWorldRecord.getState().records.filter(v=>v.status==='left'&&!!v.departureTimestamp)
  return {tier:tierIdxOf(effectiveTierName(p.tier,p.level))+1,level:p.level,world:m.worldName||'乐园',round:m.turnCount,key:key(),crystals:countCrystals(),
    canSwitch:ended.some(r=>r.departureTimestamp!>(s.routeSince??0)),
    canSubsidize:ended.filter(r=>r.departureTimestamp!>(s.lessonSince??0)&&tierIdxOf(r.tier)>=8).length>=2}
}
// 只在预览或交战时求值。装备开关、世界实例和角色卡不能由一份已过期的存档缓存决定。
function withEquipment(s:MolianState):MolianState {
  const w=s.scopes?.[key()]
  const it=pack().find(i=>i.id===s.weapon)
  const weaponReady=allowedWeapon(it,s)&&it.equipped&&it.equipSlot==='weapon:main'
  return {...s,weaponReady,relicOn:weaponReady&&s.weapon===s.relic,
    noHeal:!!w?.noHeal,lightSpent:!!w?.lightSpent,overdrawn:!!w?.overdrawn,reserve:!!w?.reserve,retreat:s.stage>=13&&!w?.retreated,bladeBan:!!w?.bladeBan}
}
export function molianCombatSnapshot(charId='B1'):MolianState|undefined{
  if(charId!=='B1'||!acquiredMolian(charId))return
  const p=skillTreeProgress(charId,MOLIAN_TREE_ID),tree=useSkillTree.getState().trees[MOLIAN_TREE_ID]
  if(!p||!tree)return
  const s=withEquipment(read())
  const skills=liveSkills(),actual=new Set<string>()
  s.skillIds=[]
  for(const ref of p.grantedRefs){
    if(ref.kind!=='skill'||!ref.skillId||!ref.nodeId)continue
    const skill=skills.find(sk=>sk.id===ref.skillId&&(ref.molianOnly?sk.molianGrant===ref.molianOnly:sk.name===ref.name))
    if(skill){
      actual.add(ref.nodeId)
      if(ref.molianOnly)s.skillIds.push(skill.id)
    }
  }
  s.nodes=tree.nodes.filter(n=>p.ranks[n.id]&&s.nodes.includes(n.id)&&!molianGate(n,s)&&
    (!n.grants.skill||actual.has(n.id))).map(n=>n.id)
  if(!s.nodes.includes('A0'))return
  let hi=0
  for(const id of ['A0','B3','C3','D3',s.route+'.E',s.route+'.F',s.route+'.G']){
    if(!s.nodes.includes(id))break
    hi++
  }
  while(hi>=7&&hi<14&&s.done.includes('climb.'+(hi+1))&&actual.has('lesson.'+(hi+1))&&actual.has(s.route+'.lesson.'+(hi+1)))hi++
  s.stage=Math.min(s.stage,hi);s.fire=Math.min(s.fire,s.stage)
  if(s.pursuit && (s.route!=='hunt'||s.stage<9||s.pursuit.world!==key()))delete s.pursuit
  if(!s.relicOn)s.eyes=0
  return s
}

/** 仅训练场构造快照时调用。借招不能通过战报、授予卡、世界效果带出空庭。 */
export function borrowMolianTrial(input:MolianState):MolianState{
  const t=input.trial
  if(!t||input.evidence.includes(t.id))return input
  const match=/^(blood|dance|hunt)\.try([12])$/.exec(t.id)
  if(!match)return input
  const route=routeOf(match[1] as MolianState['route'])?.id
  if(!route)return input
  const second=match[2]==='2'
  return {...input,route,practice:second?'loan.F':'loan.E',
    stage:Math.min(4,input.stage),fire:Math.min(4,input.fire),relicOn:false,eyes:0,ordinary:false,origin:0,
    nodes:[...input.nodes.filter(id=>!id.includes('.')),route+'.E',...(second?[route+'.F']:[])]}
}
function save(s:MolianState,note:string,switching=false){
  s.revision++
  s.log=[note,...s.log].slice(0,40)
  const ok=switching&&s.route?switchMolianRoute(s.route,s):updateMolian(s)
  if(!ok)throw Error('魔镰主修或节点已变化，未结算')
}

function actionsFor(s:MolianState,c:MolianContext){
  const shown=withEquipment(s)
  const actions:MolianAction[]=equipActions(shown)
  if(s.nodes.includes('A0'))actions.push(...lessons(shown,c),...progression(shown,c,pay),...relicActions(shown,c),...contracts(shown,c))
  return {s:shown,c,actions,ready:!!s.trial&&s.evidence.includes(s.trial.id),
    blocked:!activeMolianTree()?'请先在技能树选择魔镰为主修':inBattle()?'战斗期间不能变更传承':''}
}
export function molianDesk(){
  const s=read()
  return actionsFor(s,context(s))
}

const trialMark=(token:string)=>'【魔镰试炼通过·'+token+'】'
const relevant=(input:string,t:NonNullable<MolianState['trial']>)=>{
  if(input.includes(t.token)||input.includes('试炼通过·'))return false
  const action=currentProgressAction(input)
  return !!action&&(action.includes(t.title)||/(进行|接受|继续|开始|尝试|参加|练习|完成|推进|挑战|执行).{0,24}(?:试炼|魔镰委托|攀行录)/.test(action))
}

export function runMolianAction(id:string,revision:number,confirmed=false){
  return runStateTransaction('技能树学习',()=>{
    const s=read(),c=context(s)
    const {actions,blocked,ready}=actionsFor(s,c)
    if(blocked)throw Error(blocked)
    if(s.revision!==revision)throw Error('传承进度已变化，请重新核对')
    let note='',switching=false,init=false
    if(id==='cancel'&&s.trial){
      note='放弃试炼 · '+s.trial.title
      s.evidence=s.evidence.filter(k=>k!==s.trial!.id)
      delete s.trial;delete s.testimony;delete s.beneficiary
    }else{
      const action=actions.find(a=>a.id===id)
      if(!action||action.lock)throw Error(action?.lock||'条件或实物已变化，请重新核对')
      if(s.trial&&id!==s.trial.id)throw Error('请先完成或放弃当前试炼')
      if(action.trial&&!s.trial){
        const token=Array.from(crypto.getRandomValues(new Uint32Array(2)),n=>n.toString(36)).join('').toUpperCase()
        s.trial={id,title:action.title,text:action.trial,token,round:c.round,world:c.key}
        note='接取试炼 · '+action.title
      }else{
        if(action.trial&&!ready)throw Error('须先取得本次试炼的有效证据')
        if(action.danger&&!confirmed)throw Error('请先确认后果')
        if(action.trial){
          if((id==='firstEnd'||id.startsWith('assist.'))&&s.trial?.world)c.key=s.trial.world
          s.evidence=s.evidence.filter(k=>k!==id)
          mark(s.done,id)
          delete s.trial
        }
        init=!s.nodes.includes('A0')&&(id==='practice'||id.startsWith('equip.'))
        switching=id.startsWith('switch.')
        action.apply(s)
        delete s.testimony;delete s.beneficiary
        note='已完成 · '+action.title+(action.cost?'（'+action.cost+'）':'')
      }
    }
    save(s,note,switching)
    if(init&&!useSkillTree.getState().rankUpNode('B1','A0'))throw Error('初醒未能点亮，请核查主修与武器')
    recordPanelFact('技能树学习','魔镰传承 · '+note)
    return note
  })
}

function proof(s:MolianState,title:string,summary:string){
  const t=s.trial
  if(!t||s.evidence.includes(t.id))return false
  t.world=key()
  mark(s.evidence,t.id)
  s.testimony=summary.slice(0,130)
  save(s,'已取得凭据 · '+title+'，请回魔镰传承交付')
  return true
}
export function applyMolianBattle(r:MolianBattleReport):boolean {
  if(!r.battleId||r.charId!=='B1'||!acquiredMolian(r.charId))return false
  const s=read()
  if(s.reports.includes(r.battleId))return false
  return runStateTransaction('魔镰战果',()=>{
    const w=scope(s,key()),gear=withEquipment(s)
    const current=s.trial&&actionsFor(s,context(s)).actions.find(a=>a.id===s.trial!.id)
    s.reports.push(r.battleId)
    for(const k of r.marks)mark(s.marks,k)
    if(r.stop)mark(s.marks,'主动收势')
    if(r.sourceLost>0)s.origin=Math.max(0,(s.origin||0)-r.sourceLost)
    if(r.tracked)s.tracked=r.tracked
    if(r.usedPursuit)delete s.pursuit
    if(r.pursue&&s.route==='hunt'&&s.stage>=9)s.pursuit={...r.pursue,world:key()}
    if(r.eradicated||r.severed){
      w.noHeal=true
      if(r.eradicated){mark(s.marks,'根除');remember(s,'不灭核心已根除 · '+r.eradicated)}
      if(r.severed){
        w.lightSpent=true
        if(s.route==='dance')w.bladeBan=true
        if(s.route==='hunt'){w.retreated=true;w.reserve=false}
        remember(s,'已切断联系，放弃击杀收益 · '+r.severed)
      }
    }
    if(r.sealed){mark(s.marks,'封源');remember(s,'临时封源，尚待后续处置 · '+r.sealed)}
    if(r.rescued)remember(s,'救下 · '+r.rescued)
    if(r.retreated){w.retreated=true;w.reserve=false;remember(s,'已从深潜中撤离，本世界撤离点已消耗。')}
    if(gear.relicOn){
      s.adapt=Math.min(2,(s.adapt||0)+1)
      s.eyes=Math.max(s.eyes,2)
      if(r.refusal||r.overdraw&&w.overdrawn)refuseRelic(s)
      if(r.overdraw)w.overdrawn=true
    }
    const log=[r.victory?'胜利':'战斗结束',r.executions?'斩杀 '+r.executions:'',r.healed?'回补 '+Math.round(r.healed):'',
      r.opened?'开眼 '+r.opened:'',r.sourceLost?'本源损失 '+r.sourceLost:'',...r.marks.slice(0,8)].filter(Boolean).join(' · ')
    const review=s.route&&s.nodes.includes(s.route+'.G')?(r.review||r.events.at(-1)):''
    s.lastBattle=log+(review?' · 复盘 · '+review:'')
    if(r.victory&&current?.proof?.some(k=>r.marks.includes(k))&&proof(s,current.title,log))return true
    save(s,log)
    return true
  })
}

// 标记只从正式发布入口收取。历史输入、角色卡、预览、训练日志均不会直接授予技能或发放物品。
export function acceptMolianStory(content:string,turn:number,input:string){
  if(!activeMolianTree()||inBattle())return false
  const s=read(),t=s.trial
  if(!t||turn<=t.round||!relevant(input,t)||s.evidence.includes(t.id))return false
  const rows=content.split(/\r?\n/).map(row=>row.trim()).filter(Boolean)
  const i=rows.indexOf(trialMark(t.token))
  if(i<0)return false
  if(t.id.startsWith('avatar.')){
    const line=rows.find(v=>/^【代偿受益人·[^【】<>]{1,30}】$/.test(v))
    if(!line)return false
    s.beneficiary=line.slice(7,-1)
  }
  return proof(s,t.title,rows[i-1]||t.title)
}
const clean=(text:string,length=110)=>text.replace(/[<>{}\r\n]/g,' ').slice(0,length)
export function molianStory(input:string){
  if(!activeMolianTree())return ''
  const s=read(),t=s.trial,lines:string[]=[]
  if(t&&!s.evidence.includes(t.id)&&relevant(input,t)){
    lines.push('【玩家亲选·当前魔镰试炼】'+t.title+'。'+t.text+
      (t.id.startsWith('avatar.')?'请在见证前独立一行写【代偿受益人·实际姓名】。':'')+
      '仅当本次实际满足全部条件，在正文末单列一行'+trialMark(t.token)+'。意图、转述、失败、缺项或途中不写。只给见证，请回魔镰传承交付。')
  }
  const snap=molianCombatSnapshot()
  if(snap){
    const b=routeOf(s.route),fire=MOLIAN_STAGES[snap.fire-1]
    const weapon=pack().find(i=>i.id===s.weapon)
    lines.push('【魔镰·已学】'+(b?b.name+' · '+b.mentor:'共通主干')+'。'+(fire?.fire?.[0]||'初醒')+
      '。'+(snap.weaponReady?'持 '+clean(weapon?.name||'镰',30):'指定实镰未装备，禁用持镰动作')+
      '。'+[snap.relicOn?'真品已开上限 '+s.eyes+' 目，适应 '+(s.adapt||0)+'/2':'',s.refused?'真品拒主':'',s.origin?'本源 '+s.origin+'/100':'',
        snap.noHeal?'本世界黑焰不能自疗或分焰':'',snap.lightSpent?'本世界已用向光':'',snap.bladeBan?'本世界刃吻已封':'',snap.reserve?'预留同行撤离，意志上限2':'',
        s.avatars?.map((v,i)=>v?'化身'+(i+1)+v:'').filter(Boolean).join('、')].filter(Boolean).join('。'))
    const valid=liveSkills().filter(sk=>snap.skillIds?.includes(sk.id))
    const called=valid.filter(sk=>input.includes(sk.name))
    lines.push('已学 '+clean([...new Set([...called,...valid].map(sk=>sk.name))].join('、'),166)+'。不擅自授技、改道、发实物、扣费、结算或代偿。击倒与根除须分开，按真实战报叙述。')
    for(const sk of called.slice(0,2))lines.push(clean(sk.name+' · '+sk.effect,90))
    if(s.observation)lines.push('观察课仅提示'+({blood:'本源外放时机',dance:'生命是否高于八成',hunt:'足迹与伤口是否相符'}[s.observation])+'，不授招式。')
    if(s.tracked)lines.push('最后核实的方向 · '+clean(s.tracked)+'，跨场不继承血样或挂钩。')
    if(s.bridge)lines.push('黑水桥 · '+s.bridge)
    if(s.favors?.length)lines.push('可兑现的人情 · '+s.favors.join('，')+'，须对方在场且有能力。')
    if(s.history?.length)lines.push('已发生 · '+clean(s.history.slice(0,4).join('。'),160))
    if(s.lastBattle)lines.push('最近实战 · '+clean(s.lastBattle))
  }
  const text=lines.join('\n')
  return isAbyssLocked(usePlayer.getState().profile)?text.replace(/深渊/g,'黑雾'):text
}
