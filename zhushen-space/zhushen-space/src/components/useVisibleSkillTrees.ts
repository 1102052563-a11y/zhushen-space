import { useMemo } from 'react'
import { useSkillTree } from '../store/skillTreeStore'
import { MIEFA_TREE_ID, visibleMiefaTree } from '../systems/miefaTree'

// 选单、星座、模板编辑和寻路使用同一份视图。异步写回时仍需核对原模板的引用。
export function useVisibleSkillTrees() {
  const source = useSkillTree(s => s.trees)
  const state = useSkillTree(s => s.progress.B1?.miefa)
  const trees = useMemo(() => {
    const original = source[MIEFA_TREE_ID]
    if (!original) return source
    const tree = visibleMiefaTree(original, state)
    return tree === original ? source : { ...source, [MIEFA_TREE_ID]: tree }
  }, [source, state])
  return { source, trees }
}
