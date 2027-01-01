import { describe, it, expect } from 'vitest';
import { currentRecord, markCore, peopleEvidence } from './core';
import { emptyStory, type StorySummary } from '../storyMemory/types';
import { migrateStoryMemory } from '../storyMemory/migration';
import { editSummary } from '../storyMemory/summaryManager';
import type { Scene } from './types';

const scene: Scene = {input:'再见老周',recent:'',turn:73,world:'渡口',location:'码头',history:[],sealed:[],fighting:false};
const z = { id:'C2', name:'老周', relations:'B1:答应守桥；C3:宿敌', callPlayer:'先生', onScene:false };
const row: StorySummary = {id:'S1',from:1,to:3,world:'渡口',title:'桥',text:'老周立誓',rowIds:[2],characters:[],items:[],threadIds:[]};

describe('与存档同行的核心记忆',()=>{
  it('标记随存档往返、编辑后依旧有效，取消不改变原档',()=>{
    const old = {...emptyStory(),small:[row]};
    const stored = migrateStoryMemory(JSON.parse(JSON.stringify({storyMemory:{...old,small:markCore(old.small,'S1',true)}})));
    expect(editSummary(stored,'S1',{text:'已离开'}).small[0]).toMatchObject({text:'已离开',pinned:true});
    expect(markCore(stored.small,'S1',false)[0].pinned).toBe(false);
    expect(old.small[0].pinned).toBeUndefined();
    expect(stored.small[0].pinned).toBe(true);
  });
  it('未更新的大总结和未来回合不启用',()=>{
    expect(currentRecord({...row,stale:true},5)).toBe(false);
    expect(currentRecord(row,2)).toBe(false);
    expect(markCore([{...row,stale:true}],'S1',true)[0].pinned).toBeUndefined();
  });
  it('只选主角实际关系、称谓和在场状态',()=>{
    const s = peopleEvidence(scene,[z],new Set(),1)[0].text;
    expect(s).toMatch(/老周.*离场.*答应守桥.*先生/);expect(s).not.toContain('宿敌');
  });
  it('混合姓名和角色编号的关系表只读取主角条目，保留同条分句',()=>{
    const text = (relations:string) => peopleEvidence(scene,[{...z,relations}],new Set(),1)[0].text;
    const s = text('B1:初识;周平:押运副手;赵铁:轮值护卫;马老三:站内车夫');
    expect(s).toContain('初识');
    expect(s).not.toMatch(/押运|副手|护卫|车夫/);
    expect(text('田七：旧相识\nB1：不收押名；可另找第三人重谈；C10:站内车夫')).toContain('不收押名；可另找第三人重谈');
    expect(text('田七:同谋;C10:同党')).not.toMatch(/同谋|同党/);
    expect(text('受托看守；还没有交接')).toContain('受托看守；还没有交接');
  });
  it('同名人物按完整编号区分，不把 C20 当成 C2',()=>{
    const found = peopleEvidence({...scene,input:'再见老周 C20'},[z,{...z,id:'C20'}],new Set(),2);
    expect(found.map(e=>e.source)).toEqual(['C20']);
  });
  it('重要人物死亡不能按旧关系复活，冻结、跨世界、同名不可串人',()=>{
    expect(peopleEvidence(scene,[{...z,isDead:true}],new Set(),1)[0].text).toContain('已死亡');
    expect(peopleEvidence(scene,[{...z,worldName:'其他世界'},{...z,frozenAt:12}],new Set(),2)).toEqual([]);
    expect(peopleEvidence(scene,[z,{...z,id:'C4'}],new Set(),2)).toEqual([]);
    expect(peopleEvidence(scene,[z],new Set(),0)).toEqual([]);
  });
  it('战时不为上一段提及的离场好友展开档案',()=>{
    expect(peopleEvidence({...scene,input:'挥刀',recent:z.name,fighting:true},[{...z,isFriend:true}],new Set(),3)).toEqual([]);
  });
});
