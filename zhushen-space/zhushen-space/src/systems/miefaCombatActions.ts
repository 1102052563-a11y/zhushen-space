import type { BattleState, Combatant } from '../store/combatStore';
import {
  debuff, enemies, executeMiefa, executionBlock, form, has, internal, lifeRate, maxStage, noSpirit, price,
  remember, rooted, route, tell, upkeep, used, type MiefaHit,
} from './miefaCombat';
import { placeBlock } from './miefaCombatHits';
import { daomoMoves, type DaomoForecast } from './daomoCombat';

export const MIEFA_PREFIX='mf:';
export type MiefaMove = {name:string; cost:number; target:'self'|'ally'|'enemy'; note:string; locked:string; power:number; jumps:number; daomo?:DaomoForecast};
export function miefaMoves(b:BattleState, a:Combatant, target?:Combatant, afterStart=false):MiefaMove[] {
  const m=a.miefa;
  if(!m)return [];
  const {s,report:r}=m;
  const moves:MiefaMove[]=[];
  const ep=a.curEp-(afterStart||maxStage(m)?0:upkeep(m));
  const step=m.steps+(afterStart?0:1);
  function add(name:string,pct:number,note:string,side:MiefaMove['target']='self',power=0,lock:string|false='',jumps=1) {
    const cost=pct?price(m!.maxEp,pct):0;
    const need=side!=='self' && (!target || target.left || target.curHp<=0 || target.id===a.id || (side==='ally')!==(target.side===a.side));
    const locked=a.status.some(v=>v.combat?.silenced)?'已沉默':need?(side==='enemy'?'请选择敌人':'请选择队友'):lock || (ep<cost?'法力不足':'');
    moves.push({name,cost,target:side,note,locked,power,jumps});
  }
  const disabled=rooted(a)?'位移被封锁':'';
  const unavailable=noSpirit(m)?(r.spirit==='休眠'||r.spirit==='消化'?'魔灵休眠或消化中':'须装备完好的本命武器'):'';
  const once=(key:string)=>used(m,key)?'本场已用':'';
  const tied=target && target.id===m.link && !target.left;
  const reached=target && step-m.touched[target.id]<=30;
  if(m.reseal) {add('重封',0,'收回魔灵，耗一次行动');return moves;}
  if(s.qStage>=2) {
    for(const n of has(m,'B3')?[5,10,15]:[5])add('傲歌·'+n+'%',n,'等值盾，保留到下次行动','self',0,!!m.crystalOut && '须收回放逐');
    if(has(m,'D4'))add('回流',0,'收回未碎傲歌的一半','self',0,(!m.barrier || !m.shieldPaid) && '没有可回收的盾');
  }
  if(has(m,'C2')){
    add('灵影线·救援',3,'为队友挡下攻击','ally');
    add('灵影线·缝合',3,'恢复自身 5% 生命并去掉一项流血');
    add('灵影线·牵引',3,'连接敌方供能点','enemy');
    if(s.qStage>=6)add('外放阻断',5,'沿灵影线阻断远端供能','enemy',0,!tied && '须先牵引同一目标');
  }
  if(has(m,'C4')) {
    const weapon=s.traits['本命已装备']===0 && !s.traits['龙影内化'] && '须装备本命武器或完成龙影内化';
    const dashLock=weapon || disabled || (m.dashAt||0)>step && !m.extraDash && '尚在冷却';
    add('龙影闪',m.dashHeavy?16:8,'穿过防御发起近战，冷却两次行动','enemy',1,dashLock);
    if(has(m,'双层切入')) {
      add('双层切入·侧翼',8,'放弃回防端，穿甲侧击','enemy',1.15,dashLock);
      add('双层切入·回防',8,'放弃侧击端，落地后护身','enemy',.9,dashLock);
    }
    if(has(m,'破空止步'))add('破空止步',0,'被封锁时消耗一层连斩，原地收势','self',0,once('破空止步')||!disabled && '没有空间封锁'||!m.chain.length&&'尚未连斩');
    if(route(m,'pokong')) {
      const lock=disabled || (m.returnAt??0)<step && '没有有效落点';
      add('折返',m.forcedReturn?0:4,'退回起点并准备闪避','self',0,lock);
      if(has(m,'R3'))add('回锋',has(m,'R5') && !used(m,'回锋')?0:4,'放弃追移，带走一名队友','ally',0,lock);
    }
  }
  if(has(m,'E2') && !internal(m) && s.vessel==='blade') {
    if(r.spirit!=='外放')add('魔灵外放',0,'放出魔灵警戒，暂不可使用魔刃','self',0,unavailable);
    else {
      add('魔灵换位',0,'换位收回魔灵，准备闪避','self',0,disabled||once('魔灵换位'));
      add('收回魔灵',0,'结束外放');
      if(has(m,'虚弦照隙')) {
        add('虚弦照隙',0,'诱出闪避，击破架势','enemy');
        add('魔灵实射',5,'远端发箭','enemy',1.3);
      }
      if(has(m,'弓影接力'))add('弓影接力',8,'射击后换位收回魔灵','enemy',1.4,disabled||once('魔灵换位'));
    }
  }
  if(has(m,'F3')) {
    if(m.crystalOut)add('收回放逐',0,'回收晶体，恢复护体能力');
    else add('放逐',8,'追击并钉住目标，收回前不能晶体护身','enemy',1.25);
  }
  if(has(m,'G1')) {
    const limit=s.traits['魔灵唤醒提升']?.30:.10;
    add('魔灵唤醒',0,'吞噬低于 '+Math.round(limit*100)+'% 生命的不灭滋生物，需消化','enemy',0,unavailable ||
      (s.vessel==='sealed' || r.spirit==='外放') && '须由刃内或本体吞噬' ||
      !!target && (!/不灭.*滋生/.test(b.initialState[target.id].name+target.status.map(v=>v.name).join('')) || lifeRate(b,target)>=limit) && '目标非残血不灭滋生物');
  }
  if(s.ultimate==='疾影')add('疾影',0,'消耗全部刃使至多 '+m.blades+' 名敌人麻痹','enemy',0,once('疾影')||m.blades<2&&'至少两刃');
  if(s.ultimate==='凝兵')add('凝兵',15,'按已损能量追算真伤','enemy',1.2,once('凝兵'));
  if(s.ultimate==='近战')add('近战',30,'青影王雷链，最多三人各回跳一次','enemy',1.35,once('近战'),3+(m.copies?1:0));
  if(s.ultimate==='远程')add('远程',30,'青影王贯穿，命中引导者附加阻断','enemy',2,once('远程'));
  if(form(m)==='震爆')add('震爆',20,'蓄力至下次行动，敌方全体沉默一次','self',0,once('震爆'));
  if(form(m)==='青影化身') {
    add('青影化身',0,'暂扣 10% 法力上限，最多五具','self',0,m.copies>=5 && '化身已满');
    if(m.copies) {
      add('化身掩护',0,'收回一具化身为队友护航','ally');
      add('收束化身',0,'恢复容量，不恢复法力');
    }
  }
  if(route(m,'duanhun','R5'))add('断魂一刃',12,'命中肉身且灵魂占优才可断续','enemy',1);
  if(route(m,'shimo')) {
    if(internal(m)) {
      add('魔灵重击',5,'本体魔灵近战，深化后附低线处决','enemy',1.15,unavailable);
      if(has(m,'界斩'))add('界斩',12,'暗雷切开至多三名敌人','enemy',1.3,unavailable,3);
    }else if(s.vessel==='sealed' && !m.open) {
      const lock=unavailable||once('一息开牢')||!has(m,'D3')&&'未掌握魔刃'||s.traits['本命已装备']===0 && '需装备完好的本命武器';
      add('开牢',0,'打开封禁，下一击释放魔刃，随后须重封','self',0,lock);
      if(has(m,'一息开牢'))add('一息开牢',0,'当即释放一刀，挥空也须重封','enemy',1,lock);
    }
    if(has(m,'R3')) {
      add('标定锚点',0,'接触战场落点，以三十次行动模拟三十分钟');
      add('触碰换位',0,'移至已标定的落点，准备闪避','self',0,disabled||once('触碰换位')||!(step-m.touched.anchor<=30)&&'须标定锚点');
      if(has(m,'活物锚点'))add('活物锚点',0,'与接触过的敌人对抗换位','enemy',0,disabled||once('触碰换位')||!reached&&'须先近身命中');
    }
  }
  if(has(m,'战斗义肢'))add('战斗义肢',5,'解除一项断肢、定身或缴械','self',0,!a.status.some(v=>/断肢|定身|缴械/.test(v.name))&&'无对应伤势');
  if(has(m,'剥离黑球'))add('剥离黑球',8,'剥离目标能量并回收一半','enemy');
  if(has(m,'高压晶枪'))add('高压晶枪',8,'贯穿目标护盾','enemy',1.35);
  if(has(m,'回星穿阵'))add('回星穿阵',10,'弹射三人，共用一份燃能','enemy',1.1,'',3);
  if(has(m,'同影分守'))add('同影分守',5,'留下一具警戒替身，护住队友一次','ally',0,once('同影分守'));
  if(has(m,'封刃听息'))add('封刃听息',0,'放弃追击，显露不可斩原因','enemy');
  if(has(m,'断后收势') && !m.daomo)add('断后收势',0,'收势并为队友掩护','ally');
  if(m.daomo && !afterStart)moves.push(...daomoMoves(b,a,target));
  if(has(m,'断契留人') && has(m,'技法绝对极限'))add('断契留人',0,'解除队友身上已查明的契约关联','ally',0,!target?.status.some(v=>v.source && /契约|寄生/.test(v.name))&&'未查明关联');
  return moves;
}
export function castMiefa(b:BattleState,a:Combatant,t:Combatant|undefined,move:MiefaMove,log:string[],hit:MiefaHit) {
  const m=a.miefa!, {report:r,s}=m, name=move.name;
  const tb=b.initialState[a.id];
  const target=t??a;
  a.curEp-=move.cost;
  m.issued=name;
  remember(m,name);
  tell(m,log,tb.name+' 施展「'+name+'」'+(move.cost?'，消耗 '+move.cost+' EP':'')+'。');
  const ratio=1+(m.bonus['青影王']||0)/100;
  if(name.startsWith('傲歌·')) {
    m.issued='傲歌';m.barrier=Math.floor(move.cost*(1+((s.traits['青钢影·强化Ⅲ']||0)*3+(m.bonus['傲歌']||0))/100));
    m.shieldPaid=move.cost;r.shieldUses++;remember(m,'傲歌塑形',true);tell(m,log,'傲歌护盾 '+m.barrier+'。');
  } else if(name==='回流') {
    const value=Math.floor(Math.min(m.barrier,m.shieldPaid)/2);
    a.curEp=Math.min(tb.maxEp,a.curEp+value);m.barrier=0;tell(m,log,'回流 '+value+' EP。');
  } else if(['灵影线·救援','化身掩护','断后收势','回锋','同影分守'].includes(name)) {
    if(name==='回锋')delete m.returnAt;
    if(name==='化身掩护'){m.copies--;tb.maxEp=m.maxEp-Math.floor(m.maxEp*m.copies/10);}
    if(name==='同影分守'||name==='化身掩护'){
      target.curShield+=price(m.maxEp,10);target.maxShield=Math.max(target.maxShield,target.curShield);target.shieldUntil=a.id;
    }else {target.guardedBy=a.id;a.defending=true;}
    if(name==='回锋' && has(m,'截阵三步'))a.stance='parry';
    if(name==='断后收势')m.plan.heart='收势';
    remember(m,'代挡',true);
  } else if(name==='灵影线·缝合'){
    if(!a.status.some(v=>v.name.startsWith('断魂')))a.curHp=Math.min(tb.maxHp,a.curHp+price(tb.maxHp,5));
    const wound=a.status.find(v=>/流血/.test(v.name));a.status=a.status.filter(v=>v!==wound);
  } else if(name==='灵影线·牵引')m.link=target.id;
  else if(name==='外放阻断'){placeBlock(b,a,target,log);delete m.link;}
  else if(name==='龙影闪' || name.startsWith('双层切入')) {
    m.dashAt=m.steps+3;
    m.extraDash=r.soul==='疾速' && !m.dashHeavy;m.dashHeavy=m.extraDash;
    if(name==='双层切入·回防')a.defending=true;
    if(route(m,'pokong'))m.returnAt=m.steps+1;
    remember(m,'龙影闪',true);
  } else if(name==='折返' || name==='触碰换位' || name==='魔灵换位'||name==='活物锚点'||name==='弓影接力') {
    if(name==='触碰换位'||name==='活物锚点')remember(m,'触碰换位');
    if(name==='活物锚点' && tb.attrs.int<b.initialState[target.id].attrs.int){tell(m,log,'活物锚点对抗失败。');return;}
    if(name==='折返'){delete m.returnAt;m.forcedReturn=false;}
    if(name==='魔灵换位'||name==='弓影接力'){r.spirit='刃内';remember(m,'魔灵换位');}
    if(b.rules)a.stance='dodge';else a.defending=true;
  } else if(name==='标定锚点')m.touched.anchor=m.steps;
  else if(name==='魔灵外放'){r.spirit='外放';a.defending=true;}
  else if(name==='收回魔灵')r.spirit='刃内';
  else if(name==='虚弦照隙'){delete target.stance;target.exposed=true;debuff(b,a,target,'虚弦照隙',{vulnerable:true});}
  else if(name==='放逐'){m.crystalOut=true;m.barrier=0;m.shieldPaid=0;}
  else if(name==='收回放逐')m.crystalOut=false;
  else if(name==='魔灵唤醒') {
    if(executionBlock(b,target)){tell(m,log,'不灭本源受保护，未进入消化期。');return;}
    const status=target.status, marks=target.ruleMarks;
    target.status=status.filter(v=>!v.combat?.undying);target.ruleMarks=marks?.filter(v=>v.kind!=='undying');
    if(executeMiefa(b,a,target,log,hit,'魔灵唤醒',100)) {
      r.digestDays=3+Math.min(7,Math.max(0,Math.floor((b.initialState[target.id].level-tb.level)/10)));
      r.spirit='消化';remember(m,'破除不灭',true);tell(m,log,'破除不灭本源，需消化 '+r.digestDays+' 个世界内自然日。');
    }else {target.status=status;target.ruleMarks=marks;}
  } else if(name==='疾影'){
    for(const v of [target,...enemies(b,a).filter(e=>e!==target)].slice(0,m.blades)){delete v.stance;debuff(b,a,v,'疾影·麻痹',{});}
    m.blades=0;
  } else if(name==='震爆')m.channel=true;
  else if(name==='青影化身'||name==='收束化身'){
    m.copies=name==='收束化身'?0:m.copies+1;
    tb.maxEp=m.maxEp-Math.floor(m.maxEp*m.copies/10);a.curEp=Math.min(a.curEp,tb.maxEp);
  } else if(name==='开牢' || name==='一息开牢'){m.open=true;m.plan.blade=true;r.spirit='开牢';remember(m,'开牢',true);}
  else if(name==='破空止步')a.defending=true;
  else if(name==='重封'){m.open=false;m.reseal=false;if(!r.sleepDays)r.spirit='封禁';}
  else if(name==='战斗义肢'){const old=a.status.find(v=>/断肢|定身|缴械/.test(v.name));a.status=a.status.filter(v=>v!==old);}
  else if(name==='剥离黑球'){
    const tp=b.initialState[target.id],value=tp.energyKind==='unknown'?0:Math.min(target.curEp,price(tp.maxEp,15));
    target.curEp-=value;a.curEp=Math.min(tb.maxEp,a.curEp+Math.floor(value/2));tell(m,log,'黑球剥离 '+value+' EP。');
  } else if(name==='封刃听息')tell(m,log,'封刃听息发现'+(executionBlock(b,target)||'未见阶段或替身保护，仍需检查血线')+'。');
  else if(name==='断契留人') {
    const link=target.status.find(v=>v.source && /契约|寄生/.test(v.name));
    target.status=target.status.filter(v=>v!==link);tell(m,log,'契约媒介已断，反追证据消失。');
  }
  if(move.power) {
    const targets=[target,...enemies(b,a).filter(v=>v!==target)].slice(0,move.jumps).map(v=>v.id);
    return {targets,power:move.power*(['近战','远程','凝兵'].includes(name)?ratio:1)};
  }
}
