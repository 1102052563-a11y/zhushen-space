import type { BattleState, Combatant, CombatActionKind, CombatStatBlock } from '../store/combatStore'
import { useItems } from '../store/itemStore'
import { useCharacters } from '../store/characterStore'
import { mechState, mechActive } from './mechanic'
import { MECH_PLANS, mechLimits } from './mechanicCatalog'
import { mechReadyIssue } from './mechanicWorkParts'

// 只认本场明示的机械特性，不用敌人名字、AI 自创图的说明或普通护盾推断弱点。
const markers = ['外壳','裂缝','危险区','击退','扫击','强扰动','松脱','断路','装备抖动','镜座遮挡',
  '负重','过重迟滞','供能中断','迷向','出口','遮挡','残影','断点','声源','可拖曳','失联'] as const
type Marker=typeof markers[number]
type Event={source:string;target:string;title:string}
type Prepaid={type:'守夜'|'值更'|'护机'|'预警'|'记录';target:string;expires:number}
export interface MechanicFight {
  uid:string;item:string;name:string;effect:string;machine:string;heart:boolean
  maxPower:number;maxHeat:number;power:number;heat:number;condition:number
  marks:Record<string,Marker[]>;steps:number;used:boolean;facts:string[]
  blocked?:boolean;guard?:boolean;isolate?:boolean;loose?:boolean;diagnosed?:boolean
  cover?:{target:string;rate:number;front?:boolean}
  group?:{people:string[];left:number}
  pending?:Prepaid;anchor?:string;braced?:string;seam?:string;light?:string
  focus?:string;bridge?:string;supply?:string
  sample?:Event;listen?:Event;archive?:string;rescued?:boolean;reading?:string
}
export type MachineHit=(target:string,scale:number,name:string,shell?:boolean)=>void
export const MECH_COMMAND='@mechanic/'
export const isMechOrder=(id?:string)=>!!id?.startsWith(MECH_COMMAND)
export function mechPresent(f?:MechanicFight) {
  const s=mechState(),uid=s?.deployed
  if(!uid||s?.stationed?.[uid]||f&&uid!==f.uid)return
  const all=useItems.getState().items
  const found=all.filter(it=>it.mechanic?.uid===uid)
  const it=found[0],m=it?.mechanic
  if(found.length!==1||!m||mechReadyIssue(it,all)||all.some(a=>a!==it&&a.id===it.id))return
  if(f&&(f.item!==it.id||f.machine!==machineSeal(m)||m.effect!==f.effect))return
  return it
}
// 仅记录与出勤有关的不可变字段。长维修簿留在实物上，不复制进战斗与回退记录。
function machineSeal(m:import('./mechanicTypes').MechMachine){
  return JSON.stringify([m.uid,m.plan,m.version,m.effect,m.tier,m.kit,m.power,m.condition,m.mount,
    m.parts?.head.uid,m.parts?.cell.uid,m.parts?.pack?.uid])
}
export function prepareMechanic(blocks:Record<string,CombatStatBlock>) {
  const it=mechPresent(),m=it?.mechanic
  if(!it||!m||!blocks.B1||blocks.B1.side!=='player'||blocks.B1.isTransient)return
  const p=MECH_PLANS.find(v=>v.id===m.effect)
  if(!p||m.branch!==p.branch||m.tier<p.tier)return
  const limit=mechLimits(m.tier,m.kit)
  const marks:MechanicFight['marks']={}
  for(const id of Object.keys(blocks)){
    const ch=useCharacters.getState().characters[id]
    const traits=new Set(ch?.traits?.map(t=>t.name))
    marks[id]=markers.filter(tag=>traits.has('机械·'+tag))
  }
  const f:MechanicFight={
    uid:m.uid,item:it.id,name:it.name,effect:m.effect,machine:machineSeal(m),heart:!!(mechActive()&&mechState()?.heart),
    maxPower:limit.power,maxHeat:limit.heat,power:m.power,heat:0,condition:m.condition,
    marks,steps:0,used:false,facts:[]
  }
  return f
}
export function localMechanic(b:BattleState){
  if(!b.mechanic||b.raid||b.context.arena||b.participants.B1?.side!=='player'||Object.keys(b.participants).some(k=>k.startsWith('MP_')))return
  return b.mechanic
}
function valid(b:BattleState,id:string){
  const actor=b.participants[id]
  return actor&&!actor.left&&actor.curHp>0&&!!b.initialState[id]
}
function mark(f:MechanicFight,id:string,key:Marker){
  return !!f.marks[id]?.includes(key)
}
function remove(f:MechanicFight,id:string,key:Marker) {
  f.marks[id]=f.marks[id]?.filter(m=>m!==key)??[]
}
function add(f:MechanicFight,id:string,key:Marker) {
  if(!mark(f,id,key))(f.marks[id]??=[]).push(key)
}
function report(f:MechanicFight,msg:string,log:string[]){
  log.push('【机械】'+msg)
  f.facts=[...f.facts,msg].slice(-16)
}
function name(b:BattleState,id:string){return b.initialState[id]?.name||'未知'}
function visible(b:BattleState,f:MechanicFight,id:string){
  return !mark(f,id,'遮挡')&&!mark(f,id,'失联')&&!b.battlefieldAffixes?.some(x=>x.id==='fog')
}
function shell(b:BattleState,f:MechanicFight,id:string){
  return b.participants[id].curShield>0&&mark(f,id,'外壳')
}
function active(b:BattleState){
  const f=localMechanic(b)
  return f&&f.used&&valid(b,'B1')&&!f.blocked&&f.condition>0?f:undefined
}
function specialIssue(b:BattleState,f:MechanicFight,t:Combatant) {
  const id=t.id, tagged=(key:Marker)=>mark(f,id,key)
  switch(f.effect){
    case 'b1b':if(t.curHp>=b.initialState[id].maxHp)return '只接应受伤者';break
    case 'b2':if(!tagged('危险区')||!tagged('可拖曳')||!b.order.some(i=>valid(b,i)&&mark(f,i,'出口')&&!mark(f,i,'断点')))return '需要危险区内可拖曳的队友及可达出口';break
    case 'b3':if(!shell(b,f,id))return '目标没有可破坏的外壳';break
    case 'b3b':if(t.curShield>0)return '目标本体仍有护盾';break
    case 'b4':case 'b4b':if(f.pending&&f.steps+1<f.pending.expires)return '已有预付指令';break
    case 's2':if(!tagged('危险区')||!tagged('出口')||tagged('断点'))return '未确认危险区内的可达出口';break
    case 's3':if(!t.charging||!visible(b,f,id))return '未见可核验的蓄力';break
    case 's3b':if(!shell(b,f,id)||!tagged('裂缝')||!visible(b,f,id))return '需要可见、已标明裂缝的外壳';break
    case 's4':if(f.sample?.source!==id)return '需要该敌人已命中的招式记录';break
    case 's4b':if(!tagged('残影')||!visible(b,f,id))return '未观测到可辨残影';break
    case 's5':if(b.order.filter(i=>valid(b,i)&&mark(f,i,'出口')).length<2)return '缺少第二个观测点';break
    case 's5b':if(!f.reading&&!f.sample)return '探头暂无现场记录';break
    case 'r1':if(f.condition===3&&!tagged('断路')&&!tagged('松脱')&&!tagged('供能中断'))return '没有可诊断的故障';break
    case 'r2':if(!tagged('装备抖动'))return '没有装备抖动';break
    case 'r2b':if(!tagged('镜座遮挡'))return '镜座没有遮挡视野';break
    case 'r3':if(!tagged('断路'))return '没有断路的附件';break
    case 'r4':if(!tagged('负重')||!tagged('危险区'))return '需要带负载移动的友方';break
    case 'r4b':if(!tagged('过重迟滞'))return '没有负载迟滞';break
    case 'r5':if(!b.initialState[id].artificial||!tagged('供能中断')||tagged('断路'))return '限完好但断电的友方机械';break
  }
  return ''
}
export type MechChoice={id:string;title:string;role:'self'|'ally'|'enemy';cost:number;heat:number;desc:string}
export function mechanicChoices(f:MechanicFight){
  const p=MECH_PLANS.find(x=>x.id===f.effect)
  const rows:MechChoice[]=[]
  if(!p)return rows
  const role=/^(b3b?|s[134]b?)$/.test(f.effect)?'enemy':/^(b5|s2b?|s5b?|r1b?|r2b?|r3b|r5b)$/.test(f.effect)?'self':'ally'
  rows.push({id:MECH_COMMAND+f.effect,title:p.name,role,cost:p.cost,heat:p.heat,desc:p.description})
  rows.push({id:MECH_COMMAND+'guard',title:'护机',role:'self',cost:1,heat:2,desc:'至下次行动前挡一次机械损伤'})
  rows.push({id:MECH_COMMAND+'cover',title:'掩护',role:'ally',cost:1,heat:1,desc:'下次直击最多抵目标生命上限的 3%'})
  if(f.heart){
    rows.push({id:MECH_COMMAND+'safe',title:'机心 · 遇袭护机',role:'self',cost:1,heat:2,desc:'预付，两轮内第一次机械损伤时触发'})
    if(['s1','s1b','s3','s4'].includes(p.id))rows.push({id:MECH_COMMAND+'observe',title:p.id==='s4'?'机心 · 命中留档':'机心 · 蓄力预警',
      role:'enemy',cost:p.cost,heat:p.heat,desc:'预付，两轮内监视一个目标，回传一次已发生的动作'})
  }
  return rows
}
export function mechOrderIssue(b:BattleState,actor:string,kind:CombatActionKind,ids:string[],cmd:string,auto=false){
  const f=localMechanic(b)
  if(!f||actor!=='B1'||kind!=='item'||auto||!b.active||b.stage==='ended'||b.retreat)return '当前不能下达机械指令'
  const owner=b.participants.B1
  if(!valid(b,actor)||owner.charging||owner.smith?.yieldAttack||owner.status.some(s=>s.combat?.cannotAct))return '当前无法发令'
  if(f.blocked||f.condition<=0)return '机械已停机'
  const opt=mechanicChoices(f).find(o=>o.id===cmd)
  if(!opt)return '当前工作头不支持该指令'
  const t=b.participants[ids[0]]
  if(ids.length!==1||!valid(b,ids[0])||(opt.role==='self'?ids[0]!==actor:t.side!==(opt.role==='enemy'?'enemy':'player')))return '请选择有效目标'
  if(!mechPresent(f))return '工号、出勤配置或实际挂载已变更'
  if(f.power<opt.cost)return '还缺 '+(opt.cost-f.power)+' 电'
  if(f.heat+opt.heat>f.maxHeat)return '超出热限 '+(f.heat+opt.heat-f.maxHeat)+' 格，普通行动散热 2'
  if(cmd===MECH_COMMAND+f.effect)return specialIssue(b,f,t)
  if(f.pending&&f.steps+1<f.pending.expires&&[MECH_COMMAND+'safe',MECH_COMMAND+'observe'].includes(cmd))return '已有预付指令'
  return ''
}

function eye(b:BattleState,f:MechanicFight,id:string){
  const ch=b.participants[id].charging
  if(!ch||!visible(b,f,id))return '没有可核对的蓄力，目标未知'
  return name(b,id)+'正在蓄力「'+ch.name+'」，当前指向'+(ch.targetIds.map(i=>name(b,i)).join('、')||'未知')+'，变招后失效'
}
export function applyMechOrder(b:BattleState,cmd:string,id:string,hit:MachineHit,log:string[]){
  const f=b.mechanic!,opt=mechanicChoices(f).find(c=>c.id===cmd)!
  const tag=cmd.slice(MECH_COMMAND.length),who=name(b,id)
  f.power-=opt.cost;f.heat+=opt.heat;f.used=true
  const prepay=(type:Prepaid['type'])=>{f.pending={type,target:id,expires:f.steps+2}}
  let result=''
  switch(tag){
    case 'guard':f.guard=true;result='护住机身至下次行动';break
    case 'safe':prepay('护机');result='已预付一次护机';break
    case 'observe':prepay(f.effect==='s4'?'记录':'预警');result='等待'+who+'的动作';break
    case 'cover':case 'b1':case 'b5b':
      f.cover={target:id,rate:tag==='b1' ? .06 : tag==='cover' ? .03 : .16,front:tag==='b1'}
      result='拦护'+who;break
    case 'b1b':f.braced=id;result='托住'+who+'，可防一次击退';break
    case 'b2':remove(f,id,'危险区');result=who+'脱离危险区';break
    case 'b2b':f.anchor=id;result=who+'原地锚定一轮，不可撤离';break
    case 'b3':case 'b3b':hit(id,tag==='b3'?1.2:.8,opt.title,tag==='b3');result='目标为'+who;break
    case 'b4':case 'b4b':prepay(tag==='b4'?'守夜':'值更');result='预付两轮内一次'+(tag==='b4'?'拦护':'反击')+'，守护'+who;break
    case 'b5':
      f.group={people:['B1',...b.order.filter(k=>k!=='B1'&&b.participants[k].side==='player'&&valid(b,k))].slice(0,3),left:Math.floor(b.initialState.B1.maxHp*.18)}
      result='掩护'+f.group.people.map(k=>name(b,k)).join('、')+'，共 '+f.group.left;break
    case 's1':{
      const danger=f.marks[id].find(m=>['扫击','强扰动','击退','裂缝'].includes(m))
      result=!visible(b,f,id)?'观测受阻，内部未知':danger?who+'表面可见'+danger:who+'表面未见异常，内部未知'
      f.reading=result;break
    }
    case 's1b':result=mark(f,id,'声源')&&!mark(f,id,'失联')?'声源在目标方向，身份未知':'未收到可辨声音';f.reading=result;break
    case 's2':case 's2b':f.light=tag==='s2'?'team':'B1';result=tag==='s2'?'已标出小队出口':'本人原路已标记';break
    case 's3':result=eye(b,f,id);f.reading=result;break
    case 's3b':f.seam=id;result=who+'外壳裂缝已核实，下一击削壳量 +15%';break
    case 's4':f.listen=f.sample;result='比对上次的「'+f.sample!.title+'」，等待同招重现';break
    case 's4b':result=who+'已知为可辨残影，真身未知';f.reading=result;break
    case 's5':{
      const ends=b.order.filter(k=>valid(b,k)&&mark(f,k,'出口')).slice(0,2)
      const gap=ends.find(k=>mark(f,k,'断点')||!visible(b,f,k))
      if(!gap)f.light='team'
      result=gap?'断点在'+name(b,gap)+'，路线未核实':'两处出口已核实，撤退路线连通'
      f.reading=result;break
    }
    case 's5b':
      f.archive=f.reading??('「'+f.sample!.title+'」落在'+name(b,f.sample!.target))
      result='封存单点读数「'+f.archive+'」';break
    case 'r1':
      f.diagnosed=true;result='机况 '+f.condition+'/3，'+(f.marks[id].find(m=>['断路','松脱','供能中断'].includes(m))??'机身受损')+'，回工坊保养，免一次检查费';break
    case 'r1b':f.loose=true;result='下一次松脱将被拦截';break
    case 'r2':f.focus=id;result='下一次手动瞄准忽略一档抖动';break
    case 'r2b':remove(f,id,'镜座遮挡');result='已解除镜座遮挡';break
    case 'r3':f.bridge=id;result=who+'的断路附件临时恢复一次，仍需检修';break
    case 'r3b':f.isolate=true;result='下次连带故障将被隔离';break
    case 'r4':remove(f,id,'危险区');result=who+'带着负重离开危险区';break
    case 'r4b':remove(f,id,'负重');remove(f,id,'过重迟滞');result=who+'放下载荷，解除迟滞';break
    case 'r5':f.supply=id;result=who+'临时供能一轮，不为电池充电';break
    case 'r5b':f.blocked=true;delete f.pending;result='机芯安停，本战不可重启';break
  }
  report(f,opt.title+' · '+result+'（余电 '+f.power+'，热 '+f.heat+'/'+f.maxHeat+'）',log)
}

// 冷却和条件触发只改当前战斗副本。用发令人实际行动计时，避免跨轮顺序变化多领一手。
export function mechNextAction(b:BattleState,a:Combatant,log:string[]){
  const f=localMechanic(b)
  if(!f)return
  if(f.pending&&!valid(b,f.pending.target)){
    report(f,'等待目标已离场，预付指令取消',log)
    delete f.pending
  }
  if(a.id!=='B1')return
  f.steps++
  if(f.pending&&f.steps>=f.pending.expires){
    report(f,f.pending.type+'等待期满，预付不返',log)
    delete f.pending
  }
  delete f.guard;delete f.group;delete f.supply
  if(f.cover?.rate===.16)delete f.cover
}
export function finishMechAction(b:BattleState,old:BattleState,actor:Combatant,cmd:string|undefined,skipped:boolean,log:string[]) {
  const f=localMechanic(b)
  if(!f)return
  const before=old.mechanic
  if(actor.id==='B1'){
    if(!skipped&&!isMechOrder(cmd)&&f.heat>0){
      f.heat=Math.max(0,f.heat-2)
      log.push('机械散热，当前 '+f.heat+'/'+f.maxHeat+'。')
    }
    if(before?.seam&&cmd!==MECH_COMMAND+'s3b')delete f.seam
    if(before?.cover&&![MECH_COMMAND+'cover',MECH_COMMAND+'b1',MECH_COMMAND+'b5b'].includes(cmd??''))delete f.cover
    if(before?.anchor&&cmd!==MECH_COMMAND+'b2b')delete f.anchor
  }
  if(f.pending&&(!valid(b,'B1')||!valid(b,f.pending.target))){
    report(f,'目标或操作者离场，已解除预付指令',log);delete f.pending
  }
  if(f.pending?.type==='预警'&&f.pending.target===actor.id&&actor.charging&&active(b)){
    const message=f.effect==='s1b'?mark(f,actor.id,'声源')&&!mark(f,actor.id,'失联')?'声源来自目标方向，身份未知':'无可辨声源'
      :f.effect==='s1'?visible(b,f,actor.id)?name(b,actor.id)+'出现可见蓄力，目标未知':'视线受阻，未知':eye(b,f,actor.id)
    report(f,'机心预警 · '+message,log)
    f.reading=message
    delete f.pending
  }
}
export function mechEscape(b:BattleState,a:Combatant,log:string[]){
  const f=active(b)
  if(!f||a.side!=='player')return false
  if(f.anchor===a.id){report(f,'锚爪固定中，本轮无法撤离',log);return true}
  if(mark(f,a.id,'迷向')){
    const lit=f.light==='team'||f.light===a.id
    remove(f,a.id,'迷向')
    if(lit)delete f.light
    report(f,lit?'按信标指引撤离':'迷向耽误一次撤离，现已辨明方向',log)
    return !lit
  }
  return false
}

// 明示的临时场景限制只在该机械场景生效；手动命令不会清掉人物已有的通用状态或解除装备门槛。
export function mechAdjust(b:BattleState,a:Combatant,t:Combatant,dmg:number,manual:boolean,log:string[]){
  const f=active(b)
  if(!f||dmg<=0||a.side===t.side)return dmg
  if(a.side==='enemy'){
    if(!mark(f,t.id,'危险区'))return dmg
    log.push('危险区内直击伤害提高一成。')
    return Math.floor(dmg*1.1)
  }
  const id=a.id
  let loss=0
  if(mark(f,id,'装备抖动')){
    if(manual&&f.focus===id){delete f.focus;report(f,'随动镜座抵消本次手动瞄准抖动',log)}else loss+=10
  }
  if(mark(f,id,'镜座遮挡'))loss+=10
  if(mark(f,id,'过重迟滞'))loss+=10
  if(mark(f,id,'断路')){
    if(f.bridge===id){delete f.bridge;report(f,'旁路接通一次，故障仍在',log)}else loss+=10
  }
  if(mark(f,id,'供能中断')&&f.supply!==id&&b.initialState[id].artificial)loss+=30
  if(!loss)return dmg
  log.push('机械场景限制，直击伤害降低 '+loss+'%。')
  return Math.max(1,Math.floor(dmg*(100-loss)/100))
}
export function mechMitigate(b:BattleState,t:Combatant,hp:number,front:boolean,log:string[]){
  const f=active(b)
  if(!f||t.side!=='player'||hp<=0)return hp
  const max=b.initialState[t.id].maxHp
  let saved=0
  if(f.cover?.target===t.id&&(!f.cover.front||front)){
    saved=Math.floor(max*f.cover.rate);delete f.cover
  }
  if(f.pending?.type==='守夜'&&f.pending.target===t.id){
    saved=Math.max(saved,Math.floor(max*.12));delete f.pending
  }
  const group=f.group
  if(group?.people.includes(t.id)){
    const use=Math.min(Math.floor(hp*.25),group.left)
    group.people=group.people.filter(i=>i!==t.id)
    if(use>saved){group.left-=use;saved=use}
  }
  if(!saved)return hp
  const resisted=Math.min(saved,hp)
  report(f,'为'+name(b,t.id)+'拦下 '+resisted+' 点直击伤害',log)
  return hp-resisted
}
export function mechPierce(b:BattleState,a:Combatant,t:Combatant,absorbed:number,log:string[]){
  const f=active(b)
  if(!f||a.side!=='player'||t.id!==f.seam||absorbed<=0)return 0
  delete f.seam
  if(!shell(b,f,t.id))return 0
  const cut=Math.min(t.curShield,Math.floor(absorbed*.15))
  t.curShield-=cut
  if(cut)report(f,'测缝命中，额外扣壳 '+cut,log)
  return cut
}
function impact(f:MechanicFight,log:string[]){
  if(f.guard||f.pending?.type==='护机'){
    if(f.guard)delete f.guard
    else delete f.pending
    report(f,'护机拦下一格机械损伤',log)
    return
  }
  f.condition--
  if(f.condition===0){
    delete f.pending
    if(f.archive){
      f.rescued=true
      report(f,'孤灯保存最后记录 · '+f.archive,log)
    }
  }
  report(f,'机况 −1，剩余 '+f.condition+'/3'+(f.condition===0?'，停机待修':''),log)
}
export function mechContact(b:BattleState,a:Combatant,t:Combatant,title:string,hit:MachineHit,log:string[],first:boolean){
  const f=localMechanic(b)
  if(!f||a.side!=='enemy'||t.side!=='player')return
  const id=a.id
  if(f.blocked||!f.condition)return
  if(f.listen?.source===id&&f.listen.title===title){
    report(f,'同招「'+title+'」上次落点为'+name(b,f.listen.target),log);delete f.listen
  }
  f.sample={source:id,target:t.id,title}
  if(!active(b))return
  if(f.pending?.target===a.id&&f.pending.type==='记录'){
    report(f,'机心留档 · '+title+'落在'+name(b,t.id),log);delete f.pending
  }
  if(f.pending?.type==='值更'&&f.pending.target===t.id&&valid(b,id)&&valid(b,t.id)){
    delete f.pending
    report(f,'值更轮触发一次反击',log)
    hit(id,.9,'值更轮')
  }
  if(mark(f,id,'击退')){
    if(f.anchor===t.id||f.braced===t.id){
      if(f.braced===t.id)delete f.braced
      report(f,'固定成功，免去一次击退',log)
    }else{
      add(f,t.id,'危险区');add(f,t.id,'可拖曳')
      report(f,name(b,t.id)+'被推入危险区',log)
    }
  }
  if(!first)return
  if(mark(f,id,'松脱')){
    if(f.loose){delete f.loose;report(f,'防松夹拦下松脱',log)}
    else {add(f,'B1','松脱');add(f,'B1','装备抖动');report(f,'扣件松脱，装备抖动',log)}
  }
  if(mark(f,id,'强扰动')){
    if(f.isolate){delete f.isolate;report(f,'隔离匣已阻断连带故障',log)}
    else {add(f,'B1','断路');report(f,'强扰动引发附件断路',log)}
  }
  if(mark(f,id,'扫击')||mark(f,id,'强扰动'))impact(f,log)
}
