import type { MiefaAction, MiefaBattleReport, MiefaContext, MiefaState } from './miefa'
import { daomoStage, type DaomoState } from './daomo'

const battleTrials = ['daomo.gate','daomo.stop','daomo.keep','daomo.return','daomo.both','research.verify.daomo']
const memories = ['旧地','旧物','旧友']
const remembered=(s:MiefaState)=>memories.filter(name=>s.done.includes('daomo.memory.'+name))
const irreversible=(s:MiefaState)=>s.corruption>70||!!s.daomo?.crossed
const knowsName=(s:MiefaState)=>s.done.includes('daomo.repair')&&s.done.includes('path.daomo.合刃·不逐')
const witnessReady=(s:MiefaState)=>!!s.traits['第二心核']&&!!s.traits['意志试炼']&&s.qStage>=13
const researchReady=(d:DaomoState,w:string)=>d.research?.world===w&&d.research.success&&d.research.failed&&d.research.paid

export function daomoTrial(id:string) {
  return id.startsWith('daomo.')||id==='try.daomo'||id.startsWith('path.daomo.')||id==='path.preview.daomo'||
    id==='research.start.daomo'||id==='research.verify.daomo'
}
export function daomoBattleNeeded(s:MiefaState) {
  const t=s.trial,d=s.daomo
  if(s.route!=='daomo'||!t||!d||!battleTrials.includes(t.id)||s.evidence.includes(t.id))return false
  if(t.id==='research.verify.daomo')return !researchReady(d,t.since||'')
  return d.receipt?.token!==t.token
}

// 试炼标识和撤离对象在接取时固定。战报先验，交接只读这次试炼的原物与原信号。
export function openDaomoTrial(s:MiefaState,c:MiefaContext) {
  const t=s.trial,d=s.daomo,world=c.daomo?.world
  if(!t||!d||!world||!daomoTrial(t.id))return
  t.since=world
  delete d.receipt
  if(!['daomo.gate','daomo.keep','daomo.return','daomo.both'].includes(t.id))return
  const partner=d.partner?.world===world&&c.daomo?.party?.some(v=>v.id===d.partner!.id)?d.partner:undefined
  // 公开的信匣编号须与正文专用凭据分离。行动草稿会原样包含编号。
  const id='box-'+(s.revision+1)+'-'+t.round
  d.escort={trialId:t.token,targetId:partner?.id||id,name:partner?.name||'原件信匣 '+id,signal:d.signal||'两短一长'}
  if(t.id==='daomo.both'){
    d.escort.secondId=id+'-2'
    d.escort.secondName='伤员舱 '+id+'-2'
  }
  t.target=d.escort.targetId
  t.text+=' 登记对象为'+d.escort.name+(d.escort.secondName?'和'+d.escort.secondName:'')+'，信号为「'+d.escort.signal+'」。'
}
export function closeDaomoTrial(s:MiefaState) {
  if(!s.daomo)return
  delete s.daomo.receipt
  delete s.daomo.escort
}
export function daomoCanPublish(s:MiefaState,world:string){
  const t=s.trial
  if(!t||!daomoTrial(t.id))return true
  if(!s.daomo||t.since!==world||daomoBattleNeeded(s))return false
  if(t.target&&t.target!==s.daomo.escort?.targetId)return false
  return true
}
// 单独签收原对象。试炼通过标记只标识本轮，不能用它替代带编号的安全区回执。
export function daomoHandoff(s:MiefaState):string {
  const t=s.trial,e=s.daomo?.escort
  if(!t||!e||!['daomo.keep','daomo.return','daomo.both'].includes(t.id))return ''
  return '【安全区签收·'+[e.name,e.secondName].filter(Boolean).join('、')+'】'
}
export function daomoJournal(s:MiefaState):string[]{
  const d=s.daomo
  if(!d?.revealed)return []
  if(s.route!=='daomo')return ['刀痕已现。只有在择道页亲自确认才会改变主道。']
  const lines=[daomoStage(s.corruption)+' · '+s.corruption+'%'+(d.awake?' · 清醒刀魔':d.onceAwake?' · 曾经清醒':'')]
  if(d.bell)lines.push('第三声钟 · '+[d.bell,d.gate,d.markLost?'回程标记已毁':'',d.signal&&'信号「'+d.signal+'」'].filter(Boolean).join(' / '))
  if(!irreversible(s)){
    lines.push((knowsName(s)?'✓ ':'○ ')+'知其名 · 修钟辨簧片', (d.stop?'✓ ':'○ ')+'知其止 · 临界回鞘', (d.kept?'✓ ':'○ ')+'知其所守 · 原物交接')
    for(const witness of [d.stop,d.kept,d.returned])if(witness)lines.push(witness.fact)
  }else lines.push('越线不可逆。旧地回声 '+remembered(s).length+'/3 · '+(remembered(s).join('、')||'尚未追查'))
  if(d.escort)lines.push('撤离对象 · '+d.escort.name+'，信号「'+d.escort.signal+'」')
  if(d.receipt)lines.push('实战已核 · '+d.receipt.fact+'。请回正文完成交接。')
  else if(d.last)lines.push(d.last)
  if(d.research&&!s.traits['验证·斩压·自研版'])lines.push('本次研究 · '+[d.research.success?'成功✓':'缺成功',d.research.failed?'失效✓':'缺失效',d.research.paid?'代价✓':'缺代价'].join(' / '))
  if(d.ending)lines.push('独立终章 · '+d.ending.scene)
  return lines
}

function finalLock(s:MiefaState,c:MiefaContext) {
  const d=s.daomo!
  if(irreversible(s))return '已越线，不再开放长期清醒'
  if(c.tier<13||!s.nodes.includes('daomo.R5')||!s.done.includes('tier.13'))return '需巅峰至强、开路和本阶传承'
  if(!witnessReady(s))return '先完成青钢影第十三课、第二心核及意志试炼'
  if(!s.learned.includes('返听')||!s.learned.includes('断后收势'))return '先学返听和历代刀魔的断后收势，已上课无需重新准备'
  if(!knowsName(s)||!d.stop||!d.kept)return '缺少'+[!knowsName(s)&&'知其名',!d.stop&&'知其止',!d.kept&&'知其所守'].filter(Boolean).join('、')
  if(!d.signal)return '先登记撤退信号'
  return !c.daomo?.equipped||s.vessel!=='blade'||s.day<Math.max(s.sleepUntil,s.digestUntil)?'需可用的本命主手和清醒的刃内魔灵':''
}

export function daomoStoryActions(s:MiefaState,c:MiefaContext):MiefaAction[]{
  const d=s.daomo,world=c.daomo?.world||c.world
  if(!d?.revealed)return []
  const rows:MiefaAction[]=[],done=(id:string)=>s.done.includes('daomo.'+id)
  function issue(id:string,title:string,text:string,apply:MiefaAction['apply']=()=>{}, lock='',danger?:string){
    if(!done(id))rows.push({group:'第三声钟',id:'daomo.'+id,title,trial:text,desc:text,apply,lock,danger})
  }
  function choose(id:string,title:string,desc:string,apply:MiefaAction['apply'],lock='',danger?:string) {
    rows.push({group:'第三声钟',id:'daomo.'+id,title,desc,apply,lock,danger})
  }
  if(!d.bell){
    for(const [label,act] of [['敲钟人','砍断井绳，救下示警的敲钟人'],['绞盘','以灵影线稳住倒转绞盘，先收回沾烟的手'],['备用钟','未能保住人和绞盘，亲手修复镇口备用钟']] as const)
      issue('bell.'+label,'断绳 · '+label,act+'。记住两短一长的示警节拍。只能保留实得线索，不得复活亡者。',x=>{x.daomo!.bell=label},
        label==='绞盘'&&!s.nodes.includes('C2')?'需要灵影线':'')
  }
  if(s.route!=='daomo')return rows
  const open=s.nodes.includes('daomo.R5')
  if(d.bell&&open&&!d.gate)issue('gate','被挡在外面的人','同阶守门人合闸。以斩压截闸、开路护送，或用魔刃追击。实战后核对伤员、追兵和闸门各自的去向，不能同时保全。',x=>{x.daomo!.gate=x.daomo!.receipt!.gate})
  const missed=d.gate==='追击'||d.gate==='失守'
  if(missed)issue('search','补救 · 搜救委托','另花一次真实委托搜救失散者，取回留有署名的记录。若有人死亡则找替代证人，不能复活。')
  if(d.gate&&c.tier>=10){
    const check=d.bell==='敲钟人'?'先找敲钟人核验，无法联络则核对原录音':d.bell==='绞盘'?'先核对旧绞盘棘轮的转向':'另花一手观察钟锤是否摆动'
    issue('falseBell','门内的假钟',check+'。识破领域伪造的第三声。用过破壁则重建回程标记，烟幕最多护住一人。')
  }
  if(!irreversible(s)&&(!d.stop||s.trial?.id==='daomo.stop')&&c.tier>=13){
    issue('stop','知其止 · 临界回鞘','在魔影中对同阶真敌积两层势，60%至70%仍能斩压时主动回鞘。核对战报中的主动选择，自动保护无效。',
      ()=>{},witnessReady(s)?'':'先完成第二心核、意志试炼和青钢影第十三课')
  }
  if(s.learned.includes('返听')&&done('falseBell')){
    const signal=d.markLost?'备用钟 · 长短长':d.bell+' · 两短一长'
    if(d.signal!==signal)choose('signal','登记撤离信号',signal+'。真正拦截后会提示，必须亲自响应。独行者默认护送编号信匣。',x=>{x.daomo!.signal=signal})
    for(const v of c.daomo?.party||[])if(d.partner?.id!==v.id||d.partner.world!==world)
      issue('partner.'+v.id,'征得同意 · '+v.name,'当面征求'+v.name+'同意，约好撤退点和信号。拒绝时只能改护信匣。',x=>{x.daomo!.partner={...v,world}})
    if(d.partner)choose('box','改护信匣','不再请同伴同行，登记带编号的原件信匣。',x=>{delete x.daomo!.partner})
    if(d.signal&&open){
      const ack='向登记对象开路，真正挡下拦截。在追兵尚活时亲自响应信号撤出，随后将原对象交至安全区。空箱、替身和代签无效。'
      if(!d.kept)issue('keep','最后一人 · 知其所守',ack,x=>{x.daomo!.kept=x.daomo!.receipt},
        missed&&!done('search')?'追击或漏救后先完成搜救委托':'')
      if(d.kept&&s.learned.includes('开路·最后一人'))issue('both','两边都有人','用开路·最后一人同时护送两名登记对象，共挡一次普通拦截，本战不能再借刃。核对两份交接。')
      if(!irreversible(s)&&!d.awake){
        const lock=finalLock(s,c)
        if(!done('recognize'))issue('recognize','把刀交回来 · 认人','两名守望者都会口令。检查自己修钟留下的节拍，亲自指认真正求援者。仅报出口令无效。',()=>{},lock)
        else if(!d.returned)issue('return','把刀交回来 · 开门与归来',ack+'这次无需达到临界。',x=>{x.daomo!.returned=x.daomo!.receipt},lock)
        else choose('awake','我来握刀','核对三项见证与终试，取得自主收束与留一手。',x=>{x.daomo!.awake=true;x.daomo!.onceAwake=true},lock,
          '确认清醒刀魔。刀魔化不会清零，日后越过70%将永久失去清醒能力。')
      }
    }
  }
  if(!irreversible(s))return rows
  const memory=[
    '重访断绳的井台，查验当年的落闸痕迹。地点已毁时核对原拓印。',
    '从旧绞盘、备用钟或修钟记录中核实独有的反向棘齿。',
    '向经历两段委托的幸存者核对当年的应答。无人幸存时须取回双向对话与署名见证，不得复活。'
  ]
  memories.forEach((name,i)=>issue('memory.'+name,'旧地回声 · '+name,memory[i],()=>{},!d.gate?'先完成断绳和被挡在外面的人':''))
  if(!done('stay'))choose('stay','留守','带着现有代价继续主线，日后仍可追索记忆。',x=>{x.done.push('daomo.stay')})
  const count=remembered(s).length
  if(count>=2&&d.echoWorld!==world)
    choose('echo','片刻清醒','下一场景可亲口预警、拒绝追击或托付信物。本世界一次。',x=>{
      Object.assign(x.daomo!,{echoWorld:world,echoPending:true,echoTurn:c.round})
    },'','本世界放弃剩余独守机会，下一战放弃执念。百分比不降，不恢复长期清醒。')
  if(count===3&&c.tier>=14&&!d.ending){
    if(!d.parting)choose('part','把名字还给我','另留一页终章战例。主线和角色档案仍停在出发前。',x=>{x.daomo!.parting=true},'','选择原著向终章？最后一声钟响前可反悔。')
    else{
      choose('stayBack','暂不敲钟','保留留守选择。',x=>{delete x.daomo!.parting})
      choose('ending','敲响最后一声钟','独立战例，不带回物品、战力或世界结算。',x=>{
        const scene=(d.bell==='敲钟人'?'录音里有人喊出你的名字。':'旧钟发出两短一长的回应。')+
          '最后一人已过门。你横刀截断追兵，亲手敲响第三声。记忆归来，刀下的烟和门外的身影一同散去。'
        x.daomo!.ending={world,turn:c.round,scene}
        delete x.daomo!.parting
      },'','再次确认。在独立终章中，旧身份将随最后一次断后消散。主存档不受影响。')
    }
  }
  return rows
}

export function recordDaomoBattle(s:MiefaState,r:MiefaBattleReport,world:string) {
  const d=s.daomo,p=r.daomo,t=s.trial
  if(s.route!=='daomo'||!d||r.charId!=='B1')return
  if(s.corruption>70){d.crossed=true;d.awake=false}
  if(!p||p.world!==world)return
  if(p.solo)d.soloWorld=world
  if(d.echoWorld===world)delete d.echoPending
  const moves=p.actions
  const used=(name:string)=>moves.find(v=>v.name===name&&v.success)
  const opened=moves.find(v=>v.success&&['开路','开路·最后一人','独守'].includes(v.name)&&v.beneficiary===p.targetId)
  const kept=!!(opened&&p.alive&&p.safe&&p.targetId&&p.protected?.includes(p.targetId))
  const change=moves.find(v=>v.authorized&&v.before<=70&&v.after>70)
  const last=moves.at(-1)
  if(used('破壁一刀')&&d.gate&&!s.done.includes('daomo.falseBell'))d.markLost=true
  d.last=[last&&last.name+' · '+last.before+' → '+last.after+'%'+(last.success?'':'（失效）'),
    change&&'本人确认越线 '+change.before+' → '+change.after+'%',used('黑蓝烟幕')&&'烟幕实际遮住一次脉冲',
    kept?'已挡住拦截':opened?'未能护送':'',p.responded&&p.escaped&&p.alive&&'主动应讯撤离'].filter(Boolean).join('。')
  const witness=(fact:string)=>({battleId:r.battleId,world,fact})
  const stop=moves.find(v=>v.name==='回鞘'&&v.success&&v.enemy&&v.before>=60&&v.before<=70&&v.after===v.before)
  if(!irreversible(s)&&p.stopped&&stop&&witnessReady(s)&&!d.stop){
    d.stop=witness('知其止 · 对 '+stop.enemy+' 在 '+stop.before+'% 主动回鞘')
  }
  if(s.choice['研究·daomo']==='斩压·自研版'&&!s.traits['验证·斩压·自研版']){
    for(const v of moves.filter(v=>v.name==='斩压·自研版')){
      if(d.research?.world!==world)d.research={world}
      if(v.success)d.research.success=true
      else d.research.failed=true
      if(v.after>v.before||(v.cost??0)>0)d.research.paid=true
    }
  }
  if(!t||t.since!==world||p.trialId!==t.token||!daomoBattleNeeded(s))return
  const receipt=(fact:string,gate?:DaomoState['gate'])=>{d.receipt={...witness(fact),gate,token:t.token}}
  if(t.id==='daomo.stop'){
    if(d.stop?.battleId===r.battleId)receipt(d.stop.fact)
    return
  }
  const e=d.escort
  if(!e||t.token!==e.trialId||t.target!==e.targetId||p.targetId!==e.targetId||p.signal!==e.signal)return
  if(t.id==='daomo.gate'){
    if(kept)receipt('救援 · 已掩护'+e.name+'通过，追兵去向另核。','救援')
    else if(used('斩压')&&p.alive)receipt('截闸 · 斩压拦下落闸，伤员去向另核。','截闸')
    else if(r.executions&&r.sleepDays)receipt('追击 · 魔刃已斩杀，休眠'+r.sleepDays+'日，漏救需搜救。','追击')
    else if(moves.length)receipt('失守 · 未能挡闸或护送，须另行搜救。','失守')
    return
  }
  if(!kept||!opened)return
  if(t.id==='daomo.both'){
    if(opened.name==='开路·最后一人'&&e.secondId&&p.protected?.includes(e.secondId))receipt('双方通过 · '+e.name+'和'+e.secondName)
    return
  }
  const exit=moves.find(v=>v.step>opened.step&&v.success&&['应讯撤离','断后收势','回鞘'].includes(v.name))
  if(!exit||!p.responded||!p.escaped||!e.signal)return
  if(t.id==='daomo.return'&&irreversible(s))return
  const label=t.id==='daomo.return'?'终试归来':'知其所守'
  receipt(label+' · 对 '+opened.enemy+' 开路，'+e.name+'通过，听到「'+e.signal+'」后本人'+exit.name+'撤出')
}

export function daomoNarrative(s:MiefaState,world:string,round:number,allowHandoff=true):string {
  const d=s.daomo
  if(!d||s.route!=='daomo')return ''
  const risk=s.corruption>=100?'仍由本人决断。不得伤害友军、自动消亡或代选终章。':
    s.corruption>=90?'谈判需旧物或见证人核实。':s.corruption>70?'越线不可逆，不可写成长期清醒。':
      s.corruption>=60?'临界，新增危险行动只由本人决定。':s.corruption>=40?'守卫可能要求收刀，记住本人是否照做。':
        s.corruption>=20?'烟气成形，同伴可注意到停顿。':''
  const lines=['【刀魔】'+daomoStage(s.corruption)+'。'+risk]
  if(d.ending)lines.push('告别只存在于独立战例。当前主线仍在出发前，角色照常存活，不得移入终章事件。')
  if(d.bell)lines.push('第三声钟 · 断绳时保留'+d.bell+'。'+(d.gate?'守门战为'+d.gate+'。':'')+
    (d.markLost?'回程标记已毁。':'')+(d.signal?'撤离信号「'+d.signal+'」，只提醒，不替本人撤退。':'')+'故人死亡后仅可用旧记录。')
  if(d.echoWorld===world&&d.echoTurn===round)lines.push('此场景可片刻认人，亲自托付、预警或拒绝追击，之后恢复原状。')
  if(d.last)lines.push('上场实绩 · '+d.last+'。按实际结果叙述，不追加赠予或追杀奖励。')
  if(d.receipt&&d.receipt.token===s.trial?.token&&d.receipt.world===world){
    lines.push('本试炼已核实 '+d.receipt.fact+'。只核实后续交接，不能改写战果。')
    const handoff=daomoHandoff(s)
    if(allowHandoff&&handoff)lines.push('仅在本人把登记的原对象全部交到安全区后，于通过标记前独立写一行'+handoff+'。代签、替身或漏交时两行均不写。')
  }
  if(s.trial&&daomoBattleNeeded(s))lines.push('尚缺实战凭据，须由本人进入实际战斗，口述和演练不能通过。')
  return lines.join('\n')
}
