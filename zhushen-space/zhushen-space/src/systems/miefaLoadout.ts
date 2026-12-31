import { nameEq, type CharacterData, type Skill, type Trait } from '../store/characterStore'
import type { CharTreeProgress } from '../store/skillTreeStore'
import { MIEFA_TREE_ID } from './miefaTree'

// 只有本树付诸角色的新增条目才带来源。既有同名技能、旧档和来源不明的能力保留原状。
// 角色仓库可改名，技能 ID 可被复用，天赋的 addedAt 会因进修刷新，不能单凭其中一项搬走实体。
export type MiefaArchive = Pick<CharacterData, 'skills'|'traits'>
type Origin = { miefaGrant?: string }
export const miefaStamp = (key?:string) => key ? { miefaGrant:key } : {}
export const grantKey = (entry:Skill|Trait) => (entry as Origin).miefaGrant

/** 切出时原样暂存。切回保留全部进修字段，只有 ID 已被其他技能占用时才重新编号。 */
export function switchMiefaLoadout(before:CharTreeProgress, after:CharTreeProgress, owner?:CharacterData) {
  const outgoing = before.activeTreeId === MIEFA_TREE_ID
  const incoming = after.activeTreeId === MIEFA_TREE_ID
  const unchanged = { progress:after, owner }
  if (outgoing === incoming || !after.miefa?.eligible || !after.miefa.nodes.includes('A0')) return unchanged
  const old = before.miefaArchive
  if (outgoing) {
    if (!owner) return unchanged
    const owned = new Set(before.grantedRefs.filter(ref=>ref.miefaOnly).map(ref=>ref.miefaOnly!))
    const pause = (entry:Skill|Trait) => owned.has(grantKey(entry) ?? '')
    const skills = owner.skills.filter(pause), traits = owner.traits.filter(pause)
    if (!skills.length && !traits.length) return unchanged
    return {
      owner: { ...owner, skills:owner.skills.filter(v=>!pause(v)), traits:owner.traits.filter(v=>!pause(v)) },
      progress: { ...after, miefaArchive: { skills:[...(old?.skills??[]),...skills], traits:[...(old?.traits??[]),...traits] } },
    }
  }
  if (!old || !after.ranks.A0) return unchanged
  const skills = [...(owner?.skills??[])], traits = [...(owner?.traits??[])]
  const pending:MiefaArchive = { skills:[], traits:[] }
  const grantedRefs = after.grantedRefs.map(ref=>{
    const key = ref.miefaOnly
    if (!key) return ref
    if (ref.kind === 'skill') {
      const sk = old.skills.find(v=>grantKey(v)===key)
      if (!sk) return ref
      const current = skills.find(v=>nameEq(v.name,sk.name))
      if (current) {
        // 休止期间另学同名能力时，直接关联现有条目，原卡继续留档，下次切出不碰新卡。
        if (grantKey(current)!==key) pending.skills.push(sk)
        return { ...ref, skillId:current.id }
      }
      let id=sk.id, n=1
      while (skills.some(v=>v.id===id)) id='S_B1_'+String(n++).padStart(2,'0')
      skills.push(id===sk.id ? sk : { ...sk,id })
      return { ...ref, name:sk.name, skillId:id }
    }
    const tr = old.traits.find(v=>grantKey(v)===key)
    if (!tr) return ref
    const current = traits.find(v=>nameEq(v.name,tr.name))
    if (!current) traits.push(tr)
    else if (grantKey(current)!==key) pending.traits.push(tr)
    return { ...ref, name:tr.name, traitAddedAt:(current??tr).addedAt }
  })
  return {
    owner: { id:'B1',...owner,skills,traits },
    progress: { ...after, grantedRefs, miefaArchive:pending.skills.length||pending.traits.length ? pending : undefined },
  }
}
