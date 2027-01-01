import { sameProf } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { ENCHANT_TREE, JEWEL_TREE, JEWEL_PROF, MECH_TREE, MECH_PROF, SEAL_TREE, SEAL_PROF, useSubProfTree } from '../store/subProfTreeStore'
import { alchemyState, BASE } from './alchemy'
import { ALCHEMY_TREE, commitStudy } from './alchemyStudy'
import { smithActive, enrollSmith, SMITH_JOB, SMITH_TREE } from './smith'
import { enchantActive, enrollEnchant } from './enchant'
import { jewelActive, enrollJewel } from './jewel'
import { mechActive, enrollMech } from './mechanic'
import { sealActive, enrollSeal } from './seal'

// 仅供副职业界面的主动加点调用。后台投点、切换星图、同名旧职业均不代表同意开课。
function course(treeId: string) {
  switch (treeId) {
    case ALCHEMY_TREE: return { id:'core', name:BASE, active:!!alchemyState()?.original,
      start:()=>commitStudy('enter',alchemyState()?.revision ?? 0) }
    case SMITH_TREE: return { id:'core', name:SMITH_JOB, active:smithActive(), start:enrollSmith }
    case ENCHANT_TREE: return { id:'et_core', name:'附魔', active:enchantActive(), start:enrollEnchant }
    case JEWEL_TREE: return { id:'jw_core', name:JEWEL_PROF, active:jewelActive(), start:enrollJewel }
    case MECH_TREE: return { id:'mc_core', name:MECH_PROF, active:mechActive(), start:enrollMech }
    case SEAL_TREE: return { id:'seal_core', name:SEAL_PROF, active:sealActive(), start:enrollSeal }
  }
}

export function pendingSubProfEntry(treeId: string) {
  const c = course(treeId)
  const tree = useSubProfTree.getState().trees[treeId]
  if (!c || c.active || !tree || !sameProf(tree.profession, c.name)) return
  return tree.nodes.find(n => n.id === c.id && n.cost === 0 && !n.prereqs.length && !n.grants?.recipe)
}

export function enterSubProf(treeId: string, nodeId: string) {
  if (useCombat.getState().battle.active) throw Error('战斗结束后再入门')
  const c = course(treeId)
  if (!c || pendingSubProfEntry(treeId)?.id !== nodeId) throw Error('请重新选择未入门的副职业起点')
  return c.start()
}
