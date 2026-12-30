import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { useTerritory } from '../store/territoryStore';
import type { Blueprint } from '../store/territoryTypes';
import { useTeam } from '../store/adventureTeamStore';
import { useCharacters } from '../store/characterStore';
import { useCraft } from '../store/craftStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { memberBlockReason } from './dispatchEngine';
import { craftCost } from './craftEngine';
import { craftInputOf } from './craftRecipes';
import { territoryCraftDiscount, territoryWorkers } from './territoryStaff';
import { buildingBusy, formulasFor, previewOrder, recallWorker, researchBonus,
  startConstruction, startOrder, tickTerritory } from './territoryIndustry';

const T = useTerritory.getState;
const bag = useItems.getState;
const craft = useCraft.getState;
const restore = [useTerritory,useTeam,useCharacters,useCraft,useItems,useMisc,useNpc].map(store => {
  const before = store.getState();
  return () => store.setState(before as never, true);
});

const plan: Blueprint = { name: '星砂炉', kind:'生产', effect:'星砂凝固', appearance:'铜', cost:200, hours:0, input:'星砂', output:'星剑胚', cycle:4 };
const ore: InventoryItem = {
  id: 'ore', name: '星砂', category: '材料', gradeDesc:'白色', quantity:10, equipped:false, tags:[], addedAt:1, effect:'',
};
const order = () => ({ buildingId:T().buildings[0].id, batches:1, formula:'plan' });
const go = (paradiseTime: string) => { useMisc.setState({ paradiseTime }); tickTerritory(); };

beforeEach(() => {
  T().unlock({ name:'星城' });
  T().storeItem({name:'星砂',quantity:10,category:'材料',gradeDesc:'白色'});
  useMisc.setState({paradiseTime:'轮回历0001年01月31日 08:00',worldName:'轮回乐园'});
  useItems.setState({items:[ore],currency:{...bag().currency,乐园币:1000}});
});
afterEach(() => {
  restore.forEach(fn => fn());
});

describe('领地施工与委托', () => {
  it('尚未开辟时不写工期，空轮回历首次授时不预支工时，旧档无工作队列也能恢复', () => {
    T().clearTerritory();
    const locked = T();
    tickTerritory();
    expect(T()).toBe(locked);
    expect(startConstruction(plan)).toContain('开辟');
    useMisc.setState({ paradiseTime:'' });
    T().unlock();
    T().upsertBuilding({name:'旧城楼',level:2,effect:'旧档记录'});
    expect(startConstruction({...plan, hours:1})).toBeUndefined();
    expect(T().industry?.anchor).toBe('');
    go('轮回历0008年09月30日 23:30');
    expect(T().industry?.jobs[0].remaining).toBe(60);
    go('轮回历0008年10月01日 00:30');
    expect(T().buildings.map(b=>b.name)).toEqual(['旧城楼','星砂炉']);
    const {merge} = useTerritory.persist.getOptions();
    const legacy = merge!({unlocked:true, buildings:T().buildings.slice(0,1),storageItems:[]}, T());
    useTerritory.setState(legacy,true);
    expect(T().industry).toBeUndefined();
    tickTerritory();
    expect(T().industry?.jobs).toHaveLength(0);
    expect(T().buildings[0].effect).toBe('旧档记录');
  });

  it('同一张即时升级蓝图只能结算一次，生产连点不会重复领料', () => {
    startConstruction(plan);
    const up = {...plan,upgradeId:T().buildings[0].id,upgradeFromLevel:1};
    expect(startConstruction(up)).toBeUndefined();
    expect(startConstruction(up)).toContain('等级');
    expect(T().buildings[0].level).toBe(2);
    expect(bag().currency.乐园币).toBe(600);
    expect(startOrder(order())).toBeUndefined();
    expect(startOrder(order())).toContain('占用');
    expect(T().storageItems[0].quantity).toBe(9);
  });

  it('存档载入后按剩余工作推进，入库失败时保留全部工作进度可重试', () => {
    startConstruction(plan);
    startOrder({...order(),batches:2});
    go('轮回历0001年01月31日 12:00');
    const copy = JSON.parse(JSON.stringify(T()));
    const {merge} = useTerritory.persist.getOptions();
    T().clearTerritory();
    useTerritory.setState(merge!(copy,T()),true);
    tickTerritory();
    expect(T().storageItems[1].quantity).toBe(1);
    const save = T().storeItem;
    useTerritory.setState({storeItem:()=>{}});
    expect(()=>go('轮回历0001年01月31日 16:00')).toThrow('入库失败');
    expect(T().industry?.jobs[0]).toMatchObject({done:1, remaining:240});
    useTerritory.setState({storeItem:save});
    tickTerritory();
    expect(T().storageItems[1].quantity).toBe(2);
    expect(T().industry?.jobs).toHaveLength(0);
  });

  it('按工期预占建筑位，先核对库存与余额，再一次性扣费，跨月回归只完工一次', () => {
    const p = {...plan,hours:24,material:'星砂',amount:4};
    expect(startConstruction({...p,cost:1001})).toContain('不足');
    expect(startConstruction({...p,amount:20})).toContain('还缺');
    expect(T().storageItems[0].quantity).toBe(10);
    expect(bag().currency.乐园币).toBe(1000);
    expect(startConstruction(p)).toBeUndefined();
    expect(T().storageItems[0].quantity).toBe(6);
    expect(bag().currency.乐园币).toBe(800);
    expect(startConstruction(p)).toContain('同名');
    expect(startConstruction({...p, name:'房2',amount:1})).toBeUndefined();
    expect(startConstruction({...p, name:'房3',amount:1})).toBeUndefined();
    expect(startConstruction({...p, name:'房4',amount:1})).toContain('已满');
    useMisc.setState({worldName:'白雾峡湾',worldTime:'1948年08月12日 22:00'});
    tickTerritory();
    expect(T().buildings).toHaveLength(0);
    go('轮回历0001年02月01日 08:00');
    expect(T().buildings).toHaveLength(3);
    useMisc.setState({worldName:'轮回乐园'});
    tickTerritory();
    expect(T().industry?.lastReport).toContain('星砂炉');
    expect(T().industry?.lastReport).toContain('24 小时');
    const completed = T();
    tickTerritory();
    expect(T()).toBe(completed);
    expect(T().buildProgress).toBe(75);
    expect(bag().currency.乐园币).toBe(400);
  });

  it('不同品质不代选，锁定物资不消耗，支付错误还原仓库、建筑与钱包', () => {
    const p = {...plan,material:'星砂',amount:4};
    T().storeItem({name:'星砂',gradeDesc:'蓝色',quantity:2,category:'材料'});
    expect(startConstruction(p)).toContain('多种');
    T().takeItem(T().storageItems[1].id);
    T().storeItem({name:'星砂',gradeDesc:'蓝色',quantity:10,category:'材料',item:{...ore,locked:true}});
    expect(startConstruction({...p,amount:11})).toContain('还缺');
    const previous = T().storageItems;
    const adjust = bag().adjustCurrency;
    useItems.setState({adjustCurrency:(...args)=>{ adjust(...args); throw Error('扣费异常'); }});
    expect(()=>startConstruction(p)).toThrow('扣费异常');
    expect(T().storageItems).toBe(previous);
    expect(bag().currency.乐园币).toBe(1000);
    expect(T().buildings).toHaveLength(0);
  });

  it('整批备料、按批入库；读到相同时间或先前时钟无双发，升级后沿用建筑 ID', () => {
    startConstruction(plan);
    const id = T().buildings[0].id;
    expect(startOrder({...order(),batches:3})).toBeUndefined();
    expect(T().storageItems[0].quantity).toBe(7);
    expect(buildingBusy(id)).toBe(true);
    const updated = {...plan,name:'凝星炉',effect:'升级后',upgradeId:id};
    expect(startConstruction(updated)).toContain('工作');
    go('轮回历0001年01月31日 12:00');
    expect(T().storageItems[1]).toMatchObject({name:'星剑胚',quantity:1});
    go('轮回历0001年01月31日 08:00');
    go('轮回历0001年01月31日 12:00');
    expect(T().storageItems[1].quantity).toBe(1);
    go('轮回历0001年01月31日 20:00');
    tickTerritory();
    expect(T().storageItems[1].quantity).toBe(3);
    expect(startConstruction(updated)).toBeUndefined();
    expect(T().buildings).toMatchObject([{id,name:'凝星炉',level:2,effect:'升级后'}]);
    expect(previewOrder(order()).job?.total).toBe(228);
  });

  it('驻守期间不能同时派遣或重复领工；召回后只恢复未完成工作量对应的工时', () => {
    const npc = {...defaultNpcRecord('C1'),name:'云芙',onScene:false,profession:'星砂'};
    useNpc.setState({npcs:{C1:npc}});
    T().addMember('C1');
    startConstruction(plan);
    startConstruction({...plan,name:'星砂仓'});
    const assigned = {...order(),workerId:'C1'};
    const another = {...assigned,buildingId:T().buildings[1].id};
    expect(startOrder(assigned)).toBeUndefined();
    expect(T().industry?.jobs[0].total).toBe(192);
    expect(memberBlockReason(npc)).toContain('驻守');
    expect(startOrder(another)).toContain('驻守');
    go('轮回历0001年01月31日 09:36');
    recallWorker(T().industry!.jobs[0].id);
    expect(T().industry?.jobs[0].remaining).toBe(120);
    expect(memberBlockReason(npc)).toBeNull();
    useTeam.setState({dispatchActive:{memberIds:['C1']} as NonNullable<ReturnType<typeof useTeam.getState>['dispatchActive']>});
    expect(startOrder(another)).toContain('外出');
    useTeam.setState({dispatchActive:null});
    expect(startOrder(another)).toBeUndefined();
    useNpc.setState({npcs:{C1:{...npc,inCombat:true}}});
    tickTerritory();
    expect(territoryWorkers().size).toBe(0);
    expect(T().industry?.jobs[1].remaining).toBe(240);
  });

  it('研究按乐园时间完成，只缩短后续工期', () => {
    startConstruction({...plan,kind:'研究',output:'星砂分离'});
    expect(startOrder(order())).toBeUndefined();
    tickTerritory();
    expect(researchBonus()).toBe(0);
    go('轮回历0001年01月31日 14:00');
    expect(researchBonus()).toBe(3);
    expect(startOrder(order())).toContain('已立项');
    expect(previewOrder({...order(),topic:'新研究'}).job?.total).toBe(233);
    expect(useMisc.getState().paradiseTime).toBe('轮回历0001年01月31日 14:00');
  });

  it('领地训练设施对合成工坊的实际手工费生效，拆除后恢复', () => {
    startConstruction({...plan,kind:'训练'});
    expect(territoryCraftDiscount()).toBe(2);
    craft().setMode('forge');
    craft().addInput(craftInputOf(ore, 3));
    const base = craftCost(craft().session.inputs);
    expect(craft().startCraft().ok).toBe(true);
    expect(craft().session.cost).toBe(Math.round(base * .98));
    T().removeBuilding(plan.name);
    expect(territoryCraftDiscount()).toBe(0);
  });

  it('按已学炼金配方备料并保留效果，不消耗主角背包', () => {
    startConstruction(plan);
    useCharacters.getState().addSubProfession('B1',{name:'炼金术',tier:'新手'});
    useCharacters.getState().addRecipe('B1','炼金术',{name:'星光药剂', id:'p1',materials:'星砂 ×2',output:'星光药剂：治疗轻伤'});
    const formula = formulasFor(T().buildings[0])[1];
    expect(startOrder({...order(),formula:formula.key,batches:2})).toBeUndefined();
    expect(T().storageItems[0].quantity).toBe(6);
    go('轮回历0001年01月31日 16:00');
    expect(T().storageItems[1]).toMatchObject({name:'星光药剂',category:'消耗品',quantity:2,effect:'星光药剂：治疗轻伤'});
    expect(bag().items[0]).toEqual(ore);
  });
});
