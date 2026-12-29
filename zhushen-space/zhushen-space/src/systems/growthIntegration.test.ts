import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters, type Recipe } from '../store/characterStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useItems } from '../store/itemStore';
import { useComposer } from '../store/composerStore';
import { playerProfessionLines, growthDirection } from './growthContext';
import { draftGrowth, trackGrowth } from './growthLinks';
import { chooseSpecialty } from './recipeSpecialty';
import { recipeParts } from './craftLearned';
import { writeB1Mirror, restoreB1IfWiped, clearB1Mirror } from './b1Mirror';
import { panelGuard } from './panelGuard';
import { buildProfessions } from './mvu/professions';
import { prepareSubProfEvolution, settleSubProfEvolution } from './subProfEvolution';
import { storyNotices } from './narrativeContext';

const reset = [useCharacters,useSkillTree,useSubProfTree,useItems,useComposer].map(store => {
  const original = store.getState();
  return () => store.setState(original as never,true);
});
const chars = useCharacters.getState(), sub = useSubProfTree.getState();
const jobs = () => useCharacters.getState().characters.B1.subProfessions!;
const formula = () => jobs().find(p=>p.name==='炼金术')!.recipes[0];
const herb = {name:'试制药水',id:'R88',progress:100,materials:'红草 ×2、空瓶 ×1',output:'试制药水：回复少量生命'};
beforeEach(()=>{
  useCharacters.setState({characters:{}});
  useItems.setState({items:[],panelEvents:[]});
  useSkillTree.setState({progress:{}});
  useSubProfTree.setState({progress:{}});
  chars.addRecipe('B1','炼金术',herb);
});
afterEach(()=>{ reset.forEach(fn=>fn()); clearB1Mirror(); });

it('备料追踪与行动草稿不替玩家确认，制作查询只列真实缺口',()=>{
  useComposer.getState().setValue('保留上一句');
  trackGrowth({kind:'sub',profession:'炼金术',nodeId:'',treeId:'',materials:true,recipeId:herb.id,name:herb.name});
  draftGrowth('打听材料'); draftGrowth('打听材料');
  expect(useComposer.getState().value).toBe('保留上一句\n打听材料');
  expect(growthDirection('逛商店',[],jobs(),[])).toContain('红草×2、空瓶×1');
  expect(growthDirection('普通休息',[],jobs(),[])).toBe('');
  expect(playerProfessionLines(jobs(),4,'制作试制药水',[]).join('')).toContain('还缺');
  expect(useItems.getState().items).toEqual([]);
  expect(useItems.getState().panelEvents).toHaveLength(0);
});

it.each([false,true])('正式正文入口按行动提供目标、缺料和技法，不把未学目标当作已学，MVU=%s',mvu=>{
  const send = (userText:string) => storyNotices({userText, mvu, narrateOnly:true, lastNarrative:'',
    npcIds:new Set<string>(),setGrants(){},currentWorldRumors:()=>[]}).growthBlock.map(b=>b.content).join('\n');
  trackGrowth({kind:'skill',treeId:'tree_jianshi_v1',nodeId:'n4',profession:'剑士',name:'剑气斩'});
  expect(send('向导师请教剑气斩')).toContain('节点未点亮');
  expect(send('向导师请教剑气斩')).not.toContain('【已学技能】');
  trackGrowth({kind:'sub',profession:'炼金术',nodeId:'',treeId:'',materials:true,recipeId:herb.id,name:herb.name});
  expect(send('去商店采购')).toContain('红草×2、空瓶×1');
  expect(send('制作试制药水')).toContain('还缺');
  expect(send('购买试制药水')).not.toContain('本次相关手艺');
  chars.addRecipe('B1','医术',{name:'战地包扎',id:'med',output:'尝试止血'});
  expect(send('使用技法战地包扎')).toContain('尝试止血');
  expect(send('我使用战地包扎给伤者止血')).toContain('尝试止血');
  chars.addRecipe('B1','鉴定',{name:'材质辨识',id:'app',output:'辨认材质'});
  expect(send('我对戒指使用材质辨识')).toContain('辨认材质');
  expect(send('我使用试制药水')).not.toContain('还缺');
  expect(send('普通休息')).toBe('');
});

it('第五门技法按本次行动靠前，主角档位与受校验 MVU 一致',()=>{
  for (const name of ['烹饪','锻造','侦查','医术']) chars.addRecipe('B1',name,{name:name+'手法',id:name,output:'观察伤情'});
  sub.addSubProfMastery('B1','医术',65);
  const lines = playerProfessionLines(jobs(),4,'我尝试医术手法',[]);
  expect(lines[0]).toContain('医术[熟练 · 本档19%');
  expect(lines[0]).toContain('不生成工坊物品');
  expect(buildProfessions().data).toMatchObject({副职业:{医术:{_档位:'熟练',_当前档:'熟练',_累计投入:65,_总熟练度:19}}});
});

it('满熟练专精只能选择一次，改良不改编号和已选方向，未练满不可选',()=>{
  expect(chooseSpecialty('炼金术',formula(),'economy')).toBe(true);
  expect(recipeParts(formula()).map(p=>p.qty)).toEqual([1,1]);
  expect(chooseSpecialty('炼金术',formula(),'potency')).toBe(false);
  chars.addRecipe('B1','炼金术',{id:herb.id,name:herb.name,output:'改良药水'});
  expect(formula()).toMatchObject({id:herb.id,progress:100,specialty:'economy'});
  chars.addRecipe('B1','炼金术',{id:'r2',name:'新配方',progress:99});
  expect(chooseSpecialty('炼金术',jobs()[0].recipes[1],'stability')).toBe(false);
  expect(useItems.getState().panelEvents.filter(e=>e.source==='配方专精')).toHaveLength(1);
});

it('合成入库后交付不重复练习，再次制作可照常结算',()=>{
  const events = [{id:'1',source:'合成入库',items:[],coins:[],facts:[{text:'首炉已结',target:{kind:'配方' as const,owner:'B1',profession:'炼金术',name:herb.name}}]}];
  const command = {type:'bumpRecipe' as const,charId:'B1',payload:{prof:'炼金术',name:herb.name,delta:5},raw:''};
  const guard = panelGuard(events,'我把试制药水交给队友。','你把刚在工坊制成的试制药水交给了同伴。');
  expect(guard.character(command)).toBe(true);
  const old = buildProfessions().data, next = structuredClone(old);
  (next.副职业 as Record<string,{配方:Record<string,{基础增量:number}>}>).炼金术.配方[herb.name].基础增量=5;
  expect(guard.stripMvu(old,next)).toHaveLength(1);
  expect(next).toEqual(old);
  expect(panelGuard(events,'我再次制作试制药水。','').character(command)).toBe(false);
  expect(prepareSubProfEvolution('购买试制药水。')).toBeUndefined();
});

it('主角镜像恢复副职业分树进度与已学配方，不重复学、不再扣点',()=>{
  useSkillTree.getState().grantBonusPP('B1',5);
  sub.setActiveTree('B1','subtree_alchemy_v1');
  for (const id of ['core','r1','r2']) expect(sub.rankUpNode('B1',id)).toBe(true);
  writeB1Mirror();
  useCharacters.setState({characters:{C1:{...useCharacters.getState().characters.B1,id:'C1'}}});
  useSubProfTree.setState({progress:{}});
  expect(restoreB1IfWiped()).toBeTruthy();
  expect(useSubProfTree.getState().progress.B1).toMatchObject({spent:5,ranks:{r2:1}});
  expect(jobs()[0].recipes.filter(r=>r.name==='初级治疗药剂')).toHaveLength(1);
  expect(restoreB1IfWiped()).toBeNull();
});

it('升档按批逐方改良，常规演化和 MVU 共用完成标记，重复回复的增量只记一次',()=>{
  for (let i=0;i<9;i++) chars.addRecipe('B1','炼金术',{id:'R'+i,name:'单方'+i,progress:10});
  sub.addSubProfMastery('B1','炼金术',50);
  const plan=prepareSubProfEvolution('你练习了单方0。')!;
  expect(plan.pending).toHaveLength(8);
  const base='bumpRecipe("B1",{"prof":"炼金术","name":"单方0","delta":5})';
  const row=(recipe:Pick<Recipe,'name'>)=>'addRecipe("B1",'+JSON.stringify({prof:'炼金术',name:recipe.name,output:'药效提升'})+')';
  const settle=(p:typeof plan,rows:string[])=>settleSubProfEvolution({current:()=>true},p,'<upstore>\n'+rows.join('\n')+'\n</upstore>');
  expect(settle(plan,[...plan.pending.map(row),base,base])).toBe(9);
  expect(jobs()[0].recipes[1].progress).toBe(17);
  expect(buildProfessions().data).toMatchObject({副职业:{炼金术:{_待全配方质变:true,配方:{单方0:{_本档已质变:true}}}}});
  const second=prepareSubProfEvolution('休息')!;
  expect(second.pending).toHaveLength(2);
  expect(settle(second,second.pending.map(row))).toBe(2);
  expect(prepareSubProfEvolution('休息')).toBeUndefined();
});
