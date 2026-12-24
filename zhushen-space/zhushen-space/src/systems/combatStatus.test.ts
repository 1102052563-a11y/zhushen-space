import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useCharacters, type Skill } from '../store/characterStore';
import { useCombat, type BattleState, type CombatStatBlock } from '../store/combatStore';
import { assembleBattle, settleAction, advanceTurn, statusForecast, actionTarget, previewTargets, tickRoundStart } from './combatEngine';
import { aggregateTriggers, parseCombatSpec, type CombatEffect, type TargetMode } from './combatTags';
import { recoverLife, specialAction, specialKit, specialBadges } from './combatSpecial';
import { statusChance } from './combatStatus';
import type { Rule } from './combatRuleParser';

const textSkill=(name:string,effect:string):Skill=>({id:name,name,desc:'',addedAt:1,level:'稀有',skillType:'主动',effect});
const cast=(name:string,effect:CombatEffect):Skill=>({...textSkill(name,''),duelRules:[{kind:'status',effect,cooldown:0}]});
const ordinary=(name:string,target:TargetMode,...effects:CombatEffect[]):Skill=>({
  ...textSkill(name,''),numeric:{kind:'skill',combat:{target,effects}},
});
const shrink=textSkill('挫刃','使目标攻击力降低30%，持续2回合');
const mist=textSkill('雾缚','有80%概率使敌方全体虚弱，持续2回合，受精神抗性影响');
const breakArmor=textSkill('裂痕','造成150%攻击伤害，并使目标防御降低20%，持续2回合');
const poison=cast('毒素',{tag:'poison',stacks:3,maxStacks:7});
const seal=textSkill('枯潮','令全体敌人禁疗2回合');
const cleanse=ordinary('净化','ally',{tag:'cleanse'});
const dispel=ordinary('驱散','enemy',{tag:'dispel'});
const heal=ordinary('治疗','ally',{tag:'heal',mult:1});
const ids=['B1','E1','E2'];
function battle(extra:Skill[]=[],passive:Rule[]=[],gear:Rule[]=[]){
  const skills=[...extra,shrink,mist,breakArmor,poison,seal,cleanse,dispel,heal];
  useCharacters.setState({characters:Object.fromEntries(ids.map(id=>[id,{id,skills,traits:[]}]))});
  const unit=(name:string,side:'player'|'enemy'):CombatStatBlock=>({
    name,side,level:15,tier:'二阶',bioStrength:'T2',
    attrs:{str:60,agi:60,con:60,int:60,cha:60,luck:60},patk:270,pdef:210,matk:270,mdef:210,maxHp:1200,maxEp:900,
    ...specialKit(side==='player' && passive.length?[{name:'天赋',duelRules:passive}]:[],
      side==='enemy' && gear.length?[{name:'装备',duelRules:gear}]:[]),
  });
  const s=assembleBattle({B1:unit('行者','player'),E1:unit('刀客','enemy'),E2:unit('剑客','enemy')},
    {reason:'状态',location:'雾港',rules:'duel-v2',training:true,endConditions:[]});
  s.order=[...ids];s.turn=0;s.battleId='status';
  return s;
}
function act(s:BattleState,skill?:Skill,target='E1',actor='B1'){
  return settleAction({state:s,actorId:actor,kind:skill?'skill':'attack',skillId:skill?.id,targetIds:[target]});
}
const hit=(s:BattleState,id:string)=>s.participants.B1.curHp-act(s,undefined,'B1',id).state.participants.B1.curHp;
const rot:Rule={kind:'status',effect:{tag:'corrosion',resistType:'none'},trigger:'onHit'};
beforeEach(()=>useCombat.getState().setConfig({sfxOn:false}));
afterEach(()=>{
  useCombat.setState(useCombat.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
});

describe('状态与目标',()=>{
  it('削攻仅改变所选目标的攻击档，不造成伤害，不产生直击被动',()=>{
    const s=battle([],[rot]),copy=structuredClone(s);
    expect(parseCombatSpec(shrink).effects).toEqual([{tag:'atkDown',target:'enemy',rate:.3,turns:2}]);
    expect(statusForecast(s,'B1','E2',shrink)).toMatchObject([{targetId:'E2',tag:'atkDown',chance:1,turns:2}]);
    expect(previewTargets(s,'B1','E2',shrink)).toEqual([]);
    expect(s).toEqual(copy);
    const t=act(s,shrink,'E2').state;
    expect(t.participants.E2.curHp).toBe(1200);
    expect(t.participants.E2.status).toMatchObject([{source:'B1',combat:{atkMult:-.3}}]);
    expect(hit(t,'E2')).toBeLessThan(hit(t,'E1'));
    expect(hit(t,'E1')).toBe(hit(s,'E1'));
    expect(specialAction(t,'B1',shrink)?.blocked).toMatch(/冷却/);
    expect(statusForecast(t,'B1','E2',shrink)).toEqual([]);
  });
  it('单独伤害栏与复合描述均保留150%倍率和20%减防；先伤害后破甲',()=>{
    for(const skill of [breakArmor,{...textSkill('斩','使目标防御降低20%，持续2回合'),damage:'攻击150%'}]){
      const s=battle([skill]);
      expect(parseCombatSpec(skill).effects).toMatchObject([{tag:'deal',mult:1.5},{tag:'defDown',rate:.2,turns:2}]);
      expect(specialAction(s,'B1',skill)).toBeUndefined();
      const t=act(s,skill).state;
      expect(t.participants.E1.curHp).toBeLessThan(1200);
      expect(t.participants.E1.status[0]?.combat?.defMult).toBe(-.2);
      expect(t.participants.E1.curHp-act(t).state.participants.E1.curHp).toBeGreaterThan(1200-act(s).state.participants.E1.curHp);
    }
  });
  it('群体精神对抗按目标计算，同一随机种子可重放，不提前透露成功与否',()=>{
    const s=battle();
    s.initialState.E2.attrs.cha=90;
    expect(actionTarget(mist,true)).toBe('allEnemy');
    const before=structuredClone(s);
    const odds=statusForecast(s,'B1','E1',mist);
    expect(odds).toMatchObject([{targetId:'E1',baseChance:.8,chance:.8},{targetId:'E2',baseChance:.8,chance:.736}]);
    expect(s).toEqual(before);
    let independent=false;
    for(let i=0;i<40&&!independent;i++){
      s.battleId='mist'+i;
      const t=act(s,mist).state;
      expect(t.statusEvents?.map(e=>e.chance)).toEqual([.8,.736]);
      expect(t.statusEvents).toEqual(act(s,mist).state.statusEvents);
      independent=new Set(t.statusEvents?.map(e=>e.kind)).size===2;
    }
    expect(independent).toBe(true);
    s.participants.E2.left=true;
    expect(statusForecast(s,'B1','E1',mist)).toHaveLength(1);
  });
  it('单体施加到无效目标不支付、群体禁疗支付一次，每人独立计时与净化',()=>{
    const s=battle(),bad=act(s,shrink,'B1').state;
    expect(bad.participants).toEqual(s.participants);
    const t=act(s,seal).state;
    expect(t.participants.B1.curEp).toBe(900-specialAction(s,'B1',seal)!.epCost);
    expect(t.specialEvents?.map(e=>e.targetId)).toEqual(['E1','E2']);
    expect(specialBadges(t,'E1').join()).toContain('剩 2 次行动');
    const u=advanceTurn(advanceTurn(t));
    expect(u.participants.E1.ruleMarks?.[0].left).toBe(1);
    expect(u.participants.E2.ruleMarks?.[0].left).toBe(2);
    u.participants.E1.curHp=500;
    expect(act(u,heal,'E1','E2').state.participants.E1.curHp).toBe(500);
    const v=act(u,cleanse,'E1','E2').state;
    expect(v.participants.E1.ruleMarks).toEqual([]);
    expect(v.participants.E2.ruleMarks).toHaveLength(1);
  });
  it('后手一回合虚弱能覆盖下一手，施法者给自己增益不在本手扣时',()=>{
    const weaken=cast('弱化',{tag:'weak',turns:1}),buff=cast('强化',{tag:'atkUp',rate:.2,turns:1});
    const s=battle([weaken,buff]);
    s.order=['E1','E2','B1'];s.turn=2;
    const t=advanceTurn(act(s,weaken).state);
    expect(t.participants.E1.status[0]?.durationTurns).toBe(1);
    expect(hit(t,'E1')).toBeLessThan(hit(s,'E1'));
    expect(advanceTurn(t).participants.E1.status).toEqual([]);
    const v=advanceTurn(act(s,buff,'B1').state);
    expect(v.participants.B1.status[0]?.durationTurns).toBe(1);
    expect(advanceTurn(advanceTurn(advanceTurn(v))).participants.B1.status).toEqual([]);
  });
  it('抵抗主属性区分物理、毒素、精神和诅咒，明确必中忽略属性',()=>{
    const s=battle(),me=s.initialState.B1,enemy=s.initialState.E1;
    const odds=(tag:CombatEffect['tag'])=>statusChance({tag,chance:.6},me,enemy).chance;
    enemy.attrs.con=120;
    expect(odds('poison')).toBeLessThan(.6);
    expect(odds('silence')).toBe(.6);
    me.attrs.str=180;
    expect(odds('weak')).toBeGreaterThan(.6);
    enemy.attrs.cha=120;
    expect(odds('wound')).toBeLessThan(.6);
    expect(statusChance({tag:'stun',resistType:'none'},me,enemy).chance).toBe(1);
  });
});


describe('叠层、清除和被动',()=>{
  it('中毒连施三层再三层，逐轮按剩余层数伤害并衰减，叠加不超过上限',()=>{
    const s=battle(),t=act(act(s,poison).state,poison).state;
    const c=t.participants.E1;
    expect(c.status).toMatchObject([{combat:{poisonStacks:6,stacks:6}}]);
    const unit=c.status[0].combat!.poisonUnit!;
    t.round++;tickRoundStart(t);
    expect(c.curHp).toBe(1200-unit*6);
    expect(c.status[0].combat).toMatchObject({poisonStacks:5,stacks:5});
    expect(statusForecast(t,'B1','E1',poison)).toMatchObject([{stacks:5,nextStacks:7}]);
    expect(act(t,poison).state.participants.E1.status[0].combat?.poisonStacks).toBe(7);
  });
  it.each(['refresh','stack','strongest','independent'] as const)('按配置执行 %s',mode=>{
    const a=cast('重破',{tag:'defDown',stackMode:mode,turns:2,rate:.25});
    const b=cast('轻破',{tag:'defDown',stackMode:mode,turns:1,rate:.15});
    const t=act(act(battle([a,b]),a).state,b).state;
    const effects=t.participants.E1.status;
    expect(effects.map(e=>e.combat?.defMult)).toEqual(
      mode==='independent'?[-.25,-.15]:mode==='strongest'?[-.25]:mode==='stack'?[-.3]:[-.15]);
    expect(effects[0].durationTurns).toBe(mode==='refresh'?1:2);
    if(mode==='strongest')expect(t.statusEvents?.[0].kind).toBe('kept');
    if(mode==='independent')expect(advanceTurn(advanceTurn(t)).participants.E1.status).toHaveLength(1);
  });
  it('驱散只清增益，净化只清可移除减益，覆盖禁疗和减疗',()=>{
    const curse=cast('烙印',{tag:'wound',rate:.4,turns:3,removable:false});
    const blessing=cast('祝福',{tag:'defUp',rate:.2,target:'self',turns:2});
    let s=battle([curse,blessing]);
    s=act(act(act(s,curse).state,poison).state,seal).state;
    s=act(s,blessing,'E1','E1').state;
    s=act(s,dispel).state;
    expect(s.statusEvents?.map(e=>e.kind)).toEqual(['dispelled']);
    expect(s.participants.E1.status).toHaveLength(2);
    s=act(s,cleanse,'E1','E2').state;
    expect(s.statusEvents).toMatchObject([{kind:'cleansed',tag:'poison'}]);
    expect(s.participants.E1.ruleMarks).toEqual([]);
    expect(s.participants.E1.status).toMatchObject([{combat:{removable:false}}]);
    s.participants.E1.curHp=500;
    recoverLife(s,s.participants.E1,100,1200);
    expect(s.participants.E1.curHp).toBe(560);
  });
  it('同一自然语言天赋只生成一个命中事件，多段攻击不重复施毒',()=>{
    const trait={name:'淬毒',effect:'攻击命中后使目标中毒3层'};
    const combo=ordinary('连击','enemy',{tag:'deal',mult:.5,times:3},{tag:'deal',mult:.5});
    const s=battle([combo]);
    Object.assign(s.initialState.B1,specialKit([trait]),{triggers:aggregateTriggers([trait])});
    expect(s.initialState.B1.specials).toHaveLength(1);
    const t=act(s,combo).state;
    expect(t.statusEvents).toMatchObject([{kind:'applied',stacks:3,targetId:'E1'}]);
    expect(t.participants.E1.status[0].combat?.poisonStacks).toBe(3);
  });
  it('群攻触发全体减益时，每名敌人仅结算一次；单体击杀不转移被动',()=>{
    const aoe=ordinary('横斩','allEnemy',{tag:'deal',mult:.5});
    const s=battle([aoe],[{kind:'status',trigger:'onHit',effect:{tag:'poison',target:'allEnemy',stacks:2}}]);
    expect(act(s,aoe).state.statusEvents?.map(e=>[e.targetId,e.stacks])).toEqual([['E1',2],['E2',2]]);
    const t=battle([],[rot]);
    t.participants.E1.curHp=1;
    expect(act(t).state.participants.E2.status).toEqual([]);
  });
  it('装备受击后给攻击者上状态，不命中不触发；既有显式触发器保留 once',()=>{
    const s=battle([],[],[{kind:'status',trigger:'onHurt',effect:{tag:'weak',turns:2}}]);
    s.initialState.B1.triggers=[{on:'onHit',effect:{tag:'poison',stacks:2},once:true}];
    const t=act(s).state;
    expect(t.participants.B1.status[0].combat?.weak).toBe(true);
    expect(t.participants.E1.status[0].combat?.poisonStacks).toBe(2);
    expect(act(t).state.participants.E1.status[0].combat?.poisonStacks).toBe(2);
    s.participants.E1.curShield=999;
    expect(act(s).state.participants.B1.status).toEqual([]);
  });
  it('已免疫控制时预览成功率为零，实战也拒绝连续眩晕',()=>{
    const stun=cast('震荡',{tag:'stun',turns:1});
    const s=battle([stun]);
    s.participants.E1.controlWard=true;
    expect(statusForecast(s,'B1','E1',stun)[0].chance).toBe(0);
    expect(act(s,stun).state.statusEvents?.[0].kind).toBe('immune');
  });
});

describe('腐败之触',()=>{
  it('逐层减防，三层减疗，五层按最大生命引爆，绕过护盾后清空，治疗恢复正常',()=>{
    let s=battle([],[rot]);
    for(let i=1;i<5;i++){
      expect(statusForecast(s,'B1','E1')[0]).toMatchObject({stacks:i-1,nextStacks:i});
      s=act(s).state;
      expect(s.participants.E1.status).toMatchObject([{combat:{defMult:-.08*i,healingReduction:i>=3?.5:0}}]);
      const t=s.participants.E1,before=t.curHp;
      recoverLife(s,t,100,1200);
      expect(t.curHp-before).toBe(i>=3?50:100);
      if(i>=3)expect(s.statusEvents?.at(-1)).toMatchObject({kind:'healReduced',hp:50});
    }
    s.participants.E1.curShield=2000;
    const old=s.participants.E1.curHp;
    expect(statusForecast(s,'B1','E1')[0]).toMatchObject({stacks:4,nextStacks:5});
    const result=act(s),t=result.state.participants.E1;
    expect(t.status).toEqual([]);
    expect(t.curShield).toBeGreaterThan(0);
    expect(t.curHp).toBe(old-144);
    expect(result.state.statusEvents).toMatchObject([{kind:'burst',before:4,stacks:5,hp:144}]);
    recoverLife(result.state,t,100,1200);
    expect(t.curHp).toBe(old-44);
  });
  it('腐败致命引爆仍经过免死与复活，清除后重新计数',()=>{
    const s=battle([],[{...rot,effect:{tag:'corrosion',stacks:5}} as Rule],[{kind:'deathWard',uses:1,turns:0},{kind:'revive',uses:1,hpRate:.3}]);
    Object.assign(s.participants.E1,{curHp:40,curShield:2000});
    const t=act(s);
    expect(t.defeated).toEqual([]);
    expect(t.state.participants.E1.curHp).toBe(1);
    const u=act(t.state);
    expect(u.defeated).toEqual([]);
    expect(u.state.participants.E1.curHp).toBe(360);
    expect(u.state.participants.E1.status).toEqual([]);
  });
});

describe('施加时机与实际承受者',()=>{
  it('单独的目标栏也能声明群体范围，阵营冲突不扣费',()=>{
    const group={...shrink,target:'allEnemy'}, bad={...shrink,target:'self'};
    const s=battle([group]);
    expect(actionTarget(group,true)).toBe('allEnemy');
    expect(statusForecast(s,'B1',undefined,group)).toHaveLength(2);
    expect(specialAction(s,'B1',bad)?.pending).toBe(true);
    expect(actionTarget({...seal,target:'敌方全体'},true)).toBe('allEnemy');
  });
  it('受击反制在攻击者出手后才挂上，下一次行动前不会消失',()=>{
    const s=battle([],[],[{kind:'status',trigger:'onHurt',effect:{tag:'weak',turns:1}}]);
    const next=advanceTurn(advanceTurn(advanceTurn(act(s).state)));
    expect(next.participants.B1.status).toMatchObject([{durationTurns:1,combat:{weak:true}}]);
    expect(advanceTurn(next).participants.B1.status).toEqual([]);
  });
  it('护卫代挡附带破甲，目标被打倒也不把破甲转给旁人',()=>{
    const s=battle();
    s.participants.E1.guardedBy='E2';
    const t=act(s,breakArmor).state;
    expect(t.participants.E1.status).toEqual([]);
    expect(t.participants.E2.status[0].combat?.defMult).toBe(-.2);
    delete s.participants.E1.guardedBy;
    s.participants.E1.curHp=1;
    expect(act(s,breakArmor).state.participants.E2.status).toEqual([]);
  });
  it('每轮固定燃烧数值从效果中读取，持续伤害显示来源并计入施术者伤害',()=>{
    const fire=cast('火种',{tag:'burn',flat:12,turns:1});
    const s=act(battle([fire]),fire).state;
    s.round++;tickRoundStart(s);
    expect(s.participants.E1.curHp).toBe(1188);
    expect(s.participants.B1.stats?.dealt).toBe(12);
    expect(s.participants.E1.status).toEqual([]);
    expect(s.log.at(-1)?.text).toContain('燃烧');
    expect(s.log.at(-1)?.narration).toContain('12');
  });
});
