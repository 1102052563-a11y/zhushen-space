/** 刀魔只借用原有的灭法行动栏、刀魔化和心核。这里所有读取（含越线试算）均无副作用。 */
import type { BattleState, Combatant, DomainState } from '../store/combatStore';
import type { DaomoEscort } from './daomo';
import type { MiefaMove } from './miefaCombatActions';
import { genuine, has, maxStage, noSpirit, price, shadowForecast, upkeep, used, type MiefaFight } from './miefaCombat';

export type DaomoFight={
  weapon?:string; awake:boolean; escort?:DaomoEscort; echo?:boolean; soloUsed?:boolean;
  target:string; layers:number; warning?:string; residual?:boolean; broken?:string; sealed?:boolean;
  defense?:string; repeated?:boolean; casting?:boolean;
  block?:{id:string;ratio:number}; passage?:{ids:string[];remaining:number;expires:number;source:string};
  smoke?:{domain:string;id:string}; shieldFor?:string; counter?:string;
  thunder?:string; charged?:string; pause?:number; keepOnly?:boolean;
  fear?:Combatant['status'][number]; obsession?:string; trapped?:number;
};
export type DaomoForecast={
  corruption:number; heart:number; ep:number; gain:number; shadow:number; authorization:string;
  protect:boolean; beneficiary?:string; release:boolean; stop?:boolean;
};
export const returnMoves=['回鞘','就地回鞘','自主收束','留一手','断后收势','应讯撤离','应讯回鞘'];
export const openMoves=['开路','开路·最后一人','独守'];
export const inPlay=(p?:Combatant):p is Combatant=>!!p && !p.left && p.curHp>0;
export const ailment=(t:Combatant,re:RegExp)=>t.status.some(v=>re.test(v.name));
export const decoy=(b:BattleState,t:Combatant)=>ailment(t,/镜像|替身|假身|分身|换壳|投降|退场|远离近战|脱离近战/) ||
  /镜像|投影|分身|替身|假身|化身|幻象/.test(b.initialState[t.id].name+(b.transientEntities[t.id]?.kind||''));
export const immune=(b:BattleState,t:Combatant)=>!!(t.controlWard || t.coreArmor || t.raidArmorDamage!=null ||
  ailment(t,/霸体|免控|免疫控制|不可打断|无法打断|强制阶段|阶段保护/) ||
  /不可打断|机械传动|强制阶段|不可中断/.test(t.charging?.name||'') ||
  b.initialState[t.id].bossPhases?.some(v=>!t.phasesFired?.includes(v.hpPct)));
export const soulDomain=(b:BattleState,t?:Combatant)=>b.activeArrays?.find(d=>d.ownerId===t?.id && d.affects==='enemy' &&
  d.roundsLeft>0 && (d.profile==='damage'||d.profile==='debuff') && /灵魂|魂域|魂力/.test(d.name+d.effectDesc));
export const unbreakable=(d:DomainState)=>/不可压制|无法压制|强制剧情|场景封印/.test(d.name+d.effectDesc);
export const isThunder=(text:string)=>/魂雷|雷属性|雷霆|雷击|暗雷|界雷|落雷|天雷|闪电/.test(text) && !/电弧|持续伤害/.test(text);
export function daomoEscorts(b:BattleState,a:Combatant) {
  const reg=a.miefa?.daomo?.escort;
  const items:{id:string;name:string}[]=[];
  function add(id?:string,name?:string) {
    if(!id || items.some(v=>v.id===id) || id.startsWith('MP_'))return;
    const c=b.participants[id];
    if(!id.startsWith('box-') && (!inPlay(c)||c.side!==a.side||decoy(b,c)))return;
    items.push({id,name:name||b.initialState[id]?.name||id});
  }
  add(reg?.targetId,reg?.name);add(reg?.secondId,reg?.secondName);
  add(a.id,'自己');
  for(const id of b.order)add(id);
  return items;
}
export function readyBlade(m:MiefaFight,a:Combatant) {
  return !noSpirit(m) && m.s.vessel==='blade' && m.report.spirit==='刃内' && has(m,'D2') && has(m,'D3') &&
    m.s.traits['本命已装备']!==0 && !ailment(a,/缴械|武器破损|武器离手|武器已损毁/);
}
function forecast(b:BattleState,a:Combatant,t:Combatant|undefined,name:string,cost:number,gain:number,protect:boolean,beneficiary?:string) {
  const m=a.miefa!,d=m.daomo!,r=m.report,p=m.plan;
  const release=returnMoves.includes(name),f=shadowForecast(m),fee=upkeep(m);
  const heartMode=release?'收势':p.heart;
  const shadow=heartMode==='魔影'?f.gain:0;
  const corruption=Math.min(100,r.corruption+gain+shadow);
  const crossing=r.corruption<=70 && corruption>70;
  const heart=f.left-(shadow?10:heartMode==='绝灭影'?(maxStage(m)?30:f.left):0);
  const ep=a.curEp-cost-(maxStage(m)?0:fee);
  const reason=heartMode!=='收势' && (!m.s.traits['第二心核']||m.s.qStage<13)?'须修成第十三课和第二心核':
    shadow && !f.canKeep?'须留 '+f.reserve+' 心核收招':heartMode==='绝灭影' && !f.canEnd || heart<0?'心核不足，请先调整维持':
    ep<0?'法力不足，请先调整维持':crossing && !shadow?'首次越线须第十三课、第二心核并维持魔影':'';
  // 授权只沿本次提交传入。换目标、换计划或回滚均不会从存档继承勾选。
  const authorization=crossing && !reason?JSON.stringify([b.battleId,b.round,b.turn,a.id,m.steps,
    name,t?.id,beneficiary,d.layers,d.target,d.weapon,r.corruption,r.heart,a.curEp,corruption,heart,ep,p]):'';
  return {reason,quote:{corruption,heart,ep,gain,shadow,authorization,protect,beneficiary,release} as DaomoForecast};
}
export function daomoMoves(b:BattleState,a:Combatant,t?:Combatant):MiefaMove[] {
  const m=a.miefa,d=m?.daomo;
  if(!m||!d||!inPlay(a)||a.id!=='B1'||m.s.route!=='daomo')return [];
  const r=m.report,p=m.plan,opts:MiefaMove[]=[],risk=r.corruption,may=has(m,'R2');
  const locked=b.participants[d.target];
  const lost=d.layers>0 && (!inPlay(locked)||decoy(b,locked));
  const escorts=daomoEscorts(b,a),chosen=p.escort||escorts[0]?.id;
  const absent=!escorts.some(v=>v.id===chosen);
  const alt=d.broken||d.target;
  const canStop=inPlay(locked)&&!lost&&genuine(b,a,locked)&&!locked.status.some(v=>v.combat?.cannotAct)&&
    (!locked.guardedBy||!inPlay(b.participants[locked.guardedBy]))&&
    !ailment(locked,/无敌|免疫伤害|不可选中/)&&readyBlade(m,a)&&!a.status.some(v=>v.combat?.silenced)&&
    has(m,'R3') && !d.keepOnly && !forecast(b,a,locked,'斩压',price(m.maxEp,6),4,false).reason;
  const once=(name:string)=>used(m,name)&&'本场已用';
  type Lock=string|false|undefined;
  function add(name:string,pct:number,gain:number,power:number,need:number,note:string,extra:Lock='',protect=false,enemy=!!power) {
    const cost=pct?price(m!.maxEp,pct):0;
    const {reason,quote}=forecast(b,a,t,name,cost,gain,protect,protect?chosen:undefined);
    const sheath=quote.release, requiresBlade=!sheath && !['压影出刀','执念','守关'].includes(name);
    const same=enemy && need>0;
    const before=enemy && (!inPlay(t)||t.side===a.side||b.initialState[t.id]?.side===a.side)?'请选择在场敌人':
      !enemy && t && t.id!==a.id?'仅能由本人发动':enemy && t && ailment(t,/投降|退场|不可选中|脱离近战|远离近战|已换壳/)?'敌人已脱离或投降':
      same && lost?'追逐残影，原目标已不在近战范围':same && t?.id!==d!.target?'须对上次接刀的同一实体使用':
      need>=0 && need!==d!.layers?'需要 '+need+' 层斩势':'';
    const lock=!inPlay(a)||a.charging?'蓄力中不能改招':a.status.some(v=>v.combat?.silenced)&&!sheath?'已沉默':
      a.status.some(v=>v.combat?.cannotAct)?'受控中，本手不能主动施招':
      d!.thunder && need>0?'未挡住原目标雷击，节奏已失':
      before || extra || (protect&&absent?'护送对象已离场，请重选':'') ||
      (requiresBlade&&!readyBlade(m!,a)?'须装备完好的本命武器，魔灵已醒且在刃内':'') ||
      (!power&&!sheath&&p.heart==='绝灭影'?'绝灭影须随攻击收招':'') || reason;
    if(name==='回鞘'||name==='应讯回鞘')quote.stop=!!(canStop && d!.layers===2 && m!.inShadow && m!.s.traits['意志试炼'] &&
      risk>=60 && risk<=70 && m!.s.qStage>=13 && !b.training && !b.context.arena);
    opts.push({name,cost,note,target:enemy?'enemy':'self',locked:lock||'',power,jumps:1,daomo:quote});
  }
  if(may) {
    const gap=lost && !d.keepOnly && !used(m,'余势') && has(m,'R3') && has(m,'R5');
    const close=d.layers>0 && !lost;
    if(d.residual||gap)add('就地回鞘',0,0,0,-1,'余势 · 失去目标，按一层减伤 20%。');
    if(close||d.keepOnly)add('回鞘',0,0,0,-1,'先收魔影，下一次直击减伤 '+(d.layers===2?35:20)+'%，与晶体层取高。');
    if(d.awake && risk<=70 && close && !d.keepOnly) {
      add('自主收束',0,0,0,2,'把本次回鞘的 35% 减伤移给同伴或登记目标。',once('自主收束')||chosen===a.id&&'须指定同伴或登记目标',true);
      if(risk>=40)add('留一手',0,0,0,-1,'主动回鞘，保留一层至下一手，只能向原目标续刀。',once('留一手'));
    }
    if(has(m,'断后收势'))add('断后收势',0,0,0,-1,'收魔影并掩护一人，信号已兑现时带人撤出。',chosen===a.id&&'请指定掩护对象',true);
    if(d.escort?.signal && r.daomo?.protected?.includes(d.escort.targetId)){
      add('应讯撤离',0,0,0,-1,'响应「'+d.escort.signal+'」，放弃击杀并带原对象撤离。',exitBlock(b,a));
      if(close)add('应讯回鞘',0,0,0,-1,'主动收刀并响应「'+d.escort.signal+'」，与原对象一起撤离。',exitBlock(b,a));
    }
    if((lost||d.broken)&&has(m,'合刃·不逐')&&alt)
      add('合刃·不逐',0,0,0,-1,'不追替身，留一层给核实后的原身或回鞘。',once('合刃·不逐')||!d.broken&&d.layers<2&&'须从两层势中留一层');
    add('借刃',4,6,1,0,'实接得一层，魔刃不会随本招发动。',d.sealed&&'本战已封刃'||!!d.pause&&d.pause>m.steps&&'刚替人承伤，下手不能借刃');
    add('续刀',0,0,1,1,'实接得两层。依出手后刀魔化追加削盾，最高为生命上限 8%。');
    if(has(m,'R3')) {
      add('斩压',6,4,1.3,2,'截断可中止的蓄力，否则封一次普通反击。'+(t&&immune(b,t)?'对方免控，本次只造成刀伤。':''));
      if(has(m,'破壁一刀'))add('破壁一刀',6,4,1.3,2,'将打断换作最多 12% 生命上限的额外削盾。',!t?.curShield&&'对方没有护盾');
      if(m.s.choice['研究·daomo']==='斩压·自研版')
        add('斩压·自研版',6,4,1.3,2,'以警示代替打断，护送对象下一次直击减伤 20%。',undefined,true);
    }
    if(has(m,'R5')) {
      const spent=openMoves.some(v=>used(m,v))&&'本场已经开路';
      add('开路',10,8,1.1,2,'为指定对象挡下一次普通拦截，至本人下一行动结束。',spent,true);
      if(has(m,'开路·最后一人'))add('开路·最后一人',10,8,1.1,2,'登记对象共挡一次拦截，成功后本战封刃。',spent||
        (!d.escort?.targetId || [d.escort.targetId,d.escort.secondId].some(id=>id&&!escorts.some(v=>v.id===id)))&&'须先登记在场撤离者');
      if(risk>=100)add('独守',10,8,1.1,2,'为一人挡两次普通拦截，留守一轮，本战封刃。',spent||!!(d.soloUsed||d.echo)&&'本世界独守机会已用',true);
    }
    if(has(m,'错拍回刀'))add('错拍回刀',0,0,1,2,'故意变拍，缴械一轮。',once('错拍回刀')||!d.repeated&&'须连续两刀接到相同防御'||
      t&&(immune(b,t)||b.initialState[t.id].artificial||ailment(t,/无武器|无法缴械/))&&'目标无法缴械');
    if(has(m,'承雷反斩'))add('承雷反斩',0,0,0,-1,'消耗一层迎击原目标的魂雷或雷属性直击。',once('承雷反斩')||(!close||d.keepOnly)&&'须有有效斩势');
    if(has(m,'黑蓝烟幕')) {
      const domain=soulDomain(b,t);
      add('黑蓝烟幕',8,6,0,2,'令敌对灵魂领域的下一次脉冲对一人失效。',once('黑蓝烟幕')||(!domain?'未发现可识别的敌对灵魂领域':unbreakable(domain)&&'此领域不可压制'),true,true);
    }
    if(risk>=71)add('执念',0,0,0,-1,'守住登记对象，推迟一次单体恐惧至本人下一手后。',once('执念')||!!d.echo&&'已将执念交还旧地回声',true);
    if(risk>=90)add('守关',0,0,0,2,'自己代挡一次正面攻击，随后一手禁借刃。',once('守关')||chosen===a.id&&'请指定保护对象',true);
  }
  if(p.heart==='魔影')add('压影出刀',0,0,1,-1,'维持魔影作一次近战主击，不计斩势。');
  return opts;
}
export function exitBlock(b:BattleState,a:Combatant) {
  const d=a.miefa?.daomo,e=d?.escort;
  if(!d||!e||!e.signal||!a.miefa?.report.daomo?.protected?.includes(e.targetId))return '尚未实际挡住拦截';
  if(b.raid||b.context.arena||b.training||ailment(a,/不可撤退|禁止撤离|场景封印/)||
    b.context.endConditions.some(text=>/不得撤离|不可撤退|禁止撤离|场景封印/.test(text)))return '此处不能撤离';
  if(!daomoEscorts(b,a).some(v=>v.id===e.targetId))return '登记对象已离场';
  if((d.trapped??0)>a.miefa.steps)return '独守尚需面对一轮追兵';
  if(!b.order.some(id=>inPlay(b.participants[id])&&genuine(b,a,b.participants[id])&&!decoy(b,b.participants[id])))return '没有同阶以上真实追兵';
  return '';
}
