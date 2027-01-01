import { it, expect } from 'vitest';
import { defaultStoryConfig, emptyStory, type StorySummary } from '../storyMemory/types';
import { recallLinks, deedEvidence } from './recall';
import type { Scene } from './types';

const scene: Scene = { input:'', world:'港口', turn:80, recent:'', history:[], location:'', fighting:false, sealed:[] };
const row = (n:number,text:string,characters=['我','沈墨']):StorySummary=>({id:'S'+n,from:n,to:n,world:'港口',title:'码头',text,
  characters,items:[],rowIds:[n*2],threadIds:[]});
const story={...emptyStory(), small:[
  row(1,'沈墨在东岸油坊借出鲸油灯，许诺帮我修理铜表'),row(9,'沈墨在西站归还铜表，尾款核销'),
  row(31,'纪伯在东岸听到歌声',['纪伯']),row(71,'沈墨给了我一条鱼'),row(88,'沈墨摔坏铜表'),
  {...row(75,'沈墨偷偷丢弃了铜表'),stale:true}]};
const initial = {smallSummaries:['S71'],largeSummaries:[],characters:[],items:[],player:[]};
const select = (input:string, maxSmall=2, recent='')=>recallLinks({...scene,input,recent}, story,
  {...defaultStoryConfig,maxSmall},initial,'local','我');
it('连接相隔多轮的承诺和履行，不借用将来或过期条目',()=>{
  const chosen=select('回忆沈墨最后把铜表怎么处理了');
  expect(chosen.selected.smallSummaries).toEqual(['S9','S1']);
  expect([...chosen.names]).toContain('沈墨');
  expect(initial.smallSummaries).toEqual(['S71']);
});
it('物品或地点可以引出早期事件，不用输入人名',()=>{
  expect(select('回想那盏鲸油灯',1).selected.smallSummaries).toEqual(['S1']);
  expect(select('当初东岸油坊里发生了什么',1).selected.smallSummaries).toEqual(['S1']);
});
it('根据近期上下文解析后续指代，沿用用户关闭的类别与条数',()=>{
  expect(select('后来他的尾款呢',1,'沈墨拿着铜表').selected.smallSummaries).toEqual(['S9']);
  expect(select('回忆旧事',0).selected.smallSummaries).toEqual([]);
});
it('保留普通索引回退，关联时优先核心标记，无关的标记不强塞',()=>{
  const m={...story,small:[...story.small,{...row(2,'老李陪我修理铜表',['老李']),pinned:true}]};
  const check=(input:string)=>recallLinks({...scene,input},m,{...defaultStoryConfig,maxSmall:1},initial,'local','我');
  expect(check('回忆铜表').selected.smallSummaries).toEqual(['S2']);
  expect(check('睡觉').selected.smallSummaries).toEqual(['S71']);
});
it('只用已记录的重要经历补漏，战时不带入无关往事',()=>{
  const d=[{description:'【重要】沈墨在油坊兑现尾款。',location:'码头'},{description:'闲逛'}];
  const x={...scene,input:'回忆油坊那笔尾款'};
  expect(deedEvidence(x,d,new Set())).toHaveLength(1);
  expect(deedEvidence({...x,fighting:true},d,new Set())).toHaveLength(0);
});
