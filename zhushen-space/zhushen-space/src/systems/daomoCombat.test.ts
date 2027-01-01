import { beforeEach, describe, expect, it } from 'vitest';
import { useCharacters, type Skill } from '../store/characterStore';
import { type CombatStatBlock, type BattleState, useCombat } from '../store/combatStore';
import { newMiefa, type MiefaCombatInput } from './miefa';
import { miefaMoves } from './miefaCombatActions';
import { makeMiefaFight, miefaReports } from './miefaCombat';
import { assembleBattle, settleAction, tickRoundStart, advanceTurn } from './combatEngine';
import { daomoSkills } from './daomo';
import { applyCombatHand } from './combatTurns';
import { pickEnemyAction } from './enemyAI';
import { prepareMiefaPlan } from './combatPower';

const kit=():MiefaCombatInput=>({
  state:{...newMiefa(),route:'daomo',vessel:'blade',qStage:14,heart:100,done:['try.daomo'],
    traits:{第二心核:1,意志试炼:1},daomo:{revealed:true,awake:true,
      escort:{targetId:'box-30',trialId:'test',signal:'三声钟',name:'信匣',secondId:'box-31',secondName:'担架'}},
    trial:{token:'test',id:'test',text:'',title:'',round:1}},
  day:1,charId:'B1',bladeReady:true,nodes:['A0','C1','D2','D3','R2','R3','R5'],
  skills:[...daomoSkills,'断后收势','错拍回刀'],daomoWorld:'城门',
});
function block(name:string,side:CombatStatBlock['side']):CombatStatBlock{
  return {name,side,level:155,tier:'无上之境',bioStrength:'',patk:100,pdef:0,matk:100,mdef:0,
    attrs:{str:10,agi:10,con:10,int:10,cha:10,luck:0},maxHp:20000,maxEp:1000};
}
function game(input=kit(),duel=false){
  const b=assembleBattle({B1:{...block('本人','player'),miefaInput:input},G:block('护士','player'),
    E:block('守门人','enemy'),F:block('守门人','enemy')},{reason:'守城',location:'城门',endConditions:[],rules:duel?'duel-v2':undefined});
  b.order=['B1','E','F','G'];b.battleId='test';b.turn=0;b.stage='awaiting_player';
  return b;
}
const mf=(b:BattleState)=>b.participants.B1.miefa!;
const dm=(b:BattleState)=>mf(b).daomo!;
const report=(b:BattleState)=>mf(b).report.daomo!;
const move=(b:BattleState,name:string,id='E')=>miefaMoves(b,b.participants.B1,b.participants[id]).find(v=>v.name===name)!;
const act=(state:BattleState,name:string,id='E',itemId?:string)=>settleAction({
  state,actorId:'B1',kind:'skill',targetIds:[id],skillId:'mf:'+name,itemId,
}).state;
const attack=(state:BattleState,actorId='E',id='B1',skillId?:string)=>settleAction({
  state,actorId,kind:skillId?'skill':'attack',targetIds:[id],skillId,
}).state;
const two=(b=game())=>act(act(b,'借刃'),'续刀');
const stance=(b:BattleState,layer=2)=>Object.assign(dm(b),{target:'E',layers:layer});
const status=(name:string)=>({id:name,name,addedAt:1,tone:'debuff' as const,startTurn:1});
const thunder:Skill={id:'雷',name:'魂雷',desc:'',effect:'',addedAt:1,skillType:'法术',level:'Lv.10',numeric:{kind:'skill',combat:{target:'enemy',effects:[{tag:'deal',mult:1}]}}};
const fear:Skill={...thunder,id:'怕',name:'单体恐惧',numeric:{kind:'skill',combat:{target:'enemy',effects:[{tag:'stun',turns:1}]}}};
beforeEach(()=>{
  useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]},E:{id:'E',skills:[thunder,fear],traits:[]}}});
  useCombat.getState().setConfig({sfxOn:false,autoBattle:false});
});
describe('刀魔主道与风险账本',()=>{
  it('同名技能、未定道、别的主道或访客都不能生成刀魔行动及战报',()=>{
    for(const which of ['旧档','其他主道','访客']){
      const input=kit();
      if(which==='旧档')input.state.done=[];
      if(which==='其他主道')input.state.route='jizhi';
      if(which==='访客')input.charId='MP_1';
      expect(makeMiefaFight(input,'id',1000).daomo).toBeUndefined();
      const b=game(input);
      expect(b.participants.B1.miefa?.report.daomo).toBeUndefined();
      expect(miefaMoves(b,b.participants.B1).some(v=>v.daomo)).toBe(false);
    }
  });
  it('五阶至七阶按生效节点开招，破损、离手、消化均禁止借刃',()=>{
    const b=game(),m=mf(b);
    m.nodes=m.nodes.filter(k=>!['R3','R5'].includes(k));m.skills=[];
    expect(move(b,'借刃').locked).toBe('');
    expect(move(b,'斩压')).toBeUndefined();expect(move(b,'开路')).toBeUndefined();
    m.nodes.push('R3');expect(move(b,'斩压')).toBeDefined();
    m.nodes.push('R5');expect(move(b,'开路')).toBeDefined();
    m.ready=false;expect(move(b,'借刃').locked).toBeTruthy();
    m.ready=true;m.report.digestDays=1;expect(move(b,'借刃').locked).toBeTruthy();
    m.report.digestDays=0;b.participants.B1.status.push(status('缴械'));
    expect(move(b,'借刃').locked).toBeTruthy();
  });
  it('设计战例，5 手 65 心核 180 EP，收刀及撤离各有实绩',()=>{
    let b=game();mf(b).plan.mode='常态';mf(b).plan.heart='魔影';
    const expected=[14,22,38,52,60];
    for(const [i,n] of ['借刃','续刀','开路','借刃','续刀'].entries()){
      b=act(b,n);
      expect(mf(b).report).toMatchObject({corruption:expected[i],heart:100-13*(i+1)});
      if(i===2)b=attack(b);
    }
    expect(report(b).protected).toEqual(['box-30']);
    expect(b.participants.B1.curEp).toBe(820);
    mf(b).plan.mode='关';mf(b).plan.heart='收势';
    expect(move(b,'回鞘','B1').daomo?.stop).toBe(true);
    b=act(b,'回鞘','B1');
    expect(mf(b).report).toMatchObject({heart:35,corruption:60,daomo:{stopped:true}});
    b=act(b,'应讯撤离','B1');
    expect(b.retreat).toBe(true);
    expect(miefaReports(b,null)[0].daomo).toMatchObject({responded:true,escaped:true,safe:true,alive:true,world:'城门',trialId:'test'});
    b.training=true;expect(miefaReports(b,null)).toEqual([]);
  });
  it('64+6 和 66+4 到 70 可逆，开路 56+8+8 须按本手签字，换招、换计划或取消不扣费',()=>{
    const b=game();mf(b).report.corruption=64;
    expect(mf(act(b,'借刃')).report.corruption).toBe(70);
    stance(b);mf(b).report.corruption=66;
    expect(mf(act(b,'斩压')).report.corruption).toBe(70);
    mf(b).report.corruption=56;mf(b).plan.heart='魔影';mf(b).plan.mode='常态';
    expect(move(b,'斩压').daomo?.corruption).toBe(68);
    const auth=move(b,'开路').daomo!.authorization;
    expect(auth).toBeTruthy();expect(move(b,'开路').daomo).toMatchObject({corruption:72,ep:900,heart:87});
    mf(b).plan.consent=true;
    expect(act(b,'开路')).toEqual(b);expect(act(b,'开路','E',auth)).toEqual(b);
    mf(b).plan.consent=false;
    expect(act(b,'开路','F',auth)).toEqual(b);
    const crossed=act(b,'开路','E',auth);
    expect(mf(crossed).report.corruption).toBe(72);expect(dm(crossed).awake).toBe(false);
    expect(report(crossed)).toMatchObject({crossed:true,actions:[{before:56,after:72,authorized:true}]});
    mf(b).plan.heart='收势';expect(mf(act(b,'开路')).report.corruption).toBe(64);
  });
  it('未凝聚第二心核，不能尝试越线，自动不会支付魔影或生成主动证据',()=>{
    const b=game();mf(b).s.qStage=5;mf(b).s.traits={};mf(b).report.corruption=66;
    expect(act(b,'借刃')).toEqual(b);mf(b).plan.heart='魔影';expect(act(b,'借刃')).toEqual(b);
    const s=two();mf(s).report.corruption=62;mf(s).plan.heart='魔影';mf(s).inShadow=true;
    const after=settleAction({state:s,actorId:'B1',kind:'defend',automatic:true,targetIds:[]}).state;
    expect(mf(after).report.corruption).toBe(62);expect(report(after).stopped).toBeFalsy();
    expect(dm(after).layers).toBe(0);
  });
  it('心核 42 无法维持双开，43 正好，33 能付完绝灭影；法力不足时不扣任何维持费',()=>{
    const b=game();mf(b).plan.mode='常态';mf(b).plan.heart='魔影';mf(b).report.heart=42;
    expect(act(b,'借刃')).toEqual(b);
    mf(b).report.heart=43;expect(mf(act(b,'借刃')).report.heart).toBe(30);
    mf(b).report.heart=33;mf(b).plan.heart='绝灭影';
    expect(mf(act(b,'借刃')).report.heart).toBe(0);
    b.participants.B1.curEp=39;expect(act(b,'借刃')).toEqual(b);
  });
  it('越线授权无效不推进实际回合，不使用道具或留下撤销记录',()=>{
    const b=game();mf(b).plan.heart='魔影';mf(b).report.corruption=64;
    useCombat.getState().setBattle(b);
    applyCombatHand(b,'B1',{kind:'skill',skillId:'mf:借刃',targetIds:['E']});
    expect(useCombat.getState().battle).toBe(b);
    applyCombatHand(b,'B1',{kind:'skill',skillId:'mf:借刃',targetIds:['E'],itemId:move(b,'借刃').daomo!.authorization});
    expect(mf(useCombat.getState().battle).report.corruption).toBe(78);
  });
});
describe('主段实接与反制',()=>{
  it('同名不同编号不可借势，守卫与镜像不会帮忙叠层，余势只可原地回鞘',()=>{
    let b=act(game(),'借刃');expect(dm(b).layers).toBe(1);
    expect(act(b,'续刀','F')).toEqual(b);
    b.participants.E.guardedBy='F';
    b=act(b,'续刀');
    expect(dm(b)).toMatchObject({layers:0,target:'',residual:true});
    expect(b.participants.F.curHp).toBe(20000);
    b=act(b,'就地回鞘','B1');expect(dm(b).block?.ratio).toBe(.2);
    b.participants.E.status.push(status('替身'));
    expect(dm(act(b,'借刃')).layers).toBe(0);
  });
  it('主段最多一层，纯盾可接；没有挂载魔刃或重复燃能',()=>{
    const b=game();b.initialState.B1.passive={extraHits:3};mf(b).plan.blade=true;mf(b).plan.mode='常态';
    b.participants.E.curHp=3000;b.participants.E.curShield=2000;
    const one=act(b,'借刃'),result=act(one,'续刀');
    expect(dm(one).layers).toBe(1);expect(dm(result).layers).toBe(2);
    expect(mf(result).report.burned).toBe(480);
    expect(mf(result).report.executions).toBe(0);
    expect(result.participants.E.curShield).toBeLessThanOrEqual(1500);
    expect(result.participants.E.curHp).toBeGreaterThan(0);
    expect(dm(attack(result,'B1','E')).layers).toBe(0);
  });
  it.each([[0,2],[20,4],[40,6],[60,8],[100,8]])('续刀以支付后 %i%% 档削盾 %i%%，溢出不伤生命',(risk,pct)=>{
    const b=game();stance(b,1);mf(b).report.corruption=risk;b.participants.E.curShield=8000;
    const base=attack(b,'B1','E').participants.E.curShield,after=act(b,'续刀');
    expect(base-after.participants.E.curShield).toBe(200*pct);
    b.participants.E.curShield=300;expect(act(b,'续刀').participants.E.curHp).toBe(20000);
  });
  it('斩压打断蓄力，免控保留蓄力，破壁把打断换成削盾',()=>{
    const b=two();b.participants.E.charging={name:'秘术',skillId:'x',turnsLeft:1,turnsTotal:2,targetIds:['B1'],epPerTurn:1};
    expect(act(b,'斩压').participants.E.charging).toBeUndefined();
    b.participants.E.status.push(status('霸体'));expect(act(b,'斩压').participants.E.charging).toBeDefined();
    b.participants.E.curShield=6000;
    const result=act(b,'破壁一刀');
    expect(result.participants.E.curShield).toBeLessThan(3600);expect(result.participants.E.charging).toBeDefined();
  });
  it('相同防御才有错拍，普通反击可被斩压阻止',()=>{
    const b=game(kit(),true);b.participants.E.defending=true;
    const x=two(b);expect(move(x,'错拍回刀').locked).toBe('');
    expect(act(x,'错拍回刀').participants.E.status.some(s=>s.name.includes('缴械'))).toBe(true);
    x.participants.E.stance='counter';expect(act(x,'斩压').participants.B1.curHp).toBe(20000);
  });
  it('回鞘只抵挡下一次直击，晶体层取高；清醒可转交或留一层',()=>{
    const b=two();mf(b).plan.crystal=true;mf(b).report.corruption=50;
    const ret=act(b,'回鞘','B1');const guarded=attack(ret);
    expect(guarded.participants.B1.curEp).toBe(ret.participants.B1.curEp);
    expect(dm(guarded).block).toBeUndefined();expect(mf(guarded).plan.crystal).toBe(true);
    const kept=act(b,'留一手','B1');expect(dm(kept).layers).toBe(1);
    expect(dm(act(kept,'续刀')).layers).toBe(2);
    mf(b).plan.escort='G';const ally=act(b,'自主收束','B1');
    expect(dm(ally).block?.id).toBe('G');
    expect(attack(ally,'E','G').participants.G.curHp).toBeGreaterThan(attack(b,'E','G').participants.G.curHp);
  });
  it('承雷反斩只能挡原目标的直击，失手失势；烟幕只跳过被保护者一次魂域脉冲',()=>{
    const b=two(),armed=act(b,'承雷反斩','B1');
    const success=attack(armed,'E','B1','雷');
    expect(dm(success).charged).toBe('E');expect(dm(success).layers).toBe(1);
    expect(dm(attack(attack(armed),'B1','E')).layers).toBe(0);
    b.activeArrays=[{ownerId:'E',side:'enemy',name:'灵魂领域',id:'soul',profile:'damage',amountPerRound:100,
      roundsLeft:3,ownerName:'守门人',emoji:'',effectDesc:'灵魂压制',affects:'enemy'}];
    const smoke=act(b,'黑蓝烟幕');tickRoundStart(smoke);
    expect(smoke.participants.B1.curHp).toBe(20000);expect(smoke.participants.G.curHp).toBe(19900);
    tickRoundStart(smoke);expect(smoke.participants.B1.curHp).toBe(19900);
    b.activeArrays[0].effectDesc='不可压制';expect(act(b,'黑蓝烟幕')).toEqual(b);
  });
  it('完全刀魔可独守两次，最后一人共享一次拦截，封刃与本世界限制保留',()=>{
    const b=two();mf(b).report.corruption=100;
    const solo=act(b,'独守');expect(report(solo).solo).toBe(true);
    const defended=attack(attack(solo));expect(defended.participants.B1.curHp).toBe(20000);
    expect(attack(defended).participants.B1.curHp).toBeLessThan(20000);expect(move(defended,'借刃').locked).toBeTruthy();
    dm(b).soloUsed=true;expect(move(b,'独守').locked).toBeTruthy();
    const last=attack(act(b,'开路·最后一人'));
    expect(report(last).protected).toEqual(['box-30','box-31']);expect(dm(last).sealed).toBe(true);
  });
  it('守关代挡与延迟恐惧不会变成无敌或永久免控',()=>{
    const b=two();mf(b).report.corruption=91;mf(b).plan.escort='G';
    const guarded=attack(act(b,'守关','B1'),'E','G');
    expect(guarded.participants.G.curHp).toBe(20000);expect(guarded.participants.B1.curHp).toBeLessThan(20000);
    expect(move(guarded,'借刃').locked).toBeTruthy();
    const armed=act(b,'执念','B1');const delayed=attack(armed,'E','B1','怕');
    expect(dm(delayed).fear).toBeDefined();
    const result=advanceTurn(attack(delayed,'B1','E'));
    expect(result.participants.B1.status.some(s=>s.combat?.cannotAct)).toBe(true);
  });
  it('不逐与余势二选一，替身没有离开前不能续刀，核实后只能接回原目标',()=>{
    const b=two();b.participants.E.status.push(status('换壳'));
    const lost=attack(b,'F','B1');
    expect(dm(lost)).toMatchObject({residual:true,broken:'E',layers:0});
    const paused=act(lost,'合刃·不逐','B1');
    expect(dm(paused).layers).toBe(1);expect(dm(paused).residual).toBeFalsy();
    expect(move(paused,'回鞘','B1').locked).toBe('');
    expect(act(paused,'续刀')).toEqual(paused);
    paused.participants.E.status=[];
    expect(act(paused,'续刀','F')).toEqual(paused);
    expect(dm(act(paused,'续刀')).layers).toBe(2);
  });
  it('没有可执行的斩压就没有停手见证，强控和过期操作不能代替本人',()=>{
    const b=two();mf(b).report.corruption=60;mf(b).inShadow=true;
    b.participants.B1.curEp=0;
    expect(report(act(b,'回鞘','B1')).stopped).toBeFalsy();
    b.participants.B1.status.push({...status('麻痹'),combat:{cannotAct:true}});
    const skipped=attack(b,'B1','E');
    expect(dm(skipped).layers).toBe(0);expect(report(skipped).stopped).toBeFalsy();
    expect(act(skipped,'回鞘','B1')).toEqual(skipped);
  });
  it('正式守门委托优先拦截登记同伴，双人共用一次，死亡者不能交付',()=>{
    const input=kit();input.state.daomo!.escort!.targetId='G';
    const b=two(game(input,true));b.context.daomoGate='E';
    const open=act(b,'开路·最后一人');
    const choice=pickEnemyAction(open,'E');
    expect(choice).toMatchObject({kind:'attack',targetIds:['G']});
    const hit=attack(open,'E','G');
    expect(report(hit).protected).toEqual(['G','box-31']);expect(dm(hit).passage).toBeUndefined();
    hit.participants.G.curHp=0;
    expect(miefaReports(hit,'player')[0].daomo?.safe).toBe(false);
    expect(move(hit,'应讯撤离','B1').locked).toBeTruthy();
  });
  it('执念改守另一人会断势，自研斩压须实际减伤才能记成功',()=>{
    const b=game();mf(b).report.corruption=100;
    const guarded=two(act(b,'执念','B1'));
    useCombat.getState().setBattle(guarded);
    prepareMiefaPlan(guarded,'B1',{escort:'G'});
    expect(dm(useCombat.getState().battle).layers).toBe(0);
    mf(guarded).s.choice['研究·daomo']='斩压·自研版';
    const warn=act(guarded,'斩压·自研版');
    expect(report(warn).actions.at(-1)).toMatchObject({success:false,cost:60});
    expect(report(attack(warn)).actions.at(-1)?.success).toBe(true);
  });
  it('独守后须先留在门外一轮，已消耗的旧地回声不会再次授予执念',()=>{
    const b=two();mf(b).report.corruption=100;
    const solo=attack(act(b,'独守'));
    expect(settleAction({state:solo,kind:'flee',actorId:'B1',targetIds:[]}).state).toEqual(solo);
    const next=settleAction({state:solo,kind:'defend',actorId:'B1',targetIds:[]}).state;
    expect(move(next,'应讯撤离','B1').locked).toBe('');
    dm(b).echo=true;
    expect(move(b,'执念','B1').locked).toBeTruthy();expect(move(b,'独守').locked).toBeTruthy();
  });
});
