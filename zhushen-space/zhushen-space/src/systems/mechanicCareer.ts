import { useItems } from '../store/itemStore'
import { SUBPROF_TIERS } from '../store/characterStore'
import { useCombat } from '../store/combatStore'
import { MECH_PROF, useSubProfTree, subProfMastery, SUBPROF_MASTERY_PER_SKILLPOINT } from '../store/subProfTreeStore'
import { mechActive, mechJob, mechState, mechPlans, mechTier, mechTransaction, mechMaker } from './mechanic'
import type { MechBranch, MechState } from './mechanicTypes'
import { EXAMS, CASES, caseQuestion, MENTORS, PROJECTS, HEART, PATHS, BRANCH, TEACHING, type Question } from './mechanicCareerLessons'
import { beginHeat, heatStep, withdrawHeat, heatReport, lend, takeBack, stationCandidates, type Heating } from './mechanicCareerStation'
import { masteryCoinCost } from './skillUpgrade'
import { settleSubProfTraining } from './skillTraining'

interface Transfer {name:string;plan:string}
interface Legacy {uid:string;title:string;author:string;mode:'随行'|'留机';visit?:string}
export interface MechCareer {
  lab?:number
  first?:Partial<Record<number,MechBranch>>
  waived?:number[]
  job?:{index:number;branch:MechBranch}
  mentors?:Record<string,boolean>
  lesson?:number
  heartStep?:number
  tests?:Partial<Record<MechBranch,number>>
  lessons?:Partial<Record<MechBranch,string>>
  pupils?:Partial<Record<MechBranch,Transfer>>
  legacies?:Partial<Record<MechBranch,Legacy>>
  heat?:Heating
}

export type MechCareerAction =
  | {type:'train';pay:'points'|'coin';quote:number}
  | {type:'sample';index:number}
  | {type:'exam';index:number;answer:number;review?:boolean}
  | {type:'take';index:number;branch:MechBranch}
  | {type:'deliver';index:number;branch:MechBranch;answer:number}
  | {type:'cancel'}
  | {type:'mentor';index:number;answer?:number}
  | {type:'heart';answer:number}
  | {type:'project';branch:MechBranch;answer:number}
  | {type:'teach';branch:MechBranch;plan:string;answer:number}
  | {type:'sign';branch:MechBranch;uid:string;mode:'随行'|'留机'}
  | {type:'visit'|'recall';branch:MechBranch}
  | {type:'start';uid:string}
  | {type:'order';key:string}
  | {type:'withdraw'}

function before(s:MechState,tier:number){
  if(mechTier()<tier)return '需达到'+SUBPROF_TIERS[tier]
  const miss=EXAMS.find((q,i)=>q.tier<tier&&!s.exams.includes(i))
  return miss?'先通过「'+miss.name+'」':''
}
export function examBlock(s:MechState,i:number){
  return !Number.isInteger(i)||!EXAMS[i]?'无此实作':s.exams.includes(i)?'已通过':before(s,EXAMS[i].tier)
}
export function caseBlock(s:MechState,i:number,b?:MechBranch){
  const j=CASES[i], job=s.career?.job
  if(!Number.isInteger(i)||!j)return '无此委托'
  if(s.career?.first?.[i])return '本单已交'
  if(job&&(job.index!==i||b&&b!==job.branch))return '先退还或完成在手工单'
  const need=before(s,j.tier)
  if(need)return need
  const missed=EXAMS.find((e,n)=>e.tier===j.tier&&!s.exams.includes(n))
  if(missed)return '先通过「'+missed.name+'」'
  if(b&&!(s.learned[b+(j.tier+1)]>=40))return '先去图册验收同脉本档主图'
  return ''
}
export function mentorBlock(s:MechState,i:number){
  const t=MENTORS[i]
  if(!Number.isInteger(i)||!t)return '无此课件'
  if(s.career?.mentors?.[t.name])return '已修'
  return before(s,t.tier)||(!s.exams.includes(0)?'先完成「看懂铭牌」':'')
}
export function projectBlock(s:MechState,b:MechBranch){
  if(!PATHS.includes(b))return '无此流派'
  if(s.masters.includes(b))return '本脉已认定'
  return before(s,4)||(!(s.learned[b+'4']>=40)?'先在图册验收本脉大师图':'')
}
export function heartBlock(s:MechState){
  return s.heart?'已完成机械之心研修':before(s,3)
}
export function teachable(s:MechState,b:MechBranch){
  if(!s.masters.includes(b)||s.career?.pupils?.[b])return []
  const started=s.career?.lessons?.[b]
  return mechPlans(s).filter(p=>p.branch===b&&s.learned[p.id]===100&&(!started||started===p.id))
}
export function signable(s:MechState,b:MechBranch){
  if(!s.masters.includes(b)||s.career?.legacies?.[b])return []
  return stationCandidates(s).filter(({m})=>m.branch===b&&m.effect===b+'5'&&m.maker===mechMaker()&&
    s.learned[m.plan]>=40&&s.made[m.plan]>0&&!PATHS.some(p=>s.career?.legacies?.[p]?.uid===m.uid))
}
function verify(q:Question,answer:number){
  if(!q||!Number.isInteger(answer)||answer!==q.correct)throw Error(q?.hint??'试题状态已变化')
}
function gain(){
  const prev=subProfMastery(MECH_PROF).spent
  useSubProfTree.getState().addSubProfMastery('B1',MECH_PROF,SUBPROF_MASTERY_PER_SKILLPOINT)
  if(subProfMastery(MECH_PROF).spent!==prev+SUBPROF_MASTERY_PER_SKILLPOINT)throw Error('熟练度未写入')
}
function requireOpen(reason:string){
  if(reason)throw Error(reason)
}
function settle(s:MechState,a:MechCareerAction){
  if('branch' in a&&!PATHS.includes(a.branch))throw Error('请选择机械师分支')
  const c:MechCareer=s.career??={}
  switch(a.type){
    case 'train':{
      const spent=subProfMastery(MECH_PROF).spent,job=mechJob()
      if(!job||spent>=400||!['points','coin'].includes(a.pay)||a.quote!==masteryCoinCost(spent,1))throw Error('请重新核对进修报价')
      const next=settleSubProfTraining(job.name,1,a.pay)
      return '机械师进修 +20 · '+next.tier+' '+next.spent
    }
    case 'sample':
    case 'exam':{
      const i=a.index,q=EXAMS[i]
      requireOpen(examBlock(s,i))
      if(a.type==='sample'){
        if(c.lab===i)throw Error('试样已在手')
        c.lab=i
        return '领用封签件 · '+q.name+'，只在台架练习，不发实物。'
      }
      if(c.lab!==i)throw Error('先领取当前试样')
      verify(q,a.answer)
      if(a.review){
        if(mechTier()<=q.tier)throw Error('只有超过本档才可复核旧艺')
        ;(c.waived??=[]).push(i)
      }else gain()
      s.exams.push(i)
      delete c.lab
      return q.name+' · '+(a.review?'复核通过，未重复计分':'实作通过，熟练 +20')
    }
    case 'take':
    case 'deliver':{
      const i=a.index,b=a.branch,j=CASES[i]
      requireOpen(caseBlock(s,i,b))
      if(a.type==='take'){
        if(c.job)throw Error('请先交还手上工单')
        c.job={index:i,branch:b}
        return j.name+' · '+BRANCH[b]+'领用封签件'
      }
      if(c.job?.index!==i||c.job.branch!==b)throw Error('没有领取这份工单')
      verify(caseQuestion(i,b),a.answer)
      ;(c.first??={})[i]=b
      delete c.job
      gain()
      return j.name+' · '+j.ways[b]+'。工会沙盘首验通过，熟练 +20。'
    }
    case 'cancel':
      if(!c.job)throw Error('没有在手工单')
      delete c.job
      return '试件已归还，可改选交法。'
    case 'mentor':{
      const i=a.index,t=MENTORS[i]
      requireOpen(mentorBlock(s,i))
      if(a.answer===undefined){
        if(c.lesson===i)throw Error('课件已领取')
        c.lesson=i
        return '工会馆藏 · '+t.name+'「'+t.lesson+'」已借阅。'
      }
      if(c.lesson!==i)throw Error('请先借阅对应课件')
      verify(t,a.answer)
      ;(c.mentors??={})[t.name]=true
      delete c.lesson
      return t.name+'「'+t.lesson+'」馆藏课通过。'+t.perk+' 未建立本人师徒关系。'
    }
    case 'heart':{
      requireOpen(heartBlock(s))
      const i=c.heartStep??0
      verify(HEART[i],a.answer)
      c.heartStep=i+1
      if(c.heartStep===HEART.length)s.heart=true
      return s.heart?'机械之心 · 三项研修通过，战时可预设一条条件指令。':'机械之心 · 反例 '+(i+1)+' 已通过。'
    }
    case 'project':{
      const b=a.branch,p=PROJECTS[b],i=c.tests?.[b]??0
      requireOpen(projectBlock(s,b))
      verify(p.tests[i],a.answer)
      ;(c.tests??={})[b]=i+1
      if(i+1!==p.tests.length)return '《'+p.name+'》封签终考通过第 '+(i+1)+' 项。'
      s.masters.push(b)
      s.known=[...new Set([...s.known,b+'5'])]
      return '宗师终考通过，开放《'+p.name+'》图样。仍需验图、备料与制造，无实物入包。'
    }
    case 'teach':{
      const b=a.branch,p=teachable(s,b).find(v=>v.id===a.plan),name=PROJECTS[b].pupil
      if(!p)throw Error('需通过本脉终考、选择熟练 100 的图纸，每脉只授一次')
      const phase=c.lessons?.[b]?1:0
      verify(TEACHING[phase],a.answer)
      if(!phase){
        ;(c.lessons??={})[b]=p.id
        return name+'已复现《'+p.name+'》失败样本，待独立交件。'
      }
      ;(c.pupils??={})[b]={name,plan:p.id}
      return name+'已独立复装《'+p.name+'》，仅授权本图本地维护，原机与图样保留。'
    }
    case 'sign':{
      const b=a.branch,row=signable(s,b).find(x=>x.uid===a.uid)
      if(!row||!['随行','留机'].includes(a.mode))throw Error('请重选本人已制作的本脉宗师主机')
      if(a.mode==='留机')lend(s,a.uid,PROJECTS[b].name+'驻站')
      ;(c.legacies??={})[b]={uid:a.uid,title:row.name,author:row.m.maker,mode:a.mode}
      return row.m.maker+'署名《'+row.name+'》 · '+a.uid+' · '+a.mode+(a.mode==='留机'?'，值守耗电 '+row.cost:'，不复制成品。')
    }
    case 'visit':
    case 'recall':{
      const l=c.legacies?.[a.branch]
      if(!l||l.mode!=='留机'||s.stationed[l.uid]!==PROJECTS[a.branch].name+'驻站')throw Error('没有这份驻站作品')
      if(a.type==='recall'){
        l.mode='随行'
        return takeBack(s,l.uid)
      }
      if(l.visit)throw Error('已回访')
      l.visit=PROJECTS[a.branch].legacy
      return '驻站回访 · '+l.visit+'。无额外物品。'
    }
    case 'start':return beginHeat(s,a.uid)
    case 'order':return heatStep(s,a.key)
    case 'withdraw':return withdrawHeat(s)
    default:throw Error('未知工会事务')
  }
}
export function mechCareerAct(rev:number,a:MechCareerAction){
  const returning=a.type==='withdraw'||a.type==='recall'
  const story=!['train','sample','exam','take','deliver','cancel'].includes(a.type)
  return mechTransaction(returning?'收回驻站机':'机械师工会',s=>{
    if(!mechActive())throw Error('请先在副职业界面主动登记机械师')
    if(useCombat.getState().battle.active)throw Error('战斗中不可变更机械师事务')
    if(s.pause&&!returning)throw Error('研习暂停中，仍能收回驻站机械')
    return settle(s,a)
  },rev,story)
}
const clean=(v:string)=>v.replace(/[<>\r\n]/g,' ').slice(0,60)
export function mechCareerContext(input=''){
  const s=mechState()
  if(!s||!mechActive()||s.pause)return ''
  const c=s.career,plans=mechPlans(s)
  const match=plans.filter(p=>input.includes(p.name)).slice(0,2)
  const machines=useItems.getState().items.filter(it=>it.mechanic)
  const field=/开战|战斗|交战|敌人|遭遇|突袭|伏击|攻击|撤离|防守|出勤|探路|危险区|破壳|蓄力/.test(input)&&
    machines.some(it=>it.mechanic?.uid===s.deployed&&!it.mechanic?.stationed&&!it.archived&&it.mechanic!.power>0&&it.mechanic!.condition>0)
  if(input&&!field&&!match.length&&!/机械|机造|侦械|调修|机械蜂|探头|吊篮|北站|供暖|驻站|工号|铁燕|末街|验图|授徒|停泵|机况|工作头|工单|师承|改装|造物/.test(input)&&
    !machines.some(it=>it.name&&input.includes(it.name))&&!MENTORS.some(t=>input.includes(t.name)))return ''
  const mentors=MENTORS.filter(m=>c?.mentors?.[m.name]).map(m=>m.name)
  const real=machines.filter(it=>it.mechanic!.uid===s.deployed||input.includes(it.name)).slice(0,2)
  const battle=s.notes.find(n=>/耗电 \d+，剩余 \d+，机况/.test(n))
  const projects=s.masters.map(b=>{
    const l=c?.legacies?.[b],pupil=c?.pupils?.[b]
    return PROJECTS[b].name+(l?'·'+l.mode+(l.visit?'（'+l.visit+'）':''):'仅过终考')+(pupil?'·授图给'+pupil.name:'')
  })
  return ['【机械师·只读】'+subProfMastery(MECH_PROF).tier+'，实作 '+s.exams.length+'/10，首验 '+Object.keys(c?.first??{}).length+'/10'+(s.heart?'，机械之心已研修':'')+'。只承接面板事实，试样无实物。不得代授职、发物、扣料、充电或推断未观测区域。',
    heatReport(s),
    field?'仅当现场已有确证，才可为对应参战者标明机械特性。每项单列，如「机械·外壳」「机械·裂缝」「机械·扫击」「机械·可拖曳」「机械·危险区」「机械·出口」「机械·断路」。普通护盾不算机械外壳，不得凭空添加弱点。':'',
    ...real.map(it=>{
      const m=it.mechanic!,site=s.stationed[m.uid]
      const head=plans.find(p=>p.id===m.effect)
      return clean(it.name)+' · '+(site?'值守于'+site:m.uid===s.deployed?'已整备':'未出勤')+'，余电 '+m.power+'，机况 '+m.condition+
        (head?'。工作头 '+head.name+'，'+head.limit:'')
    }),
    battle?.slice(0,120),
    mentors.length?'馆藏研习（未认定亲传）'+mentors.join('、'):'',
    projects.length?'终考 '+projects.join('、'):'',
    ...match.map(p=>'图《'+clean(p.name)+'》'+(s.learned[p.id]>=40?'已验收':'未验收')),
  ].filter(Boolean).join('\n').slice(0,620)
}
