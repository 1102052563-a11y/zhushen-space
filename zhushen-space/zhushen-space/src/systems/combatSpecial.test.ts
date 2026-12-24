import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { useCharacters, type Skill } from '../store/characterStore';
import { useCombat, type BattleState, type CombatStatBlock } from '../store/combatStore';
import { useItems } from '../store/itemStore';
import { assembleBattle, settleAction, advanceTurn, checkEnd, previewTargets, effectiveSkillCost, actionTarget, buildCombatant, tickRoundStart } from './combatEngine';
import { specialAction, specialKit, specialBadges } from './combatSpecial';
import { applyCharacterCommands,parseAllCharCommands } from './stateParser';
import { applyCombatHand } from './combatTurns';
import type { Rule } from './combatRuleParser';

const ward:Rule={kind:'deathWard',uses:1,turns:1};
const revive:Rule={kind:'revive',uses:1,hpRate:.3};
const convert:Rule={kind:'convert',rate:.3};
const shield:Rule={kind:'manaShield',rate:.5};
const skill=(name:string,rule?:Rule,effect=''):Skill=>({
  id:name,name,level:'稀有',skillType:'主动',desc:'',effect,addedAt:1,
  ...(rule?{numeric:{kind:'skill' as const,combat:{rules:[rule]}}}:{}),
});
const exchange=skill('血祭',{kind:'exchange',hpRate:.15,epRate:.35,cooldown:3});
const vague=skill('歧义',undefined,'扣血回蓝');
const inferred=skill('血契',undefined,'消耗10%最大生命，恢复20%最大法力');
const lock=skill('凝时',{kind:'lock',turns:1});
const suppress=skill('封印',{kind:'antiRevive',turns:3});
const ignore=skill('绝命',{kind:'ignoreWard',turns:3});
const noHeal=skill('禁药',{kind:'healBlock',turns:2});
const heal:Skill={...skill('救助'),numeric:{kind:'skill',combat:{target:'self',effects:[{tag:'heal',mult:1}]}}};
const cleanse:Skill={...skill('驱邪'),numeric:{kind:'skill',combat:{target:'self',effects:[{tag:'cleanse'}]}}};
const execute:Skill={...skill('处决'),numeric:{kind:'skill',combat:{target:'enemy',effects:[{tag:'execute',mult:1}]}}};
function fighter(side:'player'|'enemy',rules:Rule[]):CombatStatBlock {
  const abilities=rules.map((r,i)=>({name:r.kind+i,numeric:{kind:'talent',combat:{rules:[r]}}}));
  return {name:side==='player'?'行者':'剑客',side,level:15,tier:'二阶',bioStrength:'T2',
    attrs:{str:60,agi:60,con:60,int:60,cha:60,luck:0},patk:270,pdef:210,matk:270,mdef:210,maxHp:1200,maxEp:900,...specialKit(abilities)};
}
function arena(self:Rule[]=[],others:Rule[]=[]){
  const s=assembleBattle({B1:fighter('player',self),E:fighter('enemy',others)},
    {reason:'规则测试',location:'长桥',rules:'duel-v2',training:true,endConditions:[]});
  s.order=['B1','E']; s.battleId='fixed';
  return s;
}
const hit=(s:BattleState,id='E',sk?:Skill)=>settleAction({state:s,actorId:id,kind:sk?'skill':'attack',skillId:sk?.id,
  targetIds:[id==='E'?'B1':'E']});
const act=(s:BattleState,sk:Skill)=>hit(s,'B1',sk);
beforeEach(()=>{
  const kit=(id:string)=>({id,skills:[exchange,vague,inferred,lock,suppress,ignore,noHeal,heal,cleanse,execute],traits:[]});
  useCharacters.setState({characters:{B1:kit('B1'),E:kit('E')}});
  useCombat.getState().setConfig({sfxOn:false});
});
afterEach(()=>{
  useCharacters.setState(useCharacters.getInitialState());
  useItems.setState(useItems.getInitialState());
  useCombat.setState(useCombat.getInitialState());
});
describe('特殊能力 · 预览与支付',()=>{
  it('以最大值计算，支持零法力发动，代价不被锁血或护盾抵扣，不触发回澜',()=>{
    const s=arena([ward,convert,shield]);
    Object.assign(s.participants.B1,{curHp:600,curEp:0,curShield:900,ruleMarks:[{kind:'lock',left:2,source:'B1',name:'凝时'}]});
    expect(actionTarget(exchange,true)).toBe('self');
    expect(effectiveSkillCost(exchange,900,s.initialState.B1)).toBe(0);
    const before=structuredClone(s);
    expect(specialAction(s,'B1',exchange)).toMatchObject({epCost:0,hpCost:180,epGain:315,cooldown:3});
    expect(previewTargets(s,'B1',undefined,exchange)).toEqual([]);
    expect(s).toEqual(before);
    const t=act(s,exchange).state;
    expect(t.participants.B1).toMatchObject({curHp:420,curEp:315,curShield:900});
    expect(t.specialEvents?.map(e=>e.kind)).toEqual(['exchange']);
    expect(t.participants.E.curHp).toBe(1200);
    expect(advanceTurn(advanceTurn(t)).participants.B1.cooldowns[exchange.id]).toBe(3);
    expect(specialAction(t,'B1',exchange)?.blocked).toMatch(/冷却/);
  });
  it.each([[180,0,'生命不足'],[10,0,'生命不足'],[1000,900,'法力已满']] as const)('不允许支付 %i HP / %i EP', (curHp,curEp,reason)=>{
    const s=arena([ward,revive]); Object.assign(s.participants.B1,{curHp,curEp});
    expect(specialAction(s,'B1',exchange)?.blocked).toContain(reason);
    const t=act(s,exchange).state;
    expect(t.participants).toEqual(s.participants);
    expect(t.specialEvents?.[0].kind).toBe('blocked');
  });
  it('旧档明文自动解析，回蓝不溢出，未知能力不变成普攻或治疗',()=>{
    const s=arena();Object.assign(s.participants.B1,{curHp:121,curEp:875});
    const t=act(s,inferred).state;
    expect(t.participants.B1).toMatchObject({curHp:1,curEp:900});
    expect(t.specialEvents?.[0]).toMatchObject({hp:120,ep:25});
    expect(specialAction(s,'B1',vague)?.pending).toBe(true);
    expect(act(s,vague).state.participants).toEqual(s.participants);
  });
  it('待适配的技能不占用一手，且不误触发回合奖励',()=>{
    const s=arena();s.participants.B1.curEp=100;
    s.initialState.B1.triggers=[{on:'turnStart',chance:1,effect:{tag:'restore',flat:100}}];
    useCombat.setState({battle:s});
    applyCombatHand(s,'B1',{kind:'skill',skillId:vague.id,targetIds:[]});
    expect(useCombat.getState().battle).toBe(s);
    expect(s.participants.B1.curEp).toBe(100);
    expect(s.log).toHaveLength(0);
  });
  it('先消耗普通护盾，再用法力盾，按实际失血回蓝',()=>{
    const s=arena([convert,shield]);Object.assign(s.participants.B1,{curShield:80,curEp:100});
    const p=previewTargets(s,'E','B1')[0];
    expect(p).toMatchObject({hpLoss:50,shieldLoss:80});
    expect(p.specialEvents?.map(v=>[v.kind,v.ep])).toEqual([['manaShield',50],['convert',15]]);
    expect(hit(s).state.participants.B1).toMatchObject({curHp:1150,curShield:0,curEp:65});
    s.participants.B1.curShield=300;
    expect(hit(s).state.specialEvents).toHaveLength(0);
  });
  it('法力盾以剩余法力为限，同类转化取最高且不会递归',()=>{
    const s=arena([convert,{kind:'convert',rate:.5},shield]);
    s.participants.B1.curEp=20;
    const u=hit(s).state;
    expect(u.participants.B1).toMatchObject({curHp:1040,curEp:80});
    expect(u.specialEvents).toHaveLength(2);
  });
});
describe('特殊能力 · 致命判定及阻断',()=>{
  it('锁血、免死、持续不死、复活依次生效；预览、读档不会偷用次数',()=>{
    const s=arena([revive,ward]);s.participants.B1.curHp=80;
    const protectedState=advanceTurn(act(s,lock).state);
    const shielded=hit(protectedState).state;
    expect(shielded.participants.B1.curHp).toBe(80);
    expect(shielded.participants.B1.ruleUses).toBeUndefined();
    const v=advanceTurn(shielded);
    expect(previewTargets(v,'E','B1')[0]).toMatchObject({hpLoss:79,specialEvents:[{kind:'deathWard'}]});
    expect(v.participants.B1.ruleUses).toBeUndefined();
    const alive=hit(v).state;
    expect(alive.participants.B1.curHp).toBe(1);
    expect(hit(alive).state.specialEvents?.[0].kind).toBe('survived');
    const next=advanceTurn(advanceTurn(alive));
    const recovered=hit(JSON.parse(JSON.stringify(next)));
    expect(recovered.state.participants.B1.curHp).toBe(360);
    expect(recovered.defeated).toEqual([]);
    expect(specialBadges(recovered.state,'B1').filter(x=>x.includes('0/1'))).toHaveLength(2);
    recovered.state.participants.B1.curHp=10;
    expect(checkEnd(hit(recovered.state).state)).toBe('enemy');
  });
  it('破免死不等于禁止复活，二者同时命中才能破除双保险',()=>{
    const s=arena([], [ward,revive]); s.participants.E.curHp=100;
    const t=act(s,ignore).state;
    expect(hit(t,'B1').state.participants.E.curHp).toBe(360);
    const u=act(t,suppress).state;
    const end=hit(u,'B1');
    expect(end.state.specialEvents?.map(e=>e.kind)).toEqual(['bypassWard','suppressRevive']);
    expect(end.state.participants.E.ruleUses).toBeUndefined();
    expect(end.defeated).toEqual(['E']);
  });
  it('攻击方常驻压制与斩杀同样参与，复活不触发击杀奖励',()=>{
    const s=arena([ward,revive],[{kind:'bypassWard'},{kind:'suppressRevive'}]);
    s.participants.B1.curHp=100;
    expect(hit(s,'E',execute).defeated).toEqual(['B1']);
    const t=arena([revive]);
    t.participants.B1.curHp=50;t.participants.E.curHp=300;
    t.initialState.E.triggers=[{on:'onKill',chance:1,effect:{tag:'heal',mult:1}}];
    expect(hit(t).state.participants.E.curHp).toBe(300);
    expect(hit(t,'E',execute).state.participants.B1.curHp).toBe(360);
  });
  it('禁疗阻止主动治疗和持续回复，净化能移除，复活是独立事件',()=>{
    const s=arena([revive]);s.participants.B1.curHp=100;
    const t=hit(s,'E',noHeal).state;
    expect(act(t,heal).state.participants.B1.curHp).toBe(100);
    t.participants.B1.status.push({combat:{hotPerRound:30}} as never);
    tickRoundStart(t);
    expect(t.participants.B1.curHp).toBe(100);
    expect(hit(t).state.participants.B1.curHp).toBe(360);
    expect(act(act(t,cleanse).state,heal).state.participants.B1.curHp).toBeGreaterThan(100);
  });
  it('反击、持续伤害和领域伤害均经过保命结算',()=>{
    const s=arena([{...ward,turns:0} as Rule,revive]);
    const p=s.participants.B1;
    p.curHp=10; s.participants.E.stance='counter';
    const t=hit(s,'B1').state;
    expect(t.participants.B1.curHp).toBe(1);
    t.participants.B1.status.push({combat:{dotPerRound:20},source:'E'} as never);
    tickRoundStart(t);
    expect(t.participants.B1.curHp).toBe(360);
    expect(t.log.some(l=>l.text.includes('复活') && l.narration)).toBeTruthy();
    const d=arena([ward]);d.participants.B1.curHp=5;
    d.activeArrays=[{id:'dom',ownerId:'E',name:'炎狱',ownerName:'剑客',profile:'damage',side:'enemy',affects:'enemy',amountPerRound:80,roundsLeft:1,emoji:'',effectDesc:''}];
    tickRoundStart(d);
    expect(d.participants.B1.curHp).toBe(1);
  });
});
describe('特殊规则 · 角色指令和整场记录',()=>{
  it('顶层 combat、旧式 HP 代价对象和天赋在建战后仍可用',()=>{
    const cmd=parseAllCharCommands('<upstore>addSkill("B1", {"id":"X","name":"朱砂","type":"主动","cost":{"resource":"hp","basis":"maxHp","ratio":0.15,"minimumRemaining":1},"effects":[{"action":"restore","resource":"ep","basis":"maxEp","ratio":0.35}],"cooldown":3})\naddTalent("B1", {"name":"回澜","combat":{"rules":[{"kind":"convert","rate":0.3}]}})\naddSkill("B1", {"id":"L","name":"封命","combat":{"rules":[{"kind":"ignoreWard","turns":3}]}})</upstore>');
    expect(cmd).toHaveLength(3);
    applyCharacterCommands(cmd);
    const b=buildCombatant('B1','player');
    expect(b.specials?.some(x=>x.rule.kind==='convert')).toBe(true);
    const skills=useCharacters.getState().characters.B1.skills;
    const s=arena();s.participants.B1.curEp=0;
    expect(specialAction(s,'B1',skills.find(x=>x.name==='朱砂'))).toMatchObject({hpCost:180,epGain:315});
    expect(specialAction(s,'B1',skills.find(x=>x.name==='封命'),'E')).toMatchObject({kind:'ignoreWard'});
  });
  it('只从已装备物品加载被动，日志与数字分开保存',()=>{
    const item={id:'x',name:'长生戒',category:'饰品' as const,gradeDesc:'金色',quantity:1,equipped:false,tags:[],effect:'每场战斗首次受到致命伤害时保留1点生命',addedAt:1};
    useItems.setState({items:[item]});
    expect(buildCombatant('B1','player').specials??[]).toHaveLength(0);
    useItems.setState({items:[{...item,equipped:true}]});
    expect(buildCombatant('B1','player').specials?.[0].rule.kind).toBe('deathWard');
    const s=arena();s.participants.B1.curEp=0;
    useCombat.setState({battle:s});
    applyCombatHand(s,'B1',{kind:'skill',skillId:'血祭',targetIds:['B1']});
    const log=useCombat.getState().battle.log[0];
    expect(log.text).toContain('180 HP');
    expect(log.narration).toContain('血祭');
  });
});

describe('旧档适配 · 本地规则',()=>{
  it('仅应用经过验证的提议，原文和原始字段保留，重置可恢复',async()=>{
    const {checkProposal,saveBinding}=await import('./combatRuleBinding');
    const proposal=checkProposal('消耗10%最大生命，恢复20%最大法力','active');
    expect(proposal.rules[0]).toMatchObject({kind:'exchange',hpRate:.1,epRate:.2});
    const ref={owner:'B1',slot:'skills',mode:'active',item:vague} as const;
    saveBinding(ref,proposal.rules);
    const saved=useCharacters.getState().characters.B1.skills.find(it=>it.id===vague.id)!;
    expect(saved.effect).toBe('扣血回蓝');
    expect(saved.numeric).toBeUndefined();
    const s=arena(); s.participants.B1.curEp=0;
    expect(act(s,saved).state.participants.B1).toMatchObject({curHp:1080,curEp:180});
    expect(()=>saveBinding(ref,undefined)).toThrow(/变化/);
    saveBinding({...ref,item:saved},undefined);
    expect(useCharacters.getState().characters.B1.skills.find(it=>it.id===vague.id)).toEqual(vague);
  });
  it('模型回复必须是允许的规则，类型错配、越界和额外字段不写入',async()=>{
    const {checkProposal}=await import('./combatRuleBinding');
    expect(checkProposal('{"rules":[{"kind":"revive","hpRate":0.35,"uses":1}]}','passive',true).rules[0]).toMatchObject({kind:'revive'});
    for(const text of ['{"rules":[{"kind":"revive","hpRate":4}]}','{"rules":[{"kind":"lock","turns":1}]}','{"rules":[{"kind":"convert","rate":0.3}],"gold":9}','{"rules":[]}','敏捷增加20%']){
      expect(checkProposal(text,'passive',true).rules).toHaveLength(0);
    }
  });
});
