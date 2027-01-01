import { afterEach,beforeEach,describe,expect,it } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { useWorldRecord,type WorldRecord } from '../store/worldRecordStore';
import { usePlayer } from '../store/playerStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useCombat } from '../store/combatStore';
import { acquiredMiefa,daomoTransferPreview,daomoTreeMergePreview,mergeDaomoTree,migrateSkillTreeProgress,playerGrowthSummary,
  saveMiefaState,setGrowthTarget,upgradeMiefaDefinition,useSkillTree,visibleGrowthTarget } from '../store/skillTreeStore';
import { newMiefa, type MiefaState } from './miefa';
import { MIEFA_TREE_ID, visibleMiefaTree } from './miefaTree';
import { MOLIAN_TREE_ID } from './molian';
import { canRankUp,nodeCostFor,validateTree,allNonSinkMaxed } from './skillTree';
import { acceptMiefaStory,miefaStory,getMiefaCombat,miefaDesk,runMiefaAction,finishMiefaBattle } from './miefaRuntime';
import { goalRoute } from './treeGoal';

const restore=[useCharacters,useWorldRecord,useItems,usePlayer,useSubProfTree,useSkillTree,useCombat].map(store=>{
  const saved=store.getState();
  return ()=>store.setState(saved as never,true);
});
const st=useSkillTree.getState, p=()=>st().progress.B1, t=()=>st().trees[MIEFA_TREE_ID];
const actor=()=>useCharacters.getState().characters.B1;
const path=()=>structuredClone(p().miefa!);
const buy=(...ids:string[])=>ids.forEach(id=>expect(st().rankUpNode('B1',id),id).toBe(true));
const times=(key:string,n=3)=>Array<string>(n).fill(key);
const ready=(s:MiefaState)=>{
  s.daomo={revealed:true,awake:false};
  s.done.push('daomo.trace','daomo.smoke','try.daomo','daomo.hear','daomo.seal');
  return s;
};
function common(n=3){
  if(n===1)st().setMaxRankOverride(MIEFA_TREE_ID,1);
  st().setActiveTree('B1',MIEFA_TREE_ID);
  saveMiefaState({...newMiefa(),eligible:true,vessel:'blade',weapon:'sword',qStage:4,done:['control','vessel','talent','space']});
  buy('A0','A1',...times('A2',n),'A3','A4',...times('B1',n),'B2','B3','C1','C2',...times('C3',n),'C4',...times('D1',n),'D2','D3');
}
function legacy(n=3) {
  common(n);
  const s=ready(path());
  s.route='duanhun';s.done.push('duanhun.mid','duanhun.final');
  s.corruption=74;s.heart=55;s.digestUntil=12;s.sleepUntil=11;
  useSkillTree.setState({progress:{B1:{...p(),miefa:s}}});
  buy('E1',...times('duanhun.R1',n),'duanhun.R2',...times('F1',n),'F2','duanhun.R3',...times('duanhun.R4',n),'duanhun.R5');
  st().embedSocket('B1','duanhun.socket',{name:'旧星核',itemName:'刀坠'});
}
function transfer() {
  const s=path();s.route='daomo';saveMiefaState(s,true);
}
function passed(key:string){
  const s=path();s.done.push('daomo.'+key);saveMiefaState(s);
}
beforeEach(()=>{
  useCharacters.setState({characters:{}});
  useSkillTree.setState({progress:{}});
  useSubProfTree.setState({progress:{}});
  usePlayer.getState().setProfile({profession:'未转职',level:70,tier:'七阶'});
  useItems.setState({items:[{id:'sword',name:'白刃',gradeDesc:'白色',category:'武器',quantity:1,equipped:true,tags:[],effect:'',addedAt:1}],
    panelEvents:[], currency:{ 乐园币:100000,技能点:0,黄金技能点:0,灵魂钱币:0 }});
});
afterEach(()=>restore.forEach(fn=>fn()));

describe('刀魔 · 个人显形、主道确认与旧档过渡',()=>{
  it('未试道、已达不可逆的旧记录、同名奥义、战报和预览均不能开启',()=>{
    const hidden=visibleMiefaTree(t());
    expect(hidden.branches).toHaveLength(5);
    expect(JSON.stringify(hidden)).not.toMatch(/daomo|刀魔星核位|借刃/);
    expect(mergeDaomoTree()).toBe(false);
    common();
    const s=path();s.corruption=100;saveMiefaState(s);
    const target={kind:'skill' as const,treeId:MIEFA_TREE_ID,nodeId:'daomo.R2',name:'借刃',profession:'灭法之影'};
    setGrowthTarget(target);
    expect(visibleGrowthTarget({...p(),target})).toBeUndefined();
    expect(p().target).toBeUndefined();
    expect(playerGrowthSummary('B1',70)).not.toContain('刀魔');
    expect(canRankUp(t(),'daomo.R1',p(),{level:151,ignoreTierGate:true,expressBranches:new Set(['daomo'])}).ok).toBe(false);
    finishMiefaBattle({charId:'B1',battleId:'b',marks:[],failures:[],used:[],burned:0,damage:0,heart:55,corruption:100} as unknown as Parameters<typeof finishMiefaBattle>[0]);
    expect(path().route).toBeUndefined();
    expect(path().daomo).toBeUndefined();
    expect(miefaDesk().actions.some(a=>a.id==='choose.daomo.')).toBe(false);
    expect(()=>transfer()).toThrow();
    expect(st().rankUpNode('B1','daomo.R1')).toBe(false);
  });
  it('选择动作需要本人确认，取消不扣费，已显形仍可走普通道',()=>{
    common();
    saveMiefaState(ready(path()));
    const desk=miefaDesk(),pick=desk.actions.find(a=>a.id==='choose.daomo.');
    expect(pick).toBeDefined();
    expect(pick?.lock||'').toBe('');
    expect(visibleMiefaTree(t(),desk.s).title).toContain('五道');
    expect(()=>runMiefaAction(pick!.id,desk.s.revision)).toThrow();
    expect(path().route).toBeUndefined();
    expect(p().spent).toBe(63);
    runMiefaAction(pick!.id,desk.s.revision,true);
    expect(path().route).toBe('daomo');
    expect(getMiefaCombat()?.nodes).not.toContain('R2');
    expect(()=>runMiefaAction(pick!.id,desk.s.revision,true)).toThrow();
  });
  for(const n of [3,1])it('投入、真实授予、阶位与考核互锁 ×'+n,()=>{
    common(n);
    saveMiefaState(ready(path()));transfer();
    expect(canRankUp(t(),'daomo.R1',p(),{level:10,ignoreTierGate:true,expressBranches:new Set(['daomo'])}).ok).toBe(false);
    buy('E1',...times('daomo.R1',n),'daomo.R2');
    expect(st().rankUpNode('B1','daomo.R3')).toBe(false);
    expect(getMiefaCombat()?.skills).toContain('借刃');
    passed('mid');buy(...times('F1',n),'F2','daomo.R3',...times('daomo.R4',n));
    expect(st().rankUpNode('B1','daomo.R5')).toBe(false);
    passed('final');buy('daomo.R5');
    expect(p().spent).toBe(n===3?109:91);
    expect(p().constellationsGranted).toEqual(['miefa.common','miefa.daomo']);
    expect(getMiefaCombat()?.skills).toContain('余势');
    expect(allNonSinkMaxed(t(),p())).toBe(n===1);
    if(n===1){buy('daomo.sink');expect(p().spent).toBe(95)}
    expect(st().rankUpNode('B1','duanhun.R1')).toBe(false);
    st().setActiveTree('B1',MOLIAN_TREE_ID);
    expect(getMiefaCombat()).toBeUndefined();
    expect(actor().skills.map(k=>k.name)).not.toContain('借刃');
    st().setActiveTree('B1',MIEFA_TREE_ID);
    expect(getMiefaCombat()?.skills).toContain('开路');
    expect(actor().skills.filter(k=>k.name==='借刃')).toHaveLength(1);
  });
  for(const n of [3,1])it('原道封存，已付点数和资格逐级衔接 ×'+n,()=>{
    legacy(n);
    const spent=p().spent;
    expect(migrateSkillTreeProgress(p(),st().trees).miefa?.daomoLegacy).toBe(true);
    expect(daomoTransferPreview().desc).toContain('刀坠');
    expect(daomoTransferPreview().lock).toBeUndefined();
    transfer();
    expect(p().daomoPast?.page.ranks['duanhun.R5']).toBe(1);
    expect(p().byTree?.[MIEFA_TREE_ID].ranks['duanhun.R5']).toBeUndefined();
    expect(p().sockets?.['duanhun.socket']).toBeUndefined();
    expect(p().miefa).toMatchObject({daomoLegacy:false,heart:55,corruption:74,sleepUntil:11,digestUntil:12});
    expect(p().ranks['daomo.R1']).toBe(n);
    expect(p().ranks['daomo.R2']).toBe(1);
    expect(p().ranks['daomo.R3']).toBeUndefined();
    expect(actor().skills.some(k=>k.name==='魂盘初开')).toBe(false);
    expect(actor().traits.some(k=>k.name==='灵犀')).toBe(false);
    const target=t().nodes.find(n=>n.id==='daomo.R5')!;
    expect(goalRoute(t(),target,p(),{level:70}).cost).toBe(0);
    passed('mid');
    expect(p().ranks['daomo.R4']).toBe(n);
    expect(p().ranks['daomo.R5']).toBeUndefined();
    passed('final');
    expect(p().ranks['daomo.R5']).toBe(1);
    expect(p().spent).toBe(spent);
    expect(p().treeSpent).toBe(spent);
    expect(p().constellationsGranted).toEqual(['miefa.common','miefa.daomo']);
    expect(daomoTransferPreview().lock).toBeTruthy();
    expect(()=>saveMiefaState({...path(),route:'duanhun'})).toThrow();
    st().setActiveTree('B1',MOLIAN_TREE_ID);
    st().setActiveTree('B1',MIEFA_TREE_ID);
    expect(actor().skills.some(k=>k.name==='魂盘初开')).toBe(false);
    expect(p().spent).toBe(spent);
  });
  it('旧角色从正式世界归来，在传承面板亲自补选才切换',()=>{
    legacy(1);
    useWorldRecord.setState({records:[]});
    const id='choose.daomo.';
    const pick=()=>miefaDesk().actions.find(a=>a.id===id);
    expect(pick()?.lock).toContain('正式世界');
    useWorldRecord.setState({records:[{status:'left',departureTimestamp:10} as WorldRecord]});
    expect(pick()?.lock||'').toBe('');
    const rev=path().revision;
    expect(()=>runMiefaAction(id,rev,false)).toThrow();
    expect(path().route).toBe('duanhun');
    expect(p().spent).toBe(91);
    runMiefaAction(id,rev,true);
    expect(path().daomo).toMatchObject({from:'duanhun',crossed:true,awake:false});
    expect(path().route).toBe('daomo');
    expect(p().ranks['daomo.R2']).toBe(1);
    expect(p().ranks['daomo.R3']).toBeUndefined();
    expect(pick()).toBeUndefined();
  });
  it('越线后只在本世界第一次遇到聚落时盘查，玩家未选择或切走主修不记账',()=>{
    legacy(1);transfer();
    useWorldRecord.setState({activeId:'first'});
    const receipt='【入城查验·收刀入城】';
    expect(miefaStory('继续勘探无人区')).not.toContain('入城查验');
    expect(miefaStory('查看城门')).toContain('巡逻队');
    acceptMiefaStory(receipt,3,'查看城门');
    expect(path().daomo?.patrol).toBeUndefined();
    acceptMiefaStory(receipt,4,'我收刀入鞘，进城');
    expect(path().daomo?.patrol).toEqual({world:'first',result:'收刀入城'});
    acceptMiefaStory('【入城查验·转走城外】',5,'我拒绝，走城外');
    expect(miefaStory('前往城门')).toContain('不重复盘查');
    expect(path().daomo?.patrol?.result).toBe('收刀入城');
    useWorldRecord.setState({activeId:'second'});
    expect(miefaStory('查看城门')).toContain('巡逻队');
    st().setActiveTree('B1',MOLIAN_TREE_ID);
    acceptMiefaStory(receipt,6,'我收刀入鞘，进城');
    expect(path().daomo?.patrol?.world).toBe('first');
  });
  it('星核只认背包实物，不能靠同名和临时链复制属性',()=>{
    common(1);saveMiefaState(ready(path()));transfer();buy('daomo.R1');
    const id='daomo.socket',core={name:'真星核',itemId:'core',itemName:'白刃',ptAttr:{str:2}};
    st().embedSocket('B1',id,core);
    expect(p().sockets?.[id]).toBeUndefined();
    const item=useItems.getState().items[0];
    useItems.setState({items:[item,{...item,id:'core',equipped:false}]});
    st().embedSocket('B1',id,core);
    expect(p().sockets?.[id]?.active).toBe(true);
    st().detachSocket('B1',id);
    useItems.setState({items:[item]});
    st().reactivateSocket('B1',id);
    expect(p().sockets?.[id]?.active).toBe(false);
  });
  it('正式的新定道不能借老档补选，改变载体与已选致命绽放也不行',()=>{
    common();saveMiefaState({...ready(path()),route:'pokong'});
    expect(path().daomoLegacy).toBe(false);
    expect(daomoTransferPreview().lock).toBeTruthy();
    expect(()=>transfer()).toThrow();
    for(const u of [{vessel:'full' as const},{vessel:'half' as const},{form:'致命绽放'},{choice:{seal:'封禁'}}]){
      useSkillTree.setState({progress:{B1:{...p(),miefa:{...path(),daomoLegacy:true,...u}}}});
      expect(daomoTransferPreview().lock).toBeTruthy();
    }
  });
  it('只抵对应实付，差额待补，普通洗点不复制旧道投入和同名外来卡',()=>{
    legacy(1);
    const held=actor().skills.find(k=>k.name==='魂盘初开')!;
    useCharacters.setState({characters:{B1:{...actor(),skills:[...actor().skills,{...held,id:'external',miefaGrant:undefined} as typeof held]}}});
    const prev=p();
    useSkillTree.setState({progress:{B1:{...prev,spent:prev.spent-5,treeSpent:prev.treeSpent!-5,paid:{...prev.paid,'duanhun.R2':[1]}}}});
    transfer();
    expect(actor().skills.filter(k=>k.name==='魂盘初开').map(k=>k.id)).toEqual(['external']);
    expect(p().ranks['daomo.R2']).toBeUndefined();
    expect(nodeCostFor(t().nodes.find(n=>n.id==='daomo.R2')!,{level:70},p())).toBe(5);
    buy('daomo.R2');
    expect(p().spent).toBe(prev.spent);
    const refund=st().respec('B1');
    expect(refund).toBeGreaterThan(0);
    expect(p().spent).toBeGreaterThanOrEqual(27);
    expect(path().daomoLegacy).toBe(false);
  });
  it('自动升级保留旧布局，编辑过的树须本人合入且模板编辑不会误删隐藏分支',()=>{
    common();
    const old={...visibleMiefaTree(t()),version:1,userEdited:true,title:'自定武器修习'};
    const trees={...st().trees,[MIEFA_TREE_ID]:old};
    expect(upgradeMiefaDefinition(trees)[MIEFA_TREE_ID]).toBe(old);
    expect(upgradeMiefaDefinition({...trees,[MIEFA_TREE_ID]:{...old,userEdited:false}})[MIEFA_TREE_ID].version).toBe(2);
    st().upsertTree(old);
    expect(t().nodes.some(n=>n.id==='daomo.R2')).toBe(true);
    useSkillTree.setState({trees});
    expect(mergeDaomoTree()).toBe(false);
    saveMiefaState(ready(path()));
    expect(daomoTreeMergePreview(t())?.desc).toContain('握刀');
    expect(mergeDaomoTree()).toBe(true);
    expect(t().title).toBe(old.title);
    expect(t().nodes.slice(0,old.nodes.length)).toEqual(old.nodes);
    expect(validateTree(t()).ok).toBe(true);
    expect(mergeDaomoTree()).toBe(false);
    expect(acquiredMiefa()?.route).toBeUndefined();
  });
});
