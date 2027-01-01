import { useItems, type InventoryItem } from '../store/itemStore'
import { mechBase, mechTier } from './mechanic'
import { stockUnlocked } from './materialStock'
import type { MechBranch, MechState } from './mechanicTypes'
import type { MechCareer } from './mechanicCareer'
import { BRANCH } from './mechanicCareerLessons'

export type Phase='现场'|'授权'|'遇险'|'施工'|'验收'|'交班'|'回访'|'复工'|'归档'
export interface Heating {
  phase:Phase
  uid:string
  branch:MechBranch
  hours:number
  parts:number
  spent:number
  evidence?:string
  error?:boolean
  access?:'全街'|'病房'
  shift?:string
  measurement?:string
  result?:'全街'|'病房'|'安全停机'|'超载停机'
  handover?:string
  visit?:string
}
const SITE='北站热房'
const METHODS={
  b:{survey:'稳住吊篮，由检修工找到卡死的门扣',access:'凭检修工签字申请临时承重点',work:'做手动旁路，安排值守',test:'由接班人收放支架，确认末端到热',parts:2},
  s:{survey:'带值班员测末端，记录读数明显偏低',access:'出示始末两份读数申请分段测量权',work:'设回传点，交调度员重新分配',test:'等末端回传，复核最后一户温度',parts:1},
  r:{survey:'定位一台空转的旧泵',access:'提交隔离预案，申请维修许可',work:'换下卡件，保住旧泵',test:'让当地人停机、重启，测末端温度',parts:2},
}
export const SCENES:Record<Phase,string>={
  现场:'北站总表一直正常，最远一户却把门板劈了烧火。还剩六个工时。先查哪一处？',
  授权:'管理员握着总闸钥匙。病房可以独立供暖，申请临时线路却要再跑一趟。',
  遇险:'末班运料车遇险。让机器留守吊篮，还是撤回一起出勤？撤回后请在整备页手动派出。',
  施工:'支管权限已经确定。当地会留下两件旧料，病房只有一件。施工两工时，验收另需一小时。',
  验收:'第一缕热气从旧管里冒出来。次日，谁会知道它已经停了？',
  交班:'夜班工来交班。选择交给他什么，以及是否多留一班。',
  回访:'回到末街，先问问上一个值班的人。',
  复工:'次日复工，补上当夜没有完成的交接。不会重复结算首夜的功劳。',
  归档:'北站维修簿已归档。留守的机械可以单独取回。',
}
export function stationCandidates(s:MechState) {
  return useItems.getState().items.flatMap(it=>{
    const m=it.mechanic,p=m&&mechBase(m.effect)
    if(!m||!m.uid||!p||p.branch!==m.branch||m.tier<p.tier||it.quantity!==1||!stockUnlocked(it)||
      m.mount||m.stationed||s.stationed[m.uid]||!(m.condition>0)||!Number.isSafeInteger(m.power)||m.power<p.cost)return []
    return [{uid:m.uid,name:it.name,m,cost:p.cost}]
  })
}
function changeMachine(uid:string,location:string,action:'借'|'还'|'损',cost=0){
  const inv=useItems.getState(),hits=inv.items.filter(it=>it.mechanic?.uid===uid)
  const it=hits[0],m=it?.mechanic
  if(hits.length!==1||!m||it.quantity!==1||m.mount||it.equipped||
    (action==='借'?!!m.stationed:m.stationed!==location))throw Error('工号、位置或挂载有变，先复核原件')
  const next:InventoryItem={...it,mechanic:structuredClone(m)}
  const machine=next.mechanic!
  const detail={借:'交接值守，耗电 '+cost,还:'交回原件',损:'紧急停机，机况 −1'}[action]
  machine.history=[...(machine.history??[]).slice(-29),location+' · '+detail]
  if(action==='还')delete machine.stationed
  else if(action==='借'){
    machine.stationed=location;machine.power-=cost
    if(machine.parts)machine.parts.cell.power=machine.power
  }
  else machine.condition=Math.max(0,m.condition-1)
  if(machine.power<0||!Number.isSafeInteger(machine.power))throw Error('现有电量无法值守')
  useItems.setState({items:inv.items.map(x=>x===it?next:x)})
  if(!useItems.getState().items.includes(next))throw Error('原件交接未写入')
}
export function lend(s:MechState,uid:string,location:string) {
  const it=stationCandidates(s).find(row=>row.uid===uid)
  if(!it)throw Error('需单件未挂载、未锁定的随身成机，机况正常且电量足够')
  changeMachine(uid,location,'借',it.cost)
  s.stationed[uid]=location
  if(s.deployed===uid)delete s.deployed
  return it
}
export function takeBack(s:MechState,uid:string){
  const location=s.stationed[uid]
  if(!location)throw Error('此机未在值守')
  changeMachine(uid,location,'还')
  delete s.stationed[uid]
  return '从'+location+'收回原机 '+uid+'，需重新安排出勤。'
}
type Choice = {key:string;label:string;run:()=>string}
const done=(h:Heating,phase:Phase,delta:number,msg:string)=>{
  if(h.hours<delta)throw Error('工时不足，改选安全停机')
  h.hours-=delta
  h.phase=phase
  return msg
}
function returnIfHere(s:MechState,h:Heating){
  return s.stationed[h.uid]===SITE?takeBack(s,h.uid):''
}
export function heatingBlock(s:MechState){
  if(mechTier()<3)return '大师起可承接北站实地委托'
  return s.exams.length<7?'请先通过新手、熟练和专家共七项实作':''
}
export function beginHeat(s:MechState,uid:string){
  const c:MechCareer=s.career??={}
  if(c.heat)throw Error('北站委托已在案')
  const block=heatingBlock(s)
  if(block)throw Error(block)
  const {name,m,cost}=lend(s,uid,SITE)
  c.heat={uid,branch:m.branch,phase:'现场',parts:2,hours:6,spent:0}
  return '末班供暖 · '+name+'（'+uid+'）已驻北站，耗 '+cost+' 电，按'+BRANCH[m.branch]+'方案接手。'
}
export function withdrawHeat(s:MechState){
  const h=s.career?.heat
  if(!h||s.stationed[h.uid]!==SITE)throw Error('北站没有这台值守机械')
  if(!h.result){
    h.phase='回访';h.result='安全停机'
    return '中止当夜工程，安全停机。'+takeBack(s,h.uid)
  }
  return takeBack(s,h.uid)
}
function offers(s:MechState,h:Heating){
  const list:Choice[]=[]
  const add=(key:string,label:string,run:()=>string)=>list.push({key,label,run})
  const m=METHODS[h.branch], knows=(name:string)=>!!s.career?.mentors?.[name]
  const here=s.stationed[h.uid]===SITE
  if(h.phase==='现场'){
    add('survey',m.survey+' · 1 时',()=>done(h,'授权',1,h.evidence=m.survey))
    if(!h.error)add('meter','只查看总表'+(knows('机油')?' · 留底复核':' · 1 时'),()=>{
      h.error=true
      return done(h,'现场',knows('机油')?0:1,'总表无法证明末端情况，仍需现场复测。')
    })
  }
  if(h.phase==='授权'){
    add('permit',m.access+' · 1 时',()=>{
      h.access='全街'
      return done(h,'遇险',1,'获全街分段授权。'+m.access)
    })
    const fee=knows('机械妹')?1:2
    add('clinic','绕开总闸，只保病房 · '+fee+' 时'+(fee===1?'（双报价）':''),()=>{
      h.access='病房';h.parts=1
      return done(h,'遇险',fee,'只获病房支线授权，管理员仍握有总闸。')
    })
  }
  if(h.phase==='遇险'){
    add('stay','留机值守，工人继续吊运',()=>done(h,'施工',0,h.shift='留机值守'))
    const fee=knows('巴纳小人族')?0:1
    add('recall','取回机械'+(fee?' · 吊运暂停 1 时':' · 收折支架，不停工'),()=>{
      h.shift=fee?'暂停吊运':'折叠支架'
      return done(h,'施工',fee,h.shift+'。'+returnIfHere(s,h))
    })
  }
  if(h.phase==='施工'){
    const used=Math.max(0,(h.access==='病房'?1:m.parts)-(knows('布布汪')?1:0))
    if(h.hours>=3&&used<=h.parts)add('build',m.work+' · 2 时，旧料 '+used+(knows('布布汪')?'（在地替料）':''),()=>{
      h.spent=used;h.parts-=used
      return done(h,'验收',2,m.work+'，已用北站旧料 '+used+' 件。')
    })
    add('stop','安全停机，次日复工',()=>{
      h.result='安全停机'
      return done(h,'回访',0,'保住机芯和工人。'+returnIfHere(s,h))
    })
    if(h.hours<3&&here){
      const emergency=knows('机械调修师')
      add('overload',emergency?'应急脱挂，留下抢修预案':'确认强撑到末班车离站 · 机况 −1',()=>{
        if(!emergency)changeMachine(h.uid,SITE,'损')
        h.result=emergency?'安全停机':'超载停机'
        h.shift=emergency?'脱挂后病房保温至末班车离开':'强撑到末班车离开，机况 −1'
        return done(h,'回访',h.hours,h.shift+'。'+returnIfHere(s,h))
      })
    }
  }
  if(h.phase==='验收')add('test',m.test+' · 1 时',()=>{
    h.result=h.access
    return done(h,'交班',1,h.measurement=m.test)
  })
  if(h.phase==='交班'){
    if(knows('黑铁城工匠')||h.hours>=1)add('teach',knows('黑铁城工匠')?'凭交接簿让夜班工复装':'培训第二班工人 · 1 时',()=>{
      h.handover=knows('黑铁城工匠')?'夜班工凭交接簿复装':'夜班工学会复装'
      return done(h,'回访',knows('黑铁城工匠')?0:1,h.handover+'。'+returnIfHere(s,h))
    })
    if(here)add('leave','原机继续驻站，回访时可取回',()=>done(h,'回访',0,'原机留在北站，暂不随身。'))
    add('take','结束交班，不留设备',()=>done(h,'回访',0,'没有接手人。'+returnIfHere(s,h)))
  }
  if(h.phase==='回访')add('visit','翻看次日维修簿',()=>{
    let result:string,repair=false
    if(h.result==='安全停机'||h.result==='超载停机'){
      result='街道仍冷，工人已备好次日复工的工具。';repair=true
    }else if(h.result==='病房'){
      result='病房人员愿意作证，末街仍缺供暖。可凭证词申请全街复工。';repair=true
    }else if(h.handover)result='簿上多了一行陌生笔迹，接班工自行换过一次件。'
    else if(here){result='原机仍在值守，夜班员要求一份维护图。';repair=true}
    else{result='维修员寄来停机单，缺少能独立换件的工人。';repair=true}
    const pupil=s.career?.pupils?.[h.branch]
    if(pupil)result+=' 学徒'+pupil.name+'带来了自己复装的维修记录。'
    return done(h,repair?'复工':'归档',0,h.visit=result)
  })
  if(h.phase==='复工')add('rework','补交分段许可与维护图，完成复装',()=>{
    h.visit+=' 次日补签分段许可，维修员已独立复装。'
    h.handover='维修员次日接手'
    h.access='全街'
    return done(h,'归档',0,'复工验收完毕，首夜结果保留。'+returnIfHere(s,h))
  })
  return list
}
export function heatOptions(s:MechState){
  const h=s.career?.heat
  return h?offers(s,h).map(({key,label})=>({key,label})):[]
}
export function heatStep(s:MechState,key:string){
  const h=s.career?.heat,op=h&&offers(s,h).find(a=>a.key===key)
  if(!op)throw Error('委托状态已变化，请核对北站维修簿')
  const note=op.run()
  return '末班供暖 · '+note+' 余 '+h.hours+' 工时。'
}
export function heatReport(s:MechState){
  const h=s.career?.heat
  if(!h)return ''
  return ['北站 · '+h.phase+'，'+h.hours+' 时可用，旧料已用 '+h.spent+'，余 '+h.parts,
    h.uid+(s.stationed[h.uid]===SITE?' 值守中，不可出勤':' 已撤回'),h.evidence,h.access&&h.access+'授权',h.shift,h.measurement,
    h.result&&'首夜结果 '+h.result,h.handover,h.visit].filter(Boolean).join('。')
}
