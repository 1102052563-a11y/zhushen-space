import { useSubProfTree, subProfMastery, SUBPROF_MASTERY_PER_SKILLPOINT } from '../store/subProfTreeStore'
import { useCharacters, sameProf, SUBPROF_TIERS } from '../store/characterStore'
import { settleSubProfTraining } from './skillTraining'
import { masteryCoinCost } from './skillUpgrade'
import { jewelActive, jewelState, jewelTier, jewelTransaction, jewelPlans } from './jewel'
import { signalJewelEcho } from './jewelWorkEcho'
import type { JewelState, JewelBranch } from './jewelTypes'
import { JEWEL_EXAMS, JEWEL_CASES, JEWEL_TEACHERS, JEWEL_PROJECTS, JEWEL_GRANTS,
  JEWEL_PATHS, JEWEL_PATH_NAME, JEWEL_FAILURES, type JewelGrant } from './jewelCareerLessons'
import { lampAct, lampReport, type JewelLamp } from './jewelCareerLamp'

export interface JewelCareer {
  lab?:number
  waived?:number[]
  first?:Partial<Record<number,JewelBranch>>
  job?:{index:number;branch:JewelBranch}
  project?:{branch:JewelBranch;step:number}
  grants?:Partial<Record<JewelBranch,JewelGrant>>
  pupils?:Partial<Record<JewelBranch,{name:string;plan:string}>>
  lamp?:JewelLamp
  exhibit?:boolean
  protection?:boolean
}

export type JewelCareerAction=
  | {type:'train';pay:'points'|'coin';fee:number}
  | {type:'practice';index:number}
  | {type:'exam';index:number;answer:number;review?:boolean}
  | {type:'take';index:number;branch:JewelBranch}
  | {type:'deliver';index:number;branch:JewelBranch;answer:number}
  | {type:'returnCase'}
  | {type:'mentor';index:number;answer?:number}
  | {type:'project';branch:JewelBranch;answer?:number;grant?:JewelGrant}
  | {type:'teach';branch:JewelBranch;plan:string}
  | {type:'display';answer:number}
  | {type:'protect';answers:number[]}
  | {type:'lamp';key:string}

const JOB='宝石工艺'
function addMastery(){
  const before=subProfMastery(JOB).spent
  useSubProfTree.getState().addSubProfMastery('B1',JOB,SUBPROF_MASTERY_PER_SKILLPOINT)
  if(subProfMastery(JOB).spent!==before+SUBPROF_MASTERY_PER_SKILLPOINT)throw Error('熟练度未写入，请重试')
}

function beforeTier(s:JewelState,tier:number){
  if(jewelTier()<tier)return '需达到'+SUBPROF_TIERS[tier]
  const missing=JEWEL_EXAMS.find((e,i)=>e.tier<tier&&!s.exams.includes(i))
  return missing?'请先通过「'+missing.name+'」':''
}
export function jewelExamBlock(s:JewelState,index:number){
  const e=JEWEL_EXAMS[index]
  return !Number.isInteger(index)||!e?'实作编号无效':s.exams.includes(index)?'已通过':beforeTier(s,e.tier)
}

export function jewelCaseBlock(s:JewelState,index:number,branch?:JewelBranch) {
  const j=JEWEL_CASES[index]
  if(!Number.isInteger(index)||!j)return '首验编号无效'
  if(s.career?.first?.[index])return '已交付'
  if(s.career?.job&&(s.career.job.index!==index||branch&&s.career.job.branch!==branch))return '先交回在手的封签件'
  const earlier=beforeTier(s,j.tier)
  if(earlier)return earlier
  const missed=JEWEL_EXAMS.find((e,i)=>e.tier===j.tier&&!s.exams.includes(i))
  if(missed)return '先完成实作「'+missed.name+'」'
  if(branch&&(!JEWEL_PATHS.includes(branch)||!(s.learned[branch+(j.tier+1)]>=40)))return '先验收本档对应主图'
  return ''
}

// 反例和合格交法的位置由工单确定，不能把答案文本作为结算依据。
export function jewelOffer(index:number,branch:JewelBranch) {
  const order=JEWEL_CASES[index]
  const correct=(index+JEWEL_PATHS.indexOf(branch))%2
  const valid=order.approaches[branch]
  return {correct,options:correct?[order.trap,valid]:[valid,order.trap]}
}
export function teacherBlock(s:JewelState,index:number) {
  const t=JEWEL_TEACHERS[index]
  return !Number.isInteger(index)||!t?'师承编号无效':s.mentors[t.name]===3?'评议通过':
    !s.exams.includes(t.exam)?'先通过「'+JEWEL_EXAMS[t.exam].name+'」':''
}
export function jewelProjectBlock(s:JewelState,branch:JewelBranch){
  if(!JEWEL_PATHS.includes(branch))return '无此流派'
  if(s.masters.includes(branch))return '已认定'
  const other=s.career?.project
  if(other&&other.branch!==branch)return '先完成在制的代表作'
  const earlier=beforeTier(s,4)
  if(earlier)return earlier
  if(!(s.learned[branch+'4']>=40))return '先验收大师图《'+JEWEL_PROJECTS[branch].base+'》'
  const teachers=JEWEL_TEACHERS.filter(t=>t.branch===branch)
  if(!teachers.some(t=>s.mentors[t.name]===3))return '完成一次本脉评议 · '+teachers.map(t=>t.name).join(' 或 ')
  return ''
}
export function eligibleTeaching(s:JewelState,branch:JewelBranch){
  if(!s.masters.includes(branch)||!s.career?.grants?.[branch]||s.career.pupils?.[branch])return []
  return jewelPlans(s).filter(p=>p.effect===branch+'5'&&s.learned[p.id]>=40&&s.made[p.id]>0)
}

function trial(s:JewelState,act:JewelCareerAction){
  const c:JewelCareer=s.career??={}
  if(act.type==='train'){
    const job=useCharacters.getState().characters.B1?.subProfessions?.find(j=>sameProf(j.name,JOB))
    if(!job||!['coin','points'].includes(act.pay)||act.fee!==masteryCoinCost(subProfMastery(JOB).spent,1))
      throw Error('进修报价已变化，请核对')
    const next=settleSubProfTraining(job.name,1,act.pay)
    return '宝石工艺进修 +20 · '+next.tier+' '+next.spent
  }
  if(act.type==='practice'||act.type==='exam'){
    const i=act.index,e=JEWEL_EXAMS[i],block=jewelExamBlock(s,i)
    if(block)throw Error(block)
    if(act.type==='practice'){
      if(c.lab===i)throw Error('试样已领取')
      c.lab=i
      return '封签试样 · '+e.name+'。仅限台架，不入背包，不消耗私人材料。'
    }
    if(c.lab!==i)throw Error('先领取本课封签样品')
    if(act.answer!==e.correct)throw Error(e.clue)
    if(act.review){
      if(jewelTier()<=e.tier)throw Error('尚未超过本档，无法复核旧艺')
      ;(c.waived??=[]).push(i)
    }else addMastery()
    s.exams.push(i)
    delete c.lab
    return (act.review?'旧艺复核 · 只补资历':'封签实作 · 熟练 +20')+'。'+e.pass
  }
  if(act.type==='returnCase'){
    if(!c.job)throw Error('没有在手的封签工单')
    delete c.job
    return '退回工会封签试件。可以改选交法，未发熟练。'
  }
  if(act.type==='take'||act.type==='deliver'){
    const {index:i,branch:b}=act
    if(!JEWEL_PATHS.includes(b))throw Error('无效交法')
    const block=jewelCaseBlock(s,i,b)
    if(block)throw Error(block)
    const j=JEWEL_CASES[i]
    if(act.type==='take'){
      if(c.job)throw Error('工单已在手')
      c.job={index:i,branch:b}
      return '领工会封签样 · '+j.name+'，按'+JEWEL_PATH_NAME[b]+'的方式交付。'
    }
    if(c.job?.index!==i||c.job.branch!==b)throw Error('工单或交法已变')
    if(act.answer!==jewelOffer(i,b).correct)throw Error(j.check)
    ;(c.first??={})[i]=b
    delete c.job
    addMastery()
    return '工会首验 · '+j.name+'，'+j.approaches[b]+'。熟练 +20，未交付真实寄件。'
  }
  if(act.type==='mentor'){
    const i=act.index,t=JEWEL_TEACHERS[i],block=teacherBlock(s,i)
    if(block)throw Error(block)
    const stage=s.mentors[t.name]??0
    if(stage===0&&act.answer===undefined){
      s.mentors[t.name]=1
      return t.source+' · 领取「'+t.lesson+'」的正反样。按工会记录学习，不预设本人在场。'
    }
    if(stage===1){
      if(act.answer!==t.correct)throw Error('这份样卷还需复核 · '+t.sample)
      s.mentors[t.name]=2
      return t.pass+'请带样卷回访。'
    }
    if(stage!==2||act.answer!==undefined)throw Error('师承记录已更新')
    s.mentors[t.name]=3
    return '工会评议 · '+t.name+'「'+t.lesson+'」通过。'+t.perk
  }
  if(act.type==='protect'){
    if(c.protection||beforeTier(s,3))throw Error('达到大师后可复核这道题一次')
    if(!Array.isArray(act.answers)||act.answers.length!==1||act.answers[0]!==3)throw Error('只在必定分解、品级匹配且没有其他保护时牺牲试样')
    c.protection=true
    return '替碎演示通过 · '+JEWEL_FAILURES[3]+'。不改正式强化率、不触发保底、不发挽歌。'
  }
  if(act.type==='project'){
    const b=act.branch,block=jewelProjectBlock(s,b)
    if(block)throw Error(block)
    const p=JEWEL_PROJECTS[b]
    if(!c.project){
      if(act.answer!==undefined||act.grant)throw Error('先申请考件')
      c.project={branch:b,step:0}
      return p.name+' · 已领封签件，用《'+p.base+'》检验。'
    }
    const step=c.project.step
    if(step<p.tests.length){
      const question=p.tests[step]
      if(!question||act.answer!==question.correct||act.grant)throw Error('考件未通过，正反样均保留，请核对选项')
      c.project.step++
      return p.name+' · '+question.pass
    }
    if(step!==p.tests.length||act.answer!==undefined||!act.grant||!JEWEL_GRANTS.includes(act.grant))throw Error('先完成盲测，再选署名方式')
    ;(c.grants??={})[b]=act.grant
    s.masters.push(b)
    if(!s.known.includes(b+'5'))s.known.push(b+'5')
    delete c.project
    return '宗师考核 · '+p.name+'已认定，'+act.grant+'。取得本脉宗师图，需另备材料正式制作。'
  }
  if(act.type==='teach'){
    const b=act.branch
    if(!JEWEL_PATHS.includes(b))throw Error('无效流派')
    const source=eligibleTeaching(s,b).find(t=>t.id===act.plan)
    if(!source)throw Error('需要本人通过终考、验收并实际制作的宗师主图。改图不发第二份许可。')
    const name=JEWEL_PROJECTS[b].pupil
    ;(c.pupils??={})[b]={name,plan:source.id}
    const grant=c.grants?.[b]
    const gained=signalJewelEcho('授徒')
    return '宗师传艺 · '+name+'备料独立复作《'+source.name+'》简图一次，'+
      (grant==='隐名'?'作者不公开':grant==='私传'?'只限本人使用':'工会可以承接普通工序')+'，不转移实物，不授转传权。'+(gained?'回声记下授徒。':'')
  }
  if(act.type==='display'){
    if(c.exhibit||!JEWEL_PATHS.every(b=>s.masters.includes(b)))throw Error('集齐三脉代表作后方可联合评展一次')
    if(act.answer!==1)throw Error('展台共用真实石头，署名仍按各自原授权处理')
    c.exhibit=true
    const gained=signalJewelEcho('联展')
    return '宝石街公簿 · 三脉联合评展完毕。工会展柜保留各脉署名，隐名者除外。'+(gained?'回声记下联展。':'')
  }
  if(act.type==='lamp')return lampAct(s,act.key)
  throw Error('未知工会事务')
}

export function jewelCareerAct(rev:number,act:JewelCareerAction){
  const returning=act.type==='lamp'&&act.key==='takeBack'
  const story=['mentor','project','teach','display','lamp'].includes(act.type)
  return jewelTransaction(returning?'取回灯芯':'工会课业',s=>{
    if(s.pause&&!returning)throw Error('请先恢复研习')
    return trial(s,act)
  },rev,story)
}

export function jewelCareerContext(input=''){
  const s=jewelState()
  if(!s||s.pause||!jewelActive())return ''
  const c=s.career
  const custom=s.prints.filter(p=>p.name&&input.includes(p.name)).slice(0,2)
  if(input&&!custom.length&&!/宝石|千面|切磨|催化|镶嵌|转镶|师承|守夜人|灯匠|雾港|年轮|晶脂|授徒|暗箱|护身面|开缝|挡潮|回声母晶|归港星盘|潮痕之眼|传艺|拆石|护托|合晶|切面/.test(input)&&
    !JEWEL_TEACHERS.some(t=>input.includes(t.name))&&!jewelPlans(s).some(p=>p.name&&input.includes(p.name)))return ''
  const mentors=JEWEL_TEACHERS.filter(t=>s.mentors[t.name]===3).map(t=>t.name)
  const projects=JEWEL_PATHS.filter(b=>s.masters.includes(b)).map(b=>JEWEL_PROJECTS[b].name+'·'+c?.grants?.[b]+(c?.pupils?.[b]?'，简图已授'+c.pupils[b]?.name:''))
  const battle=s.notes.find(n=>/护身面|挡潮|开缝|守夜折光|实战/.test(n))
  return ['【宝石工艺·只读】'+subProfMastery(JOB).tier+'，实作 '+s.exams.length+'/10，封签首验 '+Object.keys(c?.first??{}).length+'/10。试样无实物。只承接后续，勿重复扣费、发货或授职。',
    c?.lamp?lampReport(c.lamp):'',
    mentors.length?'工会评议（不预设亲传）'+mentors.join('、'):'',
    projects.length?'终考 '+projects.join('；'):'',
    c?.exhibit?'三脉联合评展已完成。':'',
    ...custom.map(p=>'图稿《'+p.name.slice(0,32)+'》'+(s.learned[p.id]>=40?'已验收':'待验收')),
    battle?.slice(0,110),
  ].filter(Boolean).join('\n').slice(0,500)
}
