import { afterEach, describe, it, expect } from 'vitest';
import { useCombat, type BattleState, type CombatStatBlock } from '../store/combatStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useResource } from '../store/resourceStore';
import { alchemyCommands, alchemyPlan, alchemyReport } from './alchemyCombat';
import { freshAlchemy, saveAlchemy } from './alchemy';
import { assembleBattle, inferItemEffect, settleAction, tickRoundStart } from './combatEngine';
import { applyCombatHand } from './combatTurns';
import { restoreCombatHand, type CombatUndo } from './combatUndo';
import { buildBattleRecord } from './battleRecord';
import type { AlchemyProduct, AlchemyState } from './alchemyTypes';

const reset=[useSubProfTree,useCombat,useItems,useResource].map(store=>{
  const before=store.getState(); return ()=>store.setState(before as never,true);
});
afterEach(()=>reset.forEach(fn=>fn()));
const unit=(name:string,side:'player'|'enemy'):CombatStatBlock=>({
  name,side,maxHp:1000,maxEp:350,level:1,tier:'一阶',bioStrength:'T2',patk:40,pdef:5,matk:10,mdef:5,
  attrs:{con:10,agi:10,str:10,int:10,luck:10,cha:10}
});
function battle(duel=false) {
  const state=assembleBattle({B1:unit('旅人','player'),C:unit('守门人','player'),
    A:unit('敌甲','enemy'),B:unit('敌乙','enemy'),D:unit('敌丙','enemy')},
    {location:'车站',reason:'救援',endConditions:[],rules:duel?'duel-v2':undefined});
  state.order=['B1','C','A','B','D'];
  state.stage='awaiting_player';
  return state;
}
function seed(id:string,p:Partial<AlchemyProduct>={},s:Partial<AlchemyState>={},duel=false) {
  const item:InventoryItem={id:'batch',name:id,addedAt:1,gradeDesc:'传说级',equipped:false,quantity:1,category:'消耗品',tags:[],
    effect:'恢复 9999 点生命',alchemy:{batch:'proof',id,uses:id==='龙之力'?3:1,day:0,...p}};
  useItems.setState({items:[item]});
  saveAlchemy({...freshAlchemy(),original:true,batches:{proof:id},...s},'测试课程');
  return battle(duel);
}
const cast=(state:BattleState,target='B1',id='batch',more:string[]=[])=>settleAction({
  state,actorId:'B1',kind:'item',targetIds:[target,...more],itemId:id
});
function next(s:BattleState) {s.round++;tickRoundStart(s);}
describe('炼金战斗 · 按认证批次生效',()=>{
  it('未入职、同名伪批次、非战斗方均不走专属效果',()=>{
    const bare=battle();
    expect(bare.alchemy).toBeUndefined();
    for(const id of ['林荫药剂','太阳圣剑','生命特性·01号','死亡爪','沉默仆从']){
      const state=seed(id);
      expect(inferItemEffect(useItems.getState().items[0]).kind).toBe('none');
      expect(cast(state).consumedItem).toBeUndefined();
    }
    const hot=seed('鲜红秘药',{}, {evidence:{'冷却proof':1}});
    expect(cast(hot).consumedItem).toBeUndefined();
    const state=seed('特级炼金秘药',{batch:'unknown'});
    expect(cast(state).skipped).toBe(true);
    expect(cast(bare).consumedItem).toBeUndefined();
  });
  it('同一回合只影响真实目标，下一轮受耐受和烈阳两重压制，魔镰阻疗只挡一次',()=>{
    const state=seed('特级炼金秘药');
    state.participants.B1.curHp=300;
    state.alchemy!.scorch.B1=2;
    state.alchemy!.tolerance.B1=2;
    const out=cast(state);
    expect(out.state.participants.B1.curHp).toBe(357);
    expect(state.participants.B1.curHp).toBe(300);
    expect(out.consumedItem?.qty).toBe(1);
    state.participants.B1.molianHealBlock=1;
    const blocked=cast(state);
    expect(blocked.state.participants.B1.curHp).toBe(300);
    expect(blocked.state.participants.B1.molianHealBlock).toBe(0);
    expect(cast(blocked.state).state.participants.B1.curHp).toBe(357);
  });
  it('原星图治疗药沿用受用者耐受，未开原典按旧规则，普通货不能冒充已验收作品',()=>{
    const legacy=battle();
    const state=seed('特级炼金秘药');
    const ordinary=useItems.getState().items[0];
    useItems.setState({items:[{...ordinary,alchemy:undefined,name:'初级治疗药剂',gradeDesc:'白色',effect:'回复生命 200 点'}]});
    state.participants.B1.curHp=legacy.participants.B1.curHp=100;
    state.alchemy!.tolerance.B1=2;
    state.alchemy!.scorch.B1=2;
    const treated=cast(state).state;
    expect(treated.participants.B1.curHp).toBe(130);
    expect(alchemyReport(treated)).toEqual([]);
    expect(cast(legacy).state.participants.B1.curHp).toBe(300);
  });
  it('区分饮用、外用，持续恢复不复活',()=>{
    const state=seed('活力原液',{}, {},true);
    state.participants.C.curHp=100;
    const oral=cast(state,'C').state;
    expect(oral.participants.C.curHp).toBe(420);
    next(oral);next(oral);next(oral);
    expect(oral.participants.C.curHp).toBe(540);
    const fallen=cast(state,'C').state;
    fallen.participants.C.curHp=0;next(fallen);
    expect(fallen.participants.C.curHp).toBe(0);
    const modified=seed('活力原液',{variant:'外用'});
    modified.participants.C.curHp=100;
    const skin=cast(modified,'C').state;
    next(skin);expect(skin.participants.C.curHp).toBe(320);
  });
  it('目标已离场、眩晕、试作交给他人均不扣道具，训练不写正式战报',()=>{
    const state=seed('1号药剂');
    expect(cast(state,'C').consumedItem).toBeUndefined();
    state.training=true;
    expect(cast(state).consumedItem).toBeUndefined();
    expect(alchemyReport(cast(state).state)).toEqual([]);
    state.training=false;
    state.participants.B1.status=[{id:'cc',name:'眩晕',startTurn:1,addedAt:1,combat:{cannotAct:true}}];
    expect(cast(state).consumedItem).toBeUndefined();
    state.participants.B1.status=[];state.participants.B1.left=true;
    expect(cast(state).consumedItem).toBeUndefined();
  });
  it('龙之力三次外用，撤销恢复对应格，超过七天禁用',()=>{
    const state=seed('龙之力');
    const hand:CombatUndo={battle:state,reverse:[]};
    const C=useCombat.getState();
    C.setBattle(state);
    const use=(s:BattleState,h?:CombatUndo)=>applyCombatHand(s,'B1',{kind:'item',targetIds:['B1'],itemId:'batch'},h);
    use(state,hand);
    expect(useItems.getState().items[0].alchemy?.uses).toBe(2);
    restoreCombatHand(hand);
    expect(useItems.getState().items[0].alchemy?.uses).toBe(3);
    for(let i=0;i<3;i++){C.setBattle(state);use(state);}
    expect(useItems.getState().items).toHaveLength(0);
    expect(cast(seed('龙之力',{}, {day:7})).skipped).toBe(true);
  });
  it('阿波罗警告后才引爆，可中止但不返还物品，离场免伤',()=>{
    const state=seed('太阳神·阿波罗',{}, {bomb:'精密操控'});
    const out=cast(state,'A');
    expect(out.consumedItem?.id).toBe('batch');
    const pending=out.state;
    expect(pending.participants.A.curHp).toBe(1000);
    next(pending);
    expect(pending.participants.A.curHp).toBe(1000);
    const abort=cast(pending,'','@alchemy/abort');
    expect(abort.state.alchemy?.delay).toBeUndefined();
    expect(abort.consumedItem).toBeUndefined();
    expect(abort.state.participants.C.curHp).toBe(1000);
    pending.participants.D.left=true;
    const after=settleAction({state:pending,actorId:'B1',kind:'defend',targetIds:[]}).state;
    expect(after.participants.D.curHp).toBe(1000);
    expect(after.participants.C.curHp).toBeLessThan(1000);
    expect(after.participants.A.curHp).toBeLessThan(1000);
    expect(buildBattleRecord(after,'player')).toContain('炼金实战');
  });
  it('范围与威力专长生效，精密可排除友军，哈迪斯只伤三轮',()=>{
    const plain=cast(seed('中级精神力炸弹'),'A').state;
    expect(plain.participants.D.curHp).toBe(1000);
    const broad=cast(seed('中级精神力炸弹',{}, {bomb:'范围提升'}),'A').state;
    expect(broad.participants.D.curHp).toBeLessThan(1000);
    const heavy=cast(seed('中级精神力炸弹',{}, {bomb:'威力提升'}),'A').state;
    expect(heavy.participants.A.curHp).toBeLessThan(plain.participants.A.curHp);
    const state=seed('冥界之焰·哈迪斯',{}, {bomb:'精密操控'});
    expect(alchemyPlan(state,'B1','batch','A',useItems.getState().items[0]).omit).toContain('C');
    const line=cast(state,'A','batch',['C']).state;
    next(line);next(line);next(line);
    expect(line.participants.C.curHp).toBe(1000);
    const hp=line.participants.A.curHp;
    expect(hp).toBeLessThan(1000);
    next(line);expect(line.participants.A.curHp).toBe(hp);
  });
  it('太阳秘药战斗快照只降低火系伤害',()=>{
    const s=seed('燃烧药剂',{}, {doses:{'太阳秘药':1}});
    s.participants.B1.status=[
      {id:'burn',name:'燃烧',addedAt:1,startTurn:1,combat:{dotPerRound:100}},
      {id:'bleed',name:'流血',addedAt:1,startTurn:1,combat:{dotPerRound:100}}
    ];
    next(s);
    expect(s.participants.B1.curHp).toBe(808);
    const burned=cast(s,'A').state;
    next(burned);next(burned);
    const damage=burned.participants.A.curHp;
    next(burned);
    expect(damage).toBeLessThan(1000);
    expect(burned.participants.A.curHp).toBe(damage);
  });
  it('烈阳仅限制药剂，持续两轮，体力高者免除压制',()=>{
    const state=seed('烈阳之怒·阿波罗');
    state.initialState.A.attrs.con=30;
    const active=cast(state,'A').state;
    next(active);
    const detonated=settleAction({state:active,actorId:'B1',kind:'defend',targetIds:[]}).state;
    expect(detonated.alchemy!.scorch.A).toBeUndefined();
    expect(detonated.alchemy!.scorch.B).toBe(3);
    expect(detonated.alchemy!.scorch.C).toBe(3);
  });
  it('激活造物以玩家行动下令，护卫仅分担下一击，出勤随战报结算',()=>{
    const state=seed('凛冬牛头人',{}, {active:'凛冬牛头人'});
    const command=alchemyCommands(state,'B1')[0];
    const out=cast(state,'C',command.id);
    expect(out.consumedItem).toBeUndefined();
    expect(out.state.alchemy?.guard).toBe('C');
    const hit=(s:BattleState)=>settleAction({state:s,actorId:'A',kind:'attack',targetIds:['C']}).state;
    const guarded=hit(out.state);
    expect(guarded.alchemy?.guard).toBeUndefined();
    expect(guarded.participants.C.curHp).toBeGreaterThan(hit(state).participants.C.curHp);
    expect(alchemyReport(guarded).join('')).toContain('造物出战');
  });
});
