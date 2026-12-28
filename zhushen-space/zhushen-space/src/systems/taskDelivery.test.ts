import { it,expect } from 'vitest';
import { deliveryDraft, deliveryLines, recordDeliveries } from './taskDelivery';
import type { ArchivedTask } from '../store/miscStore';
type Snap=Parameters<typeof recordDeliveries>[0];
const t={id:'T_13',name:'苔下伏声',status:'已完成',worldName:'云苔荒原',settledAt:1000,reward:'「听潮」捕声熟练度提升（对沙下、苔下潜伏声源分辨更快更准）；材料「风蚀砂晶」×2（一阶材料，可换物或制器）；云苔样本交哨站换得「代送鸢人补给袋」（一阶下品·容器，轻便防风）。'} as ArchivedTask;
const snap=(qty:number,archivedTasks=[t])=>({worldName:t.worldName,world:{lastWorldSettleAt:50},archivedTasks,
  items:[{name:'风蚀砂晶',quantity:qty},{name:'粗麻补给袋',quantity:qty?1:0}]}) as unknown as Snap;
const line='物品变动：补给袋×1入手（韩烛按云苔五份折算交付）；风蚀砂晶×2入手（白芨按苔下伏声约定当面交付）。';
it('苔下伏声归档后交接，实际砂晶计数，名称不同的补给袋未核销，不把技能当物品',()=>{
  const old=snap(0), claimed=recordDeliveries(old,snap(2),'苔下伏声约定的两枚风蚀砂晶。',line);
  expect(deliveryLines(claimed[0])).toEqual([
    {name:'风蚀砂晶',expected:2,received:2,left:0},{name:'代送鸢人补给袋',expected:1,received:0,left:1}]);
  expect(t.receivedGoods).toBeUndefined();
  expect(deliveryDraft(claimed[0])).toContain('风蚀砂晶 已核实 2/2');
  expect(deliveryDraft(claimed[0])).toContain('代送鸢人补给袋 已核实 0/1，尚待核实 1');
  expect(deliveryDraft(claimed[0])).toContain('已领的不重复发放');
});
it('原有存量不变，隔轮各领一枚，回放相同快照不会重复计入',()=>{
  const old=snap(4);
  const first=recordDeliveries(old,snap(5),'',line);
  expect(deliveryLines(first[0])[0].left).toBe(1);
  expect(recordDeliveries(old,snap(5,first),'',line)).toBe(first);
  const last=recordDeliveries(snap(5,first),snap(6,first),'',line);
  expect(deliveryLines(last[0])[0].left).toBe(0);
  expect(recordDeliveries(snap(6,last),snap(5,last),'',line)).toBe(last);
});
it.each(['领取风蚀砂晶×2。','苔下伏声只提到了风蚀砂晶。','苔下伏声：风蚀砂晶待交付。','苔下伏声：购买风蚀砂晶收到两枚。','<UpdateVariable>苔下伏声：风蚀砂晶×2入包。</UpdateVariable>'])('证据不足不认领 %s',story=>{
  const after=snap(2);
  expect(recordDeliveries(snap(0),after,'',story)).toBe(after.archivedTasks);
});
it('跨世界、同名材料归属不清和已人工核对均不改记录',()=>{
  for(const after of [{...snap(2),worldName:'北地'},snap(2,[t,{...t,id:'T_20'}]),snap(2,[{...t,rewardChecked:true}]),snap(3)])
    expect(recordDeliveries(snap(0),after,'',line)).toBe(after.archivedTasks);
});
it('清单兼容旧奖励字串，过滤条件与随机项',()=>{
  expect(deliveryLines({...t,reward:'铁屑×4；技能点×3；「白银」×2或「黄金」×1；随机获得铁片×1；材料：槐叶×5'}).map(x=>x.name)).toEqual(['铁屑','槐叶']);
  expect(deliveryLines({...t,status:'失败'})).toEqual([]);
});
