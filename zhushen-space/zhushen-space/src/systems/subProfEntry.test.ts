import { beforeEach, afterEach, expect, it } from 'vitest'
import { useSubProfTree, subProfTreeProgress, ENCHANT_TREE, JEWEL_TREE, MECH_TREE, SEAL_TREE } from '../store/subProfTreeStore'
import { useCharacters } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { useItems } from '../store/itemStore'
import { useMisc } from '../store/miscStore'
import { SMITH_TREE, smithActive } from './smith'
import { ALCHEMY_TREE, commitStudy } from './alchemyStudy'
import { alchemyState } from './alchemy'
import { enterSubProf, pendingSubProfEntry } from './subProfEntry'

const reset = [useSubProfTree,useCharacters,useItems,useMisc,useCombat].map(store=>{
  const before = store.getState()
  return ()=>store.setState(before as never,true)
})
const tree = useSubProfTree.getState
const jobs = ()=>useCharacters.getState().characters.B1?.subProfessions ?? []
beforeEach(()=>{
  useSubProfTree.setState({progress:{}})
  useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
})
afterEach(()=>reset.forEach(fn=>fn()))

const courses = [ALCHEMY_TREE,SMITH_TREE,ENCHANT_TREE,JEWEL_TREE,MECH_TREE,SEAL_TREE]

it.each(courses)('%s 预览不入门，点起点时免费开课一次，进阶门槛仍有效',id=>{
  const node = pendingSubProfEntry(id)!
  tree().setActiveTree('B1',id)
  expect(node.cost).toBe(0)
  expect(jobs()).toHaveLength(0)
  const advanced = tree().trees[id].nodes.find(n=>n.layer===2)!
  expect(()=>enterSubProf(id,advanced.id)).toThrow()
  expect(tree().rankUpNode('B1',advanced.id)).toBe(false)
  enterSubProf(id,node.id)
  expect(jobs()).toHaveLength(1)
  expect(pendingSubProfEntry(id)).toBeUndefined()
  expect(subProfTreeProgress('B1',id)?.ranks).toEqual({[node.id]:1})
  expect(subProfTreeProgress()?.spent).toBe(0)
  expect(()=>enterSubProf(id,node.id)).toThrow()
  tree().grantBonusPP('B1',100)
  expect(tree().rankUpNode('B1',advanced.id)).toBe(false)
  const next=tree().trees[id].nodes.find(n=>n.layer===1)!
  expect(tree().rankUpNode('B1',next.id)).toBe(true)
  expect(subProfTreeProgress()?.spent).toBe(next.cost)
})

it('炼金、锻造旧起点已点亮可分别补选，保留后续加点和独立药学',()=>{
  commitStudy('mentor',0)
  tree().grantBonusPP('B1',10)
  for(const id of [ALCHEMY_TREE,SMITH_TREE]){
    tree().setActiveTree('B1',id)
    expect(tree().rankUpNode('B1','core')).toBe(true)
    expect(tree().rankUpNode('B1','r1')).toBe(true)
    expect(pendingSubProfEntry(id)?.id).toBe('core')
  }
  expect(alchemyState()?.original).toBe(false)
  expect(smithActive()).toBe(false)
  enterSubProf(ALCHEMY_TREE,'core')
  expect(smithActive()).toBe(false)
  enterSubProf(SMITH_TREE,'core')
  expect(alchemyState()).toMatchObject({original:true,apprentice:true,pharmacy:false,pp:0})
  expect(smithActive()).toBe(true)
  for(const id of [ALCHEMY_TREE,SMITH_TREE]){
    expect(subProfTreeProgress('B1',id)?.ranks).toEqual({core:1,r1:1})
  }
  expect(subProfTreeProgress()?.spent).toBe(2)
  expect(jobs()).toHaveLength(3)
})

it.each(courses)('%s 已有玩家首次加点时可按需创建空白角色技能档',id=>{
  useCharacters.setState({characters:{}})
  const node=pendingSubProfEntry(id)!
  expect(useCharacters.getState().characters.B1).toBeUndefined()
  enterSubProf(id,node.id)
  expect(jobs()).toHaveLength(1)
  expect(subProfTreeProgress('B1',id)?.ranks[node.id]).toBe(1)
})

it('战斗中不能开课，未授权的后台加点不能开启专业工坊',()=>{
  for(const id of [ENCHANT_TREE,JEWEL_TREE,MECH_TREE,SEAL_TREE]){
    tree().setActiveTree('B1',id)
    expect(tree().rankUpNode('B1',pendingSubProfEntry(id)!.id)).toBe(false)
  }
  useCombat.setState(s=>({battle:{...s.battle,active:true}}))
  for(const id of courses)expect(()=>enterSubProf(id,pendingSubProfEntry(id)!.id)).toThrow(/战斗/)
  expect(jobs()).toHaveLength(0)
})

it('医术、鉴定、侦查按原有规则直接点亮起点，互不干扰',()=>{
  for(const key of ['medicine','appraisal','scout']){
    const id='subtree_'+key+'_v1'
    expect(pendingSubProfEntry(id)).toBeUndefined()
    tree().setActiveTree('B1',id)
    expect(tree().rankUpNode('B1',key+'_core')).toBe(true)
  }
  expect(jobs()).toHaveLength(3)
  expect(subProfTreeProgress()?.spent).toBe(0)
})
