import { useSubProfTree, subProfTreeProgress, subProfMastery, learnedNodeRecipe } from '../store/subProfTreeStore'
import { useCharacters, nameEq, sameProf, SUBPROF_TIERS, type Recipe } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { usePlayer } from '../store/playerStore'
import { useMisc } from '../store/miscStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { useSettings } from '../store/settingsStore'
import { useItems } from '../store/itemStore'
import { parseWorldTime } from './evoGuard'
import { runStateTransaction } from './stateTransaction'
import { pushSceneNotice } from './allocNotice'
import { recordPanelFact } from './panelHistory'
import { recipeNameStem, recipeReservedNames, recipeAiStock } from './recipeAi'
import { smithDraftIssue } from './smithAiRules'
import { SMITH_PLANS, type SmithState, type SmithPlan, type SmithDraft, type SmithBlueprint } from './smithCatalog'

export const SMITH_TREE='subtree_forge_v1'
export const SMITH_JOB='锻造'
const jobs=(id:string)=>useCharacters.getState().characters[id]?.subProfessions?.filter(j=>sameProf(j.name,SMITH_JOB))??[]
export const smithJob=(id='B1')=>jobs(id)[0]
export const smithTier=(id='B1')=>subProfMastery(SMITH_JOB,id).idx
export const smithMaker=()=>usePlayer.getState().profile.name||'契约者'
export function smithState(id='B1'):SmithState|undefined{
  const s=useSubProfTree.getState().progress[id]?.smith
  return s?.version===1?s:undefined
}
export function smithActive(id='B1'){return id==='B1'&&!!smithState(id)&&jobs(id).length===1}
function now(){
  const m=useMisc.getState(),p=parseWorldTime(m.worldTime||m.paradiseTime||'')
  return {world:String(useWorldRecord.getState().activeId||m.sourceRulesAt||m.worldName||'乐园'),turn:m.turnCount||0,
    day:p.seq??(p.md?Date.UTC(p.year??2000,p.md.month-1,p.md.day)/86400000:null)}
}
export function smithDraft():SmithState{
  const state=smithState(), clock=now()
  if(!state)return {version:1,revision:0,pause:false,flags:[],notes:[],blueprints:[],studied:[],made:{},verified:[],
    receipts:[],exams:[],mentors:{},clock,slots:2,masters:[],seals:{},works:{},credit:0}
  const s=structuredClone(state)
  if(clock.world!==s.clock.world){s.clock=clock}
  else if(clock.day!==null&&s.clock.day!==null?clock.day>s.clock.day:clock.turn-s.clock.turn>=5){s.slots=2;s.clock=clock}
  else if(s.clock.day===null&&clock.day!==null)s.clock.day=clock.day
  return s
}
export function addSmithFlag(s:SmithState,key:string){if(!s.flags.includes(key))s.flags.push(key)}
export function saveSmith(s:SmithState,note:string,story=false){
  s.notes=[note.slice(0,260),...s.notes].slice(0,48)
  s.revision++
  const p=subProfTreeProgress()??{byTree:{},ranks:{},treeSpent:0,aiBonusPP:0,spent:0}
  useSubProfTree.setState(st=>({progress:{...st.progress,B1:{...p,smith:s}}}))
  if(story&&!s.pause)pushSceneNotice('【锻造工坊·已结算】'+note+'。只承接后续，不重复扣料、发钱或发装备。工会试样与授课不改变所在世界。')
}
export function smithTransaction(label:string, fn:(s:SmithState)=>string,rev?:number,story=false,enroll=false){
  return runStateTransaction('锻造研习',()=>{
    if(useCombat.getState().battle.active)throw Error('请先结束战斗')
    if(!enroll&&!smithActive())throw Error('请先在副职业界面主动登记锻造师')
    const s=smithDraft()
    if(rev!==undefined&&rev!==s.revision)throw Error('工坊记录已更新，请核对后再提交')
    const note=fn(s)
    saveSmith(s,note,story)
    recordPanelFact('锻造研习',label+' · '+note)
    return note
  })
}
// 只由副职业页的二次确认调用。单独登记职业，保留原树的活跃页面和历史进修账。
export function enrollSmith(){
  return smithTransaction('登记锻造师',s=>{
    const c=useCharacters.getState()
    if(!c.characters.B1)throw Error('请先创建角色')
    if(jobs('B1').length>1)throw Error('请先合并同名锻造职业')
    if(smithActive())throw Error('已经登记过锻造师')
    if(!smithJob())c.addSubProfession('B1',{name:SMITH_JOB,tier:'新手',category:'制造',recipeLabel:'锻造图'})
    if(!smithJob())throw Error('锻造职业登记失败')
    const tree=useSubProfTree.getState(),forge=tree.trees[SMITH_TREE]
    const core=forge?.nodes.find(n=>n.id==='core'&&n.cost===0&&!n.grants?.recipe)
    if(core&&!subProfTreeProgress('B1',SMITH_TREE)?.ranks.core&&sameProf(forge.profession,SMITH_JOB)){
      tree.setActiveTree('B1',SMITH_TREE)
      tree.rankUpNode('B1','core')
    }
    addSmithFlag(s,'登记')
    return '登记锻造师学徒，保留原星图与已有图纸。职业熟练 '+subProfMastery(SMITH_JOB).spent+'。'
  },undefined,true,true)
}

export function smithLegacy(p:SmithPlan,id='B1'){
  if(!p.legacy)return
  const tree=useSubProfTree.getState().trees[SMITH_TREE], node=tree?.nodes.find(n=>n.id===p.id)
  if(!node||!sameProf(tree.profession,SMITH_JOB)||!nameEq(node.grants?.recipe?.name,p.name))return
  return learnedNodeRecipe(subProfTreeProgress(id,SMITH_TREE),tree,node,id)
}
export function smithAvailablePlans(id='B1'){
  const s=smithState(id)
  if(!s||!smithActive(id))return []
  const level=smithTier(id)
  return SMITH_PLANS.filter(p=>level>=p.tier&&s.studied.includes(p.id)&&(!p.legacy||!!smithLegacy(p,id)))
}
export function smithRecipe(id:string):Recipe|undefined{
  const plan=SMITH_PLANS.find(p=>p.id===id)
  return plan?.legacy?smithLegacy(plan):smithJob()?.recipes.find(r=>r.smithId===id)
}
export const smithMaterials=(parts:SmithDraft['materials'])=>parts.map(m=>m.name+' ×'+m.qty).join('、')
export function writeSmithRecipe(b:SmithBlueprint,tier:number,existing?:Recipe){
  const j=smithJob()
  if(!j)throw Error('锻造副职缺失')
  const rid=existing?.id??'smith_'+b.id
  if(j.recipes.some(r=>r.id!==existing?.id&&(r.id===rid||r.smithId===b.id||nameEq(r.name,b.name))))throw Error('已有同名配方，请核对原件')
  const spec={inputs:b.materials.map(m=>({...m}))}
  const data={...existing,id:rid,smithId:b.id,name:b.name,materials:smithMaterials(b.materials),desc:b.description,
    output:b.name+'：'+b.description,tier:existing?.tier??SUBPROF_TIERS[tier],craftSpec:spec}
  const c=useCharacters.getState()
  c.addRecipe('B1',j.name,data)
  // 旧配方更新配比会主动清掉旧备料签名，写回本次已验证的结构。
  if(!smithRecipe(b.id)?.craftSpec)c.addRecipe('B1',j.name,data)
  if(smithRecipe(b.id)?.id!==rid||smithRecipe(b.id)?.materials!==data.materials)throw Error('锻造图未能正确写入')
}
export function registerSmithBlueprint(charId:string,draft:SmithDraft):{ok:boolean;message:string}{
  try {
    const message=smithTransaction('蓝图定稿',s=>{
      if(charId!=='B1'||!smithActive(charId))throw Error('仅当前玩家能登记蓝图')
      const issue=smithDraftIssue(draft)
      if(issue)throw Error(issue)
      if(draft.source!=='manual'&&!useSettings.getState().recipeAi.enabled)throw Error('AI 配方生成已关闭')
      if(draft.source!=='manual'&&useSettings.getState().recipeAi.inventory){
        const stock=recipeAiStock()
        if(draft.materials.some(m=>(stock.get(m.name)??0)<m.qty))throw Error('所选材料已超出授权清单或库存')
      }
      const plan=smithAvailablePlans(charId).find(p=>p.effect===draft.effect&&p.category===draft.category)
      if(!plan)throw Error('请先验收对应部位的工艺')
      if(recipeReservedNames().some(n=>nameEq(n,recipeNameStem(draft.name)))||s.blueprints.some(b=>nameEq(b.name,draft.name)))throw Error('已有同名图纸或成品')
      const b:SmithBlueprint={id:'own-'+Date.now()+'-'+s.revision,version:1,maker:smithMaker(),name:draft.name.trim(),effect:plan.effect,
        category:plan.category,materials:draft.materials.map(m=>({name:m.name.trim(),qty:m.qty})),description:draft.description,
        source:draft.source,intent:draft.intent}
      writeSmithRecipe(b,plan.tier)
      s.blueprints.push(b)
      return (draft.source==='custom'?'玩家自创':draft.source==='ai'?'AI 试拟':'手绘')+'蓝图《'+b.name+'》已署名收录，采用'+plan.effect+'工艺，未开炉。'
    })
    return {ok:true,message}
  }catch(e){return {ok:false,message:e instanceof Error?e.message:'蓝图登记失败'}}
}
export function recordSmithWork(charId:string,kind:'repair'|'salvage'|'reforge'|'melt'|'maintain',itemId:string,detail:string){
  if(!smithActive(charId))throw Error('未登记锻造师')
  const s=smithDraft()
  const entries=s.works[kind]??[]
  s.works[kind]=[itemId,...entries.filter(x=>x!==itemId)].slice(0,48)
  addSmithFlag(s,kind)
  saveSmith(s,detail,true)
}
export function recordSmithBattle(charId:string,battleId:string,facts:{itemId:string;effect:string;detail:string}[]){
  if(!battleId||!facts.length||!smithActive(charId))return
  const s=smithDraft()
  if(s.receipts.includes(battleId))return
  const notes:string[]=[]
  for(const f of facts){
    if(!f.itemId||!SMITH_PLANS.some(p=>p.effect===f.effect))continue
    const item=useItems.getState().items.find(i=>i.id===f.itemId)
    if(item?.smith?.effect!==f.effect)continue
    const id=item.smith.blueprintId
    if(!s.verified.includes(id))s.verified.push(id)
    notes.push(item.name+' · '+f.detail)
    addSmithFlag(s,'实战'+f.effect)
  }
  if(!notes.length)return
  s.receipts=[battleId,...s.receipts].slice(0,100)
  addSmithFlag(s,'实战')
  saveSmith(s,'锻造实战回执 · '+notes.join('，').slice(0,210),true)
}
export function smithStory(input:string){
  const s=smithState()
  if(!s||s.pause||!smithActive())return ''
  const gear=useItems.getState().items.filter(i=>i.smith&&(i.equipped||input.includes(i.name))).slice(0,6)
  if(!/锻|铁匠|铸|维修|修复|熔炼|匠印|图纸|蓝图|里德|喔喔|矮人王|熔火巨人|守桥|交货|委托|刀鞘|打造|保养|师承|战损/.test(input)&&!gear.some(i=>input.includes(i.name))&&!s.blueprints.some(b=>input.includes(b.name)))return ''
  const known=s.blueprints.filter(b=>input.includes(b.name)).slice(0,3)
  return ['【锻造工坊 · 只读】'+subProfMastery(SMITH_JOB).tier+'，实作 '+s.exams.length+'/10，信誉 '+s.credit,
    '已认可的师承 '+(Object.keys(s.mentors).filter(m=>s.mentors[m]>=3).join('、')||'暂无')+'，代表作 '+(s.masters.join('、')||'暂无'),
    s.order?'在办委托 '+s.order.type+' · 工序 '+s.order.stage+' · '+(s.order.choice||'尚未选型'):'',
    ...gear.map(i=>i.name+'（'+(i.equipped?'穿戴':'在包内')+'）'+i.smith!.maker+'造，'+i.smith!.effect+'工艺，耐久 '+(i.durability||'未知')),
    ...known.map(b=>'图纸《'+b.name+'》第'+b.version+'版，'+b.maker+'署名，'+b.effect+'工艺'),
    ...s.notes.slice(0,3),'承接实际工艺和返修后果，可提供材料线索。不得以正文补发、改名、扣料、代签或重复结算。教材与样卷不代表亲见导师。'].filter(Boolean).join('\n')
}
