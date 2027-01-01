import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { useItems } from '../store/itemStore';
import { useCombat } from '../store/combatStore';
import { useCharacters } from '../store/characterStore';
import { usePlayer } from '../store/playerStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { activeMolianTree, acquiredMolian, activeMiefaTree, migrateSkillTreeProgress,
  useSkillTree, skillTreeProgress, switchMolianRoute, updateMolian, playerTreeAttrBonus, playerGrowthSummary } from '../store/skillTreeStore';
import { canRankUp, allNonSinkMaxed, nodeMaxRank, validateTree, expressBranchIds, ownedNameSet } from './skillTree';
import { goalRoute } from './treeGoal';
import { MOLIAN_TREE_ID as ID, newMolian, type MolianRoute } from './molian';
import { MOLIAN_ROUTES, MOLIAN_STAGES } from './molianCatalog';
import { buildMolianTree } from './molianTree';
import { MIEFA_TREE_ID } from './miefaTree';
import { newMiefa } from './miefa';

const restore=[useItems,useCharacters,useCombat,usePlayer,useSubProfTree,useSkillTree].map(store=>{
  const p=store.getState();return ()=>store.setState(p as never,true);
});
const db=useSkillTree.getState, player=()=>useCharacters.getState().characters.B1;
const page=()=>db().progress.B1;
const tree=()=>db().trees[ID];
const choose=(id:string)=>db().setActiveTree('B1',id);
const buy=(id:string)=>db().rankUpNode('B1',id);
function prepare(route:MolianRoute='blood'){
  choose(ID);
  const m={...newMolian(),eligible:true,weapon:'scythe',route,done:['.entry','.mid','.final'].map(s=>route+s)};
  expect(updateMolian(m)).toBe(true);
  return m;
}
function complete(route:MolianRoute,limit=7) {
  for(let i=0;i<limit;i++) {
    const tier=MOLIAN_STAGES[i].tier;
    usePlayer.getState().setProfile({level:10*(i+1),tier});
    for(const n of tree().nodes.filter(n=>!n.sink&&!n.socket&&n.tierGate===tier&&['trunk',route].includes(n.branch))) {
      for(let j=0;j<nodeMaxRank(n,tree());j++)expect(buy(n.id),n.id).toBe(true);
    }
    expect(acquiredMolian()?.fire).toBe(i+1);
    expect(page().spent).toBe((tree().maxRankOverride===1?[11,26,41,52,67,82,101]:[13,30,47,60,77,94,115])[i]);
  }
}
beforeEach(()=>{
  useCharacters.setState({characters:{}});
  useSkillTree.setState({progress:{}});
  useSubProfTree.setState({progress:{}});
  usePlayer.getState().setProfile({level:70,tier:'七阶',profession:'魔镰'});
  useItems.setState({items:[{id:'scythe',name:'寒铁长镰',category:'武器',gradeDesc:'白色',quantity:1,
    equipped:true,equipSlot:'weapon:main',tags:[],effect:'',addedAt:1}],
    currency:{乐园币:100000,技能点:0,黄金技能点:0,灵魂钱币:0},panelEvents:[]});
});
afterEach(()=>restore.forEach(fn=>fn()));
describe('魔镰主树',()=>{
  it('仅查阅、空白旧档和同名职业不创建专属状态，非本人不能开启',()=>{
    expect(validateTree(buildMolianTree()).errors).toEqual([]);
    expect(skillTreeProgress('B1',ID)).toBeUndefined();
    expect(activeMolianTree()).toBe(false);
    choose('tree_jianshi_v1');
    const before=page();
    expect(skillTreeProgress('B1',ID)?.molian).toBeUndefined();
    expect(page()).toBe(before);
    expect(updateMolian(newMolian())).toBe(false);
    db().setActiveTree('B2',ID);
    expect(db().progress.B2).toBeUndefined();
    expect(migrateSkillTreeProgress({...before,activeTreeId:ID},db().trees).activeTreeId).toBeUndefined();
    choose(ID);
    expect(activeMolianTree()).toBe(true);
    expect(buy('A1')).toBe(false);
    expect(acquiredMolian()).toBeUndefined();
    expect(playerTreeAttrBonus()).toEqual({});
    expect(playerGrowthSummary()).toBe('');
    expect(player()).toBeUndefined();
  });
  it('一级零成本、实物装备复核与战中锁定',()=>{
    usePlayer.getState().setProfile({level:1,tier:'一阶'});
    prepare();
    expect(buy('A0')).toBe(true);
    expect(page().spent).toBe(0);
    expect(buy('A1')).toBe(false);
    usePlayer.getState().setProfile({level:10});
    const scythe=useItems.getState().items[0];
    for(const bad of [{equipped:false},{name:'魔镰·哈波迪雅'},{name:'罪目魔镰'},{quantity:0},{name:'钢剑'}]) {
      useItems.setState({items:[{...scythe,...bad}]});
      expect(buy('A1')).toBe(false);
    }
    useItems.setState({items:[scythe]});
    expect(canRankUp(tree(),'A1',skillTreeProgress('B1',ID),{level:10,tier:'一阶'}).ok).toBe(true);
    useCombat.setState(s=>({battle:{...s.battle,active:true}}));
    choose(MIEFA_TREE_ID);
    expect(activeMolianTree()).toBe(true);
    expect(buy('A1')).toBe(false);
  });
  it('传承、无阶位开关和重名终极都不能取得缺少资格的主修',()=>{
    const m=prepare();
    expect(buy('A0')).toBe(true);
    const ctx={level:1,tier:'一阶',ignoreTierGate:true,expressBranches:new Set(['blood','dance','trunk'])};
    expect(canRankUp(tree(),'blood.E',page(),ctx).reason).toContain('五阶');
    expect(canRankUp(tree(),'dance.E',page(),ctx).ok).toBe(false);
    updateMolian({...m,done:[]});
    expect(canRankUp(tree(),'blood.E',page(),{...ctx,level:70}).reason).toContain('入门课');
  });
  for(const {id} of MOLIAN_ROUTES)for(const cap of [0,1]){
    it(id+' 从一级到无上，默认上限 '+cap,()=>{
      if(cap)db().setMaxRankOverride(ID,cap);
      prepare(id);
      expect(goalRoute(tree(),tree().nodes.find(v=>v.id===id+'.sink')!,page(),{level:70}).cost).toBe(cap?105:119);
      complete(id);
      expect(allNonSinkMaxed(tree(),page())).toBe(true);
      const card=player().skills.find(s=>s.molianGrant==='skill.D3')!;
      expect(card).toBeTruthy();
      expect(player().traits.some(t=>t.name==='回手')).toBe(true);
      expect(player().traits).toHaveLength(2);
      expect(expressBranchIds(tree(),ownedNameSet(player().skills,player().traits)).size).toBe(0);
      const bonus=playerTreeAttrBonus();
      expect(buy(id+'.sink')).toBe(true);
      expect(page().spent).toBe(cap?105:119);
      const key=id==='blood'?'con':id==='dance'?'int':'agi';
      expect(playerTreeAttrBonus()[key]).toBe((bonus[key]??0)+1);
      for(let stage=8;stage<=14;stage++) {
        const updated={...acquiredMolian()!,stage,fire:stage};
        expect(updateMolian(updated)).toBe(true);
        expect(updateMolian(updated)).toBe(true);
      }
      expect(player().skills.find(s=>s.id===card.id)?.effectDetail).toContain('向光');
      expect(player().skills.filter(s=>s.molianGrant?.includes('lesson.'))).toHaveLength(14);
      expect(new Set(player().skills.map(s=>s.id)).size).toBe(player().skills.length);
      const ids=player().skills.map(s=>s.id);
      choose('tree_jianshi_v1');
      expect(player().skills).toHaveLength(0);
      expect(player().traits).toHaveLength(0);
      expect(acquiredMolian()).toBeUndefined();
      choose(ID);
      expect(player().skills.map(s=>s.id)).toEqual(ids);
      expect(player().traits).toHaveLength(2);
      expect(db().respec('B1')).toBeGreaterThan(0);
      expect(acquiredMolian()?.nodes).toContain('A0');
      expect(playerTreeAttrBonus()).toEqual({});
    });
  }
  it('切换灭法、外部同名、重用技能编号均不吞卡',()=>{
    useCharacters.getState().addSkill('B1',{name:'镰术专精',id:'S_B1_01',effect:'外部',desc:'自带',level:'Lv.9'});
    prepare();
    complete('blood',1);
    choose(MIEFA_TREE_ID);
    expect(activeMiefaTree()).toBe(true);
    expect(player().skills.map(s=>s.effect)).toEqual(['外部']);
    useSkillTree.setState({progress:{B1:{...page(),miefa:{...newMiefa(),eligible:true}}}});
    expect(db().rankUpNode('B1','A0')).toBe(true);
    expect(player().skills.some(s=>s.name==='青钢影')).toBe(true);
    choose(ID);
    expect(player().skills.some(s=>s.name==='青钢影')).toBe(false);
    expect(player().skills.filter(s=>s.name==='镰术专精')).toHaveLength(1);
    choose(MIEFA_TREE_ID);
    expect(player().skills.some(s=>s.name==='青钢影')).toBe(true);
    expect(player().skills.some(s=>s.molianGrant)).toBe(false);
    expect(player().skills.find(s=>s.name==='镰术专精')?.effect).toBe('外部');
  });
  it('换路后不叠加，付费、伤势与共有课跨分支保留',()=>{
    prepare();
    complete('blood');
    const m={...acquiredMolian()!,stage:12,fire:12,avatars:['左臂']};
    updateMolian(m);
    expect(updateMolian({...m,route:'hunt'})).toBe(false);
    expect(switchMolianRoute('hunt',{...m,route:'hunt',done:['hunt.entry','hunt.mid','hunt.final']})).toBe(true);
    expect(page().spent).toBe(115);
    expect(page().paid?.['hunt.G']).toEqual([14]);
    expect(page().ranks['blood.G']).toBeUndefined();
    expect(player().skills.some(s=>s.name==='隔空索命')).toBe(true);
    expect(player().skills.some(s=>s.name==='魔镰·命陨')).toBe(false);
    expect(player().skills.some(s=>s.name==='魔镰化身')).toBe(true);
    expect(player().traits).toHaveLength(2);
    expect(acquiredMolian()?.avatars).toEqual(['左臂']);
  });
});
