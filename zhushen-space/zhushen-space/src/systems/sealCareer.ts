import {SUBPROF_TIERS} from '../store/characterStore'
import {SEAL_PROF,subProfMastery,useSubProfTree,SUBPROF_MASTERY_PER_SKILLPOINT} from '../store/subProfTreeStore'
import {sealTier,sealTransaction,sealJob,sealPlans,sealBase,assertSealStudy,sealPeriod} from './seal'
import type {SealState,SealBranch} from './sealTypes'
import {SEAL_PATHS,SEAL_ROUTES} from './sealCatalog'
import {EXAMS,CASES,PROJECTS,MENTORS,TEACHING,READINGS,CHAPTERS,caseQuestion,type SealQuestion} from './sealCareerLessons'
import {settleSubProfTraining} from './skillTraining'
import {masteryCoinCost} from './skillUpgrade'
import {inspectGallery,galleryReport,type Gallery,type GalleryAction} from './sealCareerGallery'
import {activeSealWorld,sealWorldTier,identity} from './sealCustodyCase'
import {tierIdxOf} from './skillTree'

export interface SealCareer {
 gallery?:Gallery
 visit?:{world:string;step:number;closed?:boolean}
 ai?:boolean
 lab?:number
 reviewed?:number[]
 voucher?:SealBranch
 cases?:Partial<Record<number,SealBranch[]>>
 job?:{index:number;branch:SealBranch}
 mentors?:Record<number,boolean>
 lesson?:number
 books?:number[]
 read?:number[]
 rest?:string
 tests?:Partial<Record<SealBranch,number>>
 lessons?:Partial<Record<SealBranch,string>>
 pupils?:Partial<Record<SealBranch,{name:string;plan:string}>>
}
export type SealCareerAction =
 | GalleryAction
 | {type:'visit';world:string;answer:number}
 | {type:'leave'}
 | {type:'ai';enabled:boolean}
 | {type:'train';pay:'points'|'coin';quote:number}
 | {type:'sample';index:number}
 | {type:'exam';index:number;answer:number;review?:boolean}
 | {type:'take';index:number;branch:SealBranch}
 | {type:'deliver';index:number;branch:SealBranch;answer:number}
 | {type:'cancel'}
 | {type:'mentor';index:number;answer?:number}
 | {type:'borrow'|'return'|'read';index:number}
 | {type:'rest'}
 | {type:'project';branch:SealBranch;answer:number}
 | {type:'teach';branch:SealBranch;plan:string;answer:number}

function before(s:SealState,tier:number){
 if(sealTier()<tier)return '需达到'+SUBPROF_TIERS[tier]
 const missing=EXAMS.find((q,i)=>q.tier<tier&&!s.exams.includes(i))
 return missing?'先通过「'+missing.name+'」':''
}
export function examBlock(s:SealState,i:number){
 return !Number.isInteger(i)||!EXAMS[i]?'无此实作':s.exams.includes(i)?'已通过':before(s,EXAMS[i].tier)
}
export function caseBlock(s:SealState,i:number,b?:SealBranch){
 const j=CASES[i],job=s.career?.job
 if(!Number.isInteger(i)||!j)return '无此委托'
 if(job&&(job.index!==i||b&&job.branch!==b))return '先完成在手工单或退回试件'
 if(b&&s.career?.cases?.[i]?.includes(b))return '已用本脉交件'
 const missed=EXAMS.find((q,n)=>q.tier===j.tier&&!s.exams.includes(n))
 return before(s,j.tier)||(missed?'先通过「'+missed.name+'」':'')||
  (b&&!(s.learned[b+(j.tier+1)]>=40)?'图册中验收本脉「'+sealBase(b+(j.tier+1))?.name+'」':'')
}
export function mentorBlock(s:SealState,i:number){
 const t=MENTORS[i]
 if(!Number.isInteger(i)||!t)return '无此课件'
 if(s.career?.mentors?.[i])return '已修'
 return before(s,t.tier)||(!s.exams.includes(0)?'先完成「识别原封」':'')||
   (i===2&&!s.exams.includes(4)?'先完成「比样」':'')||(i===3&&!s.exams.includes(9)?'先完成「失效演练」':'')||
   (i===4&&!s.masters.length?'先通过一脉终考':'')
}
export function projectBlock(s:SealState,b:SealBranch){
 if(!SEAL_PATHS.includes(b))return '无此分支'
 if(s.masters.includes(b))return '本脉已认定'
 return before(s,4)||(!(s.learned[b+'4']>=40)?'验收本脉大师图「'+sealBase(b+'4')?.name+'」':'')
}
export function teachable(s:SealState,b:SealBranch){
 if(!s.masters.includes(b)||s.career?.pupils?.[b])return []
 const chosen=s.career?.lessons?.[b]
 return sealPlans(s).filter(p=>p.branch===b&&s.learned[p.id]===100&&(!chosen||chosen===p.id))
}
function verify(q:SealQuestion,answer:number){
 if(!q||!Number.isInteger(answer)||answer!==q.correct)throw Error(q?.hint??'试题状态已变化')
}
function gain(){
 const prev=subProfMastery(SEAL_PROF).spent
 useSubProfTree.getState().addSubProfMastery('B1',SEAL_PROF,SUBPROF_MASTERY_PER_SKILLPOINT)
 if(subProfMastery(SEAL_PROF).spent!==prev+SUBPROF_MASTERY_PER_SKILLPOINT)throw Error('熟练度未写入')
}
function check(reason:string){
 if(reason)throw Error(reason)
}
export const VISIT:SealQuestion[]=[
 {prompt:'站长递来图林的《原罪与封印》研讨函，书库允许你查看一个分卷。先核什么？',options:['核对许可、保管责任和退卷办法','把阁中正本带回背包'],correct:0,hint:'凭安全交班回执借阅，不能带走正本。'},
 {prompt:'静默智者问，如果新知识超过承受范围，你会如何交班？',options:['强行记住全部术式','请监护人锁卷，离开阅览室'],correct:1,hint:'需要先确认承受边界和监护人在场。'},
 {prompt:'监护人已在安全阅览室，智者允许翻开一页。',options:['只观察失去牵制的一项变化，认知负担 +1','一次要求掌握全部知识'],correct:0,hint:'按次限量，研读一项后归还。'}
]
export function studyVisit(s:SealState){
 const c=s.career,n=s.work?.night,world=activeSealWorld()
 if(!c?.mentors?.[3]||!c.mentors[4]||!s.masters.length||sealTier()<4||sealWorldTier()<9||!world||tierIdxOf(world.tier)<8||
    !n||n.world!==world.id||n.stage!=='returned'||n.archived||!n.report||!n.outcome||!s.story?.traced)return
 try{identity(n)}catch{return}
 return world.id
}
function settle(s:SealState,a:SealCareerAction){
 if('branch' in a&&!SEAL_PATHS.includes(a.branch))throw Error('请选择封印师分支')
 const c:SealCareer=s.career??={}
 switch(a.type){
  case 'gallery':return inspectGallery(s,a)
  case 'visit':{
   const world=studyVisit(s),i=c.visit?.step??0
   if(!world||a.world!==world||c.visit?.closed||c.visit&&c.visit.world!==world)throw Error('请在原专案所在世界核验借阅资格')
   if(s.strain>=2||Object.keys(s.work?.holds??{}).length)throw Error('请先稳定认知负担，交还随身封件，再来借阅')
   verify(VISIT[i],a.answer)
   c.visit={world,step:i+1,closed:i===VISIT.length-1}
   if(i===0)return '站长回执已验，取得单次旁听许可。可随时退卷。'
   if(i===1)return '通过智者的承受力考察，监护人已清空安全阅览室。'
   s.strain++
   return '静默智者旁听 · 外力撤走时先复核牵制关系，再重算余量。认知负担 +1，分卷已归还，未获实物或永久免疫。'
  }
  case 'leave':
   if(!c.visit||c.visit.closed)throw Error('没有待归还的专卷')
   delete c.visit
   return '已主动退卷，不保留旁听资格。'
  case 'ai':
   if(typeof a.enabled!=='boolean')throw Error('请核对授权')
   c.ai=a.enabled
   return a.enabled?'已允许本角色使用 AI 自创封印术，仍需共用配方设置开启并主动生成。':'已关闭本角色 AI 制图授权，仍可手绘。'
  case 'train':{
   const spent=subProfMastery(SEAL_PROF).spent,job=sealJob()
   if(!job||spent>=400||!['points','coin'].includes(a.pay)||a.quote!==masteryCoinCost(spent,1))throw Error('请重新核对进修报价')
   const next=settleSubProfTraining(job.name,1,a.pay)
   return '封印师进修 +20 · '+next.tier+' '+next.spent
  }
  case 'sample':
  case 'exam':{
   const i=a.index,q=EXAMS[i]
   check(examBlock(s,i))
   if(a.type==='sample'){
    if(c.lab===i)throw Error('试样已在手')
    c.lab=i
    return '领用空匣 · '+q.name+'。试样不进入背包。'
   }
   if(c.lab!==i)throw Error('先领取当前试样')
   verify(q,a.answer)
   if(a.review){
    if(sealTier()<=q.tier)throw Error('只有超过本档才可复核旧艺')
    ;(c.reviewed??=[]).push(i)
   }else gain()
   s.exams.push(i)
   delete c.lab
   return q.name+' · '+(a.review?'复核通过，未重复计分':'实作通过，熟练 +20')
  }
  case 'take':
  case 'deliver':{
   const i=a.index,b=a.branch,j=CASES[i]
   check(caseBlock(s,i,b))
   if(a.type==='take'){
    if(c.job)throw Error('请先退回在手工单')
    c.job={index:i,branch:b}
    return j.name+' · '+SEAL_ROUTES[b]+'已领试件'
   }
   if(c.job?.index!==i||c.job.branch!==b)throw Error('领件记录不符')
   verify(caseQuestion(i,b),a.answer)
   const ways=((c.cases??={})[i]??=[]),first=!ways.length
   ways.push(b)
   delete c.job
   if(first)gain()
   if(first&&i===0)c.voucher=b
   return j.name+' · '+j.ways[b]+'。'+(first?'沙盘首过，熟练 +20。':'已补充交法，不重复给分。')+
    (first&&i===0?'工坊可兑换一次'+SEAL_ROUTES[b]+'入门材料。':'')
  }
  case 'cancel':
   if(!c.job)throw Error('没有在手工单')
   delete c.job
   return '已归还试件，可换一脉接件。'
  case 'mentor':{
   const i=a.index,t=MENTORS[i]
   check(mentorBlock(s,i))
   if(a.answer===undefined){
    if(c.lesson===i)throw Error('课件已借阅')
    c.lesson=i
    return '工会馆藏 · 借阅「'+t.book+'」课件。'
   }
   if(c.lesson!==i)throw Error('请先领取课件')
   verify(t,a.answer)
   ;(c.mentors??={})[i]=true
   delete c.lesson
   return '馆藏课「'+t.book+'」通过。'+t.perk+' 未建立本人师徒关系。'
  }
  case 'borrow':
  case 'return':{
   const book=CHAPTERS[a.index]
   if(!Number.isInteger(a.index)||!book)throw Error('书目无效')
   const borrowed=c.books??=[]
   if(a.type==='return'){
    if(!borrowed.includes(a.index))throw Error('未借阅此卷')
    c.books=borrowed.filter(i=>i!==a.index)
    return '归还工会节本《'+book.name+'》，保留已验证的笔记。'
   }
   check(before(s,book.tier))
   if(borrowed.includes(a.index))throw Error('已经借阅')
   if(borrowed.length>=(c.mentors?.[1]?2:1))throw Error('借阅位已满，请先还卷')
   borrowed.push(a.index)
   return '借阅工会节本《'+book.name+'》。'+book.hint
  }
  case 'read':{
   const entry=READINGS[a.index]
   if(!Number.isInteger(a.index)||!entry||c.read?.includes(a.index))throw Error('已研读或卷目无效')
   if(!c.mentors?.[4]||!c.books?.includes(6))throw Error('先通过静默智者导读并借阅对应节本')
   if(s.strain>=2)throw Error('认知负担过高，请先安全复盘')
   ;(c.read??=[]).push(a.index)
   s.strain++
   return '工会分卷「'+entry.name+'」 · '+entry.hint+' 认知负担 +1，未接触真本。'
  }
  case 'rest':
   if(!s.strain)throw Error('暂无认知负担')
   if(c.rest===sealPeriod())throw Error('本期已复盘')
   c.rest=sealPeriod()
   s.strain--
   return '已在工会复盘并封回讲义，认知负担 −1。'
  case 'project':{
   const b=a.branch,p=PROJECTS[b],i=c.tests?.[b]??0
   check(projectBlock(s,b))
   verify(p.tests[i],a.answer)
   ;(c.tests??={})[b]=i+1
   if(i+1!==p.tests.length)return '《'+p.name+'》终考第 '+(i+1)+' 项通过。'
   s.masters.push(b)
   s.known=[...new Set([...s.known,b+'5'])]
   return '本脉终考通过，开放《'+p.name+'》研读图。仍需验图、备料、制造及见证。'
  }
  case 'teach':{
   const b=a.branch,p=teachable(s,b).find(v=>v.id===a.plan),name=PROJECTS[b].pupil
   if(!p)throw Error('需通过本脉终考、选择熟练 100 的图纸，每脉只授一次')
   const phase=c.lessons?.[b]?1:0
   verify(TEACHING[phase],a.answer)
   if(!phase){
    ;(c.lessons??={})[b]=p.id
    return name+'已同意参加工会实训，领取《'+p.name+'》脱敏练习副本，待独立交件。'
   }
   ;(c.pupils??={})[b]={name,plan:p.id}
   return name+'已独立完成《'+p.name+'》交班。未复制实物或移交保管权限。'
  }
  default:throw Error('未知的工会事务')
 }
}
export function sealCareerAct(rev:number,a:SealCareerAction){
 assertSealStudy()
 return sealTransaction('封印师工会',s=>settle(s,a),rev,['mentor','project','teach','read','rest','gallery','visit','leave'].includes(a.type))
}
export function sealCareerContext(s:SealState){
 if(!s.enrolled||s.pause)return ''
 const c=s.career
 const teachers=MENTORS.filter((_,i)=>c?.mentors?.[i]).map(t=>t.book)
 const works=s.masters.map(b=>SEAL_ROUTES[b]+(c?.pupils?.[b]?'（学徒'+c.pupils[b]!.name+'）':''))
 return ['实作 '+s.exams.length+'/10，工会沙盘 '+Object.keys(c?.cases??{}).length+'/10，试样无实物。',
  galleryReport(c?.gallery),c?.visit?.closed?'静默智者限量旁听通过，原卷已归还。':'',
  teachers.length?'工会自修「'+teachers.join('、')+'」，未认定亲传。':'',
  works.length?'终考通过 '+works.join('、')+'，以真正的作品记录为准。':''].filter(Boolean).join('')
}
