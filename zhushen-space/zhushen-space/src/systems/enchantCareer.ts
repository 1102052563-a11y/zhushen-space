import { useSubProfTree, subProfMastery } from '../store/subProfTreeStore'
import { SUBPROF_TIERS } from '../store/characterStore'
import { useItems, ITEM_GRADES } from '../store/itemStore'
import { settleSubProfTraining } from './skillTraining'
import { masteryCoinCost } from './skillUpgrade'
import { addProduct } from './manufacturingCommon'
import { enchantActive, enchantState, enchantJob, enchantTier, enchantTransaction, enchantPlans } from './enchant'
import type { EnchantState, EnchantBranch } from './enchantTypes'
import { ENCHANT_PLANS } from './enchantCatalog'
import { ENCHANT_EXAMS, ENCHANT_MENTORS, ENCHANT_PROJECTS, GRANT_MODES, type Grant } from './enchantCareerLessons'
import { runFerry, storyTools, spendStoryTool, type FerryOrder } from './enchantCareerFerry'

export interface EnchantCourse {
  lab?: number
  waivers?:number[]
  ferry?:FerryOrder
  project?:{branch:EnchantBranch; step:number}
  grants?:Partial<Record<EnchantBranch,Grant>>
  pupils?:string[]
}

export type CareerAction =
  | {type:'train'; pay:'coin'|'points'; fee:number}
  | {type:'practice'; index:number}
  | {type:'exam'; index:number; answer:number; review?:boolean}
  | {type:'mentor'; index:number; answer?:number}
  | {type:'project'; branch:EnchantBranch; answer?:number; grant?:Grant}
  | {type:'ferry'; key:string}
  | {type:'teach'; key:string; source:string; pupil:string}

const branches:EnchantBranch[]=['q','n','f']
const JOB='附魔'
function mastery() { return subProfMastery(JOB) }
function flag(s:EnchantState,k:string){if(!s.flags.includes(k))s.flags.push(k)}
function spend(s:EnchantState){
  if(!s.slots)throw Error('本期研究时段不足。次日补至两次，无日历时每五轮正文恢复。')
  s.slots--
}
export function examInfo(s:EnchantState,index:number){
  const exam=ENCHANT_EXAMS[index],tier=enchantTier()
  const block=!exam?'无此实作':s.exams.includes(index)?'已通过':tier<exam.tier?'需达到'+SUBPROF_TIERS[exam.tier]:
    ENCHANT_EXAMS.some((other,j)=>other.tier<exam.tier&&!s.exams.includes(j))?'请先通过前档实作':''
  const real=index===6&&(s.flags.includes('实战')||s.flags.some(k=>k.startsWith('出勤:')))
  return {block,ready:s.career?.lab===index||real,real,review:!!exam&&tier>exam.tier}
}

export function mentorBlock(s:EnchantState,index:number){
  const m=ENCHANT_MENTORS[index]
  return !m?'无此课程':s.mentors[m.name]===3?'已认可':
    !s.exams.includes(m.exam)?'先通过「'+ENCHANT_EXAMS[m.exam].name+'」':''
}

export function projectInfo(s:EnchantState,b:EnchantBranch){
  const p=s.career?.project
  const block=!branches.includes(b)?'无此作品':s.masters.includes(b)?'已认定':enchantTier()<4?'需达到宗师':
    ENCHANT_EXAMS.some((_,i)=>!s.exams.includes(i))?'请通过十项实作或旧艺复核':
    !(s.learned[b+'4']>=40)?'请先验收《'+ENCHANT_PROJECTS[b].needs+'》':
    p&&p.branch!==b?'已有一件在制代表作':''
  const step=p?.branch===b?p.step:-1
  const cost=step<0||step>=3||(step===1&&s.mentors[ENCHANT_PROJECTS[b].mentor]===3)?0:1
  return {block,step,cost}
}

// 他人只复现寄存的样本。教学记入履历，不把工会材料变成玩家背包里的产物。
export function teachingOptions(s:EnchantState){
  const pupils=[...(s.flags.includes('祁岑申请')?['祁岑']:[]),'南岸见习生','船坞领班']
  const sources=enchantPlans(s).filter(p=>p.effect.startsWith('f')&&!p.effect.startsWith('f5')&&
    s.learned[p.id]>=100&&(s.made[p.id]>0||(p.effect===p.id&&s.flags.includes('出勤:'+p.effect))))
  return storyTools().filter(t=>t.mark.effect==='f5'||t.mark.effect==='f5b').map(t=>({
    ...t,
    sources:t.mark.effect==='f5b'?sources.filter(p=>p.effect==='f2b'):sources,
    pupils:pupils.filter(p=>!s.career?.pupils?.includes(p)&&(!t.mark.delegate||t.mark.delegate===p)),
  }))
}

function career(s:EnchantState,act:CareerAction) {
  const c:EnchantCourse=s.career??={}
  if(act.type==='train'){
    const j=enchantJob()
    if(!j||act.pay!=='coin'&&act.pay!=='points'||act.fee!==masteryCoinCost(mastery().spent,1))
      throw Error('进修报价已更新')
    const after=settleSubProfTraining(j.name,1,act.pay)
    return '进修 +20 · '+after.tier+' '+after.spent
  }
  if(act.type==='practice'||act.type==='exam'){
    const n=act.index,exam=ENCHANT_EXAMS[n]
    if(!Number.isInteger(n)||!exam)throw Error('实作编号无效')
    const {block,ready,real,review}=examInfo(s,n)
    if(block)throw Error(block)
    if(act.type==='practice'){
      if(ready)throw Error('记录已备好，请提交判断')
      c.lab=n
      return '工会台架 · '+exam.sample+'（封签件不入库，不产生实战战绩）'
    }
    if(!ready)throw Error('先取得台架样本或本项实测记录')
    if(act.answer!==exam.correct)throw Error(exam.hint)
    const waiver=!!act.review
    if(waiver&&!review)throw Error('旧艺复核只适用于已超过的职业档位')
    if(waiver)(c.waivers??=[]).push(n)
    else{
      const before=mastery().spent
      useSubProfTree.getState().addSubProfMastery('B1',JOB,20)
      if(mastery().spent!==before+20)throw Error('实作熟练未写入')
    }
    s.exams.push(n)
    if(c.lab===n)delete c.lab
    if(n===0&&!s.known.includes('n1'))s.known.push('n1')
    return (waiver?'旧艺复核 · 不重复发熟练':real?'实测复核 · 附魔熟练 +20':'工会台架 · 附魔熟练 +20')+
      '。'+exam.name+' · '+exam.pass+(n===0?' 可研习《留霜箔》。':'')
  }
  if(act.type==='mentor'){
    const n=act.index,m=ENCHANT_MENTORS[n],block=mentorBlock(s,n)
    if(!m||!Number.isInteger(n)||block)throw Error(block||'课程无效')
    const stage=s.mentors[m.name]??0
    if(stage===0){
      if(act.answer!==undefined)throw Error('先旁听课题')
      s.mentors[m.name]=1
      return '工会旁听 · '+m.name+'「'+m.lesson+'」，以授权样卷学习，无需本人到场。'
    }
    if(stage===1){
      if(act.answer!==m.correct)throw Error('批注未通过，请复核这份工况。')
      s.mentors[m.name]=2
      return '交作 · '+m.options[act.answer]+'。带上正反样回访。'
    }
    if(stage!==2||act.answer!==undefined)throw Error('授课记录已更新')
    s.mentors[m.name]=3
    flag(s,'师门:'+m.lesson)
    return '工会复核 · '+m.name+'，已通过'+m.lesson+'。'+m.perk+'不计入亲传身份。'
  }
  if(act.type==='project'){
    const b=act.branch
    const {block,step,cost}=projectInfo(s,b)
    if(block)throw Error(block)
    const project=ENCHANT_PROJECTS[b], title='《'+project.title+'》'
    if(step===-1){
      if(act.answer!==undefined||act.grant!==undefined)throw Error('先立项')
      c.project={branch:b,step:0}
      return '以'+project.needs+'为底图，领工会封签件试制'+title+'。'
    }
    if(step<project.tests.length){
      const test=project.tests[step]
      if(!test||act.answer!==test.correct||act.grant!==undefined)throw Error('复验未通过，修改后再试，未消耗研究时段。')
      if(cost)spend(s)
      c.project={branch:b,step:step+1}
      return title+' · '+test.pass+(cost?' 研究时段 −1。':' 师门批注免一次研究时段。')
    }
    if(step!==3||!act.grant||!GRANT_MODES.includes(act.grant)||act.answer!==undefined)throw Error('请选择授权方式')
    if(act.grant==='授权工会'){
      addProduct({category:'材料',name:'空白印芯',gradeDesc:ITEM_GRADES[8],quantity:1,equipped:false,
        tags:['附魔用料'],effect:'工会认可的宗师作品授权材料，按图附魔使用。'})
    }
    ;(c.grants??={})[b]=act.grant
    s.masters.push(b)
    if(!s.known.includes(b+'5'))s.known.push(b+'5')
    delete c.project
    const result=act.grant==='私藏'?'考官交还并封存样本。':act.grant==='授徒'?'获一条可回访的学徒线索。':'工会交付空白印芯 ×1。'
    return '宗师代表作'+title+'已认定 · '+act.grant+'。'+result+' 可研习该脉宗师图。'
  }
  if(act.type==='teach'){
    const t=teachingOptions(s).find(x=>x.key===act.key)
    const source=t?.sources.find(p=>p.id===act.source)
    if(!t||!source||!t.pupils.includes(act.pupil)||enchantTier()<3)throw Error('需要合格场景图、有效传本和未获授权的学徒')
    const used=spendStoryTool(act.key)
    c.pupils??=[]
    c.pupils.push(act.pupil)
    return used+'。'+act.pupil+'自备用料，按《'+source.name+'》复刻一次，未获转传权。'
  }
  if(act.type==='ferry')return runFerry(s,act.key)
  throw Error('未知研习操作')
}

export function enchantCareerAct(rev:number,act:CareerAction){
  return enchantTransaction('附魔研习',s=>{
    if(s.pause)throw Error('请先恢复研习')
    return career(s,act)
  },rev,act.type!=='practice'&&act.type!=='train')
}

export function enchantContext(input=''){
  const s=enchantState()
  if(!s||s.pause||!enchantActive())return ''
  const ferry=s.career?.ferry
  const patterns=s.prints.filter(p=>p.name&&input.includes(p.name)).slice(0,2)
  const gear=useItems.getState().items.filter(it=>it.enchant&&it.name&&input.includes(it.name)).slice(0,2)
  if(input&&!patterns.length&&!gear.length&&!/附魔|秘纹|器纹|印箔|符契|授徒|赋能|受托|末班渡船|祁岑|回访|试雷|守闸|封格|水线|渡口|验印|航灯|留霜|导师|师承/.test(input)&&
    !ENCHANT_MENTORS.some(m=>input.includes(m.name))&&!ENCHANT_PLANS.some(p=>input.includes(p.name)))return ''
  const masters=s.masters.filter(b=>branches.includes(b)).map(b=>ENCHANT_PROJECTS[b].title+'·'+s.career?.grants?.[b])
  const mentors=ENCHANT_MENTORS.filter(m=>s.mentors[m.name]===3).map(m=>m.name)
  const report=s.notes.find(x=>/实战|核销|封格|供雷|守闸|受托人/.test(x))
  return ['【附魔工会·只读】'+mastery().tier+'，实作 '+s.exams.length+'/10。仅承接后续，不重复扣料、授职或发奖。',
    ferry?'末班渡船 · '+[ferry.step,ferry.departure,ferry.audit,ferry.final].filter(Boolean).join('，'):'',
    mentors.length?'工会评议（非亲传）'+mentors.join('、'):'',
    masters.length?'代表作 '+masters.join('、'):'',
    s.career?.pupils?.length?'已复刻学徒 '+s.career.pupils.join('、'):'',
    ...patterns.map(p=>'图稿「'+p.name.slice(0,40)+'」，'+(s.learned[p.id]?'已验收':'待验收')),
    ...gear.map(it=>it.name.slice(0,40)+(it.equipped?'已穿戴':'在包内')+'，封格 '+(it.enchant?.foil?.held??0)),
    report?.slice(0,120),
  ].filter(Boolean).join('\n').slice(0,420)
}
