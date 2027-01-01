import type { BattleState, Combatant, CombatStatBlock } from '../store/combatStore';
import type { Skill } from '../store/characterStore';
import { describeRule, isActiveRule, parseSpecial, type Rule } from './combatRuleParser';
import { effectMode, type CombatEffect } from './combatTags';
import { reduceHealing, statusTargetIds } from './combatStatus';
import { duelCost } from './combatTactics';
import { smithCanWard, smithWard } from './smithCombat';

export type SpecialSource = {key:string; name:string; rule:Rule};
type Timed = Extract<Rule,{kind:'lock'|'undying'|'antiRevive'|'ignoreWard'|'healBlock'}>;
export type SpecialMark = {kind:Timed['kind']; name:string; source:string; left:number};
export type SpecialEvent = {
  kind:Exclude<Rule['kind'],'status'>|'locked'|'survived'|'healBlocked'|'blocked';
  actorId:string; targetId:string; name:string; hp?:number; ep?:number; turns?:number;
};
type Holder = {duelRules?: unknown; name?:string; id?:string; effect?:string; affix?:string; skillType?:string};
type Plan = {
  name:string; kind:string; hint:string; hpCost:number; epCost:number; epGain:number; blocked?:string;
  pending?:boolean; targetId:string; cooldown:number; rule?:Rule;
};
const pct = (base:number, rate:number) => Math.max(1, Math.round(base*rate));
const enemyRule = (kind:string) => ['antiRevive','ignoreWard','healBlock'].includes(kind);
const record = (state:BattleState,e:SpecialEvent) => { (state.specialEvents ??= []).push(e); };
const mark = (c:Combatant, kind:SpecialMark['kind']) => c.ruleMarks?.find(m=>m.kind===kind && m.left>0);

export function readSpecial(input:Holder,mode:'active'|'passive'|'auto'='auto'){
  if(input.duelRules!==undefined) return parseSpecial({rules:input.duelRules},mode);
  // 玩家手动适配优先。MVU 已有明确的战斗标签时，不再把叙述中的条件重复编译为演练规则。
  const numeric = (input as Skill).numeric;
  if (numeric?.mvu && numeric.combat && typeof numeric.combat === 'object' && 'effects' in numeric.combat) return { rules: [] };
  return parseSpecial(input,mode);
}
export function isPassiveAbility(item:Skill) {
  if(item.numeric?.mvu && item.numeric.activeProfile === 'passive') return true;
  if(/被动|passive/i.test(item.skillType||''))return true;
  const result=readSpecial(item);
  return !result.pending && !!result.rules.length && !result.rules.some(isActiveRule);
}

// 一场只收集一次。只收取装备的常驻词条，未装备物品和 activeEffect 不会附赠天赋。
export function specialKit(abilities:Holder[], equipment:Holder[]=[]): Pick<CombatStatBlock,'specials'|'pendingRules'> {
  const specials:SpecialSource[] = [], pendingRules:string[]=[];
  function scan(item:Holder, slot:string, i:number) {
    const name = item.name || '未命名能力';
    const parsed = readSpecial(item,slot==='gear' || (!item.id && !item.skillType) ? 'passive' : 'auto');
    if (parsed.pending) {
      if(!/主动/.test(item.skillType||''))pendingRules.push(name+' · 待适配 · '+parsed.pending);
      return;
    }
    parsed.rules.forEach((rule,n)=>{
      if (!isActiveRule(rule)) specials.push({key:[slot,i,n,rule.kind].join('/'),name,rule});
    });
  }
  abilities.forEach((it,i)=>scan(it,'ability',i));
  equipment.forEach((it,i)=>scan(it,'gear',i));
  return {...(specials.length?{specials}:{}),...(pendingRules.length?{pendingRules}:{})};
}

export function specialBadges(state:BattleState,id:string):string[] {
  const b=state.initialState[id], c=state.participants[id];
  if(!state.rules || !b || !c) return [];
  const a=(b.specials??[]).map(({name,key,rule})=>{
    if(rule.kind==='deathWard'||rule.kind==='revive') {
      const left=Math.max(0,rule.uses-(c.ruleUses?.[key]??0));
      return name+' · '+(rule.kind==='revive'?'复活':'免死')+' '+left+'/'+rule.uses;
    }
    return name+' · '+describeRule(rule);
  });
  for (const m of c.ruleMarks??[]) {
    const time=enemyRule(m.kind)?'剩 '+m.left+' 次行动 · 来自'+(state.initialState[m.source]?.name??m.source):m.left+'回';
    a.push(m.name+' · '+labels[m.kind]+' '+time);
  }
  return [...a,...(b.pendingRules??[])];
}

const labels = {lock:'锁血',undying:'不死',antiRevive:'禁复活',ignoreWard:'破免死',healBlock:'禁疗'};
export function specialTarget(skill:Skill) {
  const {rules,pending}=readSpecial(skill,'active');
  if (!rules.length && !pending) return undefined;
  const r=rules[0];
  if(r?.kind==='status')return effectMode(r.effect);
  if(r && 'target' in r && r.target==='allEnemy')return 'allEnemy' as const;
  return enemyRule(rules[0]?.kind) ? 'enemy' as const : 'self' as const;
}
export function specialCosts(skill:Skill,block:CombatStatBlock) {
  const parsed=readSpecial(skill,'active');
  const rule=parsed.rules[0];
  if (!rule && !parsed.pending) return undefined;
  if (parsed.pending || !rule || !isActiveRule(rule)) return {ep:0,cd:0};
  const declared=Number.parseInt(String(skill.cooldown??'').match(/\d+/)?.[0]??'0',10);
  const override = 'cooldown' in rule ? rule.cooldown : undefined;
  const cd=Math.max(0,Math.min(99,Math.max(declared,override??0)));
  if(rule.kind==='exchange') return {ep:0,cd:cd || (override===0?0:2)};
  const cost=skill.numeric?.combat?.cost ?? String(skill.cost??'').match(/\d+/)?.[0];
  const ep=duelCost(skill,block,Number.isFinite(Number(cost))?Number(cost):0);
  if(rule.kind==='status'){
    const floor=rule.effect.tag==='stun'?2:override===0?0:1;
    return {ep,cd:Math.max(floor,cd-(block.passive?.cdr??0))};
  }
  // 锁血、不死必须存在可受击的空档，防止冷却缩减后循环无敌。
  const floor=rule.kind==='lock'||rule.kind==='undying' ? rule.turns : 1;
  return {ep,cd:Math.max(floor,cd-(block.passive?.cdr??0))};
}

export function specialAction(state:BattleState,actorId:string,skill?:Skill,targetId?:string):Plan|undefined {
  const c=state.participants[actorId], b=state.initialState[actorId];
  if (!state.rules || !skill || !c || !b) return;
  const costs=specialCosts(skill,b);
  if (!costs) return;
  const {rules,pending}=readSpecial(skill,'active');
  const r=rules[0];
  const p:Plan={name:skill.name,kind:r?.kind??'blocked',hpCost:0,epGain:0,epCost:costs.ep,
    cooldown:costs.cd,rule:r,targetId:actorId,hint:''};
  if(pending || !r || !isActiveRule(r) || skill.numeric?.resCost || skill.numeric?.resGate) {
    p.pending=true;
    p.blocked=p.hint='待适配 · '+(pending || (r && !isActiveRule(r) ? '该能力需作为被动装配' : '需明确特殊规则与额外资源的支付顺序'));
    return p;
  }
  p.hint=describeRule(r);
  if (r.kind==='exchange') {
    p.hpCost=r.hpFlat ?? pct(b.maxHp,r.hpRate!);
    p.epGain=Math.max(0,Math.min(b.maxEp-c.curEp,r.epFlat??pct(b.maxEp,r.epRate!)));
    if(c.curHp<=p.hpCost)p.blocked='生命不足，支付后须至少保留 1 HP';
    else if(!p.epGain)p.blocked='法力已满';
  } else if(r.kind==='status'){
    const mode=effectMode(r.effect);
    const ids=statusTargetIds(state,actorId,r.effect,mode,targetId);
    p.targetId=ids[0]??'';
    if(!p.targetId || (targetId && (mode==='enemy'||mode==='ally') && !ids.includes(targetId)))p.blocked='请选择存活的有效目标';
  } else if (enemyRule(r.kind)) {
    p.targetId=(!('target' in r && r.target==='allEnemy') && targetId) || state.order.find(id=>{
      const other=state.participants[id];
      return other && other.side!==c.side && !other.left && other.curHp>0;
    }) || '';
    const t=state.participants[p.targetId];
    if(!t || t.side===c.side || t.left || t.curHp<=0)p.blocked='请选择存活的对手';
  }
  if(c.left || c.curHp<=0)p.blocked='角色已离场';
  else if(c.status.some(s=>s.combat?.cannotAct))p.blocked='无法行动';
  else if(c.status.some(s=>s.combat?.silenced))p.blocked='沉默中';
  else if(c.cooldowns[skill.id]>0)p.blocked='冷却中 · '+c.cooldowns[skill.id]+' 回合';
  else if(c.curEp<p.epCost)p.blocked='法力不足';
  return p;
}

function applyMark(c:Combatant, m:SpecialMark) {
  const old=mark(c,m.kind);
  if (old && old.left>m.left) return;
  c.ruleMarks=[...(c.ruleMarks??[]).filter(v=>v.kind!==m.kind),m];
}
export function advanceMarks(state:BattleState,ownerId:string) {
  for(const c of Object.values(state.participants)){
    if(!c.ruleMarks?.length)continue;
    c.ruleMarks=c.ruleMarks.filter(m=>{
      if(enemyRule(m.kind))return m.left>0;
      const owner=state.participants[m.source];
      if(!owner || owner.left || owner.curHp<=0)return false;
      if(m.source===ownerId)m.left--;
      return m.left>0;
    });
  }
}
export function finishDebuffs(c:Combatant){
  if(c.ruleMarks?.length)c.ruleMarks=c.ruleMarks.filter(m=>!enemyRule(m.kind)||--m.left>0);
}
export function clearMarks(c:Combatant, debuffs:boolean){
  const count=c.ruleMarks?.length??0;
  if(!count)return 0;
  c.ruleMarks=c.ruleMarks!.filter(m=>enemyRule(m.kind)!==debuffs);
  return count-c.ruleMarks.length;
}

export function executeSpecial(state:BattleState,id:string,skill:Skill,targetId:string|undefined,lines:string[],
  apply:(effect:CombatEffect,tid:string)=>void) {
  const plan=specialAction(state,id,skill,targetId);
  if(!plan)return false;
  const c=state.participants[id],name=plan.name,r=plan.rule;
  const who=state.initialState[id].name;
  if(plan.blocked || !r) {
    lines.push(who+' 未发动「'+name+'」'+(plan.blocked??'规则不明')+'。');
    record(state,{kind:'blocked',actorId:id,targetId:id,name});
    return true;
  }
  if(r.kind==='exchange'){
    c.curHp-=plan.hpCost;
    c.curEp+=plan.epGain;
    record(state,{kind:r.kind,actorId:id,targetId:id,name,hp:plan.hpCost,ep:plan.epGain});
  }else if(r.kind==='status'){
    c.curEp-=plan.epCost;
    if(plan.epCost)lines.push(who+'「'+name+'」消耗 '+plan.epCost+' EP。');
    for(const tid of statusTargetIds(state,id,r.effect,undefined,plan.targetId))apply(r.effect,tid);
  }else if('turns' in r && r.kind!=='deathWard'){
    c.curEp-=plan.epCost;
    const group='target' in r && r.target==='allEnemy';
    const targets=group ? state.order.filter(tid=>{
      const target=state.participants[tid];
      return target && !target.left && target.curHp>0 && target.side!==c.side;
    }) : [plan.targetId];
    for(const [i,tid] of targets.entries()){
      applyMark(state.participants[tid],{kind:r.kind,name,source:id,left:r.turns});
      record(state,{kind:r.kind,actorId:id,targetId:tid,name,turns:r.turns,ep:i===0?plan.epCost:undefined});
    }
  }
  if(plan.cooldown>0)c.cooldowns[skill.id]=plan.cooldown+1;
  c.lastSkillIds=[skill.id,...(c.lastSkillIds??[])].slice(0,2);
  return true;
}


/** 进入此处的 dmg 已扣掉护盾。技能源支付从不走受击通道。 */
export function specialDamage(state:BattleState,c:Combatant,dmg:number,sourceId?:string,execution=false,direct=false,reduceHit?:(hp:number)=>number) {
  if(!Number.isFinite(dmg) || dmg<=0 || c.curHp<=0 || c.left)return {lost:0,note:''};
  const id=c.id, b=state.initialState[id];
  const passives=b?.specials??[];
  const attacker=sourceId && sourceId!==id ? state.initialState[sourceId]?.specials : undefined;
  const ev=(kind:SpecialEvent['kind'],name:string,data:Partial<SpecialEvent>={})=>
    record(state,{kind,actorId:id,targetId:id,name,...data});
  const lock=mark(c,'lock');
  if(lock || c.status.some(s=>s.combat?.hpLock)) {
    ev('locked',lock?.name??'锁血');
    return {lost:0,note:'（锁血）'};
  }
  function best(kind:'manaShield'|'convert'){
    let rate=0, name='';
    for (const s of passives) if(s.rule.kind===kind && s.rule.rate>rate) {rate=s.rule.rate; name=s.name;}
    return {rate,name};
  }
  const shield=best('manaShield');
  if(!execution && shield.rate && c.curEp>0) {
    const used=Math.min(c.curEp,dmg,Math.floor(dmg*shield.rate));
    if(used>0) {
      c.curEp-=used;
      dmg-=used;
      ev('manaShield',shield.name,{ep:used});
    }
  }
  if(reduceHit)dmg=reduceHit(dmg);
  const before=c.curHp;
  let hp=Math.max(0,before-dmg);
  let note='';
  function unused(kind:'deathWard'|'revive'){
    return passives.find(s=>s.rule.kind===kind && (c.ruleUses?.[s.key]??0)<s.rule.uses);
  }
  function spend(s:SpecialSource) {
    const book=c.ruleUses??={};
    book[s.key]=(book[s.key]??0)+1;
  }
  if(hp===0) {
    const ward=unused('deathWard');
    const immortal=mark(c,'undying');
    const protectedNow=!!immortal || c.status.some(s=>s.combat?.undying);
    const piercer=attacker?.find(s=>s.rule.kind==='bypassWard');
    const broken=mark(c,'ignoreWard');
    const armor=direct && !execution && smithCanWard(c);
    if((ward || protectedNow || armor) && (piercer || broken)) {
      ev('bypassWard',broken?.name??piercer!.name,{actorId:broken?.source??sourceId!});
    }else if(protectedNow) {
      hp=1; note='（不死）';
      ev('survived',immortal?.name??'不死');
    }else if(ward && ward.rule.kind==='deathWard') {
      spend(ward);
      hp=1; note='（免死）';
      if(ward.rule.turns>0)applyMark(c,{kind:'undying',source:id,name:ward.name,left:ward.rule.turns});
      ev('deathWard',ward.name,{turns:ward.rule.turns});
    }else if(armor){
      smithWard(c,dmg-before+1,b.maxHp);
      hp=1;note='（余烬·免死）';
    }
  }
  // 复活按扣至 0 的实际损失统计。返回值不能用复活后的净差，否则吸血和承伤会变负数。
  const lost=before-hp;
  if(hp===0) {
    const revive=unused('revive');
    if(revive && revive.rule.kind==='revive') {
      const suppression=attacker?.find(s=>s.rule.kind==='suppressRevive');
      const seal=mark(c,'antiRevive');
      if(suppression || seal)ev('suppressRevive',seal?.name??suppression!.name,{actorId:seal?.source??sourceId!});
      else {
        spend(revive);
        hp=Math.min(b.maxHp,pct(b.maxHp,revive.rule.hpRate));
        delete c.charging; delete c.stance; delete c.guardedBy;
        c.defending=false;
        c.curShield=c.maxShield=0;
        c.exposed=false; c.poise=c.maxPoise;
        ev('revive',revive.name,{hp});
      }
    }
  }
  c.curHp=hp;
  const convert=best('convert');
  if(hp>0 && lost>0 && convert.rate) {
    const gain=Math.min(b.maxEp-c.curEp,Math.floor(lost*convert.rate));
    if(gain>0) {
      c.curEp+=gain;
      ev('convert',convert.name,{hp:lost,ep:gain});
    }
  }
  return {lost,note};
}

export function recoverLife(state:BattleState,c:Combatant,amount:number,max:number) {
  if(amount>0&&c.curHp<max&&(c.molian?.lifeBan||c.molianSealed||c.molianHealBlock)){
    if(c.molianHealBlock)c.molianHealBlock--;
    state.specialEvents?.push({kind:'healBlocked',actorId:c.id,targetId:c.id,name:'魔镰·封疗'});
    return;
  }
  const denied=state.rules && mark(c,'healBlock');
  if(denied && amount>0 && c.curHp<max){
    record(state,{kind:'healBlocked',actorId:denied.source,targetId:c.id,name:denied.name});
    return;
  }
  if(state.rules && amount>0)amount=reduceHealing(state,c,amount,max);
  if (!state.rules || c.curHp>0)c.curHp=Math.min(max,c.curHp+amount);
}

export function specialLog(state:BattleState,e:SpecialEvent) {
  const self=state.initialState[e.actorId]?.name??e.actorId;
  const target=state.initialState[e.targetId]?.name??e.targetId;
  const lead=self+'「'+e.name+'」';
  switch(e.kind){
    case 'exchange':return lead+' 支付 '+e.hp+' HP，恢复 '+e.ep+' EP。';
    case 'manaShield':return lead+' 消耗 '+e.ep+' EP，抵挡 '+e.ep+' 点伤害。';
    case 'convert':return lead+' 因实际损失 '+e.hp+' HP，恢复 '+e.ep+' EP。';
    case 'deathWard':return lead+' 免死，保留 1 HP'+(e.turns?'，获得 '+e.turns+' 回合不死':'')+'。';
    case 'revive':return lead+' 复活，恢复至 '+e.hp+' HP。';
    case 'survived':return lead+' 不死生效，仍保留 1 HP。';
    case 'locked':return lead+' 锁血生效，生命未减少。';
    case 'bypassWard':return lead+' 突破了'+target+'的免死保护。';
    case 'suppressRevive':return lead+' 阻止了'+target+'复活。';
    case 'healBlocked':return lead+' 禁疗生效，'+target+'未能回复生命。';
    case 'blocked':return '';
    default:return lead+(e.ep!=null?' 消耗 '+e.ep+' EP，':'')+'使'+(self===target?'自身':target)+'获得【'+labels[e.kind]+'】'+e.turns+' 回合。';
  }
}

export function specialTickText(state:BattleState,e:SpecialEvent) {
  const n=state.initialState[e.targetId]?.name??e.targetId;
  const s='「'+e.name+'」';
  switch(e.kind) {
    case 'revive': return n+'倒了下去。'+s+'忽然亮起，胸口那道沉寂的脉动又一次撞上掌心。';
    case 'deathWard':return '最后一丝气息将断未断，'+s+'替'+n+'保住了这口气。';
    case 'survived':return n+'的指尖仍在动。'+s+'的余力还没有散尽。';
    case 'locked':return s+'稳稳护住了'+n+'的心脉，侵入体内的余劲没能再进半分。';
    case 'convert':return n+'咬紧牙关，顺着痛楚引动'+s+'，枯竭的魔力回流了些许。';
    case 'manaShield':return n+'身侧的光幕暗了一层，'+s+'替身体承下了这阵冲击。';
    case 'healBlocked':return n+'的伤口一度开始收拢，却又在'+s+'的压制下停住。';
    case 'suppressRevive':return s+'压下最后一点回光，'+n+'没能再站起来。';
    case 'bypassWard':return n+'身上保命的微光被'+s+'击穿了。';
    default:return specialLog(state,e);
  }
}
