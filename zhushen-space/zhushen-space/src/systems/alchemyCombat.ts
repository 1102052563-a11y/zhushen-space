import type { BattleState, Combatant, CombatActionKind } from '../store/combatStore';
import type { CombatStatusMod } from '../store/playerStore';
import { gradeToNum, type InventoryItem } from '../store/itemStore';
import { isLockedKey, lkItemField } from '../store/lockStore';
import { alchemyState, alchemyCertified, alchemyDay } from './alchemy';
import { alchemyFormula } from './alchemyCatalog';
import { recoverLife } from './combatSpecial';
import { bfNum } from './battlefield';

// 全部临时状态随战斗快照撤销。战斗中不改永久职业进度，正式战报才结算出勤。
type Zone = { name:string; power:number; targets:string[]; left:number; dodged:string[] };
type Dose = { name:string; left:number; amount:number };
export interface AlchemyFight {
  notes:string[];
  bomb?:string;
  active?:string;
  fireResist?:boolean;
  deployed?:boolean;
  precision?:boolean;
  guard?:string;
  pursuit?:string;
  delay?:Zone & { due:number };
  zones:Zone[];
  healing:Record<string,Dose>;
  tolerance:Record<string,number>;
  scorch:Record<string,number>;
}

const ABORT='@alchemy/abort', ORDER='@alchemy/order';
const HADES='冥界之焰·哈迪斯', SUN='烈阳之怒·阿波罗', APOLLO='太阳神·阿波罗';
const DRAGON='龙之力', FIRE='燃烧药剂', ELIXIR='活力原液';
const commands:Record<string,string>={
  '炼金渡鸦':'锁定目标，揭示其生命与护盾，削弱防御 2 回合',
  '死亡爪':'追击，若目标敏捷不高于主人的 1.5 倍则拦截一次撤退',
  '监督者':'守望入口 3 回合，压制目标攻击',
  '巴泽尔':'强袭并牵制目标 2 回合',
  '凛冬牛头人':'替一名友军分担下一次伤害的 30%',
  '剧毒魔鹰':'俯冲，施加两轮持续伤害',
};
const throws:Record<string,[number,number]>={
  '低级精神力炸弹':[.8,1], '中级精神力炸弹':[.7,2],
  '高级精神力炸弹':[1.2,1], '特级精神力炸弹':[.85,3],
  [APOLLO]:[1.8,3], [SUN]:[2,3], [HADES]:[.45,3], [FIRE]:[.45,1],
};
const healing:Record<string,[number,number,number]>={
  '低级炼金秘药':[12,0,0], '中级炼金秘药':[20,0,0],
  '高级炼金秘药':[28,0,0], '特级炼金秘药':[38,0,0],
  '1号药剂':[30,5,2], '远古秘药':[25,0,0], [ELIXIR]:[32,6,2],
  '奇迹药泉':[30,0,0], '灵魂甘露':[25,6,2], '鲜红秘药':[35,5,3],
};

export function alchemyFight(): AlchemyFight | undefined {
  const learned=alchemyState();
  if(!learned)return;
  return {active:learned.active,bomb:learned.bomb,fireResist:!!learned.doses?.['太阳秘药'],notes:[],zones:[],healing:{},tolerance:{},scorch:{}};
}
function note(a:AlchemyFight,text:string) {
  a.notes.push(text);
  if(a.notes.length>20)a.notes.shift();
}
export function alchemyReport(b:BattleState) {
  const a=b.alchemy;
  if(!a||b.training)return [];
  return [...(a.deployed?['造物出战 · '+a.active]:[]),...a.notes];
}
export function alchemyCommands(b:BattleState,actorId:string) {
  const a=b.alchemy;
  const rows:Array<{id:string; name:string; effect:string; quantity:number; gradeDesc:string; toEnemy:boolean}>=[];
  if(!a||actorId!=='B1')return rows;
  if(a.delay && a.bomb==='精密操控' && !a.precision)rows.push({
    id:ABORT,name:'中止 '+a.delay.name,effect:'精密操控 · 已启动的成品不退回',quantity:1,gradeDesc:'指令',toEnemy:false,
  });
  if(a.active && Object.hasOwn(commands,a.active) && a.active===alchemyState()?.active)rows.push({
    id:ORDER,name:'使役 '+a.active,effect:commands[a.active],quantity:1,gradeDesc:'指令',toEnemy:a.active!=='凛冬牛头人',
  });
  return rows;
}
export function alchemyCommand(id?:string) { return id===ORDER||id===ABORT; }
export function alchemyKind(it:InventoryItem) {
  const p=it.alchemy;
  if(!p || !alchemyCertified(it))return 'none';
  const f=alchemyFormula(p.id);
  if(f?.use==='投掷' && Object.hasOwn(throws,p.id))return 'damage';
  if(f?.use==='外用' && p.id===DRAGON)return 'buff';
  if((f?.use==='饮用'||f?.use==='外用') && Object.hasOwn(healing,p.id))return 'heal';
  return 'none';
}
function alive(b:BattleState,id:string) {
  const t=b.participants[id];
  return !!t && !t.left && t.curHp>0 && !!b.initialState[id];
}
function names(b:BattleState,ids:string[]) {
  return ids.map(k=>(b.participants[k].side==='player'?'我方 ':'')+b.initialState[k].name).join('、');
}
function activeBomb(id:string) { return id===SUN||id===APOLLO; }

function aimed(b:BattleState,it:InventoryItem,target:string,excluded?:string) {
  const p=it.alchemy!, a=b.alchemy!, id=p.id;
  const [base,count]=throws[id];
  const ordinary=id.endsWith('精神力炸弹');
  const n=count+Number(ordinary && count>1 && a.bomb==='范围提升');
  const grade=gradeToNum(it.gradeDesc);
  const limit=grade<=3?1:grade<=8?1.5:2.2;
  const power=Math.min(limit,base*(1+Number(!!p.potency)*.1+Number(ordinary&&a.bomb==='威力提升')*.15));
  // 无地图时，通道为选中者、相邻敌人和最靠近的我方单位。阿波罗不可避开友军。
  const rest=b.order.filter(x=>x!==target&&alive(b,x));
  const targets=[target,...rest.filter(x=>b.participants[x].side==='enemy').slice(0,n-1)];
  if(activeBomb(id)||id===HADES) {
    const friend=rest.find(x=>x!=='B1'&&b.participants[x].side==='player')??'B1';
    targets.push(friend);
  }
  const omit=a.bomb==='精密操控' && !a.precision && ((ordinary&&count>1)||id===HADES)
    ?targets.filter(x=>x!==target):[];
  return {power,targets:targets.filter(x=>!excluded||!omit.includes(excluded)||x!==excluded),omit};
}

// 既有治疗药只共享受用者身上的耐受和灼伤；普通道具不会被认定为原典作品。
export function potionRecovery(b:BattleState,tid:string,raw:number) {
  const tolerant=(b.alchemy?.tolerance[tid]??-1)>=b.round;
  const burnt=(b.alchemy?.scorch[tid]??-1)>=b.round;
  return {amount:Math.round(raw*(tolerant ? .5 : 1)*(burnt ? .3 : 1)), tolerant, burnt};
}

function dose(b:BattleState,tid:string,packet:InventoryItem) {
  const p=packet.alchemy!,external=p.id===ELIXIR&&p.variant==='外用';
  const [primary,tick,left]=healing[p.id];
  const max=b.initialState[tid].maxHp;
  const boost=p.potency?1.1:1;
  const raw=Math.round(max*(external?22:primary)*boost/100);
  const {amount,tolerant,burnt}=potionRecovery(b,tid,raw);
  const t=b.participants[tid];
  const block=!!(t.molian?.lifeBan||t.molianSealed||t.molianHealBlock||t.ruleMarks?.some(e=>e.kind==='healBlock'));
  const hint=[external?'外用':'饮用','基础 '+raw,tolerant?'耐受减半':'',burnt?'烈阳减疗 70%':'',
    block?'阻疗生效':('预计最多 +'+Math.min(amount,max-t.curHp)+' HP'),
    tick&&!external?'后续 '+left+' 轮每轮 '+tick+'%':'',p.variant==='抗性'?'清除耐受':''].filter(Boolean).join(' · ');
  return {amount,left:external?0:left,hot:Math.round(max*tick*boost/100),hint};
}

export function alchemyPlan(b:BattleState,actorId:string,id:string,tid:string,it?:InventoryItem,exclude?:string) {
  const result={hint:'',blocked:'',omit:[] as string[]};
  const fail=(reason:string)=>({...result,blocked:reason});
  if(!it?.alchemy&&!alchemyCommand(id))return result;
  const a=b.alchemy;
  if(!a||actorId!=='B1'||!alive(b,actorId)||!alchemyState())return fail('本次战斗没有启用炼金研习');
  const command=alchemyCommands(b,actorId).find(c=>c.id===id);
  if(command?.id===ABORT)return {...result,hint:command.effect};
  const kind=it&&alchemyKind(it);
  if(!command){
    if(!it||it.id!==id||!it.alchemy||kind==='none')return fail('此作品不适用于战斗');
    if(it.equipped||it.locked||it.archived||it.quantity!==1||isLockedKey(lkItemField(id,'quantity')))return fail('成品已锁定、已归档或数量不符');
    const p=it.alchemy;
    if(p.id===DRAGON){
      const uses=p.uses??0, days=alchemyDay()-(p.day??NaN);
      if(!Number.isInteger(uses)||uses<1||uses>3||!Number.isFinite(days)||days<0||days>=7)return fail('龙之力已过期或用尽');
    }
    if(p.id==='鲜红秘药'&&alchemyDay()<(alchemyState()?.evidence['冷却'+p.batch]??0))return fail('鲜红秘药尚需自然冷却一个游戏日');
    if(activeBomb(p.id)&&a.delay)return fail('上一件延时作品尚在警示中');
    if(p.id==='1号药剂'&&p.variant!=='改良'&&tid&&tid!=='B1')return fail('1号药剂试作期仅限自己使用');
  }
  const enemy=command?command.toEnemy:kind==='damage';
  if(!alive(b,tid)||b.participants[tid].side!==(enemy?'enemy':'player'))return fail(enemy?'请选择敌方目标':'请选择友方目标');
  if(command)return {...result,hint:command.effect+' · 占用本次行动'};
  const p=it!.alchemy!;
  if(kind==='damage'){
    const zone=aimed(b,it!,tid,exclude);
    result.omit=zone.omit;
    const risks=activeBomb(p.id)?'下次本人行动后引爆，防御、闪避或撤离可避开':p.id===HADES?'通道持续 '+zoneDuration(b)+' 轮，防御或闪避可改道':p.id===FIRE?'持续灼烧两轮':'';
    result.hint=[names(b,zone.targets),'每人 '+Number(zone.power.toFixed(3))+' 倍普攻',risks].filter(Boolean).join(' · ');
  }else if(p.id===DRAGON)result.hint='外用 · 剩 '+p.uses+' 格，攻击 +20%，减伤 10%，异常抵抗提高，持续两轮';
  else result.hint=dose(b,tid,it!).hint;
  return result;
}

// 按既有战斗规则处理护盾、首领阶段、锁血、复活和实际伤害统计。
export interface AlchemyTools {
  hit:(id:string,power:number,name:string)=>void;
  heal:(amount:number)=>void;
}
function mark(b:BattleState,t:Combatant,name:string,description:string,rounds:number,mod:CombatStatusMod,buff=false) {
  const id='alchemy:'+name;
  t.status=t.status.filter(s=>s.id!==id);
  t.status.push({id,name,tone:buff?'buff':'debuff',effect:description,
    startTurn:b.round,durationTurns:rounds,addedAt:b.round,source:'B1',combat:mod});
}
function zoneDuration(b:BattleState) { return bfNum(b.battlefieldAffixes,'burnDotMult')<1?2:3; }
function commandCreature(b:BattleState,t:Combatant,tools:AlchemyTools,log:string[]) {
  const a=b.alchemy!, pet=a.active!;
  a.deployed=true;
  const target=b.initialState[t.id];
  log.push(pet+' · '+commands[pet]+'，目标 '+target.name+'。');
  switch(pet){
    case '凛冬牛头人':a.guard=t.id; break;
    case '炼金渡鸦':
      log.push('侦查 · 生命 '+t.curHp+'/'+target.maxHp+'，护盾 '+t.curShield+'。');
      mark(b,t,'渡鸦标记','防御降低 20%',2,{defMult:-.2});break;
    case '死亡爪':
      tools.hit(t.id,.85,pet);
      if(target.attrs.agi<=b.initialState.B1.attrs.agi*1.5 && alive(b,t.id))a.pursuit=t.id;
      else { delete a.pursuit;log.push('追击结束，未能拦截。'); }
      break;
    case '监督者':mark(b,t,'监督者守望','攻击降低 20%',3,{atkMult:-.2});break;
    case '巴泽尔':tools.hit(t.id,.75,pet);if(alive(b,t.id))mark(b,t,'力量牵制','攻击降低 15%',2,{atkMult:-.15});break;
    case '剧毒魔鹰':
      tools.hit(t.id,.55,pet);
      if(alive(b,t.id))mark(b,t,'魔鹰残毒','持续两轮',2,{dotPerRound:Math.max(1,Math.round(b.initialState.B1.patk*.15))});
      break;
  }
}
function applyDose(b:BattleState,t:Combatant,amount:number,name:string,tools:AlchemyTools,log:string[]) {
  const before=t.curHp;
  recoverLife(b,t,amount,b.initialState[t.id].maxHp);
  const paid=t.curHp-before;
  tools.heal(paid);
  log.push(name+' 为 '+b.initialState[t.id].name+' 实际恢复 '+paid+' HP。');
  return paid;
}

export function applyAlchemyItem(b:BattleState,id:string,targets:string[],it:InventoryItem|undefined,tools:AlchemyTools,log:string[]) {
  const [tid,exclude]=targets;
  const plan=alchemyPlan(b,'B1',id,tid,it,exclude);
  if(plan.blocked){log.push(plan.blocked);return {skipped:true};}
  const a=b.alchemy!, t=b.participants[tid];
  if(id===ABORT){
    const line='精密操控中止 '+a.delay!.name+'，不退回已启动成品。';
    a.precision=true;delete a.delay;log.push(line);note(a,line);return {};
  }
  if(id===ORDER){commandCreature(b,t,tools,log);return {};}
  const p=it!.alchemy!, name=p.id;
  log.push('「'+name+'」'+plan.hint+'。');
  if(Object.hasOwn(throws,name)){
    const {power,targets:ids,omit}=aimed(b,it!,tid,exclude);
    if(omit.includes(exclude)) {
      a.precision=true;
      log.push('精密操控已排除 '+names(b,[exclude])+'。');
    }
    const zone={name,power,targets:ids,left:1,dodged:[]};
    if(activeBomb(name))a.delay={...zone,due:b.round+1};
    else if(name===HADES||name===FIRE){
      a.zones=a.zones.filter(z=>z.name!==name||z.targets[0]!==tid);
      a.zones.push({...zone,left:name===HADES?zoneDuration(b):2});
    }else for(const target of ids)tools.hit(target,power,name);
    note(a,'投掷 '+name+'，目标 '+names(b,ids));
  }else if(name===DRAGON){
    mark(b,t,name,'攻击 +20%，减伤 10%，异常抵抗提高',2,{atkMult:.2,damageReduction:.1},true);
    note(a,'外用龙之力，剩余 '+(p.uses!-1)+' 格');
  }else {
    const d=dose(b,tid,it!);
    const paid=applyDose(b,t,d.amount,name,tools,log);
    if(p.variant==='抗性')delete a.tolerance[tid];
    else if(paid>0)a.tolerance[tid]=b.round+1;
    if(d.left)a.healing[tid]={name,left:d.left,amount:d.hot};
    note(a,paid>0?name+' 救援 '+names(b,[tid])+'，实际恢复 '+paid+' HP':name+' 用于 '+names(b,[tid])+'，本次无有效治疗');
  }
  return b.training?{}:{consumedItem:{id,qty:1}};
}

function burst(b:BattleState,z:Zone,tools:AlchemyTools,log:string[]) {
  const a=b.alchemy!;
  let hit=0;
  for(const id of z.targets){
    if(!alive(b,id))continue;
    if(z.dodged.includes(id)) {
      log.push(b.initialState[id].name+' 避开了'+z.name+'。');continue;
    }
    hit++;
    tools.hit(id,id==='B1'&&a.fireResist?z.power*.92:z.power,z.name);
    if(z.name===SUN&&alive(b,id)){
      const stats=b.initialState[id];
      if(stats.attrs.con<=b.initialState.B1.attrs.int){
        a.scorch[id]=b.round+1;
        log.push(stats.name+' 体力判定未通过，两轮内药剂恢复降低 70%。');
      }else log.push(stats.name+' 通过体力判定，未受烈阳减疗。');
    }
  }
  if(!hit)log.push(z.name+' 落空。');
  note(a,z.name+' 命中 '+hit+' 人');
}
export function afterAlchemyAction(b:BattleState,id:string,kind:CombatActionKind,skipped:boolean,tools:AlchemyTools,log:string[]) {
  const a=b.alchemy!;
  if(!skipped&&(kind==='defend'||kind==='dodge')) {
    const zones=a.delay?[a.delay,...a.zones]:a.zones;
    for(const z of zones)if(z.name!==FIRE&&z.targets.includes(id)&&!z.dodged.includes(id))z.dodged.push(id);
  }
  if(id==='B1'&&a.delay&&a.delay.due<=b.round){
    const z=a.delay;delete a.delay;
    burst(b,z,tools,log);
  }
}
export function tickAlchemy(b:BattleState,tools:AlchemyTools,log:string[]) {
  const a=b.alchemy!;
  if(a.delay&&a.delay.due<b.round) {
    const z=a.delay;delete a.delay;
    burst(b,z,tools,log);
  }
  for(const z of a.zones){
    burst(b,z,tools,log);
    z.dodged=[];z.left--;
  }
  a.zones=a.zones.filter(z=>z.left>0);
  for(const [id,d] of Object.entries(a.healing)){
    if(alive(b,id)){
      const amount=Math.round(d.amount*((a.scorch[id]??0)>=b.round ? .3 : 1));
      if(applyDose(b,b.participants[id],amount,d.name+'·持续',tools,log)>0)
        note(a,d.name+' 持续救援 '+names(b,[id]));
    }
    if(--d.left<=0||!alive(b,id))delete a.healing[id];
  }
}
export function alchemyWarning(b:BattleState) {
  const a=b.alchemy;
  if(!a)return '';
  const warning=a.delay? a.delay.name+' 警示中 · '+names(b,a.delay.targets)+' · 第 '+a.delay.due+' 轮本人出手后引爆，可防御或闪避'+(a.bomb==='精密操控'&&!a.precision?'，可用道具指令中止':''):'';
  return [warning,...a.zones.map(z=>z.name+' 剩 '+z.left+' 轮'),a.active?'造物指令 · '+a.active:'',a.guard?'凛冬守护 '+names(b,[a.guard]):''].filter(Boolean).join(' / ');
}
