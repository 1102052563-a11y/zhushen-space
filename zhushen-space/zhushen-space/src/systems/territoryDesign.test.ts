import {afterEach, beforeEach, expect, it} from 'vitest';
import {useTerritory} from '../store/territoryStore';
import {useItems} from '../store/itemStore';
import {useMisc} from '../store/miscStore';
import {blankPlan, commitPlan, revisePlan} from './territoryDesign';
import {tickTerritory} from './territoryIndustry';
import {useTurnChanges} from '../store/turnChangesStore';
import {useLedger} from './ledger/ledgerStore';

const restores=[useTerritory,useItems,useMisc,useTurnChanges,useLedger].map(store=>{
  const state=store.getState();
  return ()=>store.setState(state as never,true);
});
afterEach(()=>restores.forEach(reset=>reset()));
const t=useTerritory.getState;
const bp={...blankPlan(),name:'琴台',effect:'感应风向',appearance:'月下石台'};
beforeEach(()=>{t().clearTerritory();t().unlock();});
it('无名称和形态也能建设，重置后无上局形态、提案或项目',()=>{
  expect(t()).toMatchObject({name:'',form:'',unlocked:true});
  expect(commitPlan(bp)).toBeUndefined();
  useTerritory.setState({name:'静海',form:'一片乐谱',ecology:'声纹',lastLandTurn:21});
  expect(t().buildings[0].name).toBe('琴台');
  t().clearTerritory();
  expect(t()).toMatchObject({name:'',form:'',ecology:'',buildings:[],logs:[],proposals:[],lastLandTurn:undefined});
});
it('蓝图确认失败保留提案，成功后防重放，其他选项仍可查看',()=>{
  const p={id:'sample',turn:1,summary:'规划',blueprints:[bp,{...bp,name:'鸣廊'}]};
  useTerritory.setState({proposals:[p]});
  const source={id:p.id,index:0,original:bp};
  expect(commitPlan({...bp,material:'金石',amount:3},undefined,source)).toBeTruthy();
  expect(t().proposals[0]).toBe(p);
  expect(commitPlan(bp,undefined,source)).toBeUndefined();
  expect(t().proposals[0].blueprints.map(b=>b.name)).toEqual(['鸣廊']);
  expect(commitPlan({...bp,name:'重试'},undefined,source)).toBeTruthy();
  expect(t().buildings).toHaveLength(1);
});
it('编辑与分支升级沿用原编号，施工期间不允许改写',()=>{
  useMisc.setState({paradiseTime:'轮回历0001年01月01日 08:00'});
  commitPlan(bp);
  const old=t().buildings[0];
  expect(commitPlan({...revisePlan(old,false),name:'庭院'},old)).toBeUndefined();
  expect(commitPlan(bp,old)).toBeTruthy();
  const current=t().buildings[0];
  expect(commitPlan({...revisePlan(current,true,'音律之庭'),cost:0,hours:2})).toBeUndefined();
  expect(commitPlan(bp,current)).toBeTruthy();
  useMisc.setState({paradiseTime:'轮回历0001年01月01日 10:00'});
  tickTerritory();
  expect(t().buildings).toMatchObject([{id:old.id,name:'音律之庭',level:2}]);
});
it('生产或研究没有产物与周期不能提交',()=>{
  expect(commitPlan({...bp,kind:'生产',output:''})).toBeTruthy();
  expect(commitPlan({...bp,kind:'研究',output:'法则',cycle:0})).toBeTruthy();
  expect(t().buildings).toHaveLength(0);
});
