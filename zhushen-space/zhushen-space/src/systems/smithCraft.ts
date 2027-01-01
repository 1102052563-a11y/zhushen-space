import type { CraftProduct, CraftSession } from '../store/craftStore'
import { sameProf } from '../store/characterStore'
import { useItems } from '../store/itemStore'
import { useCombat } from '../store/combatStore'
import { productOf, recipeParts } from './craftLearned'
import { smithActive, smithState, smithAvailablePlans, smithRecipe, smithMaker, smithDraft, saveSmith, addSmithFlag, SMITH_JOB } from './smith'
import { SMITH_PLANS, type SmithMark } from './smithCatalog'

export function smithPlanFor(sess:CraftSession){
  const r=sess.learned?.recipe
  if(!r||sess.modeId!=='forge'||!sameProf(sess.learned?.profession,SMITH_JOB)||!smithActive())return
  const custom=smithState()?.blueprints.find(b=>b.id===r.smithId)
  const plan=custom??SMITH_PLANS.find(p=>p.legacy&&smithRecipe(p.id)?.id===r.id)
  if(!plan||smithRecipe(plan.id)?.id!==r.id)return
  const p=smithAvailablePlans().find(p=>p.effect===plan.effect&&p.category===plan.category)
  if(!p)return
  return {plan,name:productOf(r),tech:p,version:custom?.version??1}
}
export function checkSmithCraft(sess:CraftSession){
  const hit=smithPlanFor(sess)
  const recipe=sess.learned?.recipe
  if(!hit){if(recipe?.smithId)throw Error('工艺资格或图纸版本已变化，请回锻造师工坊核对');return}
  if(useCombat.getState().battle.active)throw Error('战斗中不能开炉')
  if(!recipe||!hit.name||sess.inputs.some(x=>!['材料','灵药'].includes(x.category||'')))throw Error('标准件只接受材料或灵药，不能熔掉同名装备')
  if(recipe.smithId){
    const expected=recipeParts({...recipe,craftSpec:{inputs:hit.plan.materials}})
    const actual=recipeParts(recipe)
    if(recipe.name!==hit.plan.name||hit.name!==hit.plan.name||actual.length!==expected.length||expected.some((a,i)=>{
      const b=actual[i]
      return a.name!==b.name||a.qty!==b.qty||a.category!==b.category||a.gradeDesc!==b.gradeDesc||
        a.subType!==b.subType||a.effect!==b.effect
    }))throw Error('图纸与定稿版本不符，请从工坊重新核对')
  }
  return hit
}
export function smithPreview(sess:CraftSession):CraftProduct|undefined{
  const hit=checkSmithCraft(sess),q=sess.quality
  if(!hit||!q)return
  const {plan,name,tech,version}=hit
  if(q.tier==='fail')return {name:'锻造废料',category:'材料',gradeDesc:q.ceilingName,effect:'失去原料特性'}
  const flawed=q.tier==='flawed'
  // 设计描述仅用作图纸笔记。战斗字段不接受任何自由文本。
  return {name,category:plan.category,gradeDesc:q.ceilingName,
    effect:flawed?'瑕疵样件 · 未形成签名工艺':'标准锻件 · 工艺见匠印',
    intro:flawed?'未通过工艺验收。':('第 '+version+' 版 · '+tech.effect+' · '+tech.description)}
}
export function settleSmithCraft(sess:CraftSession){
  const hit=checkSmithCraft(sess),q=sess.quality,p=sess.pending?.[0]
  if(!hit||!q||!p||!['perfect','success'].includes(q.tier))return
  const {plan,name,tech,version}=hit
  if(p.name!==name||p.category!==plan.category||p.gradeDesc!==q.ceilingName||sess.pending?.length!==1||p.intro!==smithPreview(sess)?.intro)
    throw Error('成品与锻造图预览不符')
  const dur=40+10*q.ceilingGrade+(q.tier==='perfect'?10:0)+(sess.learned?.recipe.specialty==='potency'?10:0)
  const smith:SmithMark={maker:smithMaker(),effect:tech.effect,blueprintId:plan.id,revision:version,history:['初铸 · '+name+' · 第 '+version+' 版 · '+q.ceilingName+' · '+q.label]}
  return {smith,durability:dur+'/'+dur}
}
export function registerSmithCraft(mark:SmithMark){
  const s=smithDraft(),id=mark.blueprintId
  // 每炉创建独立匠印，不能把同蓝图的历史作品当成本次产物。
  const rows=useItems.getState().items.filter(x=>x.smith===mark)
  if(rows.length!==1||rows[0].quantity!==1)throw Error('本次锻造的设备未能正确入库')
  const it=rows[0]
  addSmithFlag(s,'新制')
  s.made[id]=(s.made[id]||0)+1
  if(s.made[id]>=2)addSmithFlag(s,'复现')
  saveSmith(s,'「'+it.name+'」第 '+mark.revision+' 版已合格入库，'+mark.maker+' 署名 · '+mark.effect+'工艺。',true)
}
