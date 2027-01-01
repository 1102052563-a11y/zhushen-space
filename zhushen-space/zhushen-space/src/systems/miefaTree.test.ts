import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { usePlayer } from '../store/playerStore';
import { useItems } from '../store/itemStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useSkillTree, learnMainEntry, skillTreeProgress, playerTreeAttrBonus, playerGrowthSummary, activeMiefaTree, acquiredMiefa, migrateSkillTreeProgress, nodeEffectiveGrant, type CharTreeProgress } from '../store/skillTreeStore';
import { allNonSinkMaxed, canRankUp, nodeMaxRank, nodeCostFor, treeAttrDelta, validateTree } from './skillTree';
import { MIEFA_LEGACY_ID, MIEFA_TREE_ID, visibleMiefaTree, buildMiefaTree, miefaLegacyReview, miefaHasLegacy, lingyingEffect, isMiefaSpell } from './miefaTree';
import { currentPlayerStats } from './playerVitals';
import { settleSkillUpgrade } from './skillTraining';
import { newMiefa, type MiefaRoute, type MiefaState } from './miefa';
import { goalRoute } from './treeGoal';

const restore = [useCharacters,useItems,usePlayer,useSkillTree,useSubProfTree].map(store => {
  const state = store.getState();
  return () => store.setState(state as never,true);
});
const store = useSkillTree.getState;
const hero = () => useCharacters.getState().characters.B1;
const current = () => skillTreeProgress('B1')!;
const tree = () => store().trees[MIEFA_TREE_ID];
const buy = (...ids:string[]) => ids.forEach(id => expect(store().rankUpNode('B1',id), id).toBe(true));
function enter(route:MiefaRoute = 'duanhun', extras:Partial<MiefaState> = {}) {
  store().setActiveTree('B1',MIEFA_TREE_ID);
  const miefa:MiefaState = {
    ...newMiefa(), eligible:true, route, qStage:3, weapon:'白刃', vessel:'blade', choice:{focus:'刀术专精'},
    done:['space','vessel','control','devour','talent',route+'.mid',route+'.final'], ...extras,
  };
  useSkillTree.setState({progress:{ B1:{ ...current(),miefa } }});
}
beforeEach(() => {
  useCharacters.setState({characters:{}});
  usePlayer.getState().setProfile({profession:'未转职',level:70,tier:'七阶'});
  useSkillTree.setState({progress:{}});
  useSubProfTree.setState({progress:{}});
  useItems.setState({ items:[{id:'白刃',name:'白刃',gradeDesc:'白色',category:'武器',quantity:1,equipped:false,tags:[],effect:'',addedAt:1}],
    panelEvents:[], currency:{ 乐园币:100000,技能点:0,黄金技能点:0,灵魂钱币:0 } });
});
afterEach(() => restore.forEach(fn => fn()));

describe('灭法之影·四道传承', () => {
  it('同名职业、预览、空白旧档和旧版入口均不会自动开启四道传承', () => {
    usePlayer.getState().setProfile({profession:'灭法之影'});
    expect(activeMiefaTree()).toBe(false);
    expect(acquiredMiefa()).toBeUndefined();
    const blank:CharTreeProgress={activeTreeId:MIEFA_LEGACY_ID,spent:0,aiBonusPP:0,ranks:{},grantedRefs:[]};
    for(const raw of [blank,{...blank,byTree:{}}]){
      const migrated=migrateSkillTreeProgress(raw,store().trees);
      expect(migrated.activeTreeId).toBeUndefined();
      expect(migrated.miefa).toBeUndefined();
    }
    store().setActiveTree('B1','tree_jianshi_v1');
    const before=store().progress.B1;
    expect(skillTreeProgress('B1',MIEFA_TREE_ID)?.activeTreeId).toBe(MIEFA_TREE_ID);
    store().setActiveTree('B1',MIEFA_LEGACY_ID);
    expect(store().progress.B1).toBe(before);
    expect(activeMiefaTree()).toBe(false);
    expect(acquiredMiefa()).toBeUndefined();
    expect(hero()).toBeUndefined();
  });

  it('设为主修不授职业，初醒直接免费加点，后续不绕过兵器与前置', () => {
    store().setActiveTree('B1',MIEFA_TREE_ID);
    expect(current().activeTreeId).toBe(MIEFA_TREE_ID);
    expect(activeMiefaTree()).toBe(true);
    expect(activeMiefaTree('N1')).toBe(false);
    expect(acquiredMiefa()).toBeUndefined();
    expect(playerGrowthSummary()).toBe('');
    expect(usePlayer.getState().profile.profession).toBe('未转职');
    expect(store().rankUpNode('B1','A1')).toBe(false);
    const t=validateTree({...buildMiefaTree(),noTierGate:true}).tree;
    expect(canRankUp(t,'A0',current(),{level:1,expressBranches:new Set(['trunk'])}).ok).toBe(true);
    expect(hero()).toBeUndefined();
    expect(current().miefa).toBeUndefined();
    buy('A0','A1');
    expect(acquiredMiefa()).toBe(current().miefa);
    expect(store().rankUpNode('B1','A0')).toBe(false);
    expect(current().spent).toBe(4);
    expect(hero().traits.map(t => t.name)).toEqual(['绝魔体质']);
    expect(hero().skills.map(t => t.name)).toEqual(['青钢影','刀术专精']);
    expect(canRankUp(t,'A4',current(),{level:1,expressBranches:new Set(['trunk'])}).ok).toBe(false);
    expect(store().rankUpNode('B1','A4')).toBe(false);
    expect(current().miefa?.nodes).toEqual(['A0','A1']);
  });

  it('预览加点遇到重名冲突整次回退，旧页面不能覆盖刚换的主修',()=>{
    store().setActiveTree('B1','tree_jianshi_v1');
    const prev=store().progress.B1;
    useCharacters.getState().addSkill('B1',{id:'one',name:'青钢影',desc:'',level:'Lv.7',effect:'',skillType:'状态'});
    const owner=hero();
    useCharacters.setState({characters:{B1:{...owner,skills:[...owner.skills,{...owner.skills[0],id:'two'}]}}});
    expect(()=>learnMainEntry(MIEFA_TREE_ID,prev)).toThrow(/同名/);
    expect(store().progress.B1).toBe(prev);
    expect(hero().traits).toHaveLength(0);
    useCharacters.setState({characters:{B1:owner}});
    store().grantBonusPP('B1',2);
    expect(learnMainEntry(MIEFA_TREE_ID,prev)).toBe(false);
    expect(learnMainEntry(MIEFA_TREE_ID,store().progress.B1)).toBe(true);
    expect(acquiredMiefa()?.qing).toBe(7);
    expect(hero().skills.filter(v=>v.name==='青钢影')).toHaveLength(1);
    expect(hero().traits.map(v=>v.name)).toEqual(['绝魔体质']);
  });

  it('老档潜能超支只允许免费起点，后续节点仍检查余额',()=>{
    usePlayer.getState().setProfile({level:1,tier:'一阶'});
    store().setActiveTree('B1',MIEFA_TREE_ID);
    useSkillTree.setState({progress:{B1:{...store().progress.B1,spent:1000}}});
    buy('A0');
    expect(current().spent).toBe(1000);
    expect(store().rankUpNode('B1','A2')).toBe(false);
    expect(current().ranks).toEqual({A0:1});
  });

  it('选择兵器后丢失、破损或变为非白装，前置提示和购买同步拦截', () => {
    enter();
    buy('A0','A1');
    const item=useItems.getState().items[0];
    for(const items of [[],[{...item,durability:'0/1'}],[{...item,gradeDesc:'蓝色'}]]) {
      useItems.setState({items});
      expect(canRankUp(tree(),'A4',current(),{level:70}).reason).toContain('指定兵器不可用');
      expect(store().rankUpNode('B1','A4')).toBe(false);
      expect(current().spent).toBe(4);
    }
    useItems.setState({items:[item]});
    buy('A4');
    expect(current().spent).toBe(8);
  });

  for (const route of ['duanhun','pokong','shimo','jizhi'] as const) {
    for (const once of [false,true]) {
      it(route+' 逐阶学习、星座与总额 '+(once?'一次点满':'默认三次'), () => {
        enter(route);
        if (once) store().setMaxRankOverride(MIEFA_TREE_ID,1);
        const full = (id:string) => Array<string>(once ? 1 : 3).fill(id);
        const levels = [
          ['A0','A1',...full('A2'),'A3'],
          ['A4',...full('B1'),'B2','B3'],
          ['C1','C2',...full('C3'),'C4'],
          [...full('D1'),'D2',route==='shimo'?'D4':'D3'],
          ['E1',...full(route+'.R1'),route+'.R2'],
          [...full('F1'),'F2',route+'.R3'],
          [...full(route+'.R4'),route+'.R5'],
        ];
        const totals = once ? [11,26,41,53,64,75,91] : [13,30,47,63,76,89,109];
        levels.forEach((ids,i) => {
          usePlayer.getState().setProfile({level:10*(i+1),tier:'一阶'});
          buy(...ids);
          expect(current().spent).toBe(totals[i]);
          expect(current().treeSpent).toBe(totals[i]);
        });
        expect(current().constellationsGranted).toEqual(['miefa.common','miefa.'+route]);
        const other = route==='duanhun'?'pokong':'duanhun';
        expect(store().rankUpNode('B1',other+'.R1')).toBe(false);
        expect(canRankUp(tree(),other+'.R1',current(),{level:151,expressBranches:new Set([other])}).ok).toBe(false);
        const socket=other+'.socket';
        store().embedSocket('B1',socket,{name:'借道'});
        expect(current().sockets?.[socket]).toBeUndefined();
        const sink=tree().nodes.find(n=>n.id===route+'.sink')!;
        expect(allNonSinkMaxed(tree(),current())).toBe(once);
        expect(goalRoute(tree(),sink,current(),{level:70,expressBranches:new Set([route])}).steps.every(
          ({node})=>node.branch==='trunk'||node.branch===route)).toBe(true);
        if (once) {
          buy(sink.id);
          expect(current().spent).toBe(95);
        } else {
          const ult=tree().nodes.find(n=>n.id===route+'.R5')!;
          expect(nodeCostFor(ult,{level:70,expressBranches:new Set([route])},current())).toBe(1);
          expect(store().rankUpNode('B1',sink.id)).toBe(false);
        }
        const refund = store().respec('B1');
        expect(refund).toBeGreaterThan(0);
        expect(current().miefa?.route).toBe(route);
        expect(current().ranks.A0).toBe(1);
        expect(current().ranks.A2).toBeUndefined();
        expect(current().constellationsGranted).toHaveLength(2);
        store().setActiveTree('B1','tree_jianshi_v1');
        expect(current().miefa?.route).toBe(route);
        store().setActiveTree('B1',MIEFA_TREE_ID);
        expect(current().ranks[route+'.R5']).toBe(1);
        expect(current().spent).toBe((once?95:109)-refund/200);
      });
    }
  }

  it('切换主道后旧分支属性失效，当前已嵌入星核只增益微星，不发新技能', () => {
    enter();
    buy('A0','A2');
    const before = tree().nodes.length;
    store().embedSocketChain('B1','socket',{name:'遗物',ptAttr:{agi:2}}, { skill:{name:'越级魔刃',level:'Lv.1',effect:'',desc:''} });
    expect(tree().nodes).toHaveLength(before);
    expect(current().sockets?.socket?.active).toBe(true);
    expect(playerTreeAttrBonus().agi).toBe(2);
    const attr=treeAttrDelta(tree(),{ranks:{'duanhun.R4':3,'jizhi.R1':1},miefa:{...newMiefa(),route:'jizhi'}});
    expect(attr.str).toBe(1);
    expect(store().rankUpNode('B1','socket')).toBe(false);
  });

  it('完美体质只算永久四维增量，真实属性直加和阶位上限共同生效', () => {
    usePlayer.getState().setProfile({level:81,tier:'九阶',attrs:{str:499,agi:25,con:20,int:26,cha:20,luck:20},realAttrs:{agi:5}});
    enter('duanhun',{slots:['完美体质'],traits:{'体质基线·str':450,'体质基线·agi':20,'体质基线·con':17,'体质基线·int':20}});
    expect(playerTreeAttrBonus()).toEqual({});
    buy('A0');
    expect(playerTreeAttrBonus()).toEqual({str:1,agi:2,int:1});
    expect(playerTreeAttrBonus()).toEqual({str:1,agi:2,int:1});
    store().setActiveTree('B1','tree_jianshi_v1');
    expect(playerTreeAttrBonus()).toEqual({});
    expect(acquiredMiefa()).toBeUndefined();
    const opts=useSkillTree.persist.getOptions();
    useSkillTree.setState(opts.merge!(JSON.parse(JSON.stringify(opts.partialize!(store()))),useSkillTree.getInitialState()));
    expect(activeMiefaTree()).toBe(false);
    expect(playerTreeAttrBonus()).toEqual({});
    store().setActiveTree('B1',MIEFA_TREE_ID);
    expect(playerTreeAttrBonus()).toEqual({str:1,agi:2,int:1});
  });

  it('旧档先预览，确认后沿用真实技能实体，微星另计，保留旧账和未选分支', () => {
    const old=store().trees[MIEFA_LEGACY_ID];
    const nodes=old.nodes.filter(n => n.grants.trait?.name==='灵影体质' || n.grants.skill?.name==='青钢影');
    expect(nodes).toHaveLength(2);
    const ch=useCharacters.getState();
    ch.addSkill('B1',{id:'orig',name:'青钢影',level:'Lv.65',effect:'旧传承',desc:''});
    ch.addTrait('B1',{name:'灵影体质',level:'Lv.7',effect:'旧体质',desc:'',rarity:'S'});
    const legacy:CharTreeProgress={activeTreeId:old.id,spent:9,treeSpent:9,ranks:Object.fromEntries(nodes.map(n=>[n.id,1])),
      grantedRefs:nodes.map(n=>({ nodeId:n.id,kind:n.grants.trait?'trait':'skill',name:n.grants.trait?.name??'青钢影' })),
      aiBonusPP:0,paid:Object.fromEntries(nodes.map(n=>[n.id,[n.cost]]))};
    const opts=useSkillTree.persist.getOptions();
    const restored=opts.merge!({trees:{[old.id]:old},progress:{B1:legacy}},useSkillTree.getInitialState());
    useSkillTree.setState(restored);
    expect(miefaHasLegacy(current())).toBe(true);
    const prior=current();
    expect(miefaLegacyReview(prior,store().trees,hero()).every(r=>r.status==='可沿用')).toBe(true);
    expect(current()).toBe(prior);
    enter();
    buy('A0','A2','A2','A2','A3');
    expect(hero().skills.filter(s=>s.name==='青钢影')).toHaveLength(1);
    expect(hero().skills[0].level).toBe('Lv.65');
    expect(current().miefa?.qing).toBe(65);
    expect(hero().traits.find(t=>t.name==='灵影体质')?.level).toBe('Lv.7');
    expect(current().paid?.A3).toEqual([0]);
    expect(current().spent).toBe(12);
    expect(current().treeSpent).toBe(3);
    expect(current().byTree?.[old.id]?.treeSpent).toBe(9);
    expect(store().rankUpNode('B1','A3')).toBe(false);
    expect(store().rankUpNode('B1','A0')).toBe(false);
    const again=opts.merge!(JSON.parse(JSON.stringify(opts.partialize!(store()))),useSkillTree.getInitialState());
    expect(again.progress.B1.spent).toBe(12);
    expect(again.progress.B1.miefa?.nodes).toEqual(['A0','A2','A3']);
    expect(again.progress.B1.byTree?.[old.id]?.ranks).toEqual(prior.ranks);
  });

  it('旧档丢失青钢影不会在预览时复活，明确进入新树才允许免费补修初醒，未保留的旧技能不抵扣', () => {
    const old=store().trees[MIEFA_LEGACY_ID];
    const ranks=Object.fromEntries(old.nodes.filter(n => n.grants.skill?.name==='青钢影'||n.grants.trait?.name==='灵影体质').map(n=>[n.id,1]));
    const legacy:CharTreeProgress={activeTreeId:old.id,spent:9,treeSpent:9,ranks,byTree:{
      [old.id]:{ranks,treeSpent:9,grantedRefs:[]}},grantedRefs:[],aiBonusPP:0};
    useSkillTree.setState({progress:{B1:legacy}});
    expect(miefaLegacyReview(legacy,store().trees,hero()).every(r=>r.status==='待核对')).toBe(true);
    expect(hero()).toBeUndefined();
    enter();
    expect(hero()).toBeUndefined();
    buy('A0','A2','A2','A2','A3');
    expect(current().spent).toBe(18);
    expect(current().paid?.A3).toEqual([6]);
    expect(hero().skills.filter(s=>s.name==='青钢影')).toHaveLength(1);
  });

  it('主道星座、四点无尽和免费起点不受传承价改写', () => {
    const t=visibleMiefaTree(tree());
    expect(tree().nodes.filter(n=>n.socket)).toHaveLength(6);
    expect(tree().constellations).toHaveLength(6);
    expect(tree().nodes).toHaveLength(58);
    expect(t.nodes.filter(n=>n.socket)).toHaveLength(5);
    expect(t.constellations).toHaveLength(5);
    expect(t.nodes).toHaveLength(51);
    const ctx={level:100,expressBranches:new Set(t.branches.map(b=>b.id))};
    expect(nodeCostFor(t.nodes[0],ctx,current())).toBe(0);
    const sink=t.nodes.find(n=>n.sink)!;
    expect(nodeCostFor(sink,ctx,{activeTreeId:t.id})).toBe(4);
    expect(nodeMaxRank(t.nodes[0],{maxRankOverride:4})).toBe(1);
  });

  it('灵影体质实授后在当前角色的生命上限按常态法力30%、45%、100%替换，进修不可额外叠加', () => {
    enter();
    usePlayer.getState().setProfile({level:10,tier:'一阶',attrs:{str:5,agi:5,int:45,con:5,luck:5,cha:5}});
    buy('A0','A2','A2','A2');
    const initial = currentPlayerStats();
    expect(initial.maxEp).toBe(720);
    buy('A3');
    expect(currentPlayerStats().maxHp).toBe(initial.maxHp + 216);
    for(const n of [45,100]) {
      const state=current().miefa!;
      const miefa={...state,traits:{...state.traits,['灵影'+n]:1}};
      useSkillTree.setState({progress:{B1:{...current(),miefa}}});
      useCharacters.getState().updateTrait('B1','灵影体质',{effect:lingyingEffect(miefa)});
      expect(currentPlayerStats().maxHp).toBe(initial.maxHp + Math.round(initial.maxEp*n/100));
      expect(currentPlayerStats().maxEp).toBe(initial.maxEp);
    }
    const entry=hero().traits.find(v=>v.name==='灵影体质')!;
    settleSkillUpgrade({entry,isTalent:true,ownerId:'B1',mode:'normal',pay:'coin',points:1},
      {level:'Lv.2',effect:'生命值额外提升量=最大法力值的300%'});
    expect(currentPlayerStats().maxHp).toBe(initial.maxHp + initial.maxEp);
  });

  it('绝魔只在主修且初醒后限制主动法术，切走可学，选回后恢复封存与限制', () => {
    expect(isMiefaSpell({name:'魔刃',skillType:'主动·近战',cost:'消耗魔力'})).toBe(false);
    expect(isMiefaSpell({name:'法术抗性',skillType:'被动·法术'})).toBe(false);
    expect(isMiefaSpell({name:'法术斩击',skillType:'主动·法术'})).toBe(true);
    const spell={id:'spell',name:'引火',level:'Lv.1',skillType:'法术',desc:'',effect:''};
    useCharacters.getState().addSkill('B1',spell);
    const improve=(level:string) => settleSkillUpgrade({entry:hero().skills[0],isTalent:false,ownerId:'B1',
      mode:'normal',pay:'coin',points:1},{level});
    expect(improve('Lv.2').level).toBe('Lv.2');
    enter('duanhun',{sealed:['spell']});
    buy('A0');
    const wallet=useItems.getState().currency.乐园币;
    expect(()=>improve('Lv.3')).toThrow(/绝魔/);
    expect(useItems.getState().currency.乐园币).toBe(wallet);
    store().setActiveTree('B1','tree_jianshi_v1');
    expect(improve('Lv.3').level).toBe('Lv.3');
    const t=validateTree({id:'new-tree',profession:'法师',nodes:[{id:'spell',cost:0,grants:{skill:{...spell,name:'引水'}}}]}).tree;
    store().upsertTree(t);
    store().setActiveTree('B1',t.id);
    expect(store().rankUpNode('B1','spell')).toBe(true);
    expect(hero().skills.map(sk=>sk.name)).toContain('引水');
    store().setActiveTree('B1',MIEFA_TREE_ID);
    expect(()=>improve('Lv.4')).toThrow(/绝魔/);
    expect(hero().skills[0].level).toBe('Lv.3');
    expect(hero().skills.filter(sk=>sk.name==='青钢影')).toHaveLength(1);
  });

  it('极之影只拦截指定技法越过已解锁上限，实际升级或返回结果任一越界均不扣费', () => {
    enter('jizhi',{traits:{'技法初始上限':2,'技法上限增量':5}});
    buy('A0','A1');
    const improve=(points:number,level:string) => settleSkillUpgrade({
      entry:hero().skills.find(v=>v.name==='刀术专精')!,isTalent:false,ownerId:'B1',mode:'normal',pay:'coin',points,
    },{level});
    expect(improve(6,'Lv.7').level).toBe('Lv.7');
    const wallet=useItems.getState().currency.乐园币;
    expect(()=>improve(1,'Lv.8')).toThrow(/可修至/);
    expect(useItems.getState().currency.乐园币).toBe(wallet);
    const miefa=current().miefa!;
    useSkillTree.setState({progress:{B1:{...current(),miefa:{...miefa,traits:{...miefa.traits,'技法上限增量':10}}}}});
    expect(()=>improve(1,'Lv.20')).toThrow(/可修至/);
    expect(useItems.getState().currency.乐园币).toBe(wallet);
    expect(improve(1,'Lv.8').level).toBe('Lv.8');
  });

  it('切出只暂停本树首次授予的技能、天赋和星座，读档后恢复实体和生命加成', () => {
    const ch = useCharacters.getState();
    ch.addSkill('B1',{ id:'prior',name:'刀术专精',level:'Lv.60',effect:'原生',desc:'' });
    ch.addTrait('B1',{name:'悟性',level:'Lv.1',effect:'',desc:'',rarity:'A'});
    const hp=currentPlayerStats().maxHp;
    enter();
    buy('A0','A1','A2','A2','A2','A3','B1','B1','B1','B2');
    const blue=hero().skills.find(sk=>sk.name==='青钢影')!;
    ch.updateSkill('B1',blue.id,{level:'Lv.35'});
    const activeHp=currentPlayerStats().maxHp;
    expect(activeHp).toBeGreaterThan(hp);
    expect(hero().traits.map(tr=>tr.name)).toContain('能量辨识');
    const spent=current().spent;
    store().setActiveTree('B1','tree_jianshi_v1');
    expect(hero().skills.map(v=>v.name)).toEqual(['刀术专精']);
    expect(hero().traits.map(v=>v.name)).toEqual(['悟性']);
    expect(currentPlayerStats().maxHp).toBe(hp);
    const opts=useSkillTree.persist.getOptions();
    useSkillTree.setState(opts.merge!(JSON.parse(JSON.stringify(opts.partialize!(store()))),useSkillTree.getInitialState()));
    store().setActiveTree('B1',MIEFA_TREE_ID);
    expect(hero().skills.find(sk=>sk.name==='青钢影')).toMatchObject({id:blue.id,level:'Lv.35'});
    expect(hero().traits.filter(tr=>tr.name==='能量辨识')).toHaveLength(1);
    expect(currentPlayerStats().maxHp).toBe(activeHp);
    expect(current().miefaArchive).toBeUndefined();
    expect(current().spent).toBe(spent);
  });

  it('停用期间新学技能占用了原编号或名称，切回不会覆盖、复制或收走另一个职业的卡', () => {
    enter();
    buy('A0','A1');
    const id=hero().skills.find(sk=>sk.name==='青钢影')!.id;
    store().setActiveTree('B1','tree_jianshi_v1');
    useCharacters.getState().addSkill('B1',{id,name:'其他职业',level:'Lv.1',effect:'',desc:''});
    useCharacters.getState().addSkill('B1',{id:'later',name:'刀术专精',level:'Lv.3',effect:'后学',desc:''});
    store().setActiveTree('B1',MIEFA_TREE_ID);
    expect(hero().skills.filter(sk=>sk.name==='刀术专精')).toHaveLength(1);
    expect(hero().skills.find(sk=>sk.name==='刀术专精')?.id).toBe('later');
    expect(hero().skills.find(sk=>sk.id===id)?.name).toBe('其他职业');
    const remapped=hero().skills.find(sk=>sk.name==='青钢影')!.id;
    expect(remapped).not.toBe(id);
    expect(current().grantedRefs.find(ref=>ref.name==='青钢影')?.skillId).toBe(remapped);
    store().setActiveTree('B1','tree_jianshi_v1');
    expect(hero().skills.map(sk=>sk.name)).toEqual(['其他职业','刀术专精']);
    useCharacters.getState().removeSkill('B1','later');
    store().setActiveTree('B1',MIEFA_TREE_ID);
    expect(hero().skills.find(sk=>sk.name==='刀术专精')?.id).not.toBe('later');
    expect(hero().skills).toHaveLength(3);
  });

  it('已遗忘的专属技能不会借切换主修复活，重用过往编号的角色技能不受影响', () => {
    enter();
    buy('A0','A1');
    const ch=useCharacters.getState(), id=hero().skills.find(v=>v.name==='刀术专精')!.id;
    ch.removeSkill('B1',id);
    ch.addSkill('B1',{id,name:'步法',level:'Lv.5',effect:'',desc:''});
    store().setActiveTree('B1','tree_jianshi_v1');
    expect(hero().skills.map(v=>v.name)).toEqual(['步法']);
    store().setActiveTree('B1',MIEFA_TREE_ID);
    expect(hero().skills.map(v=>v.name)).toEqual(['步法','青钢影']);
    expect(nodeEffectiveGrant(current(),tree().nodes.find(n=>n.id==='A1')!).skill).toBeUndefined();
  });
});
