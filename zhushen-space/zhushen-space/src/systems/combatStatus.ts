import type { CombatEffect, CombatTag, TargetMode } from './combatTags';
import { TAG_REGISTRY } from './combatTags';
import {sealWardReady,wardSealStatus} from './sealCombatWard';
import type { Combatant, CombatStatBlock, BattleState } from '../store/combatStore';
import type { StatusEffect, CombatStatusMod } from '../store/playerStore';

export type StatusEvent = {
  kind:'applied'|'resisted'|'burst'|'cleansed'|'dispelled'|'healReduced'|'immune'|'kept';
  actorId:string; targetId:string; tag:string; name:string; stacks:number; before:number;
  hp?:number; turns?:number; chance?:number; sourceName?:string;
};
export type StatusPrediction = {
  targetId:string; tag:string; name:string; chance:number; baseChance:number; school:string;
  description:string; stacks:number; nextStacks:number; turns?:number;
};
export interface StatusTemplate {
  name:string; emoji:string; tone:'buff'|'debuff'; effect:string; rounds?:number; mod:CombatStatusMod; toEnemy:boolean;
}
type School = NonNullable<CombatEffect['resistType']>;
const schools:Record<School,string>={physical:'物理',poison:'毒素',mental:'精神',curse:'诅咒',element:'元素',none:'无抗性判定'};
const defaults:Partial<Record<CombatTag,School>>={
  weak:'physical',vulnerable:'curse',sunder:'physical',atkDown:'physical',defDown:'physical',corrosion:'poison',
  bleed:'physical',wound:'curse',poison:'poison',burn:'element',stun:'physical',taunt:'mental',silence:'mental',
};
export function isStatusTag(tag:CombatTag) {
  return defaults[tag]!=null || ['strength','dexterity','regen','thorns','atkUp','defUp'].includes(tag);
}
const pct=(n:number)=>Number((n*100).toFixed(1))+'%';
const diff=(x:number,y:number)=> (x-y)/Math.max(1,x+y);

// 同档属性相等时保持技能标称概率。主对抗占 32 个百分点，敏捷与幸运各至多 8 和 5 个百分点。
export function statusChance(effect:CombatEffect,a:CombatStatBlock,b:CombatStatBlock) {
  const baseChance=Math.max(0,Math.min(1,effect.chance??1));
  const key:School=a.side===b.side?'none':effect.resistType??defaults[effect.tag]??'none';
  const x=a.attrs,y=b.attrs;
  if(key==='none'||baseChance===0)return {baseChance,chance:baseChance,school:schools[key]};
  const main=key==='physical'?diff(x.str,y.con):key==='poison'?diff(x.int,y.con):
    key==='mental'?diff(x.cha,y.cha):key==='curse'?diff(x.int,y.cha):diff(x.int,(y.con+y.int)/2);
  const d=.32*main+.08*diff(x.agi,y.agi)+.05*diff(x.luck,y.luck);
  const chance=Math.round(Math.min(1,Math.max(baseChance*.25,baseChance+d))*1000)/1000;
  return {baseChance,chance,school:schools[key]};
}

export function statusTargetIds(state:BattleState,actorId:string,effect:CombatEffect,mode?:TargetMode,pick?:string) {
  const me=state.participants[actorId];
  const target=effect.target??mode??(TAG_REGISTRY[effect.tag].tone==='buff'?'self':'enemy');
  if(!me||me.left||me.curHp<=0)return [];
  if(target==='self')return [actorId];
  const friend=target==='ally'||target==='allAlly';
  const ready=state.order.filter(id=>{
    const t=state.participants[id];
    return t && !t.left && t.curHp>0 && (t.side===me.side)===friend;
  });
  if(target==='allAlly'||target==='allEnemy'||target==='all')return ready;
  if(pick&&ready.includes(pick))return [pick];
  return friend?[actorId]:ready.slice(0,1);
}

export function extraTemplate(e:CombatEffect,atk:number):StatusTemplate|null {
  const def=TAG_REGISTRY[e.tag], stacks=Math.max(1,e.stacks??1);
  const rate=Math.min(1,Math.max(0,e.rate??(e.tag==='wound'?.5:e.tag==='bleed'?.08:.1))*stacks);
  const capped=Math.min(.9,rate);
  const buff=def.tone==='buff';
  const make=(mod:CombatStatusMod,effect:string,rounds=e.turns??2):StatusTemplate=>({
    name:def.label,emoji:def.emoji,tone:buff?'buff':'debuff',effect,rounds,mod,toEnemy:!buff,
  });
  switch(e.tag) {
    case 'atkDown':return make({atkMult:-capped},'攻击降低 '+pct(capped));
    case 'defDown':return make({defMult:-capped},'防御降低 '+pct(capped));
    case 'atkUp':return make({atkMult:rate},'攻击提高 '+pct(rate));
    case 'defUp':
      if (e.mitigation) return { ...make({ damageReduction: capped }, '受到伤害降低 ' + pct(capped)), name: '减伤' };
      return make({defMult:rate},'防御提高 '+pct(rate));
    case 'wound':return make({healingReduction:rate},'受到治疗减少 '+pct(rate));
    case 'bleed':{
      const loss=Math.max(1,Math.round(atk*rate));
      return make({dotPerRound:loss},'每轮流血损失 '+loss+' HP');
    }
    case 'corrosion':return {...make({defMult:-.08*stacks,healingReduction:stacks>=3?.5:0},
      '防御降低 '+pct(.08*stacks)+(stacks>=3?'，受到治疗减半':'')+'，5 层引爆'),rounds:undefined};
    default:return null;
  }
}
function potency(mod:CombatStatusMod){
  return (mod.damageReduction ?? 0) + Math.abs(mod.atkMult??0)+Math.abs(mod.defMult??0)+(mod.dotPerRound??0)+(mod.hotPerRound??0)+
    (mod.poisonUnit??0)*(mod.poisonStacks??0)+(mod.healingReduction??0)+(mod.thorns??0)+
    (mod.strengthStacks??0)+(mod.dexterityStacks??0);
}
function layers(v?:StatusEffect){return v?(v.combat?.poisonStacks??v.combat?.stacks??1):0;}
function modeFor(e:CombatEffect) {
  if(e.tag==='corrosion')return 'stack';
  if(e.tag==='weak'||e.tag==='vulnerable'||e.tag==='taunt'||e.tag==='stun'||e.tag==='silence')return 'refresh';
  return e.stackMode??(e.tag==='poison'?'stack':e.tag==='sunder'?'strongest':'refresh');
}
export function applyDuelStatus(state:BattleState,actorId:string,targetId:string,e:CombatEffect,sourceName:string,
  template:(e:CombatEffect)=>StatusTemplate|null,rng:()=>number,probe:boolean,lines:string[],
  burst:(damage:number)=>number) {
  const target=state.participants[targetId],a=state.initialState[actorId],b=state.initialState[targetId];
  if(!a||!b||!target||target.left||target.curHp<=0)return false;
  const tag=e.tag, mode=modeFor(e), reg=TAG_REGISTRY[tag];
  const same = target.status.filter(s => {
    if (tag === 'defUp' && !!s.combat?.damageReduction !== !!e.mitigation) return false;
    return s.combat?.tag === tag || (!s.combat?.tag && s.name === reg.label);
  });
  const prev=mode==='independent'?undefined:same[0];
  const before=layers(prev);
  const max=tag==='corrosion'?5:Math.max(1,Math.min(99,e.maxStacks??(tag==='poison'?15:99)));
  const level=tag==='weak'||tag==='vulnerable'?1:Math.max(1,e.stacks??1);
  const next=Math.min(max,level+(mode==='stack'?before:0));
  const tpl=template({...e,stacks:tag==='weak'||tag==='vulnerable'?e.stacks:next});
  if(!tpl)return false;
  const resist=statusChance(e,a,b);
  const immune=!!(tpl.mod.cannotAct && target.controlWard);
  const dragon=a.side!==b.side && resist.school!==schools.none && target.status.some(s=>s.id==='alchemy:龙之力');
  const chance=immune?0:dragon?Math.round(resist.chance*800)/1000:resist.chance;
  const stacks=next;
  const periodic=!!(tpl.mod.dotPerRound || tpl.mod.hotPerRound || tpl.mod.poisonStacks);
  let turns=tag==='poison'?e.turns:tpl.rounds;
  if(turns!=null)turns=Math.max(1,Math.min(tpl.mod.cannotAct?2:99,turns));
  const oldLife=prev?.durationTurns;
  if(mode==='stack' && oldLife && turns){
    const left=periodic ? oldLife-(state.round-(prev?.startTurn??state.round)):oldLife;
    turns=Math.max(left,turns);
  }
  const base={tag,actorId,targetId,sourceName,before,stacks,name:tpl.name,turns,chance};
  const emit=(kind:StatusEvent['kind'],hp?:number)=>(state.statusEvents??=[]).push({...base,kind,hp});
  const willBurst=tag==='corrosion'&&next>=5;
  const kept=!!prev && mode==='strongest' && (prev.combat?.potency??potency(prev.combat??{}))>potency(tpl.mod);
  const full=mode==='independent' && same.length>=Math.min(12,e.maxStacks??8);
  const detail=immune?'连续眩晕免疫':kept?'已有更强效果':full?'已达独立层数上限':willBurst?
    '清空腐败，引爆 '+Math.round(b.maxHp*.12)+' 点真实伤害':tpl.effect;
  if(probe){
    if(!kept&&!full&&chance>0&&sealWardReady(state,actorId,targetId,e)){
      (state.statusOdds??=[]).push({targetId,tag,name:tpl.name,...resist,chance:0,description:'一人庭可隔绝本次异常',stacks:before,nextStacks:before,turns});
      if(chance>=1)wardSealStatus(state,actorId,targetId,e,lines);
      return false;
    }
    (state.statusOdds??=[]).push({targetId,tag,name:tpl.name,...resist,chance,description:detail,
      stacks:before,nextStacks:kept?before:next,turns});
    // 不展示本手未发生的掷骰结果。确定触发的效果仍参与后续伤害试算。
    if(chance<1)return false;
  }
  const intro=a.name+'「'+sourceName+'」 → '+b.name+'【'+tpl.name+'】';
  const odds=resist.school+' '+pct(resist.baseChance)+' → '+pct(chance);
  if(immune){emit('immune');lines.push(intro+' 刚恢复行动，抵抗了连续眩晕。');return false;}
  if(chance<=0 || (chance<1 && rng()>=chance)){
    emit('resisted');lines.push(intro+' 未生效（'+odds+'）。');return false;
  }
  if(kept||full){emit('kept');lines.push(intro+' '+detail+'。');return false;}
  if(wardSealStatus(state,actorId,targetId,e,lines)){emit('immune');return false;}
  if(prev)target.status=target.status.filter(s=>s!==prev);
  if(willBurst){
    const lost=burst(Math.max(1,Math.round(b.maxHp*.12)));
    emit('burst',lost);
    lines.push(intro+' 达到 5 层，引爆并清空，造成 '+lost+' 点真实伤害（最大生命的 12%）。');
    return true;
  }
  const mod:CombatStatusMod={...tpl.mod,tag,actionTimed:!periodic,sourceName,stacks:next,maxStacks:max,
    stackMode:mode,potency:potency(tpl.mod),removable:e.removable!==false};
  // 反击时才附加给攻击者的减益，同样要保留到其下一次行动。
  if(!periodic && state.order[state.turn]===targetId)mod.grantedToSelf=state.round;
  if(mod.poisonStacks){
    if(prev && mode==='stack')mod.poisonUnit=Math.max(mod.poisonUnit??1,prev.combat?.poisonUnit??1);
    tpl.effect='每层每轮损失 '+mod.poisonUnit+' HP，逐轮减少 1 层';
  }
  const effects=state.statusEvents?.length??0;
  target.status.push({
    id:'effect_'+state.round+'_'+state.turn+'_'+targetId+'_'+tag+'_'+effects+'_'+target.status.length,
    name:tpl.name,emoji:tpl.emoji,tone:tpl.tone,type:tpl.tone==='buff'?'增益':'减益',source:actorId,
    startTurn:state.round,durationTurns:turns,addedAt:Date.now(),combat:mod,effect:tpl.effect,
  });
  emit('applied');
  lines.push(intro+' '+(mode==='stack'?before+' → '+next+' 层，':'')+tpl.effect+
    (turns!=null && turns<90?'，持续 '+turns+(periodic?' 轮':' 次目标行动'):'')+
    (chance<1||resist.baseChance!==chance?'（'+odds+'）':'')+(mod.removable===false?(tpl.tone==='buff'?'，不可驱散':'，不可净化'):'')+'。');
  return true;
}

export function removeStatuses(state:BattleState,c:Combatant,actorId:string,debuff:boolean) {
  const count=c.status.length;
  c.status=c.status.filter(s=>{
    const match=debuff?s.tone==='debuff'||!!s.combat?.cannotAct:s.tone==='buff';
    if(!match || s.combat?.removable===false)return true;
    if(state.rules)(state.statusEvents??=[]).push({kind:debuff?'cleansed':'dispelled',actorId,targetId:c.id,
      tag:s.combat?.tag??s.name,name:s.name,stacks:0,before:layers(s),sourceName:s.combat?.sourceName});
    return false;
  });
  return count-c.status.length;
}

export function reduceHealing(state:BattleState,c:Combatant,amount:number,max:number){
  const strongest=c.status.reduce<StatusEffect|undefined>((best,s)=>
    (s.combat?.healingReduction??0)>(best?.combat?.healingReduction??0)?s:best,undefined);
  if(!strongest||c.curHp>=max || c.curHp<=0)return amount;
  const scaled=Math.max(0,Math.round(amount*(1-Math.min(1,strongest.combat!.healingReduction!))));
  const lost=Math.min(max-c.curHp,amount)-Math.min(max-c.curHp,scaled);
  if(lost>0)(state.statusEvents??=[]).push({kind:'healReduced',tag:strongest.combat?.tag??strongest.name,name:strongest.name,
    actorId:strongest.source??c.id,targetId:c.id,hp:lost,stacks:layers(strongest),before:layers(strongest)});
  return scaled;
}

