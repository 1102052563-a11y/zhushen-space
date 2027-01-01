import { beforeEach,afterEach,it,expect } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useSubProfTree,subProfTreeProgress,JEWEL_TREE } from '../store/subProfTreeStore'
import { useItems } from '../store/itemStore'
import { useCraft } from '../store/craftStore'
import { createWorkshop } from './craftSession'
import { craftInputOf } from './craftRecipes'
import { useMisc } from '../store/miscStore'
import { useCombat } from '../store/combatStore'
import { enrollJewel,jewelActive,jewelDraft,jewelJob,jewelJobs,jewelState,jewelTier,jewelTransaction,studyJewel } from './jewel'
import { jewelCareerContext } from './jewelCareer'
import { inspectLearnedRecipe } from './craftLearned'
import { jewelRoughReward } from './jewelReward'
import { generateGem } from './gemEngine'
import { itemPatch } from './mvu/inventory'
const reset=[useCharacters,useSubProfTree,useMisc,useCombat,useItems,useCraft].map(st=>{
 const old=st.getState()
 return ()=>st.setState(old as never,true)
})
const tree=useSubProfTree.getState
const study=(id:string,a:Parameters<typeof studyJewel>[1])=>studyJewel(id,a,jewelDraft().revision)
beforeEach(()=>{
 useSubProfTree.setState({progress:{}})
 useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
 useMisc.setState({turnCount:0,worldTime:'',paradiseTime:''})
})
afterEach(()=>reset.forEach(f=>f()))

it('预览、选中星图、同名旧职业、后台投点和工单均不能自动开启',()=>{
 const t=tree().trees[JEWEL_TREE]
 expect(t.nodes).toHaveLength(31)
 expect(t.nodes.filter(n=>n.grants?.recipe)).toHaveLength(15)
 expect(jewelState()).toBeUndefined()
 tree().setActiveTree('B1',JEWEL_TREE)
 tree().grantBonusPP('B1',100)
 useCharacters.getState().addSubProfession('B1',{name:'宝石师',tier:'新手'})
 expect(tree().rankUpNode('B1','jw_core')).toBe(false)
 expect(jewelCareerContext('想学宝石师')).toBe('')
 expect(()=>study('s1','sample')).toThrow()
 expect(jewelActive()).toBe(false)
 expect(jewelState()).toBeUndefined()
})
it('旧档异名合并取最高分，保留自由配方并复核，重复登记不改动',()=>{
 const c=useCharacters.getState(),b=c.characters.B1
 useCharacters.setState({characters:{B1:{...b,subProfessions:[
  {name:'宝石师',addedAt:1,tier:'新手',progress:10,recipes:[{id:'a',addedAt:1,name:'顺纹取芯',progress:80}]},
  {name:'宝石工匠',addedAt:2,tier:'大师',progress:20,recipes:[{id:'b',addedAt:2,name:'旧法合晶',progress:90}]},
 ]}}})
 expect(jewelJobs()).toHaveLength(2)
 expect(jewelActive()).toBe(false)
 enrollJewel()
 expect(jewelActive()).toBe(true)
 expect(jewelJobs()).toHaveLength(1)
 expect(jewelTier()).toBe(3)
 expect(jewelState()?.known).toEqual(['c1','s1','m1'])
 expect(subProfTreeProgress()?.ranks.jw_core).toBe(1)
 study('c1','sample');study('c1','verify')
 const learned=jewelJob().recipes.find(r=>r.jewelId==='c1')!
 expect(learned.progress).toBe(80)
 expect(jewelJob().recipes.map(r=>r.id)).toEqual(['b','a',learned.id])
 expect(inspectLearnedRecipe('宝石工艺',learned,[]).ok).toBe(false)
 expect(()=>enrollJewel()).toThrow()
 expect(jewelJob().recipes).toHaveLength(3)
})
it('试样按图验收，过期拒绝；复练按时段重置，暂停冻结；免费入门不扣潜能',()=>{
 enrollJewel()
 expect(subProfTreeProgress()?.spent).toBe(0)
 expect(()=>study('c1b','claim')).toThrow()
 const rev=jewelState()!.revision
 study('c1','sample')
 expect(()=>studyJewel('c1','verify',rev)).toThrow()
 expect(()=>study('m1','verify')).toThrow()
 study('c1','verify');study('c1','practice')
 expect(()=>study('c1','practice')).toThrow()
 for(const turnCount of [5,10]){
  useMisc.setState({turnCount})
  study('c1','practice')
 }
 expect(jewelState()?.learned.c1).toBe(70)
 study('c1b','claim')
 jewelTransaction('暂停研习',s=>{s.pause=true;return '已暂停'})
 expect(()=>study('m1','sample')).toThrow()
 expect(jewelCareerContext('宝石')).toBe('')
 jewelTransaction('恢复研习',s=>{s.pause=false;return '已恢复'})
 expect(jewelState()?.known).toContain('c1b')
})
it('星图三次批注可提前解锁验收后的改图，角色图纸只写一次',()=>{
 tree().grantBonusPP('B1',120)
 enrollJewel()
 const t=tree().trees[JEWEL_TREE],nodes=t.nodes.filter(n=>['认晶向','顺纹取芯'].includes(n.name))
 expect(nodes).toHaveLength(2)
 for(const name of ['认晶向','顺纹取芯']){
  const node=nodes.find(n=>n.name===name)!
  for(let i=0;i<3;i++)expect(tree().rankUpNode('B1',node.id)).toBe(true)
 }
 expect(()=>study('c1b','claim')).toThrow()
 study('c1','sample');study('c1','verify');study('c1b','claim')
 expect(jewelJob().recipes.filter(r=>r.jewelId==='c1')).toHaveLength(1)
})
it('个人偏好只替换低档合格品，普通物品补丁不能复制原石或改写工艺',()=>{
 const gem=generateGem('蓝色',()=>.3,{attr:'生命'}).item
 expect(jewelRoughReward(gem,'roughDrop')).toBe(gem)
 enrollJewel()
 expect(jewelRoughReward(gem,'roughCraft')).toBe(gem)
 jewelTransaction('设置',s=>{s.roughDrop=true;return '掉落改领'})
 const result=jewelRoughReward(gem,'roughDrop')
 expect(result).toMatchObject({category:'材料',gradeDesc:'蓝色',jewel:{kind:'rough'}})
 expect(jewelRoughReward(gem,'roughCraft')).toBe(gem)
 const high=generateGem('传说级',()=>.5).item
 expect(jewelRoughReward(high,'roughDrop')).toBe(high)
 const real={...result,id:'rock',addedAt:1}
 expect(()=>itemPatch({数量:3},real)).toThrow()
 expect(()=>itemPatch({效果:'生命+800'},real)).toThrow()
 expect(itemPatch({备注:'留作见证'},real).notes).toEqual('留作见证')
})

it.each([false,true])('炼晶工坊启用原石替换 %s，确认时只交付预览的那一份',async wanted=>{
 const ore={id:'ore',name:'霜晶',category:'材料' as const,subType:'矿石',gradeDesc:'蓝色',
  quantity:5,equipped:false,tags:[],addedAt:1,effect:''}
 useItems.setState({items:[ore],currency:{...useItems.getState().currency,乐园币:100000}})
 if(wanted){
  enrollJewel()
  jewelTransaction('炼晶偏好',s=>{s.roughCraft=true;return '同档替换'})
 }
 const c=useCraft.getState(),ws=createWorkshop()
 c.clearCraft();c.setMode('crystal');c.addInput(craftInputOf(ore,2));c.setTendency('生命')
 expect(await ws.runCraftPhase()).toEqual({ok:true})
 const p=useCraft.getState().session.pending![0]
 expect(p.category).toBe(wanted?'材料':'宝石')
 expect(useItems.getState().items).toHaveLength(1)
 expect(ws.confirmCraft()).toEqual({ok:true})
 const made=useItems.getState().items.filter(it=>it.id!=='ore')
 expect(made).toHaveLength(1)
 expect(made[0].jewel).toEqual(p.jewelRough)
 expect(made[0].category).toBe(p.category)
})
