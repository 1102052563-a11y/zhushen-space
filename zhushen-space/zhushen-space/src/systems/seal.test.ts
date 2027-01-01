import {buildProfessions} from './mvu/professions'
import {beforeEach,afterEach,it,expect} from 'vitest'
import {useCharacters} from '../store/characterStore'
import {useCombat} from '../store/combatStore'
import {useMisc} from '../store/miscStore'
import {useItems,type InventoryItem} from '../store/itemStore'
import {canSelectChest} from '../store/chestStore'
import {SEAL_TREE,SEAL_PROF,subProfTreeProgress,subProfMastery,useSubProfTree} from '../store/subProfTreeStore'
import {sealActive,sealDraft,sealState,sealBase,sealJob,studySeal,sealTransaction,pauseSeal,enrollSeal,type SealStudy} from './seal'
import {sealGrowthContext} from './growthContext'
import {inspectLearnedRecipe} from './craftLearned'
import {isChest} from './chestEngine'
import {stockUnlocked} from './materialStock'
import {canDiscard} from './inventoryActions'
import {settleSubProfTraining} from './skillTraining'

const tree=useSubProfTree.getState
const study=(id:string,a:SealStudy)=>studySeal(id,a,sealDraft().revision,sealBase(id)?.limit)
const reset=[useCharacters,useCombat,useSubProfTree,useItems,useMisc].map(store=>{
 const snapshot=store.getState()
 return ()=>store.setState(snapshot as never,true)
})
beforeEach(()=>{
 useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
 useSubProfTree.setState({progress:{}})
 useMisc.setState({turnCount:0,worldTime:'',paradiseTime:''})
})
afterEach(()=>reset.forEach(f=>f()))

it('新旧角色不因同名职业、预览、进修、直接点星或剧情自行登记',()=>{
 const t=tree().trees[SEAL_TREE]
 expect(t.nodes).toHaveLength(31)
 expect(t.nodes.filter(n=>n.grants?.recipe)).toHaveLength(15)
 tree().setActiveTree('B1',SEAL_TREE)
 tree().grantBonusPP('B1',100)
 useCharacters.getState().addSubProfession('B1',{name:'封印学',tier:'新手'})
 expect(tree().rankUpNode('B1','seal_core')).toBe(false)
 expect(()=>sealTransaction('强行授职',s=>{s.enrolled=true;return '已登记'})).toThrow()
 expect(()=>settleSubProfTraining('封印师',1,'coin')).toThrow()
 expect(()=>study('a1','claim')).toThrow()
 expect(sealGrowthContext('帮我给药匣封印')).toBe('')
 expect(sealState()).toBeUndefined()
 expect(sealActive()).toBe(false)
 enrollSeal()
 expect(sealActive()).toBe(true)
 expect(subProfTreeProgress()?.ranks.seal_core).toBe(1)
 expect(subProfTreeProgress()?.spent).toBe(0)
 expect(sealState()?.known).toEqual(['a1','b1','c1'])
 expect(sealGrowthContext('封印工坊')).toContain('只读')
 expect(sealGrowthContext('今天在咖啡店喝茶')).toBe('')
})
it('旧档补选取最高档，旧图复核继承，不覆盖阵法和旧图编号',()=>{
 const b=useCharacters.getState().characters.B1
 useCharacters.setState({characters:{B1:{...b,subProfessions:[
   {name:'阵法师',addedAt:1,tier:'宗师',progress:0,recipes:[]},
   {name:'封印学',addedAt:1,tier:'新手',progress:10,recipes:[{id:'a',addedAt:1,name:'留痕蜡签',progress:85}]},
   {name:'封印师',addedAt:2,tier:'大师',progress:20,recipes:[{id:'other',addedAt:2,name:'旧签',progress:90}]},
 ]}}})
 useCharacters.getState().dedupeRecipes()
 expect(useCharacters.getState().characters.B1.subProfessions).toHaveLength(3)
 expect(buildProfessions().data.副职业).not.toHaveProperty('封印学')
 enrollSeal()
 expect(buildProfessions().data.副职业).toHaveProperty('封印师')
 expect(subProfMastery(SEAL_PROF).spent).toBe(280)
 expect(useCharacters.getState().characters.B1.subProfessions).toHaveLength(2)
 expect(()=>enrollSeal()).toThrow()
 study('a1','restore');study('a1','sample')
 expect(()=>studySeal('a1','verify',sealDraft().revision,sealBase('a1')!.test)).toThrow()
 study('a1','verify')
 const recipes=sealJob().recipes
 expect(sealState()?.learned.a1).toBe(85)
 expect(recipes.map(r=>r.name)).toEqual(['旧签','留痕蜡签','留痕蜡签·印谱1'])
 expect(recipes[1].id).toBe('a')
 expect(recipes[1].sealId).toBeUndefined()
 expect(inspectLearnedRecipe(SEAL_PROF,recipes[2],[]).ok).toBe(false)
 useCharacters.getState().removeRecipe('B1','封印师',recipes[2].name)
 expect(sealJob().recipes).toHaveLength(3)
})
it('三星不代替验收，暂停锁定星图与剧情，恢复时原试样还在，旧单失效',()=>{
 tree().grantBonusPP('B1',120);enrollSeal()
 const nodes=tree().trees[SEAL_TREE].nodes
 const battle=useCombat.getState().battle
 useCombat.setState({battle:{...battle,active:true}})
 expect(tree().rankUpNode('B1',nodes.find(n=>n.name==='辨蜡')!.id)).toBe(false)
 expect(()=>settleSubProfTraining('封印师',1,'coin')).toThrow('战斗中')
 useCombat.setState({battle})
 for(const name of ['辨蜡','留痕蜡签']){
  const node=nodes.find(n=>n.name===name)!
  for(let n=0;n<3;n++)expect(tree().rankUpNode('B1',node.id)).toBe(true)
 }
 expect(()=>study('a1b','claim')).toThrow()
 study('a1','sample')
 const rev=sealDraft().revision
 pauseSeal(true,rev)
 expect(tree().rankUpNode('B1',nodes.find(n=>n.name==='看扣')!.id)).toBe(false)
 expect(()=>study('a1','verify')).toThrow()
 expect(sealGrowthContext('封印')).toBe('')
 expect(buildProfessions().data.副职业).not.toHaveProperty('封印师')
 pauseSeal(false,sealDraft().revision)
 expect(()=>studySeal('a1','verify',rev,sealBase('a1')!.limit)).toThrow()
 study('a1','verify');study('a1b','claim')
 expect(sealJob().recipes.filter(r=>r.sealId==='a1')).toHaveLength(1)
 const raw=tree().progress.B1
 expect(raw.seal?.known).toContain('a1b')
 tree().setActiveTree('B1','subtree_medicine_v1')
 tree().setActiveTree('B1',SEAL_TREE)
 expect(subProfTreeProgress()?.seal).toEqual(raw.seal)
})
it('战斗中不可登记，原档保持关闭',()=>{
 useCombat.setState(b=>({battle:{...b.battle,active:true}}))
 expect(()=>enrollSeal()).toThrow()
 expect(sealState()).toBeUndefined()
})
it('带开箱标签的封具在解锁状态也不能被开箱、装备、转移、改写或耗用',()=>{
 const obj:InventoryItem={id:'owned',name:'封印罐',category:'材料',gradeDesc:'白色',effect:'解封后可获得',tags:['宝箱'],addedAt:1,quantity:1,equipped:false,
 seal:{uid:'X',plan:'a1',effect:'a1',branch:'a',tier:0,kit:'standard',maker:'甲',version:1,charges:2,damage:0,box:'tube',history:[],medium:'wax',layers:1}}
 expect(isChest(obj)).toBe(false)
 expect(canSelectChest(obj,true)).toBe(false)
 expect(canSelectChest(obj,false)).toBe(false)
 expect(stockUnlocked(obj)).toBe(false)
 expect(canDiscard(obj)).toBe(false)
 useItems.setState({items:[obj]})
 const bag=useItems.getState()
 bag.removeItem(obj.id);bag.consumeItem(obj.id,1);bag.updateItem(obj.id,{seal:undefined,name:'奖励箱'})
 bag.equipItem(obj.id,'weapon');bag.binItem(obj);bag.clearBag()
 expect(useItems.getState().items).toEqual([obj])
 expect(canSelectChest({...obj,seal:undefined},true)).toBe(true)
})
