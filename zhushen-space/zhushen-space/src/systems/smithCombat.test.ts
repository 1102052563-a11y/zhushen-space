import { describe, it, expect } from 'vitest';
import { assembleBattle, settleAction, previewTargets, advanceTurn } from './combatEngine';
import type { BattleState, CombatStatBlock } from '../store/combatStore';
import {
  smithBattleFacts, smithKit, smithStrike, smithActions, smithMitigate, smithStopPush, smithPrompt, chooseSmith,
  SMITH_SKILL, smithRiposte, smithAfterHit, smithPierce, smithDefend,
} from './smithCombat';

const gear=(effect:string,id='a')=>({id, category:'武器',equipped:true,durability:'10/10',smith:{effect,revision:1,blueprintId:'p'}});
function fight(effects:string[],duel=false){
  const block:CombatStatBlock={
    side:'player',name:'工匠',attrs:{str:10,agi:10,con:10,int:10,cha:10,luck:10},
    tier:'一阶',level:1,bioStrength:'T2',patk:220,matk:100,pdef:30,mdef:20,maxHp:1000,maxEp:80,
  };
  const b=assembleBattle({B1:{...block,...smithKit(effects.map((v,i)=>gear(v,String(i))))},C1:{...block,name:'靶',side:'enemy'}},
    {reason:'试验',location:'工会',endConditions:[],rules:duel?'duel-v2':undefined});
  b.order=['B1','C1'];b.turn=0;
  return b;
}
const cast=(state:BattleState,move:string,t='C1')=>settleAction({state,actorId:'B1',kind:'skill',skillId:SMITH_SKILL+move,targetIds:[t]});
const hit=(state:BattleState,enemy=false)=>settleAction({state,actorId:enemy?'C1':'B1',kind:'attack',targetIds:[enemy?'B1':'C1']});
describe('工艺随装备快照，战中生效，战后才记入作品',()=>{
  it('未穿、已损、冒名、重复同工艺的旧物不能叠加',()=>{
    const g=gear('精铁长剑');
    expect(smithKit([{...g,equipped:false},{...g,durability:'0/10'},gear('随意伤害'),{...g,smith:undefined}])).toEqual({});
    expect(smithKit([g,gear('精铁长剑','b')]).smithKit).toHaveLength(1);
    expect(fight([]).participants.B1.smith).toBeUndefined();
  });
  it.each([[150,112],[105,105],[80,100]])('试刃仅削盾，起始盾值 %i',(shield,amount)=>{
    const {B1,C1}=fight(['精铁长剑']).participants;
    C1.curShield=shield;
    expect(smithStrike(B1,C1,100,false,[])).toBe(amount);
    expect(smithStrike(B1,C1,100,false,[])).toBe(100);
    expect(B1.smith?.facts.length).toBe(shield>100?1:0);
  });
  it('预览与出手一致，撤销快照不污染；装备改版、换人、演练均不入档',()=>{
    const b=fight(['精铁长剑']);b.participants.C1.curShield=500;
    const before=structuredClone(b);
    const preview=previewTargets(b,'B1','C1')[0];
    const next=hit(b).state;
    expect(b).toEqual(before);
    expect(500-next.participants.C1.curShield).toBe(preview.total);
    const g=gear('精铁长剑','0');
    expect(smithBattleFacts(next,[g])).toHaveLength(1);
    expect(smithBattleFacts(next,[gear('精铁长剑','1')])).toHaveLength(0);
    expect(smithBattleFacts(next,[{...g,smith:{...g.smith,revision:2}}])).toHaveLength(0);
    expect(smithBattleFacts({...next,training:true},[g])).toHaveLength(0);
    expect(hit(JSON.parse(JSON.stringify(next))).state.participants.B1.smith?.facts).toHaveLength(1);
  });
  it('护心只有实际吸收才记功，短盾跨轮保留至本人行动',()=>{
    const b=fight(['铁甲胸铠']);
    const defended=settleAction({state:b,actorId:'B1',kind:'defend',targetIds:[]}).state;
    expect(defended.participants.B1.curShield).toBe(40);
    expect(defended.participants.B1.smith?.facts).toHaveLength(0);
    const after=hit(defended,true).state;
    expect(after.participants.B1.smith?.facts[0]?.detail).toContain('40');
    expect(advanceTurn(advanceTurn(defended)).participants.B1.curShield).toBe(0);
  });
  it.each([false,true])('致命直击保留 1 生命且反震至多 3%%，只生效一次，决斗 %s',duel=>{
    const b=fight(['不灭战甲'],duel);
    b.participants.B1.curHp=10;
    const next=hit(b,true).state;
    expect(next.participants.B1.curHp).toBe(1);
    expect(next.participants.C1.curHp).toBe(970);
    expect(next.participants.B1.smith?.facts[0].detail).toContain('反震命中 30');
    expect(hit(next,true).state.participants.B1.curHp).toBe(0);
  });
  it('已有免死先结算，不得重复记功，敌方破免死优先',()=>{
    const b=fight(['不灭战甲'],true);b.participants.B1.curHp=1;
    b.initialState.B1.specials=[{name:'免死',key:'old',rule:{kind:'deathWard',uses:1,turns:0}}];
    const n=hit(b,true).state;
    expect(n.participants.B1.curHp).toBe(1);
    expect(n.participants.B1.smith?.facts).toHaveLength(0);
    n.initialState.C1.specials=[{name:'破免死',key:'no',rule:{kind:'bypassWard'}}];
    expect(hit(n,true).state.participants.B1.curHp).toBe(0);
  });
  it('寒滞只持续至目标下次行动，受免疫约束',()=>{
    const b=fight(['寒锋利刃']);
    const n=hit(b).state;
    expect(n.participants.C1.smithChill).toBe('B1');
    expect(hit(n,true).state.participants.C1.smithChill).toBeUndefined();
    b.initialState.C1.smithTags=['寒冷免疫'];
    expect(hit(b).state.participants.C1.smithChill).toBeUndefined();
  });
  it('架稳消耗手次、护肩只防远程，多个减免合计最多 20%',()=>{
    const b=cast(fight(['玄铁重铠','折沿护肩']),'架稳','B1').state;
    const {B1,C1}=b.participants;
    expect(B1.defending).toBe(true);expect(C1.curHp).toBe(1000);
    C1.smithChill='B1';
    expect(smithMitigate(b,C1,B1,200,false,'B1',[])).toBe(160);
    expect(smithMitigate(b,C1,B1,200,true,'B1',[])).toBe(200);
    expect(smithMitigate(b,C1,B1,200,false,'B1',[])).toBe(184);
    expect(cast(cast(b,'架稳','B1').state,'架稳','B1').skipped).toBe(true);
  });
  it('巡桥短剑与余温环都要先有条件',()=>{
    const b=fight(['巡桥短剑','余温环','驻潮臂铠']);
    const {B1,C1}=b.participants;
    expect(smithRiposte(B1,100,[])).toBe(100);
    smithAfterHit(b,C1,B1,1,0,'火',[]);smithDefend(b,B1,[]);
    expect(B1.curShield).toBe(30);expect(smithRiposte(B1,100,[])).toBe(106);
    expect(smithRiposte(B1,100,[])).toBe(100);
    B1.defending=true;
    expect(smithStopPush(B1,5,'剧情强制击退',[])).toBe(false);
    expect(smithStopPush(B1,5,'普通冲撞',[])).toBe(true);
  });
  it('分片胸甲只能选择一次，守夜活铠可拒绝或付出下一手',()=>{
    const b=fight(['分片胸甲','守夜活铠']);
    expect(smithPrompt(b)).toBe('分片胸甲');chooseSmith(b,true,[]);
    const {B1,C1}=b.participants;
    expect(smithMitigate(b,C1,B1,100,true,'B1',[])).toBe(88);
    B1.curHp=220;smithAfterHit(b,C1,B1,20,0,null,[]);
    expect(smithPrompt(b)).toBe('守夜活铠');
    const declined=structuredClone(b);chooseSmith(declined,false,[]);
    expect(declined.participants.B1.curShield).toBe(0);
    chooseSmith(b,true,[]);expect(B1.curShield).toBe(80);
    const after=hit(b);expect(after.skipped).toBe(true);
    expect(after.state.participants.C1.curHp).toBe(1000);
    expect(after.state.participants.B1.smith?.yieldAttack).toBeUndefined();
  });
  it('叩盾锤不重复利用破盾预算；非持有者伪造指令无效',()=>{
    const b=fight(['叩盾锤']);const {B1,C1}=b.participants;
    C1.curShield=90;expect(smithStrike(B1,C1,100,true,[])).toBe(113);
    expect(cast(b,'破盾重击').state.participants.C1.curShield).toBe(0);
    expect(cast(fight([]),'破盾重击').skipped).toBe(true);
  });
  it('屠龙只认可标签，叠加标签也只触发一回',()=>{
    const b=fight(['屠龙巨刃']);b.initialState.C1.name='龙傲天';
    expect(smithActions(b,b.participants.B1)).toHaveLength(0);
    b.initialState.C1.smithTags=['龙类','巨型'];
    expect(smithPierce(b,b.participants.B1,b.participants.C1,true,.2)).toBeCloseTo(.32);
    expect(cast(b,'斩鳞').state.participants.B1.smith?.used.屠龙巨刃).toBe(1);
  });
  it('回钩不会穿过霸体，静海不能切剧情链',()=>{
    const b=fight(['回钩短槊','静海断锋']);
    const {B1,C1}=b.participants;
    C1.charging={name:'大招',skillId:'x',turnsTotal:2,turnsLeft:1,targetIds:['B1'],epPerTurn:1};
    b.initialState.C1.smithTags=['霸体'];
    expect(smithActions(b,B1)).toHaveLength(0);
    b.initialState.C1.smithTags=['剧情封印'];
    expect(cast(b,'钩断蓄力').state.participants.B1.smith?.used.回钩短槊).toBe(1);
    b.participants.C2={...C1,id:'C2'};b.initialState.C2={...b.initialState.C1};C1.guardedBy='C2';
    expect(cast(b,'切断守护').skipped).toBe(true);
    b.initialState.C1.smithTags=[];
    expect(cast(b,'切断守护').state.participants.C1.guardedBy).toBeUndefined();
  });
  it('沉钟内甲实际替挡并减伤，折光只消耗队友的可移除标记',()=>{
    const b=fight(['沉钟内甲','折光仪剑'],true);
    const {B1,C1}=b.participants;
    b.initialState.C2={...b.initialState.B1,name:'同伴'};
    b.participants.C2={...B1,id:'C2',smith:undefined};
    C1.status=[{id:'burn',name:'灼烧',tone:'debuff',source:'B1',startTurn:1,addedAt:1,combat:{tag:'burn'}}];
    expect(cast(b,'折光').skipped).toBe(true);
    C1.status[0].source='C2';
    const prism=cast(b,'折光').state;
    expect(prism.participants.C1.status).toHaveLength(0);
    expect(prism.participants.B1.smith?.facts[0].detail).toContain('火属性');
    const protectedAlly=cast(b,'替身承冲','C2').state;
    const strike=settleAction({state:protectedAlly,actorId:'C1',kind:'attack',targetIds:['C2']}).state;
    expect(strike.participants.C2.curHp).toBe(1000);
    expect(strike.participants.B1.curHp).toBeLessThan(1000);
    expect(strike.participants.B1.smith?.facts[0].detail).toContain('代挡减伤');
  });
})
