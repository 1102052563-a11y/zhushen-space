import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCharacters, type Skill } from '../store/characterStore';
import { type CombatStatBlock, type BattleState, useCombat } from '../store/combatStore';
import { useGame } from '../store/gameStore';
import { newMiefa, type MiefaState, type MiefaCombatInput } from './miefa';
import { assembleBattle, advanceTurn, settleAction, previewTargets } from './combatEngine';
import { applyCombatHand } from './combatTurns';
import { finishCombat, type CombatSettlement } from './combatSettlement';
import * as runtime from './miefaRuntime';
import { miefaReports, miefaBurn, upkeep, bladeLine, shadowForecast } from './miefaCombat';
import { miefaMoves } from './miefaCombatActions';
import { prepareMiefaPlan, preparedCombatHand, switchCombatForm } from './combatPower';
import { restoreCombatHand } from './combatUndo';
import { useResource } from '../store/resourceStore';
import { blankForm, emptyPower } from './powerRules';

const group:Skill={id:'三连击',name:'三连击',level:'入门',skillType:'主动',addedAt:1,effect:'',desc:'',
  numeric:{kind:'skill',combat:{target:'allEnemy',effects:[{tag:'deal',times:3,mult:.1}]}}};
const spell:Skill={...group,id:'冰枪',name:'冰枪',skillType:'法术',numeric:{kind:'skill',combat:{target:'enemy',effects:[{tag:'deal',mult:1}]}}};
const passive:Skill={...group,id:'刀法',name:'刀术专精',level:'Lv.70',skillType:'被动'};
const makeInput=(patch:Partial<MiefaState>={}):MiefaCombatInput=>({
  state:{...newMiefa(),qing:30,qStage:3,...patch},day:5,charId:'B1',nodes:['A0',...(patch.nodes??[])],
  skills:patch.learned??[],bladeReady:true,sealed:['冰枪'],
});
const block=(name:string):CombatStatBlock=>({
  side:name==='B1'?'player':'enemy',name,level:25,tier:'三阶',bioStrength:'',
  patk:20,pdef:0,matk:20,mdef:0,maxHp:1200,maxEp:name==='B1'?500:300,
  attrs:{str:10,agi:name==='B1'?15:10,con:10,int:name==='B1'?25:15,cha:10,luck:0},
});
function game(patch:Partial<MiefaState>={},count=1,duel=false) {
  const enemies=Object.fromEntries(Array.from({length:count},(_,i)=>['E'+i,block('E'+i)]));
  const b=assembleBattle({B1:{...block('B1'),miefaInput:makeInput(patch)},...enemies},
    {reason:'守城',location:'城门',endConditions:[],rules:duel?'duel-v2':undefined});
  b.battleId='fixed';b.order=['B1',...Object.keys(enemies)];b.turn=0;
  b.participants.B1.miefa!.plan.mode='常态';
  return b;
}
const mf=(b:BattleState)=>b.participants.B1.miefa!;
function act(b:BattleState,skillId?:string,id='E0',actorId='B1'){
  return settleAction({state:b,actorId,kind:skillId?'skill':'attack',skillId,targetIds:[id]}).state;
}
beforeEach(()=>{
  useCharacters.setState({characters:{B1:{id:'B1',skills:[group,spell,passive],traits:[]},E0:{id:'E0',skills:[spell],traits:[]}}});
  useCombat.getState().setConfig({sfxOn:false});
});
describe('青钢影与现有攻击管线',()=>{
  it.each([false,true])('主版及演练按同一公式结算，预览不写入。演练规则 %s',duel=>{
    const b=game({},1,duel);
    b.participants.E0.curEp=80;
    const saved=structuredClone(b), p=previewTargets(b,'B1','E0'), t=act(b);
    expect(t.participants.B1.curEp).toBe(490);
    expect(t.participants.E0.curEp).toBe(40);
    expect(mf(t).report).toMatchObject({burned:40,damage:60,maintained:1});
    expect(p[0].hpLoss).toBe(1200-t.participants.E0.curHp);
    expect(b).toEqual(saved);
    expect(t.initialState.B1.miefaInput).toBeUndefined();
  });
  it.each([[0,10,10,2],[1,40,40,10],[2,40,43,10],[3,40,60,10],[12,40,60,10],[13,72,90,10],[14,72,90,3]])(
    '第 %i 段只套用本段系数',(qStage,burn,damage,fee)=>{
      const b=game({qStage,heart:100});
      expect(upkeep(mf(b))).toBe(fee);
      const t=act(b);
      expect(mf(t).report).toMatchObject({burned:burn,damage});
      expect(t.participants.B1.curEp).toBe(qStage===14?500:500-fee);
      expect(mf(t).report.heart).toBe(qStage===14?97:100);
    });
  it('残量不足按实燃取整，空能、未知及异种能量分开',()=>{
    const b=game();b.participants.E0.curEp=7;
    const t=act(b);expect(mf(t).report).toMatchObject({burned:7,damage:10});
    expect(mf(act(t)).report.damage).toBe(10);
    expect(miefaBurn(mf(t),{...block('E0'),energyKind:'unknown'},300)).toMatchObject({unknown:true,burn:0});
    const early=game({qStage:1});early.initialState.E0.energyKind='foreign';
    expect(mf(act(early)).report.burned).toBe(32);
  });
  it('首领只限制燃能附伤，基础刀伤仍在',()=>{
    const b=game();b.initialState.E0.name='首领·赤鹰';
    const t=act(b);
    expect(mf(t).report.damage).toBe(48);expect(t.participants.E0.curHp).toBe(1200-40-48);
  });
  it('无上EX最后一击不预支空能，下次才翻倍，天生无能量按自身基数',()=>{
    const b=game({qStage:14,traits:{剧烈燃烧:1},heart:100});
    b.participants.E0.curEp=7;
    const t=act(b);
    expect(mf(t).report).toMatchObject({burned:7,damage:22});
    expect(mf(act(t)).report).toMatchObject({burned:7,damage:214});
    expect(miefaBurn(mf(t),{...block('E0'),maxHp:1e5,energyKind:'none'},0)).toMatchObject({empty:true,base:40,damage:260});
  });
  it('多段群攻共用一份额度，施法消耗与维持费分别结算',()=>{
    const b=game({},2);const t=act(b,'三连击');
    expect(mf(t).report.burned).toBe(40);
    expect(t.participants.E0.curEp).toBe(280);expect(t.participants.E1.curEp).toBe(280);
    expect(t.participants.B1.curEp).toBeLessThan(490);
  });
  it('低耗、峰值、极限者和沸腾互斥，法力不足自动关闭',()=>{
    const b=game();const m=mf(b);
    m.plan.mode='低耗';expect(upkeep(m)).toBe(5);
    m.plan.mode='峰值';expect(upkeep(m)).toBe(30);
    m.s.form='极限者';expect(upkeep(m)).toBe(50);
    m.s.core='无尽';m.s.form='剧烈沸腾';m.plan.mode='剧烈沸腾';
    expect(upkeep(m)).toBe(60);
    expect(mf(act(act(act(b)))).plan.mode).toBe('常态');
    b.participants.B1.curEp=4;
    const t=act(b);expect(mf(t).plan.mode).toBe('关');expect(t.participants.B1.curEp).toBe(4);
  });
  it('付费布设后，敌方下一次耗能尝试才触发阻断',()=>{
    const b=game({qStage:5});mf(b).plan.interrupt=true;
    const t=act(b);
    expect(t.participants.B1.curEp).toBe(465);expect(t.participants.E0.status.some(v=>v.name==='能量阻断')).toBe(true);
    const u=act(t,'冰枪','B1','E0');expect(u.participants.E0.status.some(v=>v.name==='能量阻断')).toBe(false);
  });
  it('傲歌回流只退未破余额，晶体层不叠加格挡',()=>{
    const b=game({nodes:['B3','D4','C1']});mf(b).plan.crystal=true;
    const t=act(b,'mf:傲歌·15%');expect(mf(t).barrier).toBe(75);
    const u=act(t,undefined,'B1','E0');
    expect(mf(u).barrier).toBe(35);expect(mf(u).plan.crystal).toBe(true);
    const x=act(u,'mf:回流');expect(x.participants.B1.curEp).toBe(422);expect(mf(x).barrier).toBe(0);
  });
  it('震爆蓄力一手后沉默，受控则溃散',()=>{
    const b=act(game({qStage:9,form:'震爆'}),'mf:震爆');
    expect(mf(b).channel).toBe(true);expect(b.participants.B1.curEp).toBe(390);
    expect(act(b).participants.E0.status.some(s=>s.combat?.silenced)).toBe(true);
    b.participants.B1.exposed=true;
    expect(act(b).participants.E0.status.some(s=>s.combat?.silenced)).toBe(false);
  });
  it('化身回收只恢复容量',()=>{
    const b=game({form:'青影化身'});mf(b).plan.mode='关';
    const t=act(b,'mf:青影化身');
    expect(t.initialState.B1.maxEp).toBe(450);
    const u=act(t,'mf:收束化身');
    expect(u.initialState.B1.maxEp).toBe(500);expect(u.participants.B1.curEp).toBe(450);
  });
});
describe('四道、奥义和真实战果',()=>{
  const blade={nodes:['D3','R2','R3','R5','F2'],route:'pokong',vessel:'blade'} as const;
  const chase=()=>{const b=game({...blade,nodes:[...blade.nodes]},3);mf(b).plan.blade=true;b.participants.E0.curHp=360;return b;};
  it('破空连斩只延缓休眠，不额外发行动，退出时结算五日',()=>{
    const b=chase();b.initialState.E0.name='精英·塔卫';
    const t=act(b);expect(mf(t).report.sleepDays).toBe(0);
    expect(mf(t).report.loot).toEqual([{name:'精英·塔卫',value:20,ability:'冰枪'}]);
    expect(bladeLine(mf(t),t.initialState.B1)).toBe(35);expect(t.turn).toBe(b.turn);
    expect(miefaReports(t,null)[0].sleepDays).toBe(5);
    t.participants.E1.curHp=500;
    const u=act(t,undefined,'E1');
    expect(mf(u).report.executions).toBe(2);expect(bladeLine(mf(u),u.initialState.B1)).toBe(45);
    expect(mf(act(u,undefined,'E2')).report.sleepDays).toBe(5);
  });
  it('幻象、低阶和友方不贡献连斩或战利品',()=>{
    const b=chase();b.initialState.E0.name='首领幻象';
    const t=act(b);
    expect(mf(t).chain).toEqual([]);expect(mf(t).report.loot).toBeUndefined();expect(mf(t).report.kills).toBe(0);
    b.initialState.E0.name='首领';b.initialState.E0.tier='一阶';
    expect(mf(act(b)).chain).toEqual([]);
  });
  it('命核、锁血、替身和不死分别阻止处决，失败不进入休眠',()=>{
    for(const mode of ['命核','锁血','替身','不死']){
      const b=chase();
      if(mode==='命核')b.initialState.E0.lifeCores={current:8,max:10};
      else b.participants.E0.status.push({id:mode,name:mode,startTurn:0,addedAt:0,combat:{hpLock:mode==='锁血',undying:mode==='不死'}});
      const t=act(b);expect(mf(t).report.executions).toBe(0);expect(mf(t).report.sleepDays).toBe(0);
      expect(t.participants.E0.curHp).toBeGreaterThan(0);
    }
  });
  it('断魂只激活一个核，留痕后切核斩同一部位',()=>{
    const b=game({nodes:['R2','R3'],route:'duanhun',choice:{soul:'青钢'}});
    b.initialState.E0.maxEp=500;
    const t=act(b);expect(mf(t).report.burned).toBe(48);mf(t).plan.soul='斩魂';
    const u=act(t);expect(mf(u).report.burned).toBe(88);
    expect(u.participants.E0.status.some(v=>v.name==='断魂·躯干')).toBe(true);
  });
  it('内吞关闭外放及魔刃，魔灵重击按低线处决',()=>{
    const b=game({nodes:['R2','R5','D3','E2'],route:'shimo',vessel:'full'});
    b.participants.E0.curHp=265;mf(b).plan.blade=true;
    expect(miefaMoves(b,b.participants.B1).some(v=>v.name==='魔灵外放')).toBe(false);
    expect(mf(act(b)).report.executions).toBe(0);
    expect(mf(act(b,'mf:魔灵重击')).report).toMatchObject({executions:1,sleepDays:0});
  });
  it('封禁开牢挥空也须重封',()=>{
    const b=game({nodes:['R2','D3'],route:'shimo',vessel:'sealed'});
    const t=act(b,'mf:开牢');mf(t).plan.blade=true;
    const u=act(t);expect(mf(u).reseal).toBe(true);
    const v=act(u);expect(mf(v).reseal).toBe(false);expect(v.participants.E0.curHp).toBe(u.participants.E0.curHp);
  });
  it('定式记录真实防御，下次修正不保证命中',()=>{
    const b=game({nodes:['R2'],route:'jizhi',choice:{focus:'刀术专精'}},1,true);
    b.participants.E0.stance='parry';
    const t=act(b);expect(mf(t).report.failures).toContain('被格挡');
    t.participants.E0.stance='parry';
    expect(mf(act(t)).report.marks).toContain('修正·被格挡');
  });
  it('心核预留、越线独立确认、收势及极限试炼',()=>{
    const b=game({qStage:14,heart:100,corruption:60,traits:{第二心核:1}});
    mf(b).plan.heart='魔影';expect(shadowForecast(mf(b)).corruption).toBe(72);
    expect(mf(act(b)).report.corruption).toBe(60);mf(b).plan.consent=true;
    const t=act(b);expect(mf(t).report).toMatchObject({heart:87,corruption:72});expect(mf(t).plan.consent).toBe(false);
    mf(t).plan.heart='绝灭影';expect(mf(act(t)).report.heart).toBe(54);
    mf(b).report.heart=42;expect(mf(act(b)).report.corruption).toBe(60);
  });
  it('演练不写回，联机来宾不借用房主档',()=>{
    const b=chase();b.training=true;
    expect(miefaReports(act(b),'player')).toEqual([]);
    const guest=assembleBattle({MP_A:{...block('B1'),miefaInput:makeInput()}},{reason:'',location:'',endConditions:[]});
    expect(guest.participants.MP_A.miefa).toBeUndefined();
  });
  it('非法招式、封存法术在事务外拒绝，不吞行动',()=>{
    const b=game();useCombat.setState({battle:b});
    for(const skillId of ['mf:界斩','冰枪']) {
      applyCombatHand(b,'B1',{kind:'skill',skillId,targetIds:['E0']});
      expect(useCombat.getState().battle).toBe(b);
    }
  });
  it('战斗内撤销快照隔离，重载后依然使用本场学习状态',()=>{
    const b=chase();const t=advanceTurn(act(b));
    expect(mf(b).chain).toEqual([]);
    const u=JSON.parse(JSON.stringify(t)) as BattleState;
    expect(bladeLine(mf(u),u.initialState.B1)).toBe(35);
    expect(mf(u).report.burned).toBe(40);
  });
  it('形态切换后再切青钢影，撤销保留整条扣费链',()=>{
    const b=game();const before=useResource.getState();
    useCombat.setState({battle:b});
    useResource.setState({resources:[{id:'rage',name:'怒气',cur:20}],power:{...emptyPower(),forms:[
      {...blankForm('rage'),id:'ember',name:'余烬',cost:5,duration:2,cooldown:3},
    ]}});
    try {
      expect(switchCombatForm(b,'ember')).toBe('');
      const prepared=preparedCombatHand(useCombat.getState().battle);
      expect(prepared).toBeTruthy();
      prepareMiefaPlan(useCombat.getState().battle,'B1',{mode:'峰值'});
      const ready=useCombat.getState().battle;
      expect(mf(ready).plan.mode).toBe('峰值');
      expect(preparedCombatHand(ready)).toBe(prepared);
      applyCombatHand(ready,'B1',{kind:'attack',targetIds:['E0']},prepared);
      expect(restoreCombatHand(prepared)).toBe(b);
      expect(useResource.getState().resources[0].cur).toBe(20);
      expect(mf(b).plan.mode).toBe('常态');
    }finally{useResource.setState(before,true);}
  });
  it('本命武器未装备锁住龙影闪与开牢，内化只开放龙影闪',()=>{
    const b=game({nodes:['C4','D3','R2'],route:'shimo',vessel:'sealed',traits:{本命已装备:0}});
    const lock=(name:string)=>miefaMoves(b,b.participants.B1,b.participants.E0).find(v=>v.name===name)?.locked;
    expect(lock('龙影闪')).toBeTruthy();expect(lock('开牢')).toBeTruthy();
    mf(b).s.traits['龙影内化']=1;
    expect(lock('龙影闪')).toBe('');expect(lock('开牢')).toBeTruthy();
  });
  it('马文授课可直接出一刀，斩杀后仍需重封',()=>{
    const b=game({nodes:['D3','R2'],route:'shimo',vessel:'sealed',learned:['一息开牢']},2);
    b.participants.E0.curHp=350;
    const t=act(b,'mf:一息开牢');
    expect(mf(t).report.executions).toBe(1);expect(mf(t).reseal).toBe(true);
    expect(mf(t).report.sleepDays).toBe(5);
  });
  it('猎影储量不能冒充灵魂强度',()=>{
    const b=game({route:'duanhun',nodes:['R2','R5'],soul:9999,choice:{soul:'斩魂'}});
    b.initialState.E0.soulStrength=30;b.initialState.B1.soulStrength=10;
    expect(mf(act(b,'mf:断魂一刃')).report.marks).not.toContain('断魂');
  });
  it('魔灵唤醒只破除相符不灭本源，成功进入消化',()=>{
    const b=game({nodes:['G1'],vessel:'blade'});
    b.initialState.E0.name='不灭滋生物';b.participants.E0.curHp=85;
    b.participants.E0.status.push({id:'不灭',name:'不灭',startTurn:1,addedAt:0,combat:{undying:true}});
    const t=act(b,'mf:魔灵唤醒');
    expect(t.participants.E0.curHp).toBe(0);
    expect(mf(t).report.digestDays).toBe(3);expect(mf(t).report.sleepDays).toBe(0);
  });
  it('致命绽放在第五次侵蚀前不引爆，低于三成走专属斩杀',()=>{
    let b=game({form:'致命绽放'});
    for(let i=0;i<4;i++)b=act(b);
    expect(mf(b).bloom.E0).toBe(4);
    b.participants.E0.curHp=390;
    const t=act(b);expect(t.participants.E0.curHp).toBe(0);expect(mf(t).report.executions).toBe(1);
  });
  it('职业写回失败时，战斗及血蓝回滚到可重试位置',()=>{
    const b=act(game());useCombat.setState({battle:b});
    const before=useGame.getState();
    const write=vi.spyOn(runtime,'finishMiefaBattle').mockImplementation(()=>{throw new Error('职业账本失败')});
    try {
      expect(()=>finishCombat('player',{} as CombatSettlement)).toThrow();
      expect(write).toHaveBeenCalledOnce();
      expect(useGame.getState()).toBe(before);
      expect(useCombat.getState().battle).toBe(b);
      expect(b.active).toBe(true);
    }finally{write.mockRestore();}
  });
});
