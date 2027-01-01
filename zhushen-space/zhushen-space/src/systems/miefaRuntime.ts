import { currentProgressAction } from './continuity/progressAction'
import { acquiredMiefa, activeMiefaTree, useSkillTree, skillTreeProgress, nodeEffectiveGrant, daomoTransferPreview, saveMiefaState } from '../store/skillTreeStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { useNpc } from '../store/npcStore'
import { normalizeEquipSlot } from './equipSlots'
import { closeDaomoTrial, daomoCanPublish, daomoHandoff, daomoNarrative, daomoTrial, openDaomoTrial, recordDaomoBattle } from './daomoStory'
import { usePlayer } from '../store/playerStore'
import { useItems, equipmentGradeNumber, ITEM_GRADES, type InventoryItem } from '../store/itemStore'
import { useCharacters, type Skill } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useMisc } from '../store/miscStore'
import { parseWorldTime } from './evoGuard'
import { isBrokenDurability } from './mvu/itemLifecycle'
import { isLoanItem } from './mpExchangeGuard'
import { availableForCraft } from './craftRecipes'
import { runStateTransaction } from './stateTransaction'
import { recordPanelFact } from './panelHistory'
import { effectiveTierName, tierIdxOf } from './skillTree'
import { MIEFA_TREE_ID, miefaLegacyReview, isMiefaSpell, recordedLevel, lingyingEffect, LINGYING_DESC } from './miefaTree'
import { miefaLessons, miefaAwakenings, qingLabels, branchLabel } from './miefaProgress'
import { activeSoulCores, heritageActions, heritageBonuses, heritageSkillActive } from './miefaHeritage'
import { CHAPTERS } from './miefaCatalog'
import { newMiefa, type MiefaAction, type MiefaBattleReport, type MiefaCombatInput, type MiefaContext, type MiefaState } from './miefa'

const account = () => useSkillTree.getState().progress.B1
const hero = () => useCharacters.getState().characters.B1
const backpack = () => useItems.getState().items
const battle = () => useCombat.getState().battle.active
const levelOf = (sk?:Skill) => recordedLevel(sk?.level)||1
const perWorld=['封禁精通','一刀考核','余烬精通']
const worldKey=()=>useMisc.getState().worldName||'乐园'
const worldVisit=()=> 'world.'+(useWorldRecord.getState().activeId||useMisc.getState().sourceRulesAt||worldKey())
function readState():MiefaState {
  const s=structuredClone(account()?.miefa ?? newMiefa())
  if(s.route&&s.route!=='daomo'&&s.daomoLegacy===undefined)s.daomoLegacy=true
  if(s.nodes.includes('A0')){
    const card=hero()?.skills.find(a=>a.name==='青钢影')
    if(card)s.qing=Math.max(s.qing,levelOf(card))
  }
  const {worldName,worldTime,paradiseTime}=useMisc.getState()
  const p=parseWorldTime(worldTime||paradiseTime)
  const stamp=p.seq ?? (p.md ? Date.UTC(p.year??2000,p.md.month-1,p.md.day)/86400000:null)
  const world=worldName+(p.seq!=null?'#日序':p.year?'#年历':'#月历')
  if (stamp!=null) {
    if (s.clock?.world===world) s.day+=Math.max(0,stamp-s.clock.date)
    s.clock={world,date:stamp}
  } else if (!s.clock?.world.startsWith(worldName)) delete s.clock
  return s
}
function save(s:MiefaState, note='',confirmDaomo=false) {
  if(note) s.log=[note,...s.log].slice(0,40)
  s.revision++
  saveMiefaState(s,confirmDaomo)
}
function usable(it?:InventoryItem):it is InventoryItem {
  return !!it && it.category==='武器' && !isLoanItem(it) && !it.archived && it.quantity===1 && !isBrokenDurability(it.durability)
}
const mainBlade=(it?:InventoryItem)=>usable(it)&&it.equipped&&normalizeEquipSlot(it.equipSlot,'武器')==='weapon:main'
export function getMiefaCombat(charId='B1'):MiefaCombatInput|undefined {
  if(charId!=='B1'||!acquiredMiefa(charId)) return
  const p=skillTreeProgress(charId,MIEFA_TREE_ID), tree=useSkillTree.getState().trees[MIEFA_TREE_ID]
  if(!p||!tree||!hero())return
  const state=readState(), nodes:string[]=[], skills=new Set<string>(), sealed=new Set(state.sealed)
  for(const sk of hero().skills) if(isMiefaSpell(sk)) sealed.add(sk.id)
  for(const n of tree.nodes) {
    if(!p.ranks[n.id]||!state.nodes.includes(n.id))continue
    const inactive=n.branch!=='trunk'&&n.branch!==state.route
    const {skill,trait}=nodeEffectiveGrant(p,n)
    if (inactive) { if(skill?.id)sealed.add(skill.id);continue }
    if ((n.grants?.skill&&!skill)||(n.grants?.trait&&!trait)) continue
    if (skill?.name)skills.add(skill.name)
    if (trait?.name)skills.add(trait.name)
    nodes.push(n.id)
    if(n.id.includes('.R'))nodes.push(n.id.split('.')[1])
  }
  for(const item of tree.constellations||[]) {
    if (p.constellationsGranted?.includes(item.id)&&item.nodeIds.every(id=>nodes.includes(id))&&hero().traits.some(t=>t.name===item.name)) skills.add(item.name)
  }
  if(!nodes.includes('A0')) return
  const it=backpack().find(i=>i.id===state.weapon)
  const d=state.route==='daomo'?state.daomo:undefined,world=worldVisit()
  if(d?.signal&&!d.escort){
    const companion=d.partner?.world===world?useNpc.getState().npcs[d.partner.id]:undefined
    const withFriend=companion?.partyMember&&!companion.isDead
    d.escort={trialId:'',signal:d.signal,targetId:withFriend?companion.id:'box-bell',name:withFriend?companion.name:'备用信匣',
      ...(state.learned.includes('开路·最后一人')&&{secondId:'box-bell-2',secondName:'备用伤员舱'})}
  }
  state.traits['本命已装备']=(d?mainBlade(it):usable(it)&&it.equipped)?1:0
  const bladeReady=!!state.traits['本命已装备']&&state.sleepUntil<=state.day&&state.digestUntil<=state.day&&
    (state.vessel==='blade'||(state.vessel==='sealed'&&state.choice.seal==='封禁'))
  for(const name of state.learned)if(heritageSkillActive(state,name)) skills.add(name)
  for(const name of perWorld)if(state.choice['已用·'+name]===worldKey())skills.delete(name)
  return {state, charId, day:state.day, nodes, skills:[...skills], sealed:[...sealed], bladeReady,
    ...(d&&{daomoWorld:world,daomoSoloUsed:d.soloWorld===world||d.echoWorld===world,daomoEcho:d.echoWorld===world&&d.echoPending}),
    souls:activeSoulCores(state),bonuses:heritageBonuses(state)}
}
export function finishMiefaBattle(report:MiefaBattleReport) {
  if(!report.battleId||report.charId!=='B1'||!acquiredMiefa(report.charId))return
  const s=readState()
  if(s.reports.includes(report.battleId))return
  s.reports.push(report.battleId)
  for(const name of perWorld)if(report.used.includes(name))s.choice['已用·'+name]=worldKey()
  s.heart=report.heart
  s.corruption=s.route==='daomo'?Math.min(100,Math.max(s.corruption,report.corruption)):report.corruption
  recordDaomoBattle(s,report,worldVisit())
  if(report.sleepDays)s.sleepUntil=Math.max(s.sleepUntil,report.day+report.sleepDays)
  if(report.digestDays)s.digestUntil=Math.max(s.digestUntil,report.day+report.digestDays)
  if(report.soul&&s.route==='duanhun')s.choice.soul=report.soul
  if(report.loot?.length&&s.trial?.id.startsWith('hunt.')){delete s.trial;s.evidence=s.evidence.filter(id=>!id.startsWith('hunt.'))}
  if(report.kills>0&&s.nodes.includes('B2'))s.traits['同阶样本']=(s.traits['同阶样本']||0)+report.kills
  if(s.nodes.includes('F2')&&report.loot?.length) {
    let room=backpack().some(i=>i.id===s.choice.container&&i.quantity>0&&!i.archived&&!isLoanItem(i))?s.traits['容器容量']||0:0
    for(const prize of report.loot){
      if(room>=prize.value&&!prize.ability){s.soul+=prize.value;room-=prize.value}
      else (s.loot??=[]).push(prize)
    }
  }
  const id=s.trial?.id
  const proofs:Record<string,string>={'blue.1':'青钢影实战','blue.3':'灵魂感电','blue.5':'能量阻断',
    'vessel.blade':'封刃试炼',will:'魔影',devour:'破除不灭'}
  if(id&&report.victory&&proofs[id]&&report.marks.includes(proofs[id])&&!s.evidence.includes(id))s.evidence.push(id)
  const note=[report.victory?'胜利':'战斗结束','青钢影'+report.mode,'燃能'+Math.round(report.burned),'真伤'+Math.round(report.damage),
    '魔灵'+report.spirit,report.soul&&report.soul+'核',report.shieldUses?'护盾'+report.shieldUses+'次':'',
    report.executions?'斩杀'+report.executions:'',report.sleepDays?'休眠'+report.sleepDays+'日':'',
    report.digestDays?'消化'+report.digestDays+'日':'',...report.marks.slice(0,5),...report.failures.slice(-2)].filter(Boolean).join(' · ')
  s.choice.battle=note
  save(s,note)
}

function characterContext(s:MiefaState):MiefaContext {
  const p=usePlayer.getState().profile, m=useMisc.getState(), sk=hero()?.skills||[]
  const native=Object.fromEntries(Object.entries(p.attrs).map(([key,value])=>[key,value+(p.realAttrs?.[key as keyof typeof p.attrs]||0)]))
  return {tier:Math.max(1,tierIdxOf(effectiveTierName(p.tier,p.level))+1),level:p.level,skills:sk.map(a=>a.name),
    ...(s.nodes.includes('B2')&&s.qStage>=2&&{daomo:{
      world:worldVisit(),equipped:mainBlade(backpack().find(i=>i.id===s.weapon)),
      finishedWorld:useWorldRecord.getState().records.some(v=>v.status==='left'&&!!v.departureTimestamp),
      transfer:s.daomo?.revealed&&s.route!=='daomo'?daomoTransferPreview():undefined,
      party:s.route==='daomo'?Object.values(useNpc.getState().npcs).filter(n=>n.partyMember&&!n.isDead&&!n.id.startsWith('MP_')).map(({id,name})=>({id,name})):[],
    }}),
    skillLevels:Object.fromEntries(sk.map(a=>[a.name,levelOf(a)])), world:m.worldName,round:m.turnCount,rest:!battle(),early:s.early,native}
}
function entry(s:MiefaState):MiefaAction[] {
  const group='入门与试炼'
  const certificate=backpack().find(i=>availableForCraft(i)&&/^灭法之影[·的]?传承(物|石|凭证|卷轴)$/.test(i.name))
  const legacy=miefaLegacyReview(account(),useSkillTree.getState().trees,hero()).some(r=>r.status==='可沿用')
  const formal=usePlayer.getState().profile.profession?.trim()==='灭法之影'
  const ready=legacy||formal||s.done.includes('intro')
  const spells=hero()?.skills.filter(isMiefaSpell)??[]
  const out:MiefaAction[]=[]
  if(!s.eligible){
    out.push({group,id:'era',title:s.early?'切换至后世传承':'采用早期时间线',desc:s.early?'四条主道均可试修，白夜可授课。':'极之影须从断魂影自创，白夜课程改为独立研究。确定传承后锁定。',apply:x=>{x.early=!x.early}})
    if(!ready)out.push({id:'intro',group,title:'寻找灭法传承',desc:'持有正式职业、可核验旧传承或灭法之影传承物可跳过本课。',trial:'寻找真实的灭法传承或遗迹。承受能量洗练并证明能拒绝主动施法，取得继承资格。未找到来源时只能继续追查。',apply:()=>{}})
  }
  if(s.eligible||ready||certificate) {
    const consume=!s.eligible&&!ready?certificate:undefined
    out.unshift({id:consume?'init.'+consume.id:'init',group,title:'确认绝魔 · 传承初醒',cost:consume?consume.name+' ×1':'0 潜能',
      desc:(formal?'正式职业':legacy?'可核实旧档':consume?'传承物':'传承试炼')+'。开启青钢影与绝魔体质，不改写角色的职业栏。',
      danger:'此后本人不能学习、施放不兼容的主动法术。'+(spells.length?'将封存 '+spells.map(v=>v.name).join('、')+'，原卡保留。':'当前未查出冲突法术。')+(consume?'将消耗'+consume.name+'。':''),
      apply:x=>{if(consume)useItems.getState().consumeItem(consume.id,1);x.eligible=true;x.sealed=spells.map(v=>v.id)}})
  }
  return out
}
const family = (i:InventoryItem) => /刀|剑|弓|枪|棍|斧|镰|矛|戟|锤|匕首|拳套/.exec((i.subType||'')+i.name)?.[0]||i.subType?.trim()
function gear(s:MiefaState,c:MiefaContext) {
  const out:MiefaAction[]=[], group='武器与魔灵', t=s.traits
  const present=backpack().find(i=>i.id===s.weapon)
  if(!present||!s.nodes.includes('A4')){
    const inherited=miefaLegacyReview(account(),useSkillTree.getState().trees,hero()).some(r=>r.id==='A4'&&r.status==='可沿用')
    for(const i of backpack()){
      if(!usable(i)||i.id===s.weapon||!(equipmentGradeNumber(i)===1||inherited&&equipmentGradeNumber(i)>0))continue
      out.push({group,id:'bind.'+i.id,title:'指定 · '+i.name,desc:i.gradeDesc+' · '+(i.subType||'武器')+'。须在星图学会至尊锋刃，装备后才能承载武器招式。',
        trial:s.nodes.includes('A4')?'追查遗失的本命兵器，在新载体上重建封印，通过后原绑定解除。':undefined,
        danger:s.nodes.includes('A4')?'绑定新兵器，原先的锋刃值清零。':undefined,apply:x=>{x.weapon=i.id;x.edge=0}})
    }
  } else if(usable(present)) {
    const grade=equipmentGradeNumber(present)
    if(grade&&grade<ITEM_GRADES.length&&s.edge>=100){
      const next=ITEM_GRADES[grade]
      out.push({group,id:'upgrade.'+grade,title:present.name+' · 升至'+next,desc:present.gradeDesc+' → '+next+'。保留武器身份、宝石和装备状态。',cost:'100 锋刃值',lock:present.locked?'先解锁武器':'',
        danger:'确认提升本命兵器品级。',apply:x=>{useItems.getState().updateItem(present.id,{gradeDesc:next,...(present.numeric?{numeric:{...present.numeric,grade:grade+1}}:{})});x.edge-=100}})
    }else if(grade&&grade<ITEM_GRADES.length)for(const i of backpack()){
      if(!usable(i)||i.id===s.weapon||!availableForCraft(i)||i.gems?.length||!family(i)||family(i)!==family(present)||equipmentGradeNumber(i)<grade)continue
      const gain=equipmentGradeNumber(i)>grade?50:25
      out.push({group,id:'feed.'+i.id,title:'吞噬 · '+i.name,cost:i.gradeDesc+' ×1',desc:present.name+' 锋刃值 '+s.edge+' → '+(s.edge+gain),
        danger:'将永久消耗这件未装备的武器。',apply:x=>{useItems.getState().consumeItem(i.id,1);x.edge+=gain}})
    }
  }
  if(s.nodes.includes('B2')&&t['同阶样本']>0&&s.qStage>0){
    const cap=[1,10,20,30,40,50,56,60,65,80,85,95,110,185,215][Math.min(c.tier,s.qStage+1)]
    const boost=t['青钢影·强化Ⅵ']===10,count=t['强化提炼']||0
    // 按累计次数计整，避免每次取整令小额提炼永远没有强化成本与收益。
    const gain=boost&&count%10===9?2:1,fee=1+(boost?Math.floor((count+1)*.15)-Math.floor(count*.15):0)
    if(s.qing+gain<cap)out.push({id:'sample',group:'青钢影',title:'吞噬之核 · 提炼',desc:'青钢影提升'+gain+'级。',cost:'同阶样本 ×'+fee,lock:t['同阶样本']<fee?'样本不足':'',apply:x=>{x.qing+=gain;x.traits['同阶样本']-=fee;if(boost)x.traits['强化提炼']=count+1}})
  }
  if(s.nodes.includes('F2')){
    const num=(s.traits['悬赏次数']||0)+1
    if(!s.loot?.length)out.push({id:'hunt.'+num,group,title:'猎影 · 本源委托 '+num,
      desc:'剧情专用。追踪全新的同阶世界核心敌人，回收一份100%本源。',trial:'找到新的同阶具名世界核心敌人，独立完成猎杀并取得本源。既有战报、演练、同一猎物或已经结算的来源均无效。未取得回收凭证时继续追查。',
      apply:x=>{x.traits['悬赏次数']=num;(x.loot??=[]).push({name:'世界核心委托 '+num,value:100})}})
    const loot=s.loot?.[0]
    if(loot){
      out.push({id:'absorb',group,title:'猎影 · 吸收'+loot.name,desc:'魂能增加'+loot.value+'%，放弃封存本次能力。',apply:x=>{x.loot!.shift();x.soul+=loot.value}})
      if(loot.ability)out.push({id:'seal',group,title:'猎影 · 封存'+loot.ability,desc:'放弃本次魂能，获得一次性能力晶体。',apply:x=>{
        x.loot!.shift()
        useItems.getState().addItem({name:'能力晶体·'+loot.ability,category:'消耗品',gradeDesc:'特殊',quantity:1,equipped:false,tags:['猎影','一次性'],effect:'消耗后仅可在本次行动使用一次「'+loot.ability+'」，不能永久习得。'})
      }})
    }
    if(s.soul>=100)for(const crystal of c.tier>=13?[false,true]:[false]){
      out.push({group,id:crystal?'crystal':'point',title:'猎影 · 转为'+(crystal?'魂能结晶':'普通碑点'),cost:'100% 魂能',desc:'转化一份，溢出保留。',apply:x=>{x.soul-=100;if(crystal)x.crystals++;else x.points++}})
    }
  }
  if(s.day<Math.max(s.sleepUntil,s.digestUntil)||s.heart<100&&t['第二心核']||s.corruption>0&&s.corruption<=70||Object.keys(t).some(k=>k.startsWith('秘传截止·')&&t[k]>s.day))
    out.push({group,id:'rest',title:'完整休整一天',desc:'以剧情中的实际休整推进自然日。回补25点心核，可逆期刀魔化降低20点。',trial:'找到安全地点完整休整一天。中途被打断则不计入。',apply:x=>{
      x.day=Math.max(x.day,Number(x.choice.restDay)+1)
      if(x.traits['第二心核'])x.heart=Math.min(100,x.heart+25)
      if(x.corruption<=70)x.corruption=Math.max(0,x.corruption-20)
    }})
  return out
}

export function miefaDesk() {
  const s=readState(),c=characterContext(s)
  const active=activeMiefaTree()
  const awakened=s.nodes.includes('A0')
  const blocked=!active?'先把灭法之影设为主修':battle()?'战斗结束后才能修习':''
  const actions=awakened?[...miefaLessons(s,c),...miefaAwakenings(s,c),...gear(s,c),...heritageActions(s,c)]:entry(s)
  const ready=!!s.trial&&s.evidence.includes(s.trial.id)&&daomoCanPublish(s,worldVisit())
  if(s.trial&&daomoTrial(s.trial.id)&&s.trial.since!==worldVisit()){
    const task=actions.find(a=>a.id===s.trial!.id)
    if(task)task.lock='世界已更换，请放弃旧委托并在本世界重接'
  }
  return {s,c,actions,blocked,ready}
}
function syncCards(s:MiefaState,id:string) {
  const store=useCharacters.getState(),p=skillTreeProgress('B1',MIEFA_TREE_ID)
  if(id==='circulate'||id==='circulate100'){
    const ref=p?.grantedRefs.find(r=>r.nodeId==='A3'&&r.kind==='trait')
    const trait=hero().traits.find(t=>t.name===(ref?.name||'灵影体质'))
    if(!trait)throw Error('灵影体质已缺失，请先恢复原天赋')
    store.updateTrait('B1',trait.name,{effect:lingyingEffect(s),desc:LINGYING_DESC})
  }
  const blue=/^(blue\.|tablet\.rune\.Ⅳ\.|strength\.|form\.|core\.|thunder$|sample$|end$)/.test(id)
  if(blue||/^(king\.|equip\.)/.test(id)){
    const ref=p?.grantedRefs.find(r=>r.nodeId===(blue?'A0':'E1')&&r.kind==='skill')
    const card=hero().skills.find(a=>ref?.skillId?a.id===ref.skillId:a.name===ref?.name)
    if(!card)throw Error('技能原卡缺失，请先在技能树核对来源')
    const level=Math.max(levelOf(card),blue?s.qing:s.king)
    if(blue)s.qing=level
    const effect=blue?[qingLabels[s.qStage],CHAPTERS[s.qStage-1]?.effect,s.form,s.core,s.traits['剧烈燃烧']?'剧烈燃烧已解锁':''].filter(Boolean).join(' · '):
      '当前形态为'+s.ultimate+'，只结算当前奥义。'+(CHAPTERS[({影燃:5,疾影:6,凝兵:7,近战:9,远程:9,对群:11}[s.ultimate]||5)-1]?.king||'')
    store.updateSkill('B1',card.id,{level:'Lv.'+level,effect})
  }
  if(id==='container'||id==='container2'){
    let item=backpack().find(i=>i.name==='本源容器'&&!isLoanItem(i)&&i.quantity>0)
    const effect='猎影专用。每场自动回收上限'+s.traits['容器容量']+'%魂能。与手动处理共享同一份本源。'
    if(!item) {
      useItems.getState().addItem({name:'本源容器',category:'重要物品',gradeDesc:'特殊',effect,quantity:1,equipped:false,tags:['猎影']})
      item=backpack().find(i=>i.name==='本源容器'&&!isLoanItem(i))
    }else useItems.getState().updateItem(item.id,{effect})
    if(!item)throw Error('容器未能放入背包')
    s.choice.container=item.id
  }
}
export function runMiefaAction(id:string,revision:number,confirmed=false) {
  return runStateTransaction('技能树学习',()=>{
    const {s,c,actions,blocked,ready}=miefaDesk()
    if(blocked)throw Error(blocked)
    if(s.revision!==revision)throw Error('传承进度已变化，请重新确认')
    let message=''
    if(id==='cancel'&&s.trial){
      message='放弃试炼 · '+s.trial.title
      s.evidence=s.evidence.filter(name=>name!==s.trial!.id)
      closeDaomoTrial(s)
      delete s.trial
    }else{
      const a=actions.find(v=>v.id===id)
      if(!a||a.lock)throw Error(a?.lock||'当前条件或物品已变化，请重新选择')
      if(s.trial&&id!==s.trial.id)throw Error('请先完成或放弃当前试炼')
      if(a.trial&&!s.trial){
        s.trial={id,title:a.title,text:a.trial,round:c.round,token:crypto.getRandomValues(new Uint32Array(1))[0].toString(36).toUpperCase()}
        openDaomoTrial(s,c)
        if(id==='rest')s.choice.restDay=String(s.day)
        message='接取试炼 · '+a.title
      }else{
        if(a.danger&&!confirmed)throw Error('该操作需要确认')
        if(a.trial) {
          if(!ready)throw Error('请先在行动中完成试炼')
          s.evidence=s.evidence.filter(name=>name!==id)
          if(!s.done.includes(id))s.done.push(id)
          delete s.trial
        }
        const known=new Set(s.learned)
        a.apply(s)
        if(a.trial)closeDaomoTrial(s)
        for(const skill of s.learned)if(!known.has(skill))s.choice['课业·'+skill]=a.desc.slice(0,180)
        syncCards(s,id)
        message='已完成 · '+a.title+(a.cost?'（'+a.cost+'）':'')
      }
    }
    if(id==='daomo.ending')message='已归档独立终章战例 · 主线人物与进度保留'
    save(s,message,id==='choose.daomo.'&&confirmed)
    if(s.eligible&&!s.nodes.includes('A0')&&!useSkillTree.getState().rankUpNode('B1','A0'))throw Error('传承初醒未能关联技能，请核对旧档和角色状态')
    recordPanelFact('技能树学习','灭法传承 · '+message)
    return message
  })
}
const relevant=(input:string,t:NonNullable<MiefaState['trial']>)=>{
  if(input.includes(t.token)||input.includes('试炼通过·'))return false
  const action=currentProgressAction(input)
  return !!action&&(/(继续|进行|参加|接受|挑战|尝试|完成|推进|开始|练习|演练).{0,24}试炼/.test(action)||action.includes(t.title))
}
const vesselText={none:'未收束',blade:'刃内',sealed:'封禁',half:'半吞',full:'完全内吞'}
// 世界实例绑定一次盘查。只有正文已经出现聚落且玩家做了决定才记账，不能凭提示自行建城或选路。
function patrol(s:MiefaState,input:string) {
  const world=useWorldRecord.getState().activeId;
  if(!world||s.route!=='daomo'||!s.daomo||s.corruption<=70||battle()||s.trial)return '';
  if(s.daomo.patrol?.world===world)return '本世界第一次入城盘查已结束 · '+s.daomo.patrol.result+'。沿用该决定，不重复盘查。';
  if(!/进城|入城|城门|城镇|镇门|村口|营门|聚落|哨卡|盘查|收刀|交刀|作证|城外/.test(input))return '';
  return '若已抵达本世界首处有人把守的聚落，巡逻队要求收刀入鞘或由在场同伴作证。拒绝则失去本次入城便利，转走城外。'+
    '只有本人明确选择且实际完成时才在末行写【入城查验·收刀入城】、【入城查验·同伴作证】或【入城查验·转走城外】之一。未决定、未抵达或无聚落时不写。';
}
export function miefaStory(input:string) {
  if(!activeMiefaTree()||!account()?.miefa)return ''
  const s=readState(),t=s.trial,info=getMiefaCombat()
  const lines:string[]=[]
  if(t&&!s.evidence.includes(t.id)&&relevant(input,t)&&daomoCanPublish(s,worldVisit())) {
    lines.push('【当前灭法试炼】'+t.title+'。'+t.text+' 按实际处境判定。仅在本轮亲自满足全部条件时，在正文末尾独立写一行【试炼通过·'+t.token+'】。仅有意图、失败、缺材料或仍在途中时不写。只叙述过程，奖励和扣费回传承页手动结算。')
  }
  if(info) {
    const facts=daomoNarrative(s,worldVisit(),useMisc.getState().turnCount,!!currentProgressAction(input))
    if(facts)lines.push(facts)
    const check=patrol(s,currentProgressAction(input))
    if(check)lines.push(check)
    const it=backpack().find(i=>i.id===s.weapon)
    const sealed=hero().skills.filter(a=>info.sealed?.includes(a.id)).map(a=>a.name)
    lines.push('【灭法传承·已结算】'+branchLabel(s)+'，青钢影Lv.'+s.qing+'（'+qingLabels[s.qStage]+'）'+
      [s.form,s.core,s.ultimate,s.choice.focus,s.choice.master].filter(Boolean).join('、')+'。魔灵'+vesselText[s.vessel]+'，'+(info.bladeReady?'可启刃':'独立魔刃受限')+
      '，本命武器'+(it?.name||'未携带')+'，休眠/消化剩余'+Math.max(0,s.sleepUntil-s.day,s.digestUntil-s.day)+'日，刀魔化'+s.corruption+'%。绝魔体质禁止本人主动施法。'+(sealed.length?'封存 '+sealed.join('、'):''))
    const current=info.skills.filter(n=>!(n==='魔刃'&&(!info.bladeReady||s.vessel!=='blade'))&&
      !(n==='龙影闪'&&!s.traits['龙影内化']&&!info.state.traits['本命已装备']))
    const cards=current.filter(n=>n&&input.includes(n))
    lines.push('当前可用 '+[...new Set([...cards,...(info.souls||[]),...current])].join('、').slice(0,250)+'。只用已生效的形态、主道和招式。不得擅自授技、改道、改点、代选或重复结算。')
    if(s.vessel==='sealed'&&s.choice.seal==='封禁')lines.push('魔刃必须先开牢，之后重封，休眠或未携带兵器时不能开牢。')
    for(const name of cards.slice(0,2)){
      const effect=s.choice['课业·'+name]||hero().skills.find(a=>a.name===name)?.effect
      if(effect)lines.push(name+' · '+effect.slice(0,125))
    }
    if(s.choice.battle)lines.push('最近一次实战记录（历史）'+s.choice.battle.slice(0,140))
    if(s.log[0])lines.push('最近传承进度 '+s.log[0])
  }
  return lines.join('\n')
}
export function acceptMiefaStory(content:string,turn:number,input:string) {
  if(!activeMiefaTree())return false
  const state=account()?.miefa,t=state?.trial
  if(!t && state?.route==='daomo' && state.daomo && acquiredMiefa() && turn>0){
    const world=useWorldRecord.getState().activeId
    const action=currentProgressAction(input)
    if(world && state.daomo.patrol?.world!==world && patrol(state,action)){
      const results=(['收刀入城','同伴作证','转走城外'] as const).filter(k=>content.split(/\r?\n/).some(line=>line.trim()==='【入城查验·'+k+'】'))
      const [result]=results
      const refused=/拒绝|不交|不收|不入鞘|城外绕行|拒不/.test(action)
      const chose=result==='收刀入城'?!refused&&/收刀|入鞘|交刀|收起.*刀/.test(action):
        result==='同伴作证'?!/不作证|拒绝作证/.test(action)&&/作证|担保|证明身份/.test(action):refused||/城外|绕行/.test(action)
      if(results.length===1 && chose){
        const s=readState()
        s.daomo!.patrol={world,result}
        save(s,'聚落盘查 · '+result)
      }
    }
  }
  if(!t||turn<=t.round||!relevant(input,t)||!content.split(/\r?\n/).some(line=>line.trim()==='【试炼通过·'+t.token+'】'))return false
  const s=readState()
  if(s.evidence.includes(t.id)||!daomoCanPublish(s,worldVisit())||daomoTrial(t.id)&&battle())return false
  const handoff=daomoHandoff(s)
  if(handoff&&(input.includes(handoff)||!content.split(/\r?\n/).some(line=>line.trim()===handoff)))return false
  s.evidence.push(t.id)
  save(s,'试炼通过 · '+t.title+'，请回传承页交付')
  return true
}
