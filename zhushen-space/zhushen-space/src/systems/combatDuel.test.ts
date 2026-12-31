import { describe, expect, it, beforeEach } from 'vitest';
import { type CombatActionKind, type BattleState, type CombatStatBlock, useCombat } from '../store/combatStore';
import { type Skill, useCharacters } from '../store/characterStore';
import { usePlayer } from '../store/playerStore';
import { assembleBattle, settleAction, advanceTurn, isChargeSkill, previewTargets } from './combatEngine';
import { type CombatEffect, aggregatePassives } from './combatTags';
import { applyCombatHand } from './combatTurns';
import { finishCombat, type CombatSettlement } from './combatSettlement';

const block = (name: string, side: 'player' | 'enemy'): CombatStatBlock => ({
  side, name, level:15, tier:'二阶', bioStrength:'T2', patk:270, pdef:210, matk:270, mdef:210, maxHp:1200, maxEp:900,
  attrs:{str:60,agi:60,int:60,con:60,cha:60,luck:0},
});
const move = (name:string, effects:CombatEffect[], effect=''):Skill => ({
  name,id:name,skillType:'主动',level:'稀有',desc:effect,effect,addedAt:1,
  numeric:{kind:'skill',combat:{target:'enemy',effects}},
});
const stun = move('截脉',[{tag:'deal',mult:1},{tag:'stun',turns:1}],'可以打断对手的蓄力');
const mixed = move('突刺',[{tag:'deal',mult:1},{tag:'strength',stacks:1}]);
const heavy = move('重斩',[{tag:'deal',mult:1}]);
const big = move('落钟重锤',[{tag:'deal',mult:1.5}],'蓄力后释放');
const guard = move('铁衣',[{tag:'block',mult:1,target:'self'}]);
const hit = (state:BattleState, actorId:string, kind:CombatActionKind='attack', targetId=actorId==='B1'?'E':'B1', skill?:Skill) =>
  settleAction({state,actorId,kind,targetIds:[targetId],skillId:skill?.id});
function arena(order=['B1','E']) {
  const state=assembleBattle(Object.fromEntries(order.map(id=>[id,block(id,id==='E'?'enemy':'player')])),
    {rules:'duel-v2',reason:'演练',training:true,location:'长桥',endConditions:[]});
  state.order=order;
  state.battleId='fixed';
  return state;
}
beforeEach(()=>{
  const kit=(id:string)=>({id,skills:[stun,mixed,heavy,big,guard],traits:[]});
  useCharacters.setState({characters:{B1:kit('B1'),E:kit('E')}});
  useCombat.getState().setConfig({sfxOn:false});
});
describe('独立战斗 · 反制和行动时序',()=>{
  it('必中绕过闪避但不能绕过替身或免疫，预演不消耗状态',()=>{
    const boon=(name:string)=>({id:name,name,startTurn:1,addedAt:1});
    const shot={...stun,tags:['灵魂攻击','必中']};
    useCharacters.setState({characters:{B1:{id:'B1',skills:[shot],traits:[]}}});
    for (const ward of ['空间替身','灵魂免疫']) {
      const state=arena();
      state.participants.E.status=[boon(ward)];
      state.participants.E.stance='dodge';
      expect(previewTargets(state,'B1','E',shot)[0].hpLoss).toBe(0);
      const out=hit(state,'B1','skill','E',shot);
      expect(out.logLines.join('')).toContain(ward);
      expect(out.state.participants.E.status).toHaveLength(1);
      expect(out.state.participants.E.stance).toBe('dodge');
      expect(out.state.participants.E.curHp).toBe(1200);
    }
    const state=arena();
    state.participants.E.status=[boon('因果免疫')];
    state.participants.E.stance='dodge';
    const out=hit(state,'B1','skill','E',shot);
    expect(out.logLines.join('')).toContain('必中');
    expect(out.state.participants.E.curHp).toBeLessThan(1200);
  });
  it('灵魂免疫只对相符的技能生效，保护代挡后按实际受击者判定',()=>{
    const state=arena(['B1','C','E']);
    state.participants.C.guardedBy='B1';
    state.participants.B1.status=[{id:'s',name:'因果免疫',startTurn:1,addedAt:1}];
    const shot={...heavy,tags:['因果攻击']};
    useCharacters.setState({characters:{E:{id:'E',skills:[shot],traits:[]}}});
    const out=hit(state,'E','skill','C',shot);
    expect(out.state.participants.B1.curHp).toBe(1200);
    expect(out.state.participants.C.curHp).toBe(1200);
    expect(out.logLines.join('')).toContain('因果免疫');
  });
  it('后手防御跨轮，行动前解除',()=>{
    const s=arena(['E','B1']);
    s.turn=1;
    const defended=advanceTurn(hit(s,'B1','defend').state);
    expect(defended.round).toBe(2);
    const next=hit(defended,'E').state;
    expect(next.participants.B1.curHp).toBe(1110);
    expect(advanceTurn(next).participants.B1.defending).toBe(false);
  });
  it('后手的自盾能挡下下一轮先手的攻击',()=>{
    const s=arena(['E','B1']);
    s.turn=1;
    const shielded=advanceTurn(hit(s,'B1','skill','B1',guard).state);
    expect(shielded.participants.B1.curShield).toBeGreaterThanOrEqual(180);
    const next=hit(shielded,'E').state;
    expect(next.participants.B1.curHp).toBe(1200);
    expect(advanceTurn(next).participants.B1.curShield).toBe(0);
  });
  it('代挡试算与结算相同，队友无伤，保护者减伤',()=>{
    const protectedState=advanceTurn(hit(arena(['B1','E','C']),'B1','protect','C').state);
    expect(previewTargets(protectedState,'E','C')).toMatchObject([{targetId:'B1',hpLoss:90}]);
    const {participants}=hit(protectedState,'E','attack','C').state;
    expect(participants.B1.curHp).toBe(1110);
    expect(participants.C.curHp).toBe(1200);
  });
  it('眩晕真正跳过一次行动，冷却和连控保护有效',()=>{
    expect(isChargeSkill(stun)).toBe(false);
    const s=arena(['E','B1']); s.turn=1;
    const stopped=advanceTurn(hit(s,'B1','skill','E',stun).state);
    expect(stopped.participants.B1.cooldowns[stun.id]).toBe(2);
    expect(stopped.participants.E.status.some(v=>v.combat?.cannotAct)).toBe(true);
    const back=advanceTurn(hit(stopped,'E').state);
    expect(back.participants.B1.curHp).toBe(1200);
    expect(back.participants.E.controlWard).toBe(true);
    back.participants.B1.cooldowns={};
    expect(hit(back,'B1','skill','E',stun).logLines.join('')).toContain('抵抗');
  });
  it('打断蓄力，破绽只为下一击增伤 35%',()=>{
    const s=hit(arena(),'E','skill','B1',big).state;
    expect(s.participants.E.charging).toBeTruthy();
    s.participants.E.poise=30;
    const t=hit(s,'B1','skill','E',heavy).state;
    expect(t.participants.E.charging).toBeUndefined();
    expect(t.participants.E.exposed).toBe(true);
    expect(previewTargets(t,'B1','E')[0].hpLoss).toBe(243);
    const u=hit(t,'B1').state;
    expect(u.participants.E.curHp).toBe(1200-180-243);
    expect(previewTargets(u,'B1','E')[0].hpLoss).toBe(180);
  });
  it('一招同时攻击对手并给自己加力量',()=>{
    const t=hit(arena(),'B1','skill','E',mixed).state;
    expect(t.participants.B1.status[0].combat?.strengthStacks).toBe(1);
    expect(t.participants.E.status).toHaveLength(0);
    expect(t.participants.E.curHp).toBe(1020);
  });
  it('招架与反击各自生效一次',()=>{
    const parried=hit(hit(arena(),'B1','parry').state,'E').state;
    expect(parried.participants.B1.curHp).toBe(1155);
    expect(hit(parried,'E').state.participants.B1.curHp).toBe(975);
    const countered=hit(hit(arena(),'B1','counter').state,'E').state;
    expect(countered.participants.B1.curHp).toBe(1065);
    expect(countered.participants.E.curHp).toBe(1047);
    expect(hit(countered,'E').state.participants.E.curHp).toBe(1047);
  });
  it('闪避与预演使用相同判定，不提前消耗姿态',()=>{
    const t=hit(arena(),'B1','dodge').state;
    t.initialState.E.passive={critChance:.01};
    const results=new Set<number>();
    for(let i=0;i<40;i++){
      t.battleId='dodge'+i;
      const p=previewTargets(t,'E','B1')[0];
      const r=hit(t,'E').state.participants.B1;
      expect(t.participants.B1.stance).toBe('dodge');
      expect(r.stance).toBeUndefined();
      expect([p.hpLoss,p.critTotal]).toContain(1200-r.curHp);
      results.add(p.hpLoss!);
    }
    expect(results).toEqual(new Set([0,180]));
  });
  it('带聚能标签的瞬发技强化下一击，之后恢复常态',()=>{
    const focus = move('聚能',[{tag:'charge',stacks:1}]);
    expect(isChargeSkill(focus)).toBe(false);
    useCharacters.getState().addSkill('B1',focus);
    const t=hit(arena(),'B1','skill','B1',focus).state;
    expect(t.participants.B1.energyStacks).toBe(1);
    const u=hit(t,'B1').state;
    expect(u.participants.E.curHp).toBe(930);
    expect(hit(u,'B1').state.participants.E.curHp).toBe(750);
  });
  it('技能名字不附赠全局被动，保留旧被动和明示被动',()=>{
    expect(aggregatePassives([move('穿透三连斩',[{tag:'deal',times:3,mult:.5}])])).toEqual({});
    expect(aggregatePassives([{name:'连击',skillType:'被动'}]).extraHits).toBe(1);
    expect(aggregatePassives([{name:'主动',numeric:{combat:{passive:{extraHits:2}}}}]).extraHits).toBe(2);
  });
  it('撤退不触发敌人行动，演练结束不回写角色',()=>{
    const s=arena(['B1','E','C']);s.participants.B1.curHp=12;
    const profile=usePlayer.getState().profile;
    useCombat.setState({battle:s});
    applyCombatHand(s,'B1',{kind:'flee',targetIds:[]});
    const fled=useCombat.getState().battle;
    expect(fled.retreat).toBe(true);
    expect(fled.participants.C.left).toBe(true);
    expect(fled.turn).toBe(0);
    finishCombat(null,{} as CombatSettlement);
    expect(useCombat.getState().battle).toMatchObject({stage:'ended',endReason:'成功撤离',victor:null});
    expect(usePlayer.getState().profile).toBe(profile);
  });
});
