import { useSubProfTree, subProfMastery, subProfTreeProgress } from '../store/subProfTreeStore'
import { useCharacters, sameProf, nameEq, type Recipe } from '../store/characterStore'
import { useItems, type InventoryItem, ITEM_GRADES } from '../store/itemStore'
import { useMisc } from '../store/miscStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { parseWorldTime } from './evoGuard'
import { alchemyFormula, ALCHEMY_FORMULAS } from './alchemyCatalog'
import type { AlchemyState, AlchemyProduct } from './alchemyTypes'

export const BASE = '炼金术', PHARM = '药剂学'
export const talents = ['快速制造','范围提升','威力提升','精密操控']
export const register = () => useCharacters.getState().characters.B1?.subProfessions ?? []
export function alchemyState():AlchemyState|undefined {
  const state=useSubProfTree.getState().progress.B1?.alchemy
  return state?.version===1 && (state.original||state.apprentice||state.pharmacy) ? state : undefined
}
function calendar() {
  const {worldName,worldTime,paradiseTime,turnCount,sourceRulesAt}=useMisc.getState()
  const p=parseWorldTime(worldTime||paradiseTime||'')
  const stamp=p.seq ?? (p.md ? Date.UTC(p.year??2000,p.md.month-1,p.md.day)/86400000:null)
  const world=String(useWorldRecord.getState().activeId||sourceRulesAt||worldName||'乐园')
  return {stamp,world,turn:turnCount||0}
}
export function freshAlchemy():AlchemyState {
  const clock=calendar()
  return {version:1,revision:0,original:false,apprentice:false,pharmacy:false,pp:0,
    flags:[],notes:[],known:{},variant:{},made:{},doses:{},batches:{},day:0,clock,slots:2,
    page:1,marks:0,exam:0,wins:0,rank:0,train:0,orders:0,reputation:0,returns:0,
    lastWorld:clock.world,battle:0,evidence:{}}
}
// 预览永远只动副本。叙事中没有日历的世界，每五轮可换取一次足额休整。
export function alchemyDraft():AlchemyState {
  const before=alchemyState()
  if(!before)return freshAlchemy()
  const s=structuredClone(before), now=calendar(), old=s.clock
  const moved=old.world!==now.world
  const elapsed=!moved && old.stamp!==null && now.stamp!==null ? Math.max(0,now.stamp-old.stamp):0
  const turns=Math.max(0,now.turn-old.turn)
  const periods=Math.floor(turns/5)
  const days=moved ? 5 : Math.max(elapsed,periods)
  if(moved || days>0){
    s.day+=days
    s.slots=2
    s.orders=0
    s.clock={...now,turn:moved||elapsed?now.turn:now.turn-turns%5}
    if(moved){s.returns++; s.lastWorld=now.world}
  } else if(old.stamp==null&&now.stamp!==null) s.clock.stamp=now.stamp
  return s
}
export const alchemyDay=()=>alchemyDraft().day
export function addFlag(s:AlchemyState,flag:string){if(!s.flags.includes(flag))s.flags.push(flag)}
export function saveAlchemy(s:AlchemyState,note:string) {
  s.notes=[note.slice(0,230),...s.notes].slice(0,48)
  s.revision++
  const current=subProfTreeProgress() ?? {byTree:{},treeSpent:0,ranks:{},aiBonusPP:0,spent:0}
  useSubProfTree.setState(st=>({progress:{...st.progress,B1:{...current,alchemy:s}}}))
}
export function entryFor(id:string,s:AlchemyState) {
  const rid=s.known[id]
  if(!rid)return
  for(const sp of register()){
    const r=sp.recipes.find(r=>r.id===rid&&r.alchemyId===id)
    if(r)return {prof:sp.name,r}
  }
}
export function legacyPotions() {
  const family=['初级治疗药剂','法力回复药剂','巨力药剂','不朽生命药剂','腐蚀毒剂','魔像血清']
  return register().filter(sp=>sameProf(sp.name,BASE)||sameProf(sp.name,PHARM))
    .flatMap(sp=>sp.recipes.filter(r=>!r.alchemyId&&family.some(n=>nameEq(n,r.name))).map(r=>({prof:sp.name,r})))
}
export function proven(r:Recipe) {
  return (useItems.getState().panelEvents??[]).some(e=>e.source==='合成入库'&&e.facts?.some(f=>
    f.target?.name===r.name && /成功|完美/.test(f.text))) || (r.progress??0)>30
}
export function recipesForExam(s:AlchemyState) {
  const families=new Set<string>()
  let heal=false, buff=false, other=false, high=false
  function count(n:string,p:number) {
    const f=alchemyFormula(n)
    families.add(n==='初级治疗药剂'?'基础恢复':f?.family||n)
    if(/治疗|秘药|原液|1号药|药泉|甘露/.test(n))heal=true
    else if(/巨力|林荫|龙之力|圣痕|黎明|活力药液/.test(n))buff=true
    else other=true
    if(p>=70)high=true
  }
  for(const {r} of legacyPotions())if(s.flags.includes('复核'+r.id))count(r.name,r.progress||0)
  for(const f of ALCHEMY_FORMULAS)if(!['生物','炸弹'].includes(f.branch)&&s.made[f.id]){
    const e=entryFor(f.id,s)
    if(e)count(f.id,e.r.progress||0)
  }
  return {count:families.size,heal,buff,other,high,ready:families.size>=5&&heal&&buff&&other&&high}
}
export function alchemyCertified(item:InventoryItem) {
  const p=item?.alchemy,s=alchemyState()
  return !!(p && s && alchemyFormula(p.id) && p.batch && s.batches[p.batch]===p.id && item.quantity===1)
}
export function alchemyCraftBlock(id:string):string {
  const s=alchemyDraft(), f=alchemyFormula(id)
  if(!f||!entryFor(id,s))return '需先在副职业界面确认研习这张图纸'
  if(id==='林荫药剂'&&s.lastLinden!==undefined&&s.day-s.lastLinden<5)return '林荫药剂还需 '+(5-s.day+s.lastLinden)+' 个游戏日'
  if(id==='极之体壳'&&s.made[id])return '终考样品仅限一件'
  if(id==='太阳圣剑'&&s.evidence['圣剑期']===s.returns+1)return '每次世界行程只能受托制作一次'
  return ''
}
export function recordAlchemyCraft(product:AlchemyProduct,grade:string) {
  const s=alchemyDraft(), {batch,id}=product
  const block=alchemyCraftBlock(id)
  if(block||!batch||s.batches[batch])throw Error(block||'重复或无效的炼金批次')
  const f=alchemyFormula(id)!
  // 仅保留仍在库的认证和当前激活造物，长期档不积累失效的批号。
  if(Object.keys(s.batches).length>160){
    const keep=new Set(useItems.getState().items.map(i=>i.alchemy?.batch))
    for(const b of Object.keys(s.batches))if(!keep.has(b)&&b!==s.companion?.batch){
      delete s.batches[b];delete s.evidence['阶'+b];delete s.evidence['冷却'+b]
    }
    for(const key of Object.keys(s.evidence))if((key.startsWith('阶')||key.startsWith('冷却'))&&!s.batches[key.slice(key.startsWith('阶')?1:2)])delete s.evidence[key]
  }
  s.batches[batch]=id
  s.made[id]=(s.made[id]||0)+1
  if(s.bomb==='快速制造'&&id.endsWith('精神力炸弹'))s.fastDay=s.day
  if(id==='林荫药剂')s.lastLinden=s.day
  if(id==='太阳圣剑')s.evidence['圣剑期']=s.returns+1
  if(id==='鲜红秘药')s.evidence['冷却'+batch]=s.day+1
  if(product.variant)addFlag(s,'制成变体'+id)
  if(f.branch==='药学'||f.branch==='药剂')addFlag(s,'药学实作')
  if(grade===ITEM_GRADES[13])addFlag(s,'永恒'+id)
  saveAlchemy(s,'工坊已入库「'+id+'」 · '+grade+' · 第 '+s.made[id]+' 次合格实作')
}
export function recordAlchemyBattle(notes:string[]) {
  if(!alchemyState()||!notes.length)return
  const s=alchemyDraft()
  const str=notes.join(' · ')
  s.battle++
  if(/造物出战/.test(str)&&s.active&&s.companion){addFlag(s,'并肩'+s.companion.batch);spendSortie(s)}
  if(/救援|恢复/.test(str))addFlag(s,'药剂救援')
  if(/投掷|阿波罗/.test(str))addFlag(s,'投掷实战')
  if(/中止|撤销/.test(str))addFlag(s,'撤销指令')
  saveAlchemy(s,'实战回执 · '+str)
}
export function spendSortie(s:AlchemyState){
  if(!s.companion)return
  s.companion.uses=(s.companion.uses??3)-1
  if(!s.companion.uses){
    delete s.batches[s.companion.batch]
    delete s.companion
    delete s.active
  }
}
export function alchemyStory(input:string) {
  const state=alchemyState()
  if(!state || state.pause || !(/炼金|药剂|药师|造物|渡鸦|阿波罗|图纸|仆从|秘典|药学|书库|药方|末班车|师承|药液|原液|科因|树贤者|撤离|出战/.test(input)
    ||ALCHEMY_FORMULAS.some(f=>input.includes(f.id))))return ''
  const s=alchemyDraft()
  const relevant=ALCHEMY_FORMULAS.filter(f=>input.includes(f.id)).map(f=>f.id+(entryFor(f.id,s)?'已学':'未学')).slice(0,4)
  return ['【炼金研习 · 已确认】',s.original?'炼金术'+subProfMastery(BASE).tier:'',
    s.pharmacy?'独立药学'+subProfMastery(PHARM).tier+(s.rank?' · '+(s.rank===100?'上古药剂师 EX':s.rank):''):s.apprentice?'随师见习':'',
    s.bomb,s.active?'在场造物 '+s.active+' 剩余出勤 '+s.companion?.uses:'',
    s.title?'药师署名 '+s.title:'',s.flags.includes('借阅秘典')?'秘典'+(s.page>6?'六页已读':'第'+s.page+'页 '+s.marks+'印'):'',
    s.station?'末班车进度 '+s.station:'',...relevant,'最近事实 '+s.notes.slice(0,2).join('。').slice(0,210),
    '只叙述后果。消耗、授课、进阶、契约与发货只认副职或战斗结算，不得重复增减。演练非当前世界事实。'
  ].filter(Boolean).join(' · ')
}
