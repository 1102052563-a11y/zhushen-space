import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useSkillTree } from '../store/skillTreeStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { useCharacters } from '../store/characterStore'
import { useItems } from '../store/itemStore'
import { usePlayer } from '../store/playerStore'
import { useCombat } from '../store/combatStore'
import { useMisc } from '../store/miscStore'
import { MOLIAN_TREE_ID } from '../systems/molian'
import { MOLIAN_PREFIX } from '../systems/molianCombat'
import { runMolianAction, acceptMolianStory } from '../systems/molianRuntime'
import { beginPractice, playPractice } from './MolianPractice'

const stores=[useSkillTree,useItems,useCharacters,usePlayer,useCombat,useMisc,useSubProfTree]
const restore=stores.map(store=>{
  const state=store.getState()
  return ()=>store.setState(state as never,true)
})
const db=useSkillTree.getState
const record=()=>db().progress.B1.molian!
const run=(id:string)=>runMolianAction(id,record().revision,true)
function passTrial(){
  const t=record().trial!
  expect(acceptMolianStory('已亲自完成。\n【魔镰试炼通过·'+t.token+'】',t.round+1,'我进行魔镰试炼「'+t.title+'」')).toBe(true)
  run(t.id)
}
function start(){
  db().setActiveTree('B1',MOLIAN_TREE_ID)
  expect(db().rankUpNode('B1','A0')).toBe(true)
  run('practice')
  const tree=db().trees[MOLIAN_TREE_ID]
  for(const tier of ['一阶','二阶','三阶','四阶']){
    for(const n of tree.nodes.filter(n=>n.tierGate===tier&&n.branch==='trunk'&&!n.socket&&!n.sink&&n.id!=='A0')){
      for(let i=0;i<(n.maxRank??3);i++)expect(db().rankUpNode('B1',n.id),n.id).toBe(true)
    }
  }
}

beforeEach(()=>{
  usePlayer.getState().setProfile({tier:'四阶',level:40})
  useSkillTree.setState({progress:{}})
  useItems.setState({items:[],panelEvents:[]})
  useCharacters.setState({characters:{}})
  useSubProfTree.setState({progress:{}})
  useCombat.setState(s=>({battle:{...s.battle,active:false}}))
})
afterEach(()=>restore.forEach(reset=>reset()))

describe('空庭借招',()=>{
  it('不会自动开启，也不能在正式战斗期间或放弃试炼后继续借招',()=>{
    expect(()=>beginPractice('')).toThrow()
    start()
    expect(()=>beginPractice('')).toThrow()
    run('blood.try1')
    const token=record().trial!.token
    const match=beginPractice(token)
    const cast=()=>playPractice(token,match,['MLN_SHADOW'],MOLIAN_PREFIX+'挂镰')
    useCombat.setState(s=>({battle:{...s.battle,active:true}}))
    expect(cast).toThrow()
    useCombat.setState(s=>({battle:{...s.battle,active:false}}))
    run('cancel')
    expect(cast).toThrow()
  })
  it.each(['blood','dance','hunt'] as const)('%s 两门试修都可实战练习，借招、战果及费用不写回',route=>{
    start()
    for(const lesson of [1,2]){
      run(route+'.try'+lesson)
      const before=stores.map(s=>s.getState())
      const token=record().trial!.token
      let match=beginPractice(token)
      const m=()=>match.battle.participants.B1.molian!
      const cast=(name:string,aim='MLN_SHADOW')=>{
        match=playPractice(token,match,[aim],MOLIAN_PREFIX+name)
      }
      expect(m().s.route).toBe(route)
      cast('挂镰')
      expect(m().main).toBe('MLN_SHADOW')
      if(lesson===1){
        if(route==='blood'){
          m().plan.drain='取样开启'
          cast('汲血·守势','B1')
        }else if(route==='dance'){
          m().plan.read='直接攻击'
          cast('回响·候招')
        }else cast('副钩救援','MLN_WITNESS')
        expect(m().loanE,match.lines.join(' ')).toBe(true)
      }else{
        if(route==='blood')cast('黑焰替身','B1')
        else if(route==='dance')cast('灵魂武器·魔镰')
        else{cast('副镰');cast('交叉回钩')}
        expect(m().loanF,match.lines.join(' ')).toBe(true)
      }
      stores.forEach((s,i)=>expect(s.getState()).toBe(before[i]))
      passTrial()
      expect(()=>beginPractice(token)).toThrow()
    }
  })
})
