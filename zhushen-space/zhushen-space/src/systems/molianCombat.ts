/** 魔镰的战斗快照和规则。预览、玩家选择、最终落镰都使用同一组条件。 */
import type { Skill } from '../store/characterStore';
import type { BattleState, Combatant, Side } from '../store/combatStore';
import { newMolian, type MolianState } from './molian';
import { executionBlock, rooted, tier } from './miefaCombat';

export const MOLIAN_PREFIX='@molian/';
export type MolianBattleReport = {
  battleId:string; charId:string; victory:boolean; events:string[]; used:string[]; marks:string[];
  executions:number; healed:number; sourceLost:number; opened:number; refusal:boolean;
  eradicated?:string; severed?:string; sealed?:string; rescued?:string; tracked?:string; stop:boolean;
  overdraw?:boolean; retreated?:boolean;
  review?:string; pursue?:{id:string;name:string}; usedPursuit?:boolean;
};
export interface MolianPlan {
  heat:string; drain:string; read:string; eye:string; hold:string; spare:string; share:string; lock:string; mark:string; cancel:string;
}
export interface MolianFight {
  s:MolianState; plan:MolianPlan; report:MolianBattleReport; will:number; eyes:number; steps:number;
  main?:string; sub?:string; hooksUntil:number; sample?:string; freshUntil:number;
  breach?:string; exposedUntil:number; echo:number; echoTarget?:string; prediction?:string;
  seen:string[]; broken:string[]; separated:string[]; brokenCore:string[]; returned:string[];
  originOpen?:boolean; drain?:string; portions:number; givenTo?:string; continued?:boolean;
  spentEye?:boolean; awakened?:boolean; sharp?:boolean; extend?:boolean; doubleBreak?:boolean;
  willAt?:number; burning?:boolean; ward?:string; partial?:boolean;
  clone?:boolean; dodge?:boolean; intercept?:string; trapped?:string;
  previous?:string; arrow?:string; ultAfter:number; locked?:string; markedUntil?:number; branded?:string;
  usedMove?:string; soulForm?:string; checkOnce?:boolean;
  frozen?:string; lifeBan?:boolean; reshaped?:boolean; brokenChain?:string; heldChain?:string;
  frozenUntil:number; loanE?:boolean; loanF?:boolean;
  ignored?:boolean; response?:string;
  health?:number; counter?:boolean; firePending?:boolean; spareNow?:boolean;
  reflection?:boolean;
}
export type MolianCombatInput = MolianState;
export interface MolianMove {
  name:string; target:'enemy'|'ally'|'self'; cost:number; note:string; locked?:string; warning?:string; power:number;
  execute?:boolean; soul?:number; cap?:number; cancel?:boolean;
}
export type MolianHit=(source:Combatant,target:Combatant,amount:number,label:string,execute?:boolean)=>number;
export type MolianOption={key:keyof MolianPlan;label:string;choices:string[];note?:string};
const zeroPlan=():MolianPlan=>({heat:'关',drain:'不启动',read:'不押',eye:'不开',hold:'按偏好',spare:'正常',share:'自身',lock:'直接落镰',mark:'不附加',cancel:'返还法力'});

export function makeMolianFight(input:MolianCombatInput,battleId:string,charId:string):MolianFight {
  // 只挑选实际需要的字段，日志、委托令牌、物品编号不进入联机对战。
  const {eligible,route,nodes,stage,fire,eyes,relicOn,weaponReady,skillIds,ordinary,adapt,
    refused,origin,lockLast,observation,noHeal,lightSpent,overdrawn,reserve,retreat,bladeBan}=input;
  return structuredClone({
    s:{...newMolian(),eligible,route,nodes,stage,fire,eyes,relicOn,weaponReady,skillIds,ordinary,adapt,refused,
      origin,lockLast,observation,noHeal,lightSpent,overdrawn,reserve,retreat,bladeBan,practice:input.practice?.startsWith("loan.")?input.practice:undefined},
    plan:zeroPlan(),report:{battleId,charId,victory:false,events:[],used:[],marks:[],executions:0,
      healed:0,sourceLost:0,opened:0,refusal:false,stop:false},
    steps:0,will:0,eyes:0,echo:0,portions:0,exposedUntil:0,hooksUntil:0,freshUntil:0,
    seen:[],broken:[],separated:[],brokenCore:[],returned:[],ultAfter:0,frozenUntil:0,
  } satisfies MolianFight);
}
export function molianReports(b:BattleState,victor:Side|null) {
  if(b.training || b.context.arena)return [];
  return Object.values(b.participants).flatMap(a=>{
    const m=a.molian;
    if(!m || m.report.charId!==a.id || a.id.startsWith('MP_') || b.initialState[a.id].isTransient)return [];
    return [structuredClone({...m.report,victory:a.side===victor})];
  });
}
export const blockedMolianSkill=(m:MolianFight|undefined,s:Pick<Skill,'id'|'molianGrant'>)=>!!s.molianGrant || !!m?.s.skillIds?.includes(s.id);
export const hasML=(m:MolianFight,id:string)=>m.s.nodes.includes(id);
export const alive=(a?:Combatant)=>!!a && a.curHp>0 && !a.left;
export const recordML=(m:MolianFight,mark:string)=>{if(!m.report.marks.includes(mark))m.report.marks.push(mark)};
export function notifyML(m:MolianFight,log:string[],line:string) {
  log.push(line);
  m.report.events.push(line);
  if(m.report.events.length>32)m.report.events.shift();
}
export const maxWill=(m:MolianFight)=>m.s.reserve?2:3;
export const heldWill=(m:MolianFight)=>m.s.fire>=5 && (m.plan.hold==='留一缕' || (m.s.lockLast && m.plan.hold==='按偏好')) ? 1:0;
export const availableFire=(m:MolianFight)=>m.burning?0:m.will;
export const equippedRelic=(m:MolianFight)=>!!(m.s.relicOn && !m.s.refused && !m.report.refusal);
export const maxEyes=(m:MolianFight)=>Math.min(m.s.eyes,(m.s.adapt??0)>=2?5:(m.s.adapt??0)+1);
export const byName=(b:BattleState,id?:string)=>id&&b.initialState[id]?.name||'—';
export function releaseML(m:MolianFight) {
  delete m.main;delete m.sub;delete m.breach;delete m.trapped;
}
export function haltML(m:MolianFight) {
  delete m.drain;delete m.givenTo;delete m.continued;m.portions=0;
}
export function addWill(m:MolianFight,log:string[]) {
  if(!hasML(m,'C3') || m.burning || m.willAt===m.steps || m.will>=maxWill(m))return;
  m.willAt=m.steps;m.will++;notifyML(m,log,'意志 +1，当前 '+m.will+' / '+maxWill(m)+'。');
}
export function clearMLPlan(m:MolianFight){
  m.plan={...zeroPlan(),hold:m.plan.hold};
}
// 目标信息只接受明确的事件标签、战斗标签和战况。名称模糊相似不能开放特殊处置。
export function molianTags(list:{name?:string;tags?:string[]}[]) {
  const flags=new Set(['受保护','宿主','寄生体','不灭特性','可根除','可切断联系','精英','首领','无血','断链','替身','斩杀免疫','再生源','撤逃','免疫伤害','无要害','不可打断','魔灵附刃','同源','本体','幻象','机械','干尸','空间隔断']);
  return [...new Set(list.flatMap(v=>[v.name||'',...(Array.isArray(v.tags)?v.tags:[])]).filter(t=>flags.has(t)))];
}
export const tagged=(b:BattleState,t:Combatant,...tags:string[])=>tags.some(s=>b.initialState[t.id]?.molianTags?.includes(s) || t.status.some(st=>st.name===s));
export const secure=(b:BattleState,t:Combatant)=>tagged(b,t,'受保护','宿主');
export const isBoss=(b:BattleState,t:Combatant)=>!!(b.initialState[t.id].bossPhases?.length || t.raidArmorDamage!=null || t.coreArmor || (b.raid && t.side==='enemy') || tagged(b,t,'首领'));
export const isCore=(b:BattleState,t:Combatant)=>tagged(b,t,'不灭特性') || !!b.initialState[t.id].lifeCores;
export const noBlood=(b:BattleState,t:Combatant)=>!!b.initialState[t.id].artificial || tagged(b,t,'无血','替身','幻象','机械','干尸');
export const canExpose=(b:BattleState,t:Combatant)=>!tagged(b,t,'无要害','受保护','宿主');
export const isLocked=(b:BattleState,a:Combatant,t?:Combatant)=>rooted(a) || !!t && tagged(b,t,'空间隔断');
export const swappable=(b:BattleState,t:Combatant)=>tagged(b,t,'替身','幻象') || !!t.molian?.clone;
export type Verdict={note:string;power:number;execute?:boolean;cap?:number;soul?:number;cancel?:boolean};
export function verdict(b:BattleState,a:Combatant,t:Combatant,name:string):Verdict {
  const m=a.molian!,tb=b.initialState[t.id];
  if(secure(b,t)||tagged(b,t,'免疫伤害'))return {note:'受保护，不能伤害',power:0,cancel:true};
  if(t.guardedBy && t.guardedBy!==t.id && alive(b.participants[t.guardedBy]) && b.participants[t.guardedBy].side===t.side)return {note:'护卫拦截，无法转移原判定',power:0,cancel:true};
  if(swappable(b,t) && !(m.locked===t.id && !tagged(b,t,'幻象')))return {note:'替身代受，原身脱离',power:0,cancel:true};
  if(name==='魔镰之舞·刃吻' && t.curHp*5<=tb.maxHp*4)
    return {note:'生命不高于 80%，改为 1.25 倍直击与 0.55 倍灵魂真伤',power:1.25,soul:.55};
  const blocked=executionBlock(b,t);
  if(isBoss(b,t) || tier(tb)>tier(b.initialState[a.id])) {
    const next=(tb.bossPhases??[]).filter(ph=>!t.phasesFired?.includes(ph.hpPct)).map(ph=>Math.ceil(tb.maxHp*ph.hpPct));
    const cap=Math.max(0,Math.min(Math.floor(tb.maxHp*.08),t.curHp-Math.max(0,...next)));
    return {note:'首领或越阶，只破部位，伤害至多 '+cap,power:1.5,cap};
  }
  if(t.curShield>0||blocked||tagged(b,t,'斩杀免疫'))
    return {note:(t.curShield?'护盾阻挡':blocked||'免疫斩杀')+'，改为 1.35 倍直击',power:1.35};
  if(tagged(b,t,'精英')&&!m.broken.includes(t.id))return {note:'先击破精英保护，1.50 倍伤害',power:1.5};
  if(isCore(b,t)&&name!=='存在斩杀')return {note:'击破外壳，无法抹去再生来源',power:1.5};
  return {note:'具备斩杀条件，仍受免死、复活及临场反制影响',execute:true,power:1};
}
export function molianStatus(b:BattleState,a:Combatant):string[] {
  const m=a.molian;if(!m)return [];
  const list=['主钩 · '+byName(b,m.main)];
  if(m.s.practice?.startsWith('loan.'))list.push('空庭借招 · '+(m.s.practice==='loan.E'?'第一课':'第二课')+(m.loanF||m.s.practice==='loan.E'&&m.loanE?'已用':''));
  if(m.s.weaponReady===false)list.push('指定兵器未装备');
  if(hasML(m,'hunt.E'))list.push('副钩 · '+byName(b,m.sub));
  if(hasML(m,'A3'))list.push('血样 · '+byName(b,m.sample));
  if(hasML(m,'C3'))list.push(m.burning?'黑焰熄灭':'意志 '+m.will+'/'+maxWill(m));
  if(m.breach)list.push('露出要害 · '+byName(b,m.breach));
  if(m.drain)list.push('汲血 · '+byName(b,m.drain)+' 剩 '+m.portions+' 口');
  if(m.s.origin)list.push('本源 '+(m.s.origin-m.report.sourceLost)+(m.drain||m.originOpen?' · 外放':' · 封存'));
  if(m.echoTarget)list.push('即死值 '+byName(b,m.echoTarget)+' '+m.echo+'/100');
  if(m.prediction)list.push('押 '+m.prediction);
  if(m.soulForm)list.push(m.soulForm+'形');
  if(m.lifeBan)list.push('禁疗中');
  if(m.frozen)list.push('魂冻 · '+byName(b,m.frozen));
  if(m.clone || m.dodge)list.push(m.clone?'替身就绪':'穿空待发');
  if(m.locked)list.push('五锁 · '+byName(b,m.locked));
  if(m.seen.length)list.push('查明 · '+m.seen.map(id=>byName(b,id)).join('、'));
  if(equippedRelic(m))list.push('罪目 '+m.eyes+'/'+maxEyes(m)+(m.spentEye?' · 已闭':''));
  if(m.report.refusal)list.push('拒主');
  if(m.s.observation==='dance'&&m.main&&b.participants[m.main]&&b.initialState[m.main])list.push('实血 '+(100*b.participants[m.main].curHp/b.initialState[m.main].maxHp).toFixed(2)+'%');
  if(m.s.observation==='blood'&&m.drain)list.push('本源外放，谨防对刃');
  if(m.s.observation==='hunt'&&m.main)list.push(m.seen.includes(m.main)?'身份已查实':'身份存疑');
  return list;
}
const edgeActions=['挂镰','回割','截势','副镰','交叉回钩','烙痕·切断再生','切断再生','魔镰·罪恕','灵魂武器·刃','灵魂武器·锤','原罪·镰吻'];
export const edgeAction=(name:string)=>edgeActions.includes(name);
export const ults=['魔镰·命陨','魔镰之舞·刃吻','隔空索命'];
export const bladeAction=(name:string)=>edgeAction(name)||ults.includes(name)||name==='断生';
export const loanIsE=(name:string,p:MolianPlan)=>p.drain==='取样开启'||p.read!=='不押'||['副镰','副钩救援'].includes(name);
export const loanIsF=(name:string)=>['黑焰替身','灵魂武器·魔镰','穿空避击','交叉回钩'].includes(name);
export function molianOptions(b:BattleState,a:Combatant,name:string):MolianOption[] {
  const m=a.molian,opts:MolianOption[]=[];
  if(!m || !name)return opts;
  const add=(key:keyof MolianPlan,label:string,choices:string[],note?:string)=>opts.push({key,label,choices,note});
  if(bladeAction(name))add('spare','留手',['正常','留手'],'至少保留 1 点生命，关闭致死追击。');
  if(hasML(m,'D3') && edgeAction(name))add('heat','黑焰',['关','附火'],'消耗一缕，补魂伤并阻止一次治疗。');
  if(m.s.fire>=5)add('hold','意志',['按偏好','留一缕','可用尽']);
  if(hasML(m,'blood.E')&&!ults.includes(name)&&!['收镰','黑焰替身','止焰','存在斩杀','向光'].includes(name)){
    add('drain','汲血',m.drain?['不启动','立即停汲',...(!m.continued?['续第三口']:[])]:['不启动','取样开启'],m.drain?'默认按剩余口数继续。':'开汲血耗 5% 法力，消耗现有血样。');
    if(m.s.stage>=8 && !m.drain) add('share','回补', ['自身',...b.order.filter(id=>id!==a.id&&b.participants[id].side===a.side&&alive(b.participants[id])).map(id=>byName(b,id)+' · '+id)],'分流只转给一人。');
  }
  if(hasML(m,'dance.E')&&!['灵魂狩猎','回响·禁疗','临阵收回','黑焰自疗','归途','穿空避击','收镰','守钩','分焰','钩援','改判','主动闭眼','五眼·收回'].includes(name))add('read','押下一手',['不押','直接攻击','治疗','撤退'],'指定敌人首次耗 5% 法力，换人重置即死值。');
  if(equippedRelic(m)&&!m.spentEye&&m.eyes<maxEyes(m)&&edgeAction(name))add('eye','罪目',['不开','以血开眼'],'须实刃见血。本击放弃留样与过滤。');
  if(name==='魔镰·命陨'&&m.s.stage>=10&&!m.locked)add('lock','锁定',['直接落镰','五重锁定'],'五锁多占一拍，受硬控会失败。');
  if(name==='切断再生'&&m.s.fire>=7)add('mark','烙痕',['不附加','烙痕'],'耗 1 缕，令显形延长一个本人行动。');
  if(name==='辨锁'&&m.s.fire>=10)add('mark','照见',['不附加','照见'],'耗 1 缕，查明已知锁定的来源。');
  if(name==='辨迹'&&m.s.fire>=6)add('mark','烧掉伪装',['不附加','焚迹'],'耗 1 缕，失去伪装物证。');
  if(equippedRelic(m)&&m.eyes>0&&!m.spentEye&&!name.startsWith('五眼·')&&name!=='主动闭眼'){
    const eye=opts.find(o=>o.key==='eye');
    if(eye)eye.choices.push('提前闭眼');
    else add('eye','罪目',['不开','提前闭眼'],'随本次行动闭眼，本战不再开启。');
  }
  if(name==='临阵收回')add('cancel','收回选择',['返还法力','转为意志',...(m.s.ordinary&&!equippedRelic(m)?['归鞘保钩']:[])]);
  return opts;
}
// 只接纳当前招式实际显示的选项，切换招式、恢复旧记录均不得让隐藏的危险选项生效。
export function planFor(b:BattleState,a:Combatant,name:string){
  const p=zeroPlan();
  for(const opt of molianOptions(b,a,name)){
    const v=a.molian!.plan[opt.key];
    if(opt.choices.includes(v))p[opt.key]=v;
  }
  return p;
}
export function molianMoves(b:BattleState,a:Combatant,t?:Combatant):MolianMove[] {
  const m=a.molian!;
  if(!m || !m.s.eligible || !hasML(m,'A0'))return [];
  const moves:MolianMove[]=[],s=m.s;
  const has=(key:string)=>hasML(m,key),actorMax=b.initialState[a.id].maxEp;
  const id=t?.id||'',hook=!!id&&m.main===id,exposed=hook&&m.breach===id,verified=m.seen.includes(id);
  const enemy=t&&t.side!==a.side,protectedTarget=t&&secure(b,t);
  const noHook=!hook?'须先挂住这个目标':'';
  const needsNeck=noHook||(!exposed?'须先以瞬时或截势露出要害':'');
  const immune=t&&tagged(b,t,'免疫伤害');
  const onCooldown=m.ultAfter>m.steps?'终极还需等待 '+(m.ultAfter-m.steps)+' 次行动':'';
  const stage=s.stage;
  const silent=a.status.some(v=>v.combat?.silenced);
  const core=!!t&&isCore(b,t);
  function add(name:string,target:MolianMove['target'],rate:number,note:string,power=0,reason='',fire=0,warning='',ver?:Verdict){
    const p=planFor(b,a,name);
    let cost=rate?Math.max(1,Math.ceil(actorMax*rate/100)):0;
    const targetError=target==='self'?t&&t.id!==a.id:'enemy'===target?!enemy:!t||enemy||t.id===a.id;
    const attack=!!power||!!ver;
    let locked=(!alive(a)?'已离场':s.weaponReady===false?'请先装备指定镰':a.charging?'正处于蓄力':targetError||target!=='self'&&!alive(t)?'请选择有效目标':
      (attack && protectedTarget || attack && immune)?'受保护或伤害免疫':reason);
    const suffix:string[]=[];
    if(m.loanE&&loanIsE(name,p))locked||='本次借招已使用';
    if(m.loanF&&loanIsF(name))locked||='本次借招已使用';
    if(m.burning&&(p.drain==='取样开启'||p.drain==='续第三口'))locked||='止焰后不能再汲血';
    if(p.spare==='留手'&&name==='魔镰·罪恕')locked||='群斩不能留手';
    if((name==='灵魂狩猎'||name==='五眼·强取')&&protectedTarget)locked||='目标受保护';
    if(name==='分焰'&&t&&t.curHp>=b.initialState[id].maxHp)locked||='生命已满';
    if(name==='存在斩杀' && b.training)locked||='演练不能根除';
    if(name==='向光' && b.training)locked||='演练不能断开联系';
    if(p.spare==='留手'&&ver)locked||='留手时不能请求斩杀，请改用回割';
    if(p.heat==='附火'){
      if(p.spare==='留手')locked||='留手时不能附火';
      if(m.branded&&m.branded!==id)locked||='烙痕尚未结束';
      if(availableFire(m)-heldWill(m)<=0)locked||='没有可动用的意志';
      fire++;suffix.push('黑焰附击');
    }
    if(p.mark!=='不附加'){fire++;suffix.push(p.mark);if(p.mark==='焚迹')warning+=' 焚迹会放弃伪装物证。';}
    if(p.drain==='取样开启'){
      if(!m.sample || !alive(b.participants[m.sample])||noBlood(b,b.participants[m.sample])||secure(b,b.participants[m.sample]))locked||='需要现有的有效血样';
      else if(p.spare==='留手')locked||='留手时不能汲血';
      else {cost+=Math.max(1,Math.ceil(actorMax*.05));suffix.push('汲取 '+byName(b,m.sample));if(s.origin)warning+=' 外放本源可能在对刃时被夺。';}
    }
    if(p.drain==='续第三口'){fire++;suffix.push('续汲');warning+=' 延长外放，仍有对刃风险。';}
    if(p.read!=='不押'){
      if(target!=='enemy'||!enemy)locked||='回响需要选择敌人';
      else if(protectedTarget)locked||='不能对受保护者累积回响';
      else if(p.spare==='留手')locked||='留手时不能押回响';
      else if(m.echoTarget!==id)cost+=Math.max(1,Math.ceil(actorMax*.05));
      suffix.push('押 '+p.read);
    }
    if(p.eye==='以血开眼'){
      if(t&&noBlood(b,t))locked||='无有效鲜血';
      if(m.eyes>=2)fire++;
      suffix.push('第 '+(m.eyes+1)+' 眼');
      if(m.eyes>=3)warning+=' 将暴露本源。';
      if(m.eyes===4)warning+=' 五眼活化，接下来须决定是否收回。';
    }
    if(p.lock==='五重锁定'){
      if(!verified)locked||='五锁须先辨迹确认本体';
      suffix.push('延后一拍');
    }
    if(m.locked && name==='魔镰·命陨')cost=0;
    if(name==='汲血·守势'&&m.previous==='汲血·守势'&&m.drain)locked||='不能连续守钩';
    if(name==='临阵收回' && p.cancel!=='返还法力')cost=Math.ceil(actorMax*.10);
    if(name==='处刑之舞·星辰震颤'&&m.arrow===id)cost+=Math.ceil(actorMax*.08);
    if(m.heldChain===id&&name==='隔空索命')locked||='刚以副链维持追踪，请先重新挂镰';
    if(name==='魔镰之舞·刃吻'&&(s.bladeBan||m.report.severed))locked||='本世界已向光';
    if(p.heat==='附火'&&heldWill(m)&&fire>=availableFire(m))locked||='当前保留最后一缕意志';
    if(fire>availableFire(m))locked||='需 '+fire+' 缕可用意志';
    if(cost&&silent)locked||='被沉默';
    if(cost>a.curEp)locked||='法力不足';
    if(fire)suffix.push('消耗 '+fire+' 缕意志');
    if(m.awakened && !['五眼·收回','五眼·强取'].includes(name))suffix.push('将安全闭眼');
    if(m.locked&&name!=='魔镰·命陨')suffix.push('改招会解除五锁');
    moves.push({name,target,cost,note:[note,ver?.note,...suffix].filter(Boolean).join(' · '),power:ver?.power??power,
      execute:ver?.execute,cap:ver?.cap,soul:ver?.soul,cancel:ver?.cancel,locked:locked||undefined,warning:warning.trim()||undefined});
  }
  const trial=(name:string,reason:string,ult=true)=>add(name,'enemy',ult?10:0,'',1,reason||(ult?onCooldown:''),0,'',t?verdict(b,a,t,name):undefined);
  const hasHook=!!m.main && alive(b.participants[m.main]);
  add('挂镰','enemy',0,'0.80 倍实刃。挂住实际受击者至下一次行动。',.8);
  add('回割','enemy',0,'1.20 倍，消耗主钩。'+(has('B3')?'有同源血样时按生命实损的 20% 回补。':''),1.2,noHook);
  add('守钩','self',0,'防守并维持当前挂钩与要害一轮。',0,!hasHook?'尚未挂镰':m.previous==='守钩'?'不能连续守钩':'');
  if(has('B1'))add('能量镰影','enemy',4,'0.75 倍远程挂镰，不取血样。',.75);
  if(has('B4')){
    const cap=Math.max(0,Math.min(Math.floor(b.initialState[a.id].maxHp*.04),b.initialState[a.id].maxHp-a.curHp));
    const compare=has('B3')&&has('C3')&&hasHook ? (!m.lifeBan&&!m.drain&&m.sample===m.main&&cap>0?
      ' 回手 · 放弃回割可得的治疗，按实损 20% 计算，本次至多 '+cap+' 点。':' 回手 · 当前回割没有可用的血样回补。'):'';
    add('钩援','ally',0,'收钩保护一名队友，下一次直击减伤 35%。'+compare,0,!hasHook?'须先挂镰':'');
  }
  if(has('C1'))add('辨迹','enemy',0,'确认身份与已知性质。伪装需先处理。');
  if(has('C3'))add('收镰','self',0,'停止汲取。放弃有效回割以凝聚一缕意志。',0,!hasHook&&!m.drain?'没有挂钩或汲取':'');
  if(has('C4'))add('截势','enemy',0,'0.65 倍，打断有效蓄力并露出要害，否则下一击减伤 25%。',.65,noHook);
  if(has('D1'))add('魔镰·瞬时','enemy',6,'保留挂镰，绕背露出要害。',0,noHook||(isLocked(b,a,t)?'空间被封锁':t&&!canExpose(b,t)?'没有可选要害':''));
  if(has('D3'))add('黑焰自疗','self',0,'恢复生命上限的 6%。',0,s.noHeal||m.lifeBan||m.report.eradicated||m.report.severed?'治疗已封闭':a.curHp>=b.initialState[a.id].maxHp?'生命已满':'',1);
  if(has('F1'))trial('断生',needsNeck||(t&&100*t.curHp>15*b.initialState[id].maxHp?'生命须不高于 15%':''),false);
  if(has('F3'))add('循源追踪','enemy',0,'核实已辨认的目标，保留跨场踪迹。',0,!verified?'须先辨迹':'');
  if(has('G1'))add('切断再生','enemy',0,'封住一次普通回血，或暴露不灭来源。',1,!verified?'须先辨迹':'');
  if(s.route==='blood'&&has('blood.E')){
    add('汲血·守势','self',0,'用守势维持主钩。选取现有血样开启汲血或调整剩余口数。',0,!m.drain&&m.plan.drain!=='取样开启'?'请选取样开启':'');
    if(has('blood.F'))add('黑焰替身','self',0,'代受下一次单体直击，替身碎裂时停止汲取。',0,'',1,'替身破碎将失去当前生命的 10%。');
    if(has('blood.G'))trial('魔镰·命陨',needsNeck||(m.locked===id||m.sample===id||m.drain===id?'':'缺少同源血样或汲取'));
    if(stage>=9)add('魔镰·罪恕','enemy',8,'横斩血样目标及最多两名同源敌人，各 0.85 倍。',.85,m.sample!==id?'需要同源血样':'');
    if(stage>=11)add('罪业·净化','enemy',8,'清除可净化污染，有未分离宿主时限单体。',0,'',Math.max(m.will,1),'将耗尽当前的全部意志。');
    if(stage>=12)add('原罪·镰吻','enemy',8,'1.30 倍斩下再生部位，完成剥离，仍需核验核心。',1.3,needsNeck);
    if(stage>=13)add('止焰','ally',8,'闭眼熄火，掩护一名队友离场。',0,m.burning?'黑焰已熄':'',0,'本战不能继续汲血。');
  }
  if(s.route==='dance'&&has('dance.E')){
    add('回响·候招','enemy',0,'维持挂镰，主动防守并押注行为。',0,m.plan.read==='不押'?'请选择押注行为':'');
    if(has('dance.F')){
      add('灵魂武器·魔镰','enemy',0,'穿空绕后，保留挂镰并露出要害。',0,noHook||(isLocked(b,a,t)?'被封空':''),1);
      add('穿空避击','self',0,'躲避下一次单体直击，维持挂镰。',0,isLocked(b,a)?'被封空':'',1);
    }
    if(has('dance.G'))trial('魔镰之舞·刃吻',needsNeck);
    if(stage>=8)add('灵魂武器·刃','enemy',8,'改为刃形，震击可中断蓄力。',1);
    if(stage>=9)add('灵魂狩猎','enemy',8,'短暂封冻一人，重创即解。对首领仅打断蓄力。',0,m.frozen?'已有目标被封冻':m.frozenUntil>m.steps?'魂冻冷却中':'');
    if(stage>=10){
      if(m.arrow===id)trial('处刑之舞·星辰震颤','',false);
      else add('处刑之舞·星辰震颤','enemy',8,'弓形 0.80 倍，连续命中同一人两次可试斩。',.8);
    }
    if(stage>=11)add('灵魂武器·锤','enemy',8,'1.10 倍，击退并封一次技能，首领只受一次打断。',1.1);
    if(stage>=12)add('回响·禁疗','self',0,'猜中预判的收益由 40 提到 60。',0,m.lifeBan?'已禁疗':'',0,'本战永久失去一切治疗。');
    if(stage>=13)add('改判','self',0,'下一次回响满额时，改为封住目标一次技能。',0,m.report.used.includes('改判')?'本战已改判':'');
  }
  if(s.route==='hunt'&&has('hunt.E')){
    add('副镰','enemy',5,'0.60 倍，保留主链，另挂一处。',.6,!hasHook?'须先挂主镰':'');
    add('副钩救援','ally',5,'以副钩保护队友，维持主镰。',0,!hasHook?'须先挂主镰':'');
    if(has('hunt.F'))add('交叉回钩','enemy',0,'同体 0.90 倍并露出要害。异体消耗副钩拆护卫。',m.sub===id?.9:0,noHook||(!m.sub?'须先挂副镰':m.sub!==id&&t?.guardedBy!==m.sub?'副钩未钩住该护卫':''));
    if(has('hunt.G'))trial('隔空索命',noHook||(!verified?'须先辨迹核实本体':isLocked(b,a,t)?'链路被阻断':!exposed&&m.trapped!==id&&!(t&&tagged(b,t,'撤逃'))?'须有逃遁动作或露出要害':''));
    if(stage>=9)add('猎迹回溯','enemy',8,'从本次断链处查明对方身份。',0,m.brokenChain!==id?'此处没有断链痕迹':'');
    if(stage>=10)add('两端截路','enemy',8,'保留主钩，拦截一次撤逃。',0,noHook||(!verified?'须先查明目标':''));
    if(stage>=11)add('逆寻','enemy',8,'沿主链分离一层伪装，短暂显出真身。',0,noHook);
  }
  if(stage>=8){
    add('临阵收回','enemy',5,'放弃一次可用的终极，改收镰。法力只付一半。',0,!moves.some(v=>ults.includes(v.name)&&!v.locked)||m.report.used.includes('临阵收回')?'本战已收过招或当前无可用终极':'');
  }
  if(stage>=9){
    add('分辨宿主','enemy',8,'令已确认的寄生体显形，仍需独立选中它。',0,!verified?'先核实身份':!t||!tagged(b,t,'寄生体','宿主','不灭特性')?'没有可分离的证据':'');
    add('分焰','ally',0,'将黑焰治疗给予一名已分离的幸存者。',0,s.noHeal||m.lifeBan||m.report.eradicated||m.report.severed?'治疗已封闭':!m.separated.length?'尚未分离寄生体':'',1);
  }
  if(stage>=10)add('辨锁','enemy',8,'核验空间、肉体、灵魂、命定、因果锁定与反制。');
  const activeCore=!core?'没有不灭来源':!m.brokenCore.includes(id)?'先切断再生令来源显形':'';
  if(stage>=11)add('封源','enemy',8,'封至本次遭遇结束，保留后续处置。',0,activeCore,2);
  const cannotRoot=activeCore||(!t||!tagged(b,t,'不灭特性')||!tagged(b,t,'可根除')?'尚未获准根除':isBoss(b,t)||tier(b.initialState[id])>tier(b.initialState[a.id])||t.curShield||t.status.some(v=>v.combat?.undying)||executionBlock(b,t)||t.guardedBy||secure(b,t)||swappable(b,t)||tagged(b,t,'免疫伤害','斩杀免疫')?'保护或反制尚在':!m.separated.includes(id)?'须先完成剥离':(b.initialState[id]?.lifeCores?.current??1)>1?'尚有多重再生':'');
  if(stage>=12)add('存在斩杀','enemy',8,'根除已剥离且获准处置的不灭核心。',1,cannotRoot,3,'执行后本世界关闭黑焰自疗和分焰。',{note:'',power:1,execute:true});
  if(stage>=13&&s.retreat){
    add('归途','self',8,'沿预留的归途撤离。',0,'',0,'放弃此次根除和未带走的战利品。');
    if(s.reserve)add('归火·同行撤离','ally',8,'一同带走一名已在场的同伴。',0,'',0,'使用预留的一缕意志，放弃此次根除及未带走的战利品。');
  }
  if(stage>=14)add('向光','enemy',8,({blood:'余火 · 切断供血',dance:'止舞 · 终止重启术式',hunt:'断归路 · 截断唯一回归通道'})[s.route??'blood'],0,cannotRoot||(s.lightSpent||m.report.severed?'本世界已向光':!t||!tagged(b,t,'可切断联系')?'没有可切断的联系':s.route==='hunt'&&(!hook||m.sub!==id)?'需双钩同体':s.route==='dance'&&(m.echoTarget!==id||m.echo<100)?'需先在目标身上积满回响':'')
    ,3,'本世界禁用黑焰治疗，放弃此目标击杀结算。');
  if(equippedRelic(m)&&m.eyes&&!m.spentEye){
    add(m.awakened?'五眼·收回':'主动闭眼','self',0,'闭眼封存本源，维持防守。');
    if(m.awakened)add('五眼·强取','enemy',0,'再打断一次有效救援或撤退。',0,'',0,'损失 15% 当前生命并熄灭黑焰。'+(s.overdrawn?'本次将触发拒主！':''));
  }
  return moves;
}
