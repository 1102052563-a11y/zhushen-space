import {beforeEach,afterEach,it,expect} from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useCombat } from '../store/combatStore';
import { moveStorage,vaultEntryWarning } from './personalVault';
import { checkVaultGains,visiblePanelSummary } from './vaultVisibility';
import { pushSceneNotice,pushGrowthNotice,pushFacilityGranted,checkpointNotices } from './allocNotice';
import { storyNotices } from './narrativeContext';
import { contextForMacros,projectMvuContext } from './mvu/context';
import { buildMvuSnapshot } from './mvu/snapshot';
import { buildInventory,planInventory } from './mvu/inventory';
import { applyNativeAssets } from './mvu/nativeAssets';
import { checkContextAccess } from './mvu/contextAccess';
import { battleView } from './mvu/battleView';
import { flushPersistWrites } from './compressedStorage';
import { itemCoreReset,seedItemsIfEmpty } from './ledger/itemCore';

const items=():InventoryItem[]=>['残旧图册','港口之钥','摩擦铁片','后备护甲','止血丹'].map((name,i)=>({
  id:'I_B1_0'+(i+1),name,category:i===3?'防具':i===1?'重要物品':i===4?'丹药':'材料',quantity:1,
  gradeDesc:'绿色',effect:'说明'+i,equipped:false,tags:[],addedAt:i+1
}));
const bag=useItems.getState;
beforeEach(()=>{
  useMisc.setState({worldName:'轮回乐园',turnCount:15});
  useItems.setState({items:items(),personalVault:[],panelEvents:[]});
  seedItemsIfEmpty(bag().items);
});
afterEach(()=>{useItems.setState(useItems.getInitialState(),true);useMisc.setState(useMisc.getInitialState(),true);
 useCombat.setState(useCombat.getInitialState(),true);itemCoreReset();});
it('存取按原件和编号，战时、世界内和重复提交不能取回',()=>{
 const row=bag().items[1];
 moveStorage([row],'vault');
 expect(vaultEntryWarning()).toContain(row.name);
 expect(bag().items).toHaveLength(4);
 expect(()=>moveStorage([row],'vault')).toThrow();
 useMisc.setState({worldName:'雾港'});
 expect(()=>moveStorage(bag().personalVault,'carry')).toThrow(/封锁/);
 expect(()=>moveStorage([bag().items[0]],'vault')).toThrow(/封锁/);
 useMisc.setState({worldName:'专属房间'});
 useCombat.setState(s=>({battle:{...s.battle,active:true}}));
 expect(()=>moveStorage(bag().personalVault,'tactical')).toThrow(/封锁/);
 useCombat.setState(useCombat.getInitialState());
 moveStorage(bag().personalVault,'tactical');
 expect(bag().items.at(-1)).toMatchObject({name:row.name,id:row.id,tactical:true});
 expect(bag().personalVault).toHaveLength(0);
});
it('封箱不再进变量、宏、近期面板提示，存档保留原件且不会分配同号',async()=>{
 const row=bag().items.at(-1)!;
 useItems.setState({panelEvents:[{id:'A1',source:'开箱入库',items:[{id:row.id,name:row.name,delta:1,left:1}],coins:[]}]});
 moveStorage([row],'vault');
 expect(visiblePanelSummary()).not.toContain(row.name);
 const snap=buildMvuSnapshot('取出'+row.name);
 expect(JSON.stringify(contextForMacros(snap,row.name))).not.toContain(row.name);
 expect(()=>checkVaultGains({新增物品:[{名称:row.name}]},'核对库存')).toThrow();
 expect(()=>checkVaultGains({新增物品:[{名称:row.name}]},'你获得止血丹')).not.toThrow();
 bag().addItem({...row,name:'另一件'});
 expect(bag().items.some(x=>x.id===row.id)).toBe(false);
 flushPersistWrites();
 await useItems.persist.rehydrate();
 expect(bag().personalVault[0]).toMatchObject({id:row.id,quantity:1});
 bag().clearAll();
 expect(bag().personalVault).toEqual([]);
});
it.each([false,true])('封存后普通与 MVU 正文均过滤待发通报，草稿不消费且本地防重保留 (mvu=%s)',mvu=>{
 const restore=checkpointNotices();
 try {
   const row=bag().items[3];
   pushSceneNotice('【场外·强化】对「'+row.name+'」强化成功');
   pushSceneNotice('【场外·强化】对「随身短剑」强化成功');
   pushGrowthNotice('获得「'+row.name+'」');
   pushGrowthNotice('发放编号 '+row.id);
   pushGrowthNotice('学习「踏浪」');
   pushFacilityGranted([row.name]);
   moveStorage([row],'vault');
   let grants:string[]=[];
   const notices=(narrateOnly:boolean)=>JSON.stringify(storyNotices({
     userText:'出门',narrateOnly,mvu,lastNarrative:'',npcIds:new Set<string>(),
     setGrants:names=>{grants=names;},currentWorldRumors:()=>[],
   }));
   expect(notices(true)).not.toMatch(/后备护甲|随身短剑|踏浪/);
   const result=notices(false);
   expect(result).not.toContain(row.name);
   expect(result).not.toContain(row.id);
   expect(result).toContain('随身短剑');
   expect(result).toContain('踏浪');
   expect(grants).toContain(row.name);
   expect(notices(false)).not.toMatch(/随身短剑|踏浪/);
 } finally {restore();}
});
it.each([false,true])('封存袋中物只省略冲突的装物描述，变量和宏不暴露，修改备注不覆盖原文 (native=%s)',native=>{
 const pouch={...items()[0],name:'粗麻补给袋',subType:'补给袋',intro:'袋内装硬苔饼两块、粗盐一包、备用麻布一卷。',
   appearance:'粗麻缝成的袋子，袋口未扎死，翻出半截硬苔饼、一包粗盐和一卷备用麻布。',effect:'可装口粮与杂物。'};
 const cloth={...items()[1],name:'备用麻布',category:'材料' as const};
 useItems.setState({items:[pouch,cloth]});
 moveStorage([cloth],'vault');
 const snapshot=buildMvuSnapshot('检查补给袋',native);
 for(const phase of ['随正文','正文参考','独立更新','重算'] as const){
   const projected=projectMvuContext(snapshot,'检查补给袋','你检查了袋口。',phase);
   expect(projected.prompt).not.toMatch(/备用麻布|I_B1_02/);
   expect(projected.prompt).toContain('粗麻补给袋');
 }
 expect(JSON.stringify(contextForMacros(snapshot,'检查补给袋'))).not.toContain(cloth.name);
 const before=buildInventory().data;
 const row=(before.背包 as Record<string,Record<string,unknown>>)[pouch.id];
 expect(row).not.toHaveProperty('简介');
 expect(row).not.toHaveProperty('外观');
 expect(row.效果).toBe(pouch.effect);
 const after={...before,背包:{[pouch.id]:{...row,备注:'袋口已扎好'}}};
 if(native)applyNativeAssets(before,after);
 else planInventory(before,after)();
 expect(bag().items[0]).toMatchObject({intro:pouch.intro,appearance:pouch.appearance,notes:'袋口已扎好'});
 moveStorage(bag().personalVault,'carry');
 const restored=buildInventory().data.背包 as Record<string,unknown>;
 expect(restored[pouch.id]).toMatchObject({简介:pouch.intro,外观:pouch.appearance});
});
it('不删同名随身物、可能用途、名称片段、无关物品说明或装备效果',()=>{
 const pouch={...items()[0],name:'补给袋',intro:'内装「备用麻布」一卷。',appearance:'袋口缝着备用麻布。',effect:'获得技能【备用麻布】'};
 const cloth={...items()[1],name:'备用麻布'};
 const spare={...cloth,id:'I_B1_07',tactical:true};
 const other={...items()[2],name:'制作图纸',intro:'内含备用麻布一卷。',effect:'制作备用麻布。'};
 useItems.setState({items:[pouch,spare,other],personalVault:[cloth]});
 const view=()=>buildInventory().data.背包 as Record<string,Record<string,unknown>>;
 expect(view()[pouch.id].简介).toBe(pouch.intro);
 useItems.setState({items:[pouch,other]});
 expect(view()[pouch.id]).toMatchObject({外观:pouch.appearance,效果:pouch.effect});
 expect(view()[pouch.id]).not.toHaveProperty('简介');
 expect(view()[other.id].简介).toBe(other.intro);
 for(const intro of ['内装备用麻布袋一只。','曾装有备用麻布。','用于收纳备用麻布。','表面有备用麻布的图案。']){
   useItems.setState({items:[{...pouch,intro}]});
   expect(view()[pouch.id].简介).toBe(intro);
 }
 useItems.setState({items:[{...pouch,intro:'袋中有两瓶中和剂和绷带一卷。'}],personalVault:[{...cloth,name:'中和剂'}]});
 expect(view()[pouch.id]).not.toHaveProperty('简介');
});
it('不可操作装备或过期引用，批量失败不挪走第一件',()=>{
 const pair=bag().items.slice(0,2);
 bag().updateItem(pair[1].id,{equipped:true});
 expect(()=>moveStorage(pair,'vault')).toThrow();
 expect(()=>moveStorage(bag().items,'vault')).toThrow();
 expect(bag().items).toHaveLength(5);
 expect(bag().personalVault).toHaveLength(0);
});
it('战斗视野保留战术、重要、恢复类物品，点名与脱战自动补回，隐藏条目不能改写',()=>{
 moveStorage([bag().items[2]],'tactical');
 const base=buildMvuSnapshot('拔刀迎战');
 const view=(input:string)=>projectMvuContext(base,input,'','随正文');
 const v=view('拔刀迎战');
 expect(v.stats.battle?.items).toBe(2);
 expect(v.prompt).not.toMatch(/残旧图册|后备护甲/);
 for(const name of ['港口之钥','摩擦铁片','止血丹'])expect(v.prompt).toContain(name);
 expect(view('拔刀迎战，取出残旧图册').prompt).toContain('残旧图册');
 expect(view('战斗结束，清点战利品').prompt).toContain('后备护甲');
 expect(()=>checkContextAccess(base.data,v.data,{op:'replace',path:'/背包/I_B1_01/数量',value:0})).toThrow();
 expect(bag().items.length).toBe(5);
});
it('参战者、队友和点名保留，旁观者只去掉装备与能力。无名单时保留未知人物',()=>{
 const person=(name:string)=>({姓名:name,在场:true,技能:{a:{名称:'追击'}},状态:'正常'});
 const actors={C1:person('巡卫'),C2:person('商贩'),C3:{...person('伙伴'),_好友:true},C4:person('药师')};
 const test=(ids:string[])=>battleView({在场NPC:actors,_离场NPC:{C9:'路人'}},'拔刀迎战，保护药师','','',ids)!.view;
 expect(test([]).在场NPC).toEqual(actors);
 const v=test(['C1']);
 expect(v.在场NPC).toMatchObject({C1:actors.C1,C3:actors.C3,C4:actors.C4,C2:{姓名:'商贩'}});
 expect((v.在场NPC as typeof actors).C2).not.toHaveProperty('技能');
 expect(v._离场NPC).toEqual({});
});