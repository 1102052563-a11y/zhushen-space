import { beforeEach, describe, expect, it } from 'vitest';
import { useCharacters, type Skill } from '../store/characterStore';
import { type CombatStatBlock, type BattleState, useCombat } from '../store/combatStore';
import { newMolian, type MolianState, type MolianRoute } from './molian';
import { assembleBattle, settleAction, previewTargets } from './combatEngine';
import { MOLIAN_PREFIX, molianMoves, molianReports, molianStatus, type MolianPlan } from './molianCombat';
import { prepareMolianPlan } from './combatPower';
import { recoverLife } from './combatSpecial';

const block=(name:string):CombatStatBlock=>({
  side:name==='B1'||name==='P'?'player':'enemy',name,level:80,tier:'八阶',bioStrength:'',
  patk:20,pdef:0,matk:20,mdef:0,maxHp:1000,maxEp:500,
  attrs:{str:10,agi:name==='B1'?15:10,con:10,int:name==='B1'?25:15,cha:10,luck:0},
});
function game(route:MolianRoute='blood',extra:Partial<MolianState>={},duel=false) {
  const nodes=['A0','A1','A3','B1','B3','B4','C1','C3','C4','D1','D3','E1','E3','F1','F3','G1',route+'.E',route+'.F',route+'.G'];
  const input={...newMolian(),route,nodes,stage:14,fire:14,weaponReady:true,eligible:true,...extra};
  const b=assembleBattle({B1:{...block('B1'),molianInput:input},E:block('E'),G:block('G'),P:block('P')},
    {reason:'守城',location:'城门',endConditions:[],rules:duel?'duel-v2':undefined});
  b.battleId='fixed';b.order=['B1','E','G','P'];b.turn=0;
  return b;
}
const ml=(b:BattleState)=>b.participants.B1.molian!;
const me=(b:BattleState)=>b.participants.B1;
function act(b:BattleState,name:string,id='E',patch:Partial<MolianPlan>={}){
  const state=structuredClone(b);
  Object.assign(ml(state).plan,patch);
  const move=molianMoves(state,me(state),state.participants[id]).find(v=>v.name===name);
  expect(move,name).toBeDefined();expect(move?.locked,name+' '+move?.locked).toBeFalsy();
  const out=settleAction({state,actorId:'B1',kind:'skill',skillId:MOLIAN_PREFIX+name,targetIds:[id]});
  expect(out.skipped,out.logLines.join('/')).toBeFalsy();return out.state;
}
function incoming(state:BattleState,id='B1',skillId?:string){
  return settleAction({state,actorId:'E',kind:skillId?'skill':'attack',skillId,targetIds:[id]}).state;
}
const spell=(id:string,element?:string):Skill=>({id,name:id,skillType:'主动',level:'Lv.1',addedAt:1,effect:'',desc:'',
  numeric:{kind:'skill',element,combat:{target:'enemy',effects:[{tag:'deal',mult:1}]}}});
beforeEach(()=>{
  useCharacters.setState({characters:{E:{id:'E',skills:[spell('风旋'),spell('火弹','fire')],traits:[]}}});
  useCombat.getState().setConfig({sfxOn:false});
});
describe('魔镰正式战斗',()=>{
  it('猎迹只在原目标重逢时复用身份，无血样、旧挂钩或其他目标的斩杀资格',()=>{
    const pursuit={world:'任务世界',id:'E',name:'E'};
    const b=game('hunt',{pursuit});
    expect(ml(b).seen).toEqual(['E']);
    expect(ml(b).report.usedPursuit).toBe(true);
    expect(ml(b).main).toBeUndefined();
    expect(ml(b).sample).toBeUndefined();
    expect(ml(game('hunt',{pursuit:{...pursuit,name:'另一个人'}})).seen).toEqual([]);
    expect(ml(game('hunt',{pursuit:{...pursuit,id:'P'}})).seen).toEqual([]);
    expect(ml(game('dance',{pursuit})).seen).toEqual([]);
  });
  it('回手给治疗上限，复盘记录真实行动且不会写回原快照',()=>{
    const before=game('dance');
    me(before).curHp=800;
    const held=act(before,'挂镰');
    expect(molianMoves(held,me(held),held.participants.P).find(v=>v.name==='钩援')?.note).toContain('40 点');
    const open=act(held,'魔镰·瞬时');
    const result=act(open,'魔镰之舞·刃吻');
    expect(ml(result).report.review).toContain('刃吻高血线');
    expect(ml(open).report.review).toBeUndefined();
  });
  it('无资格、持镰失效、演练与旧战斗',()=>{
    const b=game('blood',{eligible:false});
    expect(me(b).molian).toBeUndefined();expect(b.initialState.B1.molianInput).toBeUndefined();
    const out=settleAction({state:b,actorId:'B1',kind:'skill',skillId:MOLIAN_PREFIX+'挂镰',targetIds:['E']});
    expect(out.skipped).toBe(true);expect(out.state.participants.E.curHp).toBe(1000);
    const x=game('hunt',{weaponReady:false});
    expect(molianMoves(x,me(x),x.participants.E).every(m=>m.locked)).toBe(true);
    x.training=true;expect(molianReports(x,'player')).toEqual([]);
  });
  it.each([false,true])('普通/对决实击与预览无副作用 %s',duel=>{
    const b=game('blood',{},duel),original=structuredClone(b);
    const preview=previewTargets(b,'B1','E');
    const actual=settleAction({state:b,actorId:'B1',kind:'attack',targetIds:['E']}).state;
    expect(b).toEqual(original);expect(preview[0].hpLoss).toBe(1000-actual.participants.E.curHp);
    expect(ml(actual).sample).toBe('E');
    const hook=act(b,'挂镰');expect(ml(hook).main).toBe('E');
    const fire=act(hook,'收镰','B1');expect(ml(fire).will).toBe(1);
    me(fire).curHp=500;
    const healed=act(fire,'黑焰自疗','B1');expect(me(healed).curHp).toBe(560);
    expect(ml(healed).will).toBe(0);expect(ml(fire).will).toBe(1);
  });
  it('实际承伤、纯护盾、镰影、无血不串血样',()=>{
    const b=game();b.participants.E.guardedBy='G';
    expect(ml(act(b,'挂镰')).sample).toBe('G');
    b.participants.G.curShield=300;
    const t=act(b,'挂镰');expect(ml(t).main).toBe('G');expect(ml(t).sample).toBeUndefined();
    expect(ml(act(game(),'能量镰影')).sample).toBeUndefined();
    const rock=game();rock.initialState.E.artificial=true;
    expect(ml(act(rock,'挂镰')).sample).toBeUndefined();
  });
  it('真实汲取、续口、停汲和本源被夺只各算一次',()=>{
    const b=game('blood',{origin:100});me(b).curHp=700;
    b.initialState.E.molianTags=['魔灵附刃'];
    const t=act(act(b,'挂镰'),'魔镰·瞬时','E',{drain:'取样开启'});
    expect(me(t).curHp).toBe(720);expect(ml(t).report.sourceLost).toBe(0);
    const u=incoming(incoming(t));expect(ml(u).report.sourceLost).toBe(10);
    ml(u).will=1;
    const v=act(u,'守钩','B1',{drain:'续第三口'});
    expect(ml(v).portions).toBe(1);expect(ml(v).will).toBe(0);
    const x=act(v,'收镰','B1');expect(ml(x).report.healed).toBe(40);expect(ml(x).drain).toBeUndefined();
    expect(molianReports(x,'player')[0].victory).toBe(true);
  });
  it('生命过滤取实损，汲血同轮不叠',()=>{
    const b=game();me(b).curHp=800;
    const t=act(act(b,'挂镰'),'回割');
    expect(me(t).curHp).toBeGreaterThan(800);expect(ml(t).sample).toBeUndefined();
    const u=act(act(b,'挂镰'),'回割','E',{drain:'取样开启'});
    expect(me(u).curHp).toBe(820);
  });
  it('蓄力被截、护人、元素白名单、反噬和替身',()=>{
    const b=act(game(),'挂镰');
    b.participants.E.charging={name:'斩',targetIds:['B1'],skillId:'x',turnsLeft:1,turnsTotal:2,epPerTurn:1};
    const t=act(b,'截势');expect(ml(t).will).toBe(1);expect(ml(t).breach).toBe('E');
    const u=act(t,'黑焰替身','B1');expect(me(incoming(u)).curHp).toBe(900);
    const shield=act(act(game(),'挂镰'),'钩援','P');
    expect(ml(incoming(shield,'P')).will).toBe(1);
    const fire=game();me(fire).defending=true;
    expect(ml(incoming(fire,'B1','火弹')).report.marks).toContain('元素反噬');
    expect(ml(incoming(fire,'B1','风旋')).report.marks).not.toContain('元素反噬');
  });
  it.each([799,800,801])('刃吻精确边界 %i',hp=>{
    const b=act(act(game('dance'),'挂镰'),'魔镰·瞬时');b.participants.E.curHp=hp;
    const t=act(b,'魔镰之舞·刃吻');
    expect(t.participants.E.curHp===0).toBe(hp>800);expect(ml(t).report.executions).toBe(hp>800?1:0);
  });
  it('护卫、首领锁与护盾优先于高血斩杀',()=>{
    const t=act(act(game('dance'),'挂镰'),'魔镰·瞬时');
    t.participants.E.guardedBy='G';
    const v=act(t,'魔镰之舞·刃吻');expect(v.participants.G.curHp).toBe(1000);
    delete t.participants.E.guardedBy;t.participants.E.curShield=100;
    expect(act(t,'魔镰之舞·刃吻').participants.E.curHp).toBe(t.participants.E.curHp);
    t.participants.E.curShield=0;t.initialState.E.molianTags=['首领'];
    expect(act(t,'魔镰之舞·刃吻').participants.E.curHp).toBeGreaterThanOrEqual(t.participants.E.curHp-80);
  });
  it('回响实际预判、禁疗与冻结解控',()=>{
    const t=act(game('dance'),'挂镰','E',{read:'直接攻击'});
    expect(ml(t).echo).toBe(20);
    const u=incoming(t);expect(ml(u).echo).toBe(60);
    const v=act(u,'回响·禁疗','B1');me(v).curHp=300;recoverLife(v,me(v),50,1000);
    expect(me(v).curHp).toBe(300);
    const frozen=act(game('dance'),'灵魂狩猎');expect(ml(frozen).frozen).toBe('E');
    expect(ml(incoming(frozen)).frozen).toBeUndefined();
  });
  it('双挂同体，查明真身后可远杀',()=>{
    const b=act(game('hunt'),'辨迹');
    const t=act(act(act(b,'挂镰'),'副镰'),'交叉回钩');
    expect(ml(t).breach).toBe('E');expect(ml(t).sub).toBeUndefined();
    expect(act(t,'隔空索命').participants.E.curHp).toBe(0);
    expect(molianStatus(t,me(t)).join('/')).toContain('查明');
  });
  it('真品五眼主动取血、两次强取拒主',()=>{
    let b=game('blood',{relicOn:true,adapt:2,eyes:5,overdrawn:true});
    ml(b).will=3;
    for(let i=0;i<5;i++)b=act(b,'挂镰','E',{eye:'以血开眼'});
    expect(ml(b).eyes).toBe(5);expect(ml(b).sample).toBeUndefined();
    const c=act(b,'五眼·强取');expect(ml(c).report.refusal).toBe(true);expect(me(c).curHp).toBe(850);
  });
  it('世界处置要经过来源、剥离、授权和不可逆支出',()=>{
    const b=game('blood');b.initialState.E.molianTags=['不灭特性','可根除','可切断联系'];
    ml(b).will=3;
    const t=act(act(act(b,'辨迹'),'切断再生'),'分辨宿主');
    const x=act(t,'存在斩杀');expect(x.participants.E.curHp).toBe(0);
    expect(ml(x).report.eradicated).toBe('E');expect(ml(x).will).toBe(0);
    const y=act(t,'向光');expect(y.participants.E.left).toBe(true);expect(ml(y).report.severed).toBe('E');
    expect(y.participants.E.curHp).toBeGreaterThan(0);
  });
  it.each(['blood','dance','hunt'] as const)('实战不借招，训练场 %s 限用一次且不出战报',route=>{
    const raw=game(route), actor=ml(raw).s;
    actor.route=undefined;actor.stage=3;actor.fire=3;actor.nodes=actor.nodes.filter(v=>!v.includes('.'));
    actor.trial={id:route+'.try1',title:'空庭',text:'演练',round:1,token:'token'};
    const build=(training:boolean)=>assembleBattle({B1:{...block('B1'),molianInput:actor},E:block('E')},{reason:'课业',location:'空庭',endConditions:[],training});
    const real=build(false);
    expect(ml(real).s.route).toBeUndefined();
    const demo=build(true);
    expect(ml(demo).s.route).toBe(route);
    const opening=act(demo,'挂镰'),loan=route==='blood'?'汲血·守势':route==='hunt'?'副镰':'回响·候招';
    const plan=route==='blood'?{drain:'取样开启'}:route==='dance'?{read:'直接攻击'}:{};
    const after=act(opening,loan,route==='blood'?'B1':'E',plan);
    expect(ml(after).loanE).toBe(true);
    expect(molianReports(after,'player')).toEqual([]);
    expect(actor.evidence).toEqual([]);expect(actor.route).toBeUndefined();
  });
  it('打断与封源分别影响下一次行动和本场治疗',()=>{
    const b=act(game(),'挂镰');
    b.participants.E.charging={name:'炮',skillId:'炮',targetIds:['B1'],turnsLeft:1,turnsTotal:1,epPerTurn:1};
    expect(act(b,'截势').participants.E.charging).toBeUndefined();
    const x=game('hunt');x.initialState.E.molianTags=['不灭特性'];ml(x).will=2;
    const t=act(act(act(x,'辨迹'),'切断再生'),'封源');
    const hp=t.participants.E.curHp;recoverLife(t,t.participants.E,80,1000);
    expect(t.participants.E.curHp).toBe(hp);expect(ml(t).report.sealed).toBe('E');
    expect(ml(t).report.eradicated).toBeUndefined();
  });
  it('普通战斗相同名称的非职业技能仍可施展',()=>{
    const b=assembleBattle({B1:block('B1'),E:block('E')},{location:'营地',reason:'交手',endConditions:[]});
    const sk=spell('挂镰');useCharacters.setState({characters:{B1:{id:'B1',skills:[sk],traits:[]}}});
    const result=settleAction({state:b,actorId:'B1',kind:'skill',skillId:sk.id,targetIds:['E']});
    expect(result.state.participants.E.curHp).toBeLessThan(1000);
    expect(me(result.state).molian).toBeUndefined();expect(molianReports(result.state,'player')).toEqual([]);
  });
  it('选项只写本手新快照，不在操作前扣费',()=>{
    const b=game('dance');b.stage='awaiting_player';
    useCombat.getState().setConfig({autoBattle:false});useCombat.getState().setBattle(b);
    prepareMolianPlan(b,'B1',{read:'直接攻击'});
    expect(ml(b).plan.read).toBe('不押');
    expect(ml(useCombat.getState().battle!).plan.read).toBe('直接攻击');
    expect(me(b).curEp).toBe(500);
  });
});
