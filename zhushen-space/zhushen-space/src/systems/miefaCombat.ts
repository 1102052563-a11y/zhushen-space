/** 灭法战斗规则。只改本次结算的克隆，禁止在这里使用商店、世界时钟或 Math.random。 */
import type { BattleState, Combatant, CombatStatBlock, Side } from '../store/combatStore';
import type { CombatStatusMod } from '../store/playerStore';
import type { Skill } from '../store/characterStore';
import type { MiefaBattleReport, MiefaCombatInput, MiefaState } from './miefa';
import { TIERS, realmFromLevel } from './derivedStats';

export type MiefaPlan = {
  escort?:string;
  mode: '关' | '常态' | '低耗' | '峰值' | '剧烈沸腾';
  blade: boolean; interrupt: boolean; crystal: boolean; share: boolean;
  heart: '收势' | '魔影' | '绝灭影'; consent: boolean; soul: string;
  part: string; time: '格挡' | '撤步' | '补刀'; spread: boolean;
};
type Training = Pick<MiefaState,'qStage'|'qing'|'route'|'core'|'form'|'ultimate'|'choice'|'traits'|'vessel'>;
export type MiefaFight = {
  daomo?:import('./daomoCombat').DaomoFight;
  s: Training; nodes:string[]; skills:string[]; souls:string[]; sealed:string[]; bonus:Record<string,number>;
  plan:MiefaPlan; report:MiefaBattleReport; maxEp:number; ready:boolean;
  steps:number; streak:number; peak:number; blades:number; armor:number; rage:number; resistance:number;
  burnFee:number; boils:number; active:boolean; channel?:boolean; heartFinisher?:boolean; inShadow?:boolean;
  barrier:number; shieldPaid:number; crystalOut?:boolean; copies:number; link?:string;
  landed?:boolean; lastRefund?:number; lastKill?:number; lastPierce?:number; lastBite?:number;
  touched:Record<string,number>; scars:Record<string,number>; bloom:Record<string,number>;
  chain:string[]; lastBlade?:number; open?:boolean; reseal?:boolean;
  returnAt?:number; dashAt?:number; dashHeavy?:boolean; darkAt?:number;
  learnedDefense?:string; repeated?:string; repeatCount?:number; adapted?:string; adaptedPower?:number;
  shape?:string; issued?:string; fullSpeed?:boolean; forcedReturn?:boolean;
  disguiseAtStart?:string[]; extraDash?:boolean; lastExecution?:number;
};
export type MiefaStrike = {
  target:Combatant; body:boolean; open:boolean; channeling:boolean; guarded:boolean;
};
export type MiefaHit = (source:Combatant, target:Combatant, amount:number, label:string) => number;
export const price = (max:number, pct:number) => Math.max(1,Math.floor(max*pct/100));
export const has = (m:MiefaFight, key:string) => m.nodes.includes(key) || m.skills.includes(key);
export const used = (m:MiefaFight, key:string) => m.report.used.includes(key);
export function remember(m:MiefaFight, key:string, mark=false) {
  const list = mark ? m.report.marks : m.report.used;
  if (!list.includes(key)) list.push(key);
}
export function tell(m:MiefaFight, log:string[], line:string) {
  log.push(line);
  m.report.events.push(line);
  if (m.report.events.length>30) m.report.events.shift();
}
export const blockedSkill = (m:Pick<MiefaFight,'sealed'|'skills'>|undefined, skill:Pick<Skill,'id'|'name'>) =>
  !!m && (m.skills.includes(skill.name) || m.sealed.includes(skill.id) || m.sealed.includes(skill.name));
export const route = (m:MiefaFight, name:Training['route'], node='R2') => m.s.route===name && has(m,node);
export const internal = (m:MiefaFight) => m.s.vessel==='half' || m.s.vessel==='full';
export const noSpirit = (m:MiefaFight) => !m.ready || m.report.sleepDays>0 || m.report.digestDays>0;
export const maxStage = (m:MiefaFight) => m.s.qStage>=14;
export const ex = (m:MiefaFight) => maxStage(m) && !!m.s.traits['剧烈燃烧'];
export const tier = (b:CombatStatBlock) => TIERS.indexOf((b.tier || realmFromLevel(b.level)) as typeof TIERS[number])+1;
export const form = (m:MiefaFight) => m.s.core==='无尽' && m.s.form!=='剧烈沸腾' ? '' : m.s.form;
export function enemies(b:BattleState, actor:Combatant) {
  return b.order.map(i=>b.participants[i]).filter(t=>t && t.curHp>0 && !t.left && t.side!==actor.side);
}
export function genuine(b:BattleState, actor:Combatant, t:Combatant) {
  const target=b.initialState[t.id];
  return t.side!==actor.side && !target.artificial && !/幻象|分身|化身|召唤[物兽]|傀儡|投影|·爪牙/.test(target.name + (b.transientEntities[t.id]?.kind??''))
    && tier(target)>=tier(b.initialState[actor.id]);
}
export function crowd(m:MiefaFight, n:number, threshold:number) {
  if(m.s.ultimate!=='对群')return false;
  return m.s.traits['对群EX'] ? n>=threshold : threshold<=6 && n>=threshold && (threshold===6 || n<threshold+2);
}
export function makeMiefaFight(input:MiefaCombatInput, battleId:string, maxEp:number):MiefaFight {
  const {qStage,qing,route,core,form,ultimate,choice,traits,vessel,heart,corruption}=input.state;
  const souls=route==='duanhun' && input.nodes.includes('R2') ? input.souls??['青钢','疾速','斩魂'] : [];
  const active=souls.includes(choice.soul)?choice.soul:souls[0]??'';
  const spirit={none:'无',blade:'刃内',sealed:'封禁',half:'半吞',full:'内吞'}[vessel];
  const ready=input.day>=input.state.digestUntil && input.day>=input.state.sleepUntil;
  const {daomo,weapon}=input.state;
  const path=input.charId==='B1' && route==='daomo' && input.state.done.includes('try.daomo');
  return structuredClone({
    ...(path && {daomo:{layers:0,target:'',awake:!!daomo?.awake,escort:daomo?.escort,
      weapon,soloUsed:input.daomoSoloUsed,echo:input.daomoEcho}}),
    s:{qStage,qing,route,core,form,ultimate,choice,traits,vessel},nodes:input.nodes,skills:input.skills,
    souls,sealed:input.sealed??[],bonus:input.bonuses??{},maxEp,ready:ready && (vessel!=='blade' && vessel!=='sealed' || input.bladeReady || !input.nodes.includes('D3')),
    plan:{mode:'关',blade:false,interrupt:false,crystal:false,share:false,heart:'收势',consent:false,soul:active,part:'躯干',time:'格挡',spread:false},
    report:{battleId,charId:input.charId,day:input.day,victory:false,kills:0,burned:0,damage:0,executions:0,
      shieldUses:0,maintained:0,heart,corruption,sleepDays:0,digestDays:0,soul:active,
      ...(path && {daomo:{start:corruption,actions:[],world:input.daomoWorld,trialId:input.state.trial?.token,
        targetId:daomo?.escort?.targetId,signal:daomo?.escort?.signal}}),
      spirit:ready?spirit:input.day<input.state.digestUntil?'消化':'休眠',mode:'关',events:[],failures:[],used:[],marks:[]},
    steps:0,streak:0,peak:0,blades:0,armor:0,rage:0,resistance:0,burnFee:0,boils:0,active:false,
    barrier:0,shieldPaid:0,copies:0,touched:{},scars:{},bloom:{},chain:[],
  } satisfies MiefaFight);
}
export function miefaReports(b:BattleState, victor:Side|null) {
  if (b.training) return [];
  return Object.values(b.participants).flatMap(actor=>{
    const m=actor.miefa;
    if(!m || actor.id.startsWith('MP_') || m.report.charId!==actor.id || b.initialState[actor.id]?.isTransient) return [];
    const report=structuredClone(m.report);
    if(report.daomo) {
      if(b.context.arena || actor.id!=='B1')delete report.daomo;
      else {
        const proof=report.daomo, id=proof.targetId;
        proof.alive=actor.curHp>0;
        proof.safe=!!id && (id.startsWith('box-') ? !!proof.protected?.includes(id) :
          b.participants[id]?.curHp>0 && b.participants[id]?.side===actor.side);
      }
    }
    report.victory=actor.side===victor;
    if (m.chain.length) {report.sleepDays=5;report.spirit='休眠';}
    if (report.spirit==='外放') report.spirit='刃内';
    if (report.spirit==='开牢') report.spirit='封禁';
    return [report];
  });
}
export function debuff(b:BattleState, source:Combatant, t:Combatant, name:string, mod:CombatStatusMod, turns=1) {
  const id='mf/'+source.id+'/'+name;
  t.status=t.status.filter(v=>v.id!==id);
  t.status.push({id,name,tone:'debuff',source:source.id,startTurn:b.round,durationTurns:turns,addedAt:b.round,combat:{...mod,actionTimed:true}});
}
export const rooted = (a:Combatant) => a.status.some(s=>/空间封锁|定身|禁锢|封锁区|缚足/.test(s.name));
export const numb = (a:Combatant) => a.status.some(s=>/麻痹|缴械/.test(s.name));
export function soulPower(m:MiefaFight) {
  return 1+.2*(Math.min(5,m.s.traits['滋养魂核']||0)+(m.s.traits['魂核强化·'+m.report.soul]?1:0))+(m.bonus['断魂影']??0)/100;
}
export function upkeep(m:MiefaFight) {
  if(m.plan.mode==='关')return 0;
  if(maxStage(m))return 3;
  if(m.s.qStage<1)return 2;
  const base=Math.max(2,price(m.maxEp,2));
  const rate=form(m)==='极限者'?5:m.plan.mode==='剧烈沸腾' && form(m)==='剧烈沸腾'?6:m.plan.mode==='峰值'?3:m.plan.mode==='低耗'?.5:1;
  return Math.max(1,Math.floor(base*rate));
}
export function shadowForecast(m:MiefaFight) {
  const gain=m.s.traits['意志试炼']?8:12;
  const corruption=Math.min(100,m.report.corruption+gain);
  const reserve=maxStage(m)?30:1;
  const left=m.report.heart-(maxStage(m)?upkeep(m):0);
  return {gain,corruption,reserve,left,canEnd:left>=reserve,canKeep:left>=10+reserve};
}
function closeBlade(m:MiefaFight,log:string[]) {
  m.report.sleepDays=5;m.report.spirit='休眠';m.chain=[];m.plan.blade=false;
  tell(m,log,'魔刃收束，魔灵休眠五个世界内自然日。');
}
export function startMiefa(b:BattleState,a:Combatant,log:string[]) {
  const m=a.miefa!;
  const {plan:p,report:r,s}=m;
  m.steps++; m.landed=false; m.issued='';m.heartFinisher=false;m.fullSpeed=false;
  m.disguiseAtStart=enemies(b,a).filter(t=>t.status.some(v=>/替身|假身/.test(v.name))).map(v=>v.id);
  if(m.report.spirit==='刃内' && m.ready && has(m,'D2'))remember(m,'封刃试炼',true);
  if(m.returnAt && m.steps>m.returnAt)delete m.returnAt;
  if(m.darkAt && m.steps>=m.darkAt) {
    if (!a.status.some(v=>v.combat?.cannotAct)) r.soul='黑暗';
    else p.soul=r.soul;
    delete m.darkAt;
  }
  if (p.soul!==r.soul && m.souls.includes(p.soul)) {
    if(p.soul==='黑暗') {
      if(!a.status.some(v=>v.tone==='debuff')) {m.darkAt=m.steps+1;tell(m,log,'黑暗魂核切换中，本轮不能进攻。');}
      else {p.soul=r.soul;tell(m,log,'受干扰，无法切换黑暗魂核。');}
    } else r.soul=p.soul;
  }
  if(p.mode==='剧烈沸腾' && (form(m)!=='剧烈沸腾'||m.boils>=2))p.mode='常态';
  if((s.qStage<1 || form(m)==='极限者' || s.qStage>=13 && p.mode!=='剧烈沸腾') && p.mode!=='关')p.mode='常态';
  const f=shadowForecast(m), fee=upkeep(m);
  const ending=p.heart==='绝灭影' && s.traits['第二心核'];
  m.active=fee>0 && (maxStage(m) ? r.heart>=fee+(ending?f.reserve:0) : a.curEp>=fee && a.curEp>=m.maxEp*.01);
  m.burnFee=m.active?fee:0;
  if(!m.active && fee) {p.mode='关';tell(m,log,'无法维持青钢影，已关闭。');}
  if(m.active) {
    if(maxStage(m))r.heart-=fee;else a.curEp-=fee;
    r.maintained++;m.streak++;
    remember(m,'青钢影');remember(m,'青钢影实战',true);
    tell(m,log,'青钢影·'+p.mode+' 维持消耗 '+fee+(maxStage(m)?' 心核。':' EP。'));
  } else {m.streak=0;m.peak=0;}
  r.mode=p.mode;
  m.boils=p.mode==='剧烈沸腾'?m.boils+1:0;
  if(s.traits['第二心核']) {
    if(p.heart==='魔影' && f.canKeep && (f.corruption<=70 || r.corruption>70 || p.consent)){
      r.heart-=10;r.corruption=f.corruption;m.inShadow=true;remember(m,'魔影',true);
      tell(m,log,'魔影消耗 10 心核，刀魔化 '+r.corruption+'%。');
    }else {
      if(ending && r.heart>=f.reserve) {
        r.heart-=maxStage(m)?30:r.heart;m.heartFinisher=true;remember(m,'绝灭影',true);
        tell(m,log,'绝灭影收势，本次命中追算已损能量。');
      } else if(p.heart!=='收势')tell(m,log,'心核余量或刀魔化超过安全线，已自动收势。');
      p.heart='收势';m.inShadow=false;m.armor=0;
    }
  }
  p.consent=false;
  if (m.channel) {
    m.channel=false;
    if(a.exposed || a.status.some(t=>t.combat?.cannotAct||t.combat?.silenced))tell(m,log,'震爆被打断。');
    else {for(const t of enemies(b,a))debuff(b,a,t,'震爆',{silenced:true});tell(m,log,'震爆释放，敌方下一次行动不能使用主动技能。');}
  }
}
export function noteMiefaKill(m:MiefaFight,b:BattleState,t:Combatant) {
  const tb=b.initialState[t.id];
  m.report.kills++;remember(m,'有效击杀',true);
  if(!has(m,'F2') || b.training || b.context.arena || !tb.name || t.id.startsWith('MP_'))return;
  const tag=tb.name+' '+(b.transientEntities[t.id]?.kind||'');
  const value=/世界核心/.test(tag)?100:tb.bossPhases?.length || /首领|领主|BOSS/i.test(tag) || (b.raid && t.id==='BOSS')?50:/精英/.test(tag)?20:0;
  if(!value || /^(精英|小怪|杂兵|无名|临时敌人)$/.test(tb.name))return;
  const loot=m.report.loot??=[];
  if(!loot.some(v=>v.name===tb.name))loot.push({name:tb.name,value,ability:tb.miefaLootSkill});
}
export function endMiefa(b:BattleState,a:Combatant,defeated:string[],log:string[]) {
  const m=a.miefa!;
  if(m.chain.length && m.lastBlade!==m.steps){
    if(m.issued==='破空止步' && m.chain.length>1)m.chain.pop();
    else closeBlade(m,log);
  }
  if(m.open && (m.plan.blade || m.report.sleepDays) && m.issued!=='开牢') {
    m.open=false;m.reseal=true;m.plan.blade=false;remember(m,'一息开牢');
    if(!m.report.sleepDays)m.report.spirit='待重封';
    tell(m,log,'魔灵已放，下一行动须重封。');
  }
  if(!m.landed || m.plan.mode!=='峰值')m.peak=0;
  if(m.issued!=='傲歌' && !m.shape){m.barrier=0;m.shieldPaid=0;}
  m.shape='';
  for(const id of defeated) {
    const t=b.participants[id];
    if(!t || !genuine(b,a,t) || t.curHp>0)continue;
    noteMiefaKill(m,b,t);
    const n=enemies(b,a).filter(v=>genuine(b,a,v)).length+1;
    if(m.report.soul==='刃灵' && n>1)m.rage=Math.min(3,m.rage+1);
    if(m.inShadow && m.lastKill!==b.round) {
      m.lastKill=b.round;m.report.heart=Math.min(100,m.report.heart+25);m.armor=Math.min(5,m.armor+1);
      tell(m,log,'魔影击杀回复 25 心核，魔灵战甲 '+m.armor+' 层。');
    }
    if(crowd(m,n,6))a.curEp=Math.min(b.initialState[a.id].maxEp,a.curEp+price(m.maxEp,5));
    if(crowd(m,n,8) && m.lastExecution===m.steps){
      if(has(m,'D3'))m.returnAt=m.steps+1;
      else {m.barrier+=price(b.initialState[a.id].maxHp,8);m.shape='群战战甲';}
      remember(m,'对群四段',true);
    }
  }
  a.curEp=Math.max(0,Math.min(b.initialState[a.id].maxEp,a.curEp));
}

/** 一次主行动仅用一套规则。返回真实扣能及附伤预算；由引擎统一处理锁血、复活等。 */
export function miefaBurn(m:MiefaFight, target:CombatStatBlock, current:number, count=1, burst=false) {
  const q=m.s.qStage, max=target.energyKind==='none'?0:target.maxEp;
  if(!m.active || !Number.isFinite(max) || !Number.isFinite(current) || target.energyKind==='unknown')
    return {burn:0,damage:0,empty:false,base:0,unknown:!!m.active};
  const peak=m.plan.mode==='峰值', low=m.plan.mode==='低耗', high=form(m)==='极限者';
  const empowered=ex(m), empty=empowered && (max===0 || current<=0);
  let base=q<1?10:Math.max(10,price(m.maxEp,8));
  if(q>=13)base=max>0?price(max,empowered?50:24):price(m.maxEp,8);
  else if(q>0)base*=high||peak?2:low?.5:1;
  const traits=m.s.traits;
  base*=1+((traits['青钢影·强化Ⅰ']||0)+(m.bonus['青钢影']||0))/100;
  if (m.report.soul==='青钢')base*=1+.2*soulPower(m);
  if(q>0 && q<13)base=Math.min(base,price(max,peak||high?25:15));
  if(target.energyKind==='foreign' && q<3)base*=.8;
  base=Math.floor(base*(m.plan.share && m.s.core==='掌控者'?.5:1)/Math.max(1,count));
  const burn=max<=0?0:Math.max(0,Math.min(current,base));
  let damage=empty?base*6.5:!burn?0:burn*(empowered?3.25:q>=13?1.25:q>=3?1.5:1);
  if(burn && q===2)damage+=(max-current+burn)*.08;
  const boiling=m.plan.mode==='剧烈沸腾' && form(m)==='剧烈沸腾';
  damage*=(boiling?3:form(m)==='致命绽放'?.5:1)*(1+(traits['青钢影·强化Ⅱ']||0)/100);
  const boss=target.bossPhases?.length || /首领|精英|boss/i.test(target.name);
  const cap=price(target.maxHp,(boss||burst?4:8)*(empty||boiling?2:1));
  return {burn,damage:Math.min(cap,Math.floor(damage)),empty,base,unknown:false};
}
export function bladeLine(m:MiefaFight,b:CombatStatBlock) {
  const base=m.s.traits['魔刃提升']?30:25;
  if(!route(m,'pokong','R5'))return base;
  const cap=has(m,'满线追斩')?100:has(m,'连斩精通')?75:tier(b)>=9?55:45;
  return Math.min(cap,base+10*m.chain.length);
}
export function executionBlock(b:BattleState,t:Combatant) {
  const tb=b.initialState[t.id];
  if (t.raidArmorDamage!==undefined || t.coreArmor)return '护甲阶段';
  if (tb.noExecution)return tb.noExecution;
  if (t.status.some(v=>v.combat?.hpLock) || t.ruleMarks?.some(v=>v.kind==='lock'))return '锁血';
  if (t.status.some(v=>/不可斩|替身|无敌|假身|阶段保护/.test(v.name)))return '替身或阶段保护';
  if ((tb.bossPhases??[]).some(p=>!(t.phasesFired??[]).includes(p.hpPct)))return '首领阶段尚未击破';
  if (b.specialEvents?.some(e=>e.targetId===t.id && ['deathWard','survived','revive'].includes(e.kind)))return '本击免死或复活';
  return '';
}
export function lifeRate(b:BattleState,t:Combatant) {
  const tb=b.initialState[t.id], cores=tb.lifeCores;
  return cores && cores.max>0 ? cores.current/cores.max : t.curHp/Math.max(1,tb.maxHp);
}
export function executeMiefa(b:BattleState,a:Combatant,t:Combatant,log:string[],hit:MiefaHit,name:string,line:number) {
  const m=a.miefa!;
  const reason=executionBlock(b,t);
  if(name==='魔刃' && has(m,'一刀考核') && !used(m,'一刀考核') && !m.disguiseAtStart?.includes(t.id) &&
    t.status.some(v=>/替身|假身/.test(v.name))) {
    remember(m,'一刀考核');tell(m,log,'替身在出刀后出现，一刀考核收手，保留魔灵。');return false;
  }
  if(reason || lifeRate(b,t)*100>line+1e-8) {
    tell(m,log,name+'未斩杀 '+b.initialState[t.id].name+'，'+(reason||'未到 '+line+'% 斩杀线')+'。');
    return false;
  }
  hit(a,t,t.curHp,name);
  if(t.curHp>0) {tell(m,log,name+'被不死、免死或复活抵消。');return false;}
  m.report.executions++;remember(m,name,true);
  if(genuine(b,a,t)){remember(m,'有效斩杀',true);m.lastExecution=m.steps;}
  if(name==='魔刃') {
    const crowdChain=crowd(m,enemies(b,a).filter(v=>genuine(b,a,v)).length+1,8);
    if((route(m,'pokong','R3') || crowdChain) && genuine(b,a,t) && !m.chain.includes(t.id)
      && (!m.chain.length || has(m,'R5')) && enemies(b,a).some(v=>genuine(b,a,v) && !m.chain.includes(v.id))) {
      m.chain.push(t.id);m.lastBlade=m.steps;
      if(route(m,'pokong','R3'))m.returnAt=m.steps+1;
      tell(m,log,'追移窗口开启，下一刀斩杀线 '+bladeLine(m,b.initialState[a.id])+'%，须更换对手。');
    } else closeBlade(m,log);
  }
  return true;
}
