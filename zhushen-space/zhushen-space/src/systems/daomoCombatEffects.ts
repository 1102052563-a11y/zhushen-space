/** 出手、实接和保护分别在现有引擎的扣费前、主段结算后和实际受击时调用。 */
import type { BattleState, Combatant, DomainState } from '../store/combatStore';
import type { DaomoReport } from './daomo';
import { debuff, genuine, has, remember, shadowForecast, tell, used, type MiefaFight } from './miefaCombat';
import type { MiefaMove } from './miefaCombatActions';
import {
  daomoEscorts, daomoMoves, decoy, exitBlock, immune, inPlay, isThunder, openMoves, readyBlade,
  soulDomain, unbreakable, type DaomoFight,
} from './daomoCombat';

type Entry=DaomoReport['actions'][number];
const last=(m:MiefaFight)=>m.report.daomo!.actions.at(-1)!;
function record(m:MiefaFight,v:Entry) {
  const list=m.report.daomo!.actions;
  list.push(v);
  if(list.length>40)list.shift();
}
export function checkDaomo(b:BattleState,a:Combatant,name:string,ids:string[],authorization?:string,automatic=false) {
  const move=daomoMoves(b,a,b.participants[ids[0]]).find(v=>v.name===name);
  if(!move)return;
  const proof=move.daomo!.authorization;
  const reason=move.locked || (ids.length!==1||!b.participants[ids[0]]?'目标已经离场':
    automatic?'刀魔招式须亲自发动':proof && proof!==authorization?'越过 70% 须为本手另行确认':'');
  return {move,reason};
}
function clear(d:DaomoFight) {
  d.layers=0;d.target='';delete d.defense;delete d.repeated;delete d.keepOnly;
}
function loseTarget(m:MiefaFight,log:string[]) {
  const d=m.daomo!;
  if(d.layers===2 && has(m,'合刃·不逐') && !used(m,'合刃·不逐'))d.broken=d.target;
  if(d.layers && has(m,'R2') && has(m,'R3') && has(m,'R5') && !used(m,'余势')){
    remember(m,'余势');d.residual=true;
  }
  clear(d);
  d.warning=(m.report.corruption>=60?'追逐残影。':'')+'敌方脱离或替挡，斩势中断。'+(d.residual?'本手可就地回鞘。':'');
  tell(m,log,d.warning);
}
export function beforeDaomo(a:Combatant,move:MiefaMove|undefined,forced:boolean,log:string[]) {
  const m=a.miefa!,d=m.daomo!,p=m.plan;
  delete d.warning;delete d.counter;delete d.shieldFor;delete d.block;
  delete d.casting;
  if(d.thunder){delete d.thunder;clear(d);tell(m,log,'未挡到原目标的雷击，余势消散。');}
  const q=move?.daomo;
  // 旧版的通用勾选从不授权刀魔。必须是本次已验证的手动招式。
  p.consent=!!q?.authorization;
  if(forced || q?.release || (!q && p.heart==='魔影' && m.report.corruption<=70 && shadowForecast(m).corruption>70)){
    if(forced||!q)tell(m,log,'保命收势，不计主动停刀。');
    p.heart='收势';
  }
  if(!q)clear(d);
  if(move?.name!=='合刃·不逐')delete d.broken;
  if(move?.name!=='就地回鞘')delete d.residual;
}
function leave(b:BattleState,a:Combatant,log:string[]) {
  const m=a.miefa!,proof=m.report.daomo!;
  proof.responded=true;proof.escaped=true;b.retreat=true;
  for(const ally of Object.values(b.participants))if(ally.side===a.side&&ally.curHp>0)ally.left=true;
  tell(m,log,'听见「'+proof.signal+'」，在追兵仍存活时主动弃杀撤出。');
}
export function castDaomo(b:BattleState,a:Combatant,t:Combatant,move:MiefaMove,before:number,log:string[]) {
  const m=a.miefa!,d=m.daomo!,r=m.report,proof=r.daomo!,q=move.daomo!,name=move.name;
  const id=q.beneficiary||a.id, target=d.broken||d.target;
  const layers=d.layers;
  // 维持费已按同一方案由 startMiefa 结算。正式出手后，落空、反制均不撤销代价。
  a.curEp-=move.cost;r.corruption=q.corruption;
  if(q.authorization){proof.crossed=true;d.awake=false;tell(m,log,'本人已确认越线。不可逆，永久失去长期清醒资格。');}
  m.issued=name;d.casting=true;
  record(m,{step:m.steps,name:name==='应讯回鞘'?'回鞘':name,cost:move.cost,enemy:t===a?target:t.id,before,after:r.corruption,success:false,
    ...(q.beneficiary&&{beneficiary:q.beneficiary}),...(q.authorization&&{authorized:true})});
  remember(m,name);
  tell(m,log,'「'+name+'」消耗 '+move.cost+' EP，刀魔化 '+before+' → '+r.corruption+'%。');
  if(name==='独守'){proof.solo=true;d.soloUsed=true;d.sealed=true;d.trapped=m.steps+1;}
  if(move.power)return;
  const entry=last(m);
  entry.success=true;
  clear(d);
  if(name==='就地回鞘'||name==='合刃·不逐'){delete d.broken;delete d.residual;remember(m,'余势');}
  if(q.release){
    if(q.stop){proof.stopped=true;tell(m,log,'知其止 · 在仍可斩压的临界点主动回鞘。');}
    if(name==='应讯撤离'||name==='应讯回鞘'||name==='断后收势'&&id===proof.targetId&&!exitBlock(b,a)){leave(b,a,log);return;}
    if(name==='就地回鞘' || name==='断后收势' || layers){
      d.block={id,ratio:layers===2&&name!=='就地回鞘'?.35:.2};
      if(name==='断后收势' && !id.startsWith('box-'))d.shieldFor=id;
    }
    if(name==='留一手'){d.layers=1;d.target=target;d.keepOnly=true;}
  }else if(name==='承雷反斩'){
    d.thunder=target;d.layers=layers-1;d.target=target;
    entry.success=false;
  }else if(name==='黑蓝烟幕'){
    d.smoke={domain:soulDomain(b,t)!.id,id};
    entry.success=false;
  }else if(name==='合刃·不逐'){
    d.layers=1;d.target=target;d.keepOnly=true;
  }else if(name==='守关'){
    d.shieldFor=id;entry.success=false;
  }else if(name==='执念'){
    d.obsession=id;entry.success=false;
  }
}
export function abandonDaomo(m:MiefaFight,log:string[],swap=false) {
  const d=m.daomo!;
  if(swap&&d.layers)loseTarget(m,log);else clear(d);
  tell(m,log,'这一刀未能实接。已付费用保留。');
}
function shave(b:BattleState,m:MiefaFight,t:Combatant,percent:number,log:string[]) {
  if(!percent||!t.curShield||t.raidArmorDamage!=null||t.coreArmor)return 0;
  const damage=Math.min(t.curShield,Math.floor(b.initialState[t.id].maxHp*percent/100));
  t.curShield-=damage;
  if(damage)tell(m,log,'额外削盾 '+damage+'，不溢出至生命。');
  return damage;
}
export function thunderFollowUp(b:BattleState,m:MiefaFight,t:Combatant,log:string[]) {
  const d=m.daomo!;
  if(d.charged===t.id&&!decoy(b,t))shave(b,m,t,8,log);
  delete d.charged;
}
export function connectDaomo(b:BattleState,a:Combatant,t:Combatant,actual:boolean,defense:string,channeling:boolean,log:string[]) {
  const m=a.miefa!,d=m.daomo!,r=m.report,entry=last(m),name=entry.name;
  if(!actual || decoy(b,t) || t.id!==entry.enemy){abandonDaomo(m,log,true);return;}
  const risk=r.corruption;
  const pct=name==='续刀'?2+2*Math.min(3,Math.floor(risk/20)):name==='破壁一刀'?12:0;
  const shaved=shave(b,m,t,Math.max(pct,d.charged===t.id?8:0),log);
  entry.success=true;
  if(name==='借刃'||name==='续刀'){
    d.layers=name==='借刃'?1:2;d.target=t.id;d.repeated=!!defense&&defense===d.defense;d.defense=defense;
    delete d.keepOnly;
    tell(m,log,b.initialState[t.id].name+' 实接，斩势 '+d.layers+' 层。');
    return;
  }
  clear(d);
  if(name==='斩压'){
    if(immune(b,t)||!inPlay(t)){
      entry.success=false;tell(m,log,'免控、阶段保护或目标已倒下，未附加打断。');
    }else if(channeling){
      if(t.charging){
        tell(m,log,'截断「'+t.charging.name+'」。');delete t.charging;
      }else tell(m,log,'蓄力已被破韧截断，不再附加封反击。');
    }else{d.counter=t.id;tell(m,log,'斩压封住一次普通反击。');}
  }else if(name==='破壁一刀'){
    entry.success=shaved>0;
  }else if(name==='错拍回刀'){
    if(!immune(b,t)&&inPlay(t)){
      debuff(b,a,t,'错拍回刀·缴械',{weak:true});delete t.stance;
      tell(m,log,'变拍缴械一轮。');
    }else entry.success=false;
  }else if(name==='斩压·自研版'){
    d.block={id:entry.beneficiary!,ratio:.2};entry.success=false;
  }else if(openMoves.includes(name)) {
    const ids=name==='开路·最后一人'?[d.escort!.targetId,...(d.escort!.secondId?[d.escort!.secondId]:[])]:[entry.beneficiary!];
    d.passage={source:name,ids,remaining:name==='独守'?2:1,expires:m.steps+(name==='独守'?2:1)};
    entry.beneficiary=ids[0];
    tell(m,log,'打开通路。实际挡下拦截后才记护送。');
  }
}
export function daomoCounter(b:BattleState,t:Combatant,log:string[]) {
  const m=b.participants.B1?.miefa,d=m?.daomo;
  if(!m||!d||d.counter!==t.id)return false;
  delete d.counter;
  tell(m,log,'对方的反击被斩压封住。');
  return true;
}
const mapped=(id:string)=>id.startsWith('box-')?'B1':id;
export function passage(b:BattleState,source:Combatant,t:Combatant,log:string[]) {
  const a=b.participants.B1,m=a?.miefa,d=m?.daomo,p=d?.passage;
  if(!p||!d||!m||!inPlay(a)||source.side===a.side||t.side!==a.side||decoy(b,source))return false;
  if(!p.ids.some(id=>mapped(id)===t.id))return false;
  const ids=p.ids.filter(id=>id.startsWith('box-')||inPlay(b.participants[id])&&!decoy(b,b.participants[id]));
  if(!ids.length)return false;
  const proof=m.report.daomo!;
  const protectedIds=proof.protected??=[];
  if(!b.training&&!b.context.arena&&genuine(b,a,source)){
    for(const id of ids)if(!protectedIds.includes(id))protectedIds.push(id);
  }
  if(p.source==='开路·最后一人')d.sealed=true;
  if(--p.remaining<=0)delete d.passage;
  d.warning=proof.signal&&protectedIds.includes(proof.targetId!)?'已挡住拦截。收到「'+proof.signal+'」，可亲自应讯撤离。':'已挡住一次普通拦截。';
  tell(m,log,d.warning);
  return true;
}
export function redirectDaomo(b:BattleState,source:Combatant,targetId:string,log:string[]) {
  const a=b.participants.B1,m=a?.miefa,d=m?.daomo;
  if(!d?.shieldFor||!inPlay(a)||!m||source.side===a.side||mapped(d.shieldFor)!==targetId)return targetId;
  const own=last(m);
  if(own.name==='守关'){d.pause=m.steps+1;own.success=true;}
  delete d.shieldFor;
  tell(m,log,'挺身代挡，正面承受原伤害。');
  return a.id;
}
export function daomoGuard(b:BattleState,source:Combatant,t:Combatant,text:string,log:string[]) {
  const a=b.participants.B1,m=a?.miefa,d=m?.daomo;
  if(!m||!d||!inPlay(a)||source.side===a.side||t.side!==a.side)return 0;
  if(t===a&&d.thunder===source.id&&isThunder(text)){
    delete d.thunder;d.charged=source.id;
    last(m).success=true;
    tell(m,log,'承雷反斩挡下雷击，下一次近战可对原敌额外削盾 8%。');
    return .5;
  }
  if(!d.block||mapped(d.block.id)!==t.id)return 0;
  const {ratio}=d.block;delete d.block;
  if(last(m).name==='斩压·自研版')last(m).success=true;
  tell(m,log,'本次保护减伤 '+ratio*100+'%，与晶体层取高。');
  return ratio;
}
export function daomoPulse(b:BattleState,t:Combatant,domain:DomainState) {
  const a=b.participants.B1,m=a?.miefa,d=m?.daomo;
  if(!m||!d?.smoke||!inPlay(a)||domain.id!==d.smoke.domain||mapped(d.smoke.id)!==t.id||unbreakable(domain))return '';
  delete d.smoke;
  const entry=m.report.daomo!.actions.find(v=>v.name==='黑蓝烟幕');
  if(entry)entry.success=true;
  const text='黑蓝烟幕令「'+domain.name+'」对 '+b.initialState[t.id].name+' 的本次脉冲失效。';
  tell(m,[],text);
  return text;
}
export function delayFear(b:BattleState,source:Combatant,t:Combatant,log:string[],text:string) {
  const m=t.miefa,d=m?.daomo;
  if(!m||!d?.obsession||source.side===t.side||d.fear)return;
  const fear=t.status.find(s=>s.source===source.id && s.startTurn===b.round && (/恐惧|惊惧|恐慌/.test(s.name) ||
    s.combat?.cannotAct&&/恐惧|惊惧|恐慌/.test(text)));
  if(!fear)return;
  t.status=t.status.filter(v=>v!==fear);d.fear=fear;
  delete d.obsession;
  const entry=m.report.daomo!.actions.find(v=>v.name==='执念');
  if(entry)entry.success=true;
  tell(m,log,'执念推迟一次恐惧，下次本人行动后仍会发作。');
}
export function finishDaomoAction(b:BattleState,a:Combatant,log:string[]) {
  const hero=b.participants.B1,m=hero?.miefa,d=m?.daomo;
  if(!m||!d)return;
  if(d.thunder===a.id){delete d.thunder;clear(d);tell(m,log,'对方改招，承雷落空，节奏中断。');}
  if(a===hero){
    if(d.casting && last(m).name===m.issued && !last(m).success && d.layers && !d.thunder && !d.keepOnly)
      abandonDaomo(m,log);
    delete d.casting;delete d.charged;
    if(d.passage && d.passage.expires<=m.steps)delete d.passage;
    if(d.fear){
      const fear=d.fear;delete d.fear;
      hero.status.push({...fear,startTurn:b.round,combat:{...fear.combat,actionTimed:true,grantedToSelf:b.round}});
      tell(m,log,'执念消退，推迟的恐惧重新生效。');
    }
    if(d.obsession && !daomoEscorts(b,hero).some(v=>v.id===d.obsession))delete d.obsession;
  }
  const t=b.participants[d.target];
  if(d.layers && !d.keepOnly && (!inPlay(t)||decoy(b,t)))loseTarget(m,log);
  if(d.layers&&!readyBlade(m,hero)){clear(d);tell(m,log,'魔灵或武器已不可用，斩势中断。');}
  if(d.obsession&&m.plan.escort&&d.obsession!==m.plan.escort){
    clear(d);d.obsession=m.plan.escort;tell(m,log,'执念改守他人，斩势中断。');
  }
  if(!inPlay(hero)||!Object.values(b.participants).some(v=>inPlay(v)&&v.side!==hero.side))clear(d);
  if(d.layers===2 && !d.warning && m.report.corruption>=40 && inPlay(t) && t.charging && !immune(b,t))
    d.warning='半魔化辨出节奏，可截断「'+t.charging.name+'」。';
  if(m.report.daomo?.protected?.includes(d.escort?.targetId??'')&&d.escort?.signal&&!b.retreat)
    d.warning='撤离信号「'+d.escort.signal+'」已到，请选择应讯撤离。';
}
