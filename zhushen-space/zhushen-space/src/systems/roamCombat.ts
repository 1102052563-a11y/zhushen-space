import type { BattleState, CombatActionKind, Combatant } from '../store/combatStore'
import { newLogId } from '../store/combatStore'
import { decoy, immune, inPlay } from './daomoCombat'
import type { RoamRoute } from './roam'

export type RoamField = {
  id:string; bias:number; slots:number; pulse:number
  adjusted:number; pulseFired?:boolean; intercepted?:boolean; delay?:boolean; catch?:boolean
}
type Event='直击'|'蓄力'|'拆线'|'牵引'|'脉冲'
type Line={
  id:number; source:string; target:string; event:Event|'返程'
  end:number; gate?:boolean; replay?:boolean; extended?:boolean; clasp?:number
}
type Proof={source:string; target:string; event:Event; round:number; end:number; replay?:boolean; charge?:string}
export type RoamFight={
  rev:number; world:string; stage:number; route?:RoamRoute; nodes:string[]
  tags:Record<string,string[]>; site?:RoamField; lines:Line[]; proof?:Proof
  actions:number; serial:number; paidAt?:number; keepNew?:boolean; used:string[]
  facts:string[]; evidence:string[]; observations:Record<string,string[]>; verified:string[]; wrong?:string
  checked:string[]; blocked?:{source:string;skill?:string;rate:number}; ward?:number
  tether?:{target:string;source:string;end:number}; prevent?:string; preventRound?:number; memory?:Event
}
export const ROAM_CMD='@roam/'
export type RoamPlan={enemy:string;ally:string;line:number;first:boolean;keepNew:boolean}
export type RoamMove={node:string;id:string;name:string;description:string;cost:number;power:number;reason:string;plan:RoamPlan;other?:string}

export const roamName=(b:BattleState,id:string)=>b.initialState[id]?.name??(id===b.roam?.site?.id?'双潮井':id)
export const roamCapacity=(f:RoamFight)=>f.nodes.includes('C3')?2:1
const active=(b:BattleState,id:string)=>inPlay(b.participants[id])
const marked=(b:BattleState,id:string,mark:string)=>b.roam?.tags[id]?.includes(mark)
const named=(b:BattleState,id:string)=>marked(b,id,'诱饵')||decoy(b,b.participants[id])
const protectedSource=(b:BattleState,id:string)=>!!b.raid||marked(b,id,'禁断')||immune(b,b.participants[id])||
  b.participants[id].status.some(s=>/剧情保护|阶段保护|不死不灭|不可干涉/.test(s.name))
const vulnerability=(a:Combatant)=>a.status.find(s=>s.combat?.vulnerable&&s.combat.removable!==false)
const sameLine=(l:Line,source:string,target:string,event:Line['event'])=>!l.clasp&&l.source===source&&l.target===target&&l.event===event
const keyOf=(l:Line)=>JSON.stringify([l.source,l.target,l.event])
const liveLine=(b:BattleState,l:Line)=>l.end>=b.round&&active(b,l.target)&&
  (l.event==='脉冲'?b.roam?.site?.id===l.source&&!b.roam?.site?.pulseFired:active(b,l.source))
const sources=(b:BattleState,mark:string)=>!!b.roam?.site||Object.keys(b.roam?.tags??{}).some(id=>active(b,id)&&marked(b,id,mark))
export function roamWater(b:BattleState){
  const abyss=sources(b,'深渊源'),element=sources(b,'元素源')
  return {abyss,element,dual:abyss&&element}
}
export function roamLineLabel(b:BattleState,l:Line){
  if(l.clasp)return '门扣 · '+roamName(b,l.source)+' · 只可回收或支付终技，余 '+(l.clasp-b.roam!.actions)+' 手'
  const when=l.event==='返程'?'守住退路':roamName(b,l.source)+' → '+(l.gate?'拆线或':'')+l.event+
    (l.event==='蓄力'||l.event==='脉冲'?'':' → '+roamName(b,l.target))
  return (l.replay?'重演 · ':'')+when+' · 至第'+l.end+'轮末'+(l.extended?'（可再等一次）':'')
}
function proofFor(b:BattleState,id:string){
  const p=b.roam?.proof
  return p&&p.source===id&&active(b,id)?p:undefined
}

// 可选动作和执行端共用同一份条件。指令只带选项，不携带费用、倍率或命中结果。
export function roamMoves(b:BattleState,plan:RoamPlan):RoamMove[]{
  const f=b.roam,a=b.participants.B1,{enemy,ally,line}=plan,t=b.participants[enemy],friend=b.participants[ally]
  if(!f||!inPlay(a)||!inPlay(t)||t.side!=='enemy'||!inPlay(friend)||friend.side!=='player')return []
  const moves:RoamMove[]=[],p=proofFor(b,enemy),site=f.site
  const activeLines=f.lines.filter(l=>liveLine(b,l)),focus=activeLines.find(l=>l.id===line)
  const full=activeLines.length>=roamCapacity(f), dual=roamWater(b).dual
  const back=activeLines.some(l=>l.event==='返程'),used=(s:string)=>f.used.includes(s)
  const out=activeLines.find(l=>l.source!==enemy&&b.participants[l.source]?.side==='enemy')
  const has=(node:string)=>f.nodes.includes(node)
  const needProof=p?'':'需要所选敌人的确证'
  const lock=(target:string,event:Line['event'],source=enemy)=>full?'锚位已满':activeLines.some(l=>sameLine(l,source,target,event))?'已有相同的线':''
  const shift=!focus||focus.clasp||focus.event!=='直击'?'请选直击线':focus.target===ally?'请选择另一位保护对象':
    activeLines.some(l=>sameLine(l,focus.source,ally,focus.event))?'已有相同的线':''
  function add(node:string,name:string,pct:number,power:number,description:string,reason='',other?:string){
    if(!f||!has(node)||(node.includes('.')&&!node.startsWith(f.route+'.')))return
    const cost=pct?Math.max(1,Math.ceil(b.initialState.B1.maxEp*pct/100)):0
    const id=ROAM_CMD+JSON.stringify([b.battleId,b.round,f.actions,name,enemy,ally,line,plan.first,plan.keepNew])
    const unavailable=a.charging?'蓄力中':a.status.some(v=>v.combat?.silenced)?'沉默中':
      node.endsWith('.G')&&used('终技')?'本场已用终技':cost>a.curEp?'法力不足':''
    moves.push({node,id,name,power,description,cost,reason:reason||unavailable,plan,other})
  }
  add('A0','踏线',0,.75,'赌对手直击自己，首击减伤 25%',lock('B1','直击'))
  add('A1','错肩',3,p?1.45:1,p?'消耗同源确证':'无同源确证，常规回击')
  add('A3','听脚',4,.75,'赌对手开始蓄力，记下招式',lock('B1','蓄力'))
  add('B3','护送线',4,.75,'赌对手直击保护对象，减伤 25%',lock(ally,'直击'))
  add('C4','换位绳',2,0,'改护另一人，期限不变',shift)
  add('D1','卸扣',f.stage>=8&&!used('卸扣')?0:3,.95,'收回所选锚再进攻',focus?'':'请选择一枚锚')
  add('D1','纯撤',0,0,'只收回所选锚，仍占一手',focus?'':'请选择一枚锚')
  add('D3','拆势',5,1.05,'命中打断；免控改为该招首击减伤 15%',
    !t.charging?'敌人未在蓄力':p?.event!=='蓄力'||p.charge!==t.charging.skillId?'需要本招蓄力确证':'')
  const replay=p?.replay&&has('trace.F')&&f.route==='trace'
  add('E3',replay?'复现·合形':'因果武器·合形',6,replay?1.95:1.65,'双源已核实方可凝成同源一击',!dual?'缺少双源':needProof)
  const seen=f.verified.includes(enemy)
  add('F1','识饵',0,0,'查验对手，缺少矛盾则存疑',f.checked.includes(enemy)?'已经查验':'')
  add('F3','返绳',0,0,'预留回程锚，挡一次普通追击',b.raid||b.context.arena?'此地无法撤离':lock('B1','返程','B1'))
  add('G1','验源',0,0,'须见证对手出手和实际受击',seen?'已辨明':(f.observations[enemy]?.length??0)<2?'还缺独立见证':'')
  add('trace.E','追问',5,1.15,'消耗确证，押同源同类动作再现',!p||!['直击','蓄力'].includes(p.event)?'需要直击或蓄力确证':lock(p.target,p.event))
  add('snare.E','留门',5,0,'对手拆线或直击保护对象均可兑现'+
    (has('snare.G')&&!used('终技')?'，判中后原锚转为门扣供终技使用，保留两手':''),lock(ally,'直击'))
  add('dive.E','系返',5,0,'保护对象抵消该敌下一次普通拖离',lock(ally,'牵引'))
  const pulse=site&&!site.pulseFired&&!site.catch
  add('balance.E','听潮',5,0,'抵消一次现场脉冲并留证',!site||!pulse?'暂无预告脉冲':lock('B1','脉冲',site.id))
  add('snare.F','移扣',6,.85,'移动选中的直击线并反击，不续时',shift)
  add('dive.F','弃载',6,1.10,'脱离普通牵引',f.tether?.target==='B1'?'':'自己未被牵引')
  add('balance.F','偏流',6,0,site?.bias?'消耗承接槽，偏差向零移一格':'净化自身一层易伤',
    site?.bias?Math.abs(site.bias)>=3?'已越界':site.slots<1?'无承接余量':'':vulnerability(a)?'':'暂无可驱散易伤')
  const traceReq=!p?.replay?'需要追问重演确证':!seen||named(b,enemy)?'请验明真身':''
  add('trace.G','旧事重演',10,2.35,'消耗重演确证，单体狙击',traceReq)
  const regen=marked(b,enemy,'再生寄体')&&!protectedSource(b,enemy)
  add('trace.G','旧事重演·射源',10,1.45,'命中阻断一次普通再生',traceReq||(!regen?'无可处理的再生源':''))
  add('snare.G','空出一道门',10,1.55,out?'消耗两锚，另击'+roamName(b,out.source)+' ×0.85':'消耗两锚，自己下次直击减伤 30%',
    !f.proof?'需要确证':activeLines.length<2?'需要两条有效线':!activeLines.some(l=>l.source===enemy)?'主目标须已布线':'',out?.source)
  add('dive.G','把人带回来',10,1.35,f.tether?'救回被拖离的同伴':'无人被拖，获得半次直击等值护盾',!back?'需要回程锚':!f.proof?'需要确证':'')
  add('balance.G','静潮一息',10,pulse?0:1.40,pulse?'拦下一次预告脉冲并调偏一格':'目标下次普通直击减伤 25%',
    !focus?'请选择锚':!f.proof?'需要确证':pulse&&site.bias!==0&&site.slots<1?'无承接余量':'')
  if(f.route==='snare'&&f.stage>=8)add('snare.E','候门',0,0,'本场一次，诱线多等一手',
    used('候门')?'已使用':!focus?.gate||focus.clasp?'请选择留门诱线':'')
  if(f.route==='snare'&&f.stage>=9)add('snare.E','空巢',0,0,'阻断一次本轮普通再生',
    !seen||!regen?'请验明再生寄体':used('空巢')?'已使用':'')
  if(f.route==='balance'&&f.stage>=11)add('balance.E','缓冲',0,0,'将预告脉冲延后一轮',
    !pulse||site.delay?'无可延后的脉冲':'')
  if(f.route==='trace'&&f.stage>=14)add('trace.G','末矢留名',10,0,'放弃射击，以本源见证归档',traceReq||(!regen?'无可处理的再生源':''))
  return moves
}

export function roamMoveFor(b:BattleState,actor:string,kind:CombatActionKind,targets:string[],id:string,automatic?:boolean){
  if(!b.active||b.stage==='ended'||!b.roam||kind!=='skill'||actor!=='B1'||automatic||targets.length!==1||!id.startsWith(ROAM_CMD))return
  try{
    const [,,,,enemy,ally,line,first,keepNew]=JSON.parse(id.slice(ROAM_CMD.length))
    if(enemy!==targets[0]||typeof ally!=='string'||!Number.isInteger(line)||typeof first!=='boolean'||typeof keepNew!=='boolean')return
    return roamMoves(b,{enemy,ally,line,first,keepNew}).find(m=>!m.reason&&m.id===id)
  }catch{return}
}

function record(f:RoamFight,key:string){
  if(!f.evidence.includes(key))f.evidence.push(key)
}
function note(f:RoamFight,log:string[],text:string){
  f.facts=[...f.facts.slice(-11),text]
  log.push('【漫游】'+text)
}
function observe(f:RoamFight,id:string,what:string){
  const seen=f.observations[id]??=[]
  if(!seen.includes(what))seen.push(what)
}
function forget(f:RoamFight,l:Line){
  f.lines=f.lines.filter(x=>x.id!==l.id)
}
function miss(f:RoamFight,l:Line,log:string[]){
  if(l.extended){delete l.extended;log.push('【候门】诱线多等一手。');return}
  forget(f,l)
  f.wrong=keyOf(l)
  if(f.stage>=8&&l.replay&&!f.used.includes('余痕')&&l.event!=='返程'){
    f.memory=l.event
    f.used.push('余痕')
  }
  note(f,log,'第'+l.id+'锚落空，未取得确证。')
}
function adjust(s:RoamField){
  if(s.bias){s.bias-=Math.sign(s.bias);s.adjusted++}
}
function sourceReport(b:BattleState,id:string,log:string[]){
  const f=b.roam!
  const result=named(b,id)?'拟态，不可作真身':
    protectedSource(b,id)?'受保护，不可断源':marked(b,id,'再生寄体')?'普通再生寄体，可断一次再生':
    marked(b,id,'本源')?'已核准本源':'仅见普通肉身'
  if(!f.verified.includes(id))f.verified.push(id)
  record(f,'source')
  note(f,log,'验明'+roamName(b,id)+' · '+result+'。')
}
export function castRoam(b:BattleState,m:RoamMove,log:string[]){
  const f=b.roam!,a=b.participants.B1,{enemy,ally,line,first,keepNew}=m.plan,p=f.proof
  const l=f.lines.find(x=>x.id===line)!,site=f.site!
  f.keepNew=keepNew
  a.curEp-=m.cost
  if(f.memory)delete f.memory
  log.push('【漫游】'+m.name+' · '+m.cost+' EP'+(m.power?' · ×'+m.power:'')+'。')
  function set(event:Line['event'],target='B1',source=enemy,extra:Partial<Line>={}){
    const line:Line={id:++f.serial,source,target,event,end:b.round+1,...extra}
    if(first)f.lines.unshift(line)
    else f.lines.push(line)
    log.push('第'+line.id+'锚 · '+roamLineLabel(b,line)+'。')
  }
  switch(m.name){
    case '踏线':set('直击');break
    case '听脚':set('蓄力');break
    case '护送线':set('直击',ally);break
    case '换位绳':
    case '移扣':l.target=ally;log.push('已改护'+roamName(b,ally)+'，期限不变。');break
    case '纯撤':case '卸扣':forget(f,l);if(m.name==='卸扣'&&!f.used.includes('卸扣'))f.used.push('卸扣');break
    case '拆势':case '因果武器·合形':case '复现·合形':delete f.proof;break
    case '错肩':if(p?.source===enemy)delete f.proof;break
    case '追问':set(p!.event,p!.target,enemy,{replay:true});delete f.proof;break
    case '留门':set('直击',ally,enemy,{gate:true});break
    case '系返':set('牵引',ally);break
    case '听潮':set('脉冲','B1',site.id);break
    case '返绳':set('返程','B1','B1');break
    case '识饵':{
      f.checked.push(enemy)
      const yes=named(b,enemy)
      if(yes)record(f,'decoy')
      note(f,log,roamName(b,enemy)+(yes?'的行动与本体不符，确认诱饵。':'未见矛盾，暂不认定。'))
      break
    }
    case '验源':sourceReport(b,enemy,log);break
    case '弃载':delete f.tether;break
    case '偏流':
      if(site?.bias){adjust(site);site.slots--;note(f,log,'引流后偏差 '+site.bias+'。')}
      else{
        const v=vulnerability(a)!
        if((v.combat!.stacks??1)>1)v.combat!.stacks!--
        else a.status=a.status.filter(x=>x!==v)
        note(f,log,'移除一层易伤。')
      }
      break
    case '空出一道门':
      f.lines=[]
      if(!m.other)f.ward=.30
      break
    case '把人带回来':
      f.lines=f.lines.filter(x=>x.event!=='返程')
      if(f.tether){note(f,log,'已拉回'+roamName(b,f.tether.target)+'。');delete f.tether}
      else{
        const shield=Math.max(1,Math.round(b.initialState.B1.patk*.5))
        a.curShield+=shield
        log.push('返程锚化作 '+shield+' 点本轮护盾。')
      }
      break
    case '静潮一息':
      forget(f,l)
      if(!m.power){site.catch=true;if(site.bias)site.slots--;adjust(site)}
      else f.blocked={source:enemy,rate:.25}
      break
    case '候门':l.extended=true;l.end++;f.used.push(m.name);break
    case '空巢':f.prevent=enemy;f.preventRound=b.round+1;f.used.push(m.name);break
    case '缓冲':site.delay=true;break
    case '末矢留名':note(f,log,'放弃射击，留存'+roamName(b,enemy)+'的本源见证。');record(f,'witness');break
  }
  if(m.node.endsWith('.G')){
    f.used.push('终技')
    delete f.proof
    record(f,'ultimate')
  }
}

// 同一轮同一实际事件只兑现首条有效防线，证据以命中对象为准。
function trigger(b:BattleState,source:string,event:Event,target:string,log:string[]){
  const f=b.roam!
  if(f.paidAt===b.round||!active(b,'B1'))return false
  const l=f.lines.find(x=>!x.clasp&&liveLine(b,x)&&x.source===source&&(
    event==='拆线'?x.gate:x.event===event&&(event==='蓄力'||x.target===target)))
  if(!l)return false
  // 留门只响一次。给双锚终技留下付款窗口，门扣仍占原锚，不能再次拦截或移扣。
  if(l.gate&&f.nodes.includes('snare.G')&&!f.used.includes('终技')){
    l.clasp=f.actions+2
    l.end=b.round+2
    log.push('【留门】锚转为门扣，两手内仅供终技或回收。')
  }else forget(f,l)
  f.paidAt=b.round
  const keep=!!f.proof&&!f.keepNew
  if(!keep)f.proof={source,target,event,round:b.round,end:f.actions+2,replay:l.replay,
    charge:event==='蓄力'?b.participants[source]?.charging?.skillId:undefined}
  record(f,'proof')
  if(f.wrong&&f.wrong!==keyOf(l)){record(f,'missThenProof');delete f.wrong}
  note(f,log,'第'+b.round+'轮 · '+roamName(b,source)+' → '+event+' → '+roamName(b,target)+
    (event==='直击'?'，首击减伤 25%':'')+(keep?'，保留旧确证。':'，留下确证。'))
  return true
}

export function roamMitigate(b:BattleState,a:Combatant,t:Combatant,dmg:number,log:string[]){
  const f=b.roam!
  if(dmg<=0||a.side!=='enemy'||t.side!=='player'||!inPlay(t))return dmg
  if(!t.curShield&&(t.status.some(s=>s.combat?.hpLock)||t.ruleMarks?.some(r=>r.kind==='lock')))return dmg
  let rate=trigger(b,a.id,'直击',t.id,log) ? .25 : 0
  if(f.blocked?.source===a.id){
    rate=Math.max(rate,f.blocked.rate)
    delete f.blocked
  }
  if(f.ward&&t.id==='B1'){rate=Math.max(rate,f.ward);delete f.ward}
  if(rate)log.push('【猎线】此次直击减伤 '+Math.round(100*rate)+'%。')
  return Math.round(dmg*(1-rate))
}

export function roamContact(b:BattleState,a:Combatant,t:Combatant,m:RoamMove|undefined,log:string[]){
  const f=b.roam!
  if(t.side==='player'&&a.side==='enemy'&&inPlay(t)&&inPlay(a)&&marked(b,a.id,'拖离')&&!f.tether){
    if(trigger(b,a.id,'牵引',t.id,log))note(f,log,'系返抵消了普通拖离。')
    else{
      f.tether={source:a.id,target:t.id,end:f.actions+1}
      note(f,log,roamName(b,t.id)+'被拖离，直击威力降低 25%，下一手可救援。')
    }
  }
  if(a.id!=='B1'||t.side!=='enemy')return
  observe(f,t.id,'受击')
  if(m?.plan.enemy!==t.id)return
  if(m.name==='拆势'&&t.charging){
    if(immune(b,t)){
      f.blocked={source:t.id,skill:t.charging.skillId,rate:.15}
      note(f,log,'该招不可打断，改为首击减伤 15%。')
    }else{delete t.charging;note(f,log,'拆势命中，打断'+roamName(b,t.id)+'的蓄力。')}
    record(f,'interrupt')
  }
  if(m.node==='E3')record(f,'dual')
  if(m.name==='旧事重演·射源'&&!protectedSource(b,t.id)&&inPlay(t))f.prevent=t.id
  if(f.route==='trace'&&f.stage>=9&&!f.verified.includes(t.id)&&marked(b,t.id,'再生寄体'))sourceReport(b,t.id,log)
}

export function roamPreventRegen(b:BattleState,t:Combatant){
  const f=b.roam
  if(!f||f.prevent!==t.id||!inPlay(t)||protectedSource(b,t.id)||t.curHp>=b.initialState[t.id].maxHp||
    f.preventRound!=null&&f.preventRound!==b.round)return false
  delete f.prevent
  record(f,'regen')
  const log:string[]=[]
  note(f,log,'截断'+roamName(b,t.id)+'的一次普通再生。')
  battleNote(b,log)
  return true
}

export function roamEscape(b:BattleState,a:Combatant,log:string[]){
  const f=b.roam,l=f?.lines.find(x=>x.event==='返程'&&liveLine(b,x))
  if(!f||a.id!=='B1'||!l||b.raid||b.context.arena)return false
  forget(f,l)
  note(f,log,'返绳挡住了普通追击。')
  return true
}

export function afterRoamAction(b:BattleState,before:BattleState,a:Combatant,kind:CombatActionKind,skipped:boolean,log:string[]){
  const f=b.roam!
  if(a.id==='B1'&&!skipped){
    f.actions++
    if(f.proof&&f.proof.end<=f.actions){delete f.proof;log.push('【漫游】确证已到期。')}
    if(f.tether&&f.tether.end<=f.actions){delete f.tether;log.push('【漫游】普通牵引解除。')}
  }
  if(a.side==='enemy'){
    const ch=before.participants[a.id]?.charging
    if(!skipped&&inPlay(a)){
      observe(f,a.id,'出手')
      if(!ch&&a.charging)trigger(b,a.id,'蓄力',a.charging.targetIds[0]||'B1',log)
      if(marked(b,a.id,'剪绳')&&kind==='defend'&&f.lines.some(l=>!l.clasp&&l.source===a.id)){
        log.push(roamName(b,a.id)+'防守时主动拆线。')
        trigger(b,a.id,'拆线','B1',log)
      }
    }
    if(ch&&!a.charging){
      if(f.blocked?.source===a.id&&f.blocked.skill)delete f.blocked
      if(f.proof?.source===a.id&&f.proof.event==='蓄力')delete f.proof
    }
  }
  for(const l of [...f.lines]){
    if(l.clasp){
      if(l.clasp<=f.actions||!active(b,l.source))forget(f,l)
      continue
    }
    if(!liveLine(b,l)){forget(f,l);continue}
    if(a.side==='enemy'&&l.source===a.id&&(!skipped||kind==='cancel'))miss(f,l,log)
  }
  if(f.proof&&f.proof.event!=='脉冲'&&!active(b,f.proof.source))delete f.proof
  if(f.tether&&(!active(b,f.tether.source)||!active(b,f.tether.target)))delete f.tether
}

function battleNote(b:BattleState,log:string[]){
  for(const text of log)b.log.push({id:newLogId(),type:'system',round:b.round,timestamp:Date.now(),text})
}
export function roamRound(b:BattleState){
  const f=b.roam!,s=f.site,log:string[]=[]
  if(f.preventRound!=null&&f.preventRound<=b.round){delete f.prevent;delete f.preventRound}
  if(s&&!s.pulseFired&&b.round>=(s.delay?4:3)){
    s.intercepted=!!s.catch||trigger(b,s.id,'脉冲','B1',log)
    s.pulseFired=true
    if(!s.intercepted)s.bias+=s.pulse
    note(f,log,(s.intercepted?'已截住':'未拦截')+'一次场地脉冲，偏差 '+s.bias+'。')
  }
  for(const l of [...f.lines])if(l.end<=b.round||!liveLine(b,l)){
    if(!l.clasp&&l.event!=='返程')miss(f,{...l,extended:false},log)
    else forget(f,l)
  }
  battleNote(b,log)
}
