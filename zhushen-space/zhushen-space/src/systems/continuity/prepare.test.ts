import { beforeEach, afterEach, expect, it } from 'vitest';
import { useMisc } from '../../store/miscStore';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useNpc, type NpcRecord } from '../../store/npcStore';
import { useWorldRecord, type WorldRecord } from '../../store/worldRecordStore';
import { usePlayer } from '../../store/playerStore';
import { buildStoryContext } from '../storyMemory/contextBuilder';
import { defaultStoryConfig, emptyStory, type StorySummary } from '../storyMemory/types';
import { storyCatalog } from '../storyMemory/storyCatalog';
import { currentScene, prepareContinuity, scopedCatalog } from './prepare';

const home='轮回乐园';
const row:StorySummary={id:'S100',title:'入港',world:home,text:'简宁替我修好了怀表，后来去南市搬家。',
  from:1,to:4,rowIds:[2,4,6,8],threadIds:[],items:['怀表'],characters:['简宁']};
const story={...emptyStory(),small:[row],turn:71};
const cfg={...defaultStoryConfig,mode:'local' as const};
const selected={smallSummaries:['S100'],largeSummaries:[],characters:[],items:[],player:[]};
const args={input:'回想简宁修表的事',turn:71,cfg,route:'local' as const,selected,recent:[]};
const before=[useMisc.getState(),useItems.getState(),useNpc.getState(),useWorldRecord.getState(),usePlayer.getState()] as const;
beforeEach(()=>{
  useMisc.setState({worldName:home,storyMemory:story});
  useWorldRecord.setState({records:[],activeId:null});
  usePlayer.setState({profile:{...before[4].profile,name:'温舟'}});
  useNpc.setState({npcs:{C1:{id:'C1',name:'简宁',onScene:false,relations:'B1:欠他的费用已清',isFriend:true} as NpcRecord}});
});
afterEach(()=>{
  useMisc.setState(before[0]);useItems.setState(before[1]);useNpc.setState(before[2]);useWorldRecord.setState(before[3]);usePlayer.setState(before[4]);
});
function render(input=args.input,options={}) {
  const current={...cfg,...options};
  const catalog=storyCatalog(current);
  const result=prepareContinuity({...args,input,catalog,cfg:current});
  const context=buildStoryContext(catalog,result?.selected??selected,result?.cfg??current,new Set(),undefined,result?.filter);
  return (result?.review.content??'')+[...context.memory,...context.structPlayer,...context.structRest].map(m=>m.content).join('');
}
it('把已确认经历和现态同时交给正文，不抄写两份、不改原始状态',()=>{
  const text=render();
  expect(text).toContain('简宁（离场）');expect(text).toContain('欠他的费用已清');
  expect(text.split('修好了怀表')).toHaveLength(2);
  expect(useMisc.getState().storyMemory).toBe(story);
  expect(render(undefined,{continuity:false})).not.toContain('本轮记忆核对');
  expect(render(undefined,{maxSmall:0,maxNpcs:0,maxPlayer:0})).not.toContain('修好了怀表');
});
it('读档、回退与更改结论后不重复使用旧回忆',()=>{
  render();
  useMisc.setState({storyMemory:{...story,small:[{...row,text:'简宁没修好怀表。'}]}});
  expect(render()).toContain('没修好');expect(render()).not.toContain('修好了');
  useMisc.setState({storyMemory:emptyStory()});
  expect(render()).not.toContain('怀表');
});
it('不借核心总结和人物线索透露封存实物',()=>{
  useItems.setState({personalVault:[{name:'怀表'} as InventoryItem]});
  expect(render()).not.toContain('怀表');
});
it('同世界重开时，审查员不会将旧站内容认作当前状态',()=>{
  const record={id:'new',status:'active',name:'山城',instanceId:2,entryMessageId:140,enteredAt:{turn:70}} as WorldRecord;
  useWorldRecord.setState({records:[record],activeId:record.id});
  useMisc.setState({worldName:'山城',storyMemory:{...story,small:[{...row,world:'山城'}]}});
  expect(render('问简宁修表的事')).not.toContain('修好了怀表');
  expect(render('我回忆上次修表的事')).toContain('修好了怀表');
});
it('核对块与原资料共享字符预算，最小配置也不超限',()=>{
  expect(render(undefined,{budget:500}).length).toBeLessThanOrEqual(500);
  expect(render('我现在进入战斗，举盾掩护队友')).not.toContain('怀表');
});
it('空世界名的旧档按乐园处理，追问原约时不要求伏笔逐字复述人物',()=>{
  useMisc.setState({worldName:'',storyMemory:{...story,small:[{...row,threadIds:['F2']}],
    threads:[{id:'F2',text:'重逢时归还通行证',status:'open',source:row.id}]}});
  expect(render('询问简宁当年的约定')).toContain('重逢时归还通行证');
});
it('待总结积压不跨站、不读取未来回合、战中不补长档',()=>{
  const t={turn:68,rowId:81,world:home,input:'看看',text:'本次抵达'};
  useMisc.setState({storyMemory:{...story,pending:[{...t,world:'旧港',text:'旧港秘密'},{...t,rowId:34,text:'前次返家'},
    {...t,rowId:90,turn:76,text:'未来进度'},t]}});
  useWorldRecord.setState({records:[{id:'left',status:'left',departureMessageId:50} as WorldRecord]});
  const out=render();
  expect(out).toContain('本次抵达');expect(out).not.toMatch(/旧港秘密|前次返家|未来进度/);
  expect(render('进入战斗，攻击简宁')).not.toMatch(/本次抵达|修好了怀表/);
});
it('同名世界第三次继承第二次重开，首次只能作回忆且不能重开旧约',()=>{
  const visit=(id:string, instanceId:number, start:number, end?:number)=>({id,instanceId,name:'山城',entryMessageId:start,
    departureMessageId:end,status:end?'left':'active',enteredAt:{turn:Math.floor(start/2)}} as WorldRecord);
  useWorldRecord.setState({activeId:'v3',records:[visit('v1',1,1,10),visit('v2',2,21,40),{...visit('v3',3,45),fromInstance:'v2'}]});
  useMisc.setState({worldName:'山城',storyMemory:{...story,small:[{...row,world:'山城',threadIds:['F1']}],
    threads:[{id:'F1',text:'简宁欠修表费',status:'open',source:row.id}]}});
  expect(render('修表')).not.toContain('修好了怀表');
  const past=render('回想简宁修表的事');
  expect(past).toContain('修好了怀表');expect(past).not.toContain('欠修表费');
  useMisc.setState({storyMemory:{...story,small:[{...row,world:'山城',from:12,to:14,rowIds:[24,26,28]}]}});
  expect(render('修表')).toContain('修好了怀表');
});
it('战斗索引不会向模型发送封箱名、离场人物、备用装备、旧总结和闲置称号',()=>{
  useItems.setState({items:[{id:'I1',name:'药剂',tactical:true},{id:'I2',name:'备用弓'}] as InventoryItem[],
    personalVault:[{name:'怀表'} as InventoryItem]});
  const view=currentScene({...args,input:'进入战斗，抵挡敌人',recent:[]});
  const catalog=storyCatalog(cfg);
  catalog.player.push({id:'P1',name:'歌者',hint:'称号 · 未佩戴',detail:()=>''});
  const result=scopedCatalog(catalog,view,cfg);
  expect(result.items.map(i=>i.name)).toEqual(['药剂']);
  expect(result.characters).toEqual([]);
  expect(result.smallSummaries).toEqual([]);
  expect(result.player.some(p=>p.id==='P1')).toBe(false);
  expect(scopedCatalog(catalog,{...view,fighting:false},cfg).smallSummaries).toEqual([]);
});
it('职业传承只读已生效的角色状态，关掉主角索引不另行引入',()=>{
  usePlayer.setState({profile:{...before[4].profile,profession:'渡船人'}});
  expect(render('回想自己的职业')).toContain('当前职业·渡船人');
  expect(render('回想自己的职业',{maxPlayer:0})).not.toContain('当前职业');
});
