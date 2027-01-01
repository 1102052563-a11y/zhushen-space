import { usePlayer } from '../store/playerStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { effectiveTierName, tierIdxOf } from './skillTree'
import { sealTier } from './seal'
import { deviceItem, safeToFill, writeDevice } from './sealCustody'
import type { SealState } from './sealTypes'
import type { SealJob } from './sealWork'

export interface NightFile {
  id:string; world:string; source:string; owner:string; receiver:string; location:string; cause:string
  stage:'exhibit'|'sample'|'permit'|'signed'|'inspect'|'surge'|'finish'|'isolation'|'returned'
  uid?:string; device?:string; handler?:string; report?:string; archived?:boolean; outcome?:string
  board?:'review'|'braced'|'sealed'|'handed'; sealCost?:number
}
export const caseStage:Record<NightFile['stage'],string>={
  exhibit:'现场比证',sample:'专案压测',permit:'预审备援',signed:'最终授权',inspect:'一更 · 初验',surge:'二更 · 回潮',finish:'三更 · 换守',
  isolation:'因果回潮 · 应急隔离',returned:'已回执',
}
export const caseOps={
  visit:'申请见证 · 只保管一夜',examine:'比对原件与存根',trial:'提交失援演练',
  authorize:'签署限期保管责任',accept:'确认封入真品',standBy:'第一更 · 查找诱因',divert:'撤走回声源',spend:'支付一份预存料',delay:'放任回声继续',
  giveBack:'交回原持有人',abandon:'撤回申请或应急托管',board:'申请旁证 · 三井案',brace:'先设替代牵制',move:'护送移出',refuse:'拒收第四件',
} as const
export function sealWorldTier(){
  const p=usePlayer.getState().profile
  return tierIdxOf(effectiveTierName(p.tier,p.level))+1
}
export function activeSealWorld(){
  const r=useWorldRecord.getState()
  return r.records.find(w=>w.id===r.activeId&&w.status==='active')
}
// 高阶真品只属于本地固定案卷，不接受背包名称、生成文字或图纸创建。档案中的持有人从不因保管自动改变。
const name='迟钟舌'
function checkPermit(s:SealState) {
  const world=activeSealWorld()
  if(!world||sealWorldTier()<9||tierIdxOf(world.tier)<8)throw Error('须在活动中的九阶以上世界且本人达到九阶')
  if(!s.story?.traced)throw Error('请先查清第七个空位并退回证物')
  if(sealTier()<4||!s.masters.length||!s.career?.mentors?.[3]||s.exams.length<10)
    throw Error('需宗师、十项实作、本脉终考和单封预备课')
  return world
}
export function pressureBook(count:number,cap:number){
  if(!Number.isInteger(count)||count<0||count>20||!Number.isInteger(cap)||cap<0)throw Error('负荷数据异常')
  const used=Math.pow(2,count)-1
  return {used,canReceive:used*2+1<=cap,capacity:cap}
}
const source=(world:string)=>'鸣钟厂隔离站原签 / '+world
export function identity(t:NightFile) {
  if(t.id!=='seal-night:'+t.world||!t.world||t.source!==source(t.world)||t.owner!=='鸣钟厂保管会'||
    t.location!=='四号隔离间'||t.receiver!=='当班站长'||t.cause!=='保管会承担原有因果')
    throw Error('封存来源或接手记录缺失，暂不受理')
}
const continueNight=(t:NightFile)=>['inspect','surge','finish','isolation'].includes(t.stage)
export function custodyCase(j:SealJob):()=>void {
  const {s,w,o,q}=j
  const a=o.action
  const done=()=>undefined
  if(a==='visit'){
    const world=checkPermit(s)
    if(w.night)throw Error('同一专案已入册，不能重复创建')
    if(s.strain>=2)throw Error('请先在安全场景复盘')
    // 该世界此次实例中有唯一一份实体，起始在站内，由原持有人控制。
    w.night={id:'seal-night:'+world.id,world:world.id,source:source(world.id),owner:'鸣钟厂保管会',location:'四号隔离间',
      receiver:'当班站长',cause:'保管会承担原有因果',stage:'exhibit'}
    q.detail='原罪物专案《只保管一夜》· 获准查验隔离间里的「'+name+'」。不取得物品或因果'
    return done
  }
  const t=w.night
  if(!t)throw Error('请从已授权的活动世界取得专案')
  identity(t)
  if(a==='abandon'&&!continueNight(t)){
    if(t.stage==='returned')throw Error('原件已交还')
    delete w.night
    q.detail='未接管，结束旁证。原物留在隔离站'
    return done
  }
  if(a!=='abandon'){
    const world=checkPermit(s)
    if(world.id!==t.world)throw Error('隔离间属于原世界，只可通过授权站长托管')
    if(s.strain>=3&&a!=='giveBack')throw Error('认知负担已满，请先止险或移交')
  }
  if(t.stage==='exhibit'&&a==='examine'){
    if(o.answer!=='内签与原存根双验，保留原持有人')throw Error('外形相似不证明来源，查验内签与保管会存根')
    t.stage='sample'
    q.detail='对象专档已核实 · 三次回声会触发回潮。演练只用镜像，双层内封不离架'
    return done
  }
  if(t.stage==='sample'&&a==='trial'){
    if(o.answer!=='撤去外援后仍留两份独立供给')throw Error('失援演练未过，请保留独立维护储备')
    t.stage='permit'
    t.report='镜像压测通过 · 失援后断开共振源，需满载两份印材'
    q.detail=t.report
    return done
  }
  if(t.stage==='returned'){
    if(t.archived)throw Error('隔离交接不开放后续专案')
    if(a==='board'&&!t.board){
      if(sealWorldTier()<10)throw Error('进入绝强后可协助多件复核')
      t.board='review'
      q.detail='获邀核对站内特殊镇物「三井」。保管会仍为持有人，三件互相牵制，负荷 7/10，空位不可用'
    }else if(t.board==='review'&&a==='brace'){
      j.need(['镇守锚'])
      t.board='braced';q.detail='退出左井前安放替代牵制。外锚只能使用一次'
    }else if(t.board==='braced'&&a==='move'){
      t.board='handed';q.detail='先切断共同侵蚀，再将左井交原持有人另封 · 负荷 7 → 3，临时支持消耗，保管人签收'
    }else if(t.board==='review'&&a==='refuse'){
      t.board='sealed';q.detail='拒收第四件，保留三井牵制与原持有人 · 负荷 7/10，下一件需 15'
    }else throw Error('尚未补齐牵制边，或本案已办结')
    return done
  }
  if(a==='authorize'&&t.stage==='permit'){
    const item=deviceItem(o.device),d=item.seal
    safeToFill(s,d)
    if(!t.report||s.strain>=2||d.box!=='signed'||!d.signed||d.tier!==4||!s.masters.includes(d.branch)||
      d.charges!==2||d.damage||d.medium!=='sand'||d.layers<4)throw Error('需签名宗师专封器、晶砂、四层以上、无损、两份装填及演练记录')
    t.stage='signed';t.device=item.id;t.uid=d.uid;t.handler=j.author
    q.detail='责任预签 · '+item.name+'〔'+d.uid+'〕锁定。保管三更，最多用两份装填，跨界由站长留守'
    q.loss='下一步再确认是否封入。可撤回，原有因果仍由保管会承担'
    return done
  }
  if(!t.device||!t.uid)throw Error('请按专案流程先确认责任')
  const item=deviceItem(t.device),d=item.seal
  const release=()=>{
    t.stage='returned'
    t.outcome=q.detail
    delete t.uid
    delete t.device
    delete d.hold
  }
  if(d.uid!==t.uid||d.box!=='signed'||!d.signed||t.handler!==j.author&&a!=='abandon')throw Error('专属容器或保管人已变化')
  if(a==='accept'&&t.stage==='signed'){
    if(!t.report||d.charges!==2||d.hold||d.damage||s.deployed===d.uid||d.layers<4||d.medium!=='sand')throw Error('授权条件变化')
    t.stage='inspect';d.hold=t.id
    q.detail='已在四号隔离间封入「'+name+'」，期限三更。授权站长已就位'
    q.loss='仅接受临时保管责任，原物与因果不入背包。可交站长应急托管'
  }else{
    if(!continueNight(t)||d.hold!==t.id)throw Error('专案进度已变化')
    if(a==='abandon'){
      t.archived=true
      q.detail='站长出具隔离托管回执。此案未获安全交班评价，原有因果由保管会继续承担'
      release()
    }else if(a==='standBy'&&t.stage==='inspect'){
      t.stage='surge';q.detail='第一更 · 第三声来自墙边试音器。撤走诱因或支付一份预存料'
    }else if(t.stage==='surge'&&['divert','spend','delay'].includes(a)){
      if(a==='delay'){
        t.stage='isolation';s.strain=Math.min(3,s.strain+1)
        q.detail='因果回潮，隔离间落锁 · 认知负担 +1。只可应急交班'
        q.loss='放任回声将失去当次委托信誉和三井旁证资格，不从钱包继续扣款'
      }else{
        if(a==='spend'){
          if(!d.charges)throw Error('预存料不足')
          d.charges--;t.sealCost=1
        }
        t.stage='finish'
        q.detail=a==='spend'?'第二更 · 用一份预存料维持封印':'第二更 · 移走试音器，已切断诱因'
      }
    }else if(a==='giveBack'&&t.stage==='finish'){
      q.detail='第三更 · 当班站长复核签收。保管会接回原件，保管到期，既有因果不转移'
      release()
    }else throw Error('当前时段不允许此操作')
  }
  return ()=>writeDevice(item.id,d,q.detail)
}
