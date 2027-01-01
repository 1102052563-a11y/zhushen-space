import { useMemo } from 'react'
import { useSkillTree } from '../store/skillTreeStore'
import { ROAM_TREE_ID } from '../systems/roam'
import { usePlayer } from '../store/playerStore'
import { isAbyssLocked } from '../systems/derivedStats'
import { MIEFA_TREE_ID, visibleMiefaTree } from '../systems/miefaTree'

// 选单、星座、模板编辑和寻路使用同一份视图。异步写回时仍需核对原模板的引用。
export function useVisibleSkillTrees() {
  const source = useSkillTree(s => s.trees)
  const state = useSkillTree(s => s.progress.B1?.miefa)
  const hidden=usePlayer(p=>isAbyssLocked(p.profile))
  const trees = useMemo(() => {
    const original=source[MIEFA_TREE_ID], roam=source[ROAM_TREE_ID]
    const tree=original&&visibleMiefaTree(original,state)
    const visible=tree&&tree!==original?{...source,[MIEFA_TREE_ID]:tree}:source
    if(!roam||!hidden)return visible
    // 仅改预览文案，保留寻路和已付记录所需的节点编号。
    const masked=JSON.parse(JSON.stringify(roam).replace(/深渊潜行者/g,'潜行者').replace(/深渊侧/g,'暗流侧').replace(/因果武器·合形/g,'合形').replace(/漫游猎人·循迹归途/g,'漫游猎人'))
    return {...visible,[ROAM_TREE_ID]:masked as typeof roam}
  }, [source, state, hidden])
  return { source, trees }
}
