import { useItems } from '../store/itemStore'
import { useNpc, looksDead } from '../store/npcStore'
import { useWorldRecord, type WorldRecord } from '../store/worldRecordStore'
import { availableForCraft } from './craftRecipes'
import { tierIdxOf } from './skillTree'
import { activeNpcs, isActiveIn } from './worldScope'
import { useMisc } from '../store/miscStore'
import { roamHidden, roamTier, roamWorld } from './roamRuntime'
import { roamJourneyBusy } from './roamJourney'
import type { RoamState } from './roam'
import type { LessonEnv } from './roamLessons'

const media=()=>useItems.getState().items.filter(i=>i.name==='灵魂晶魄'&&i.category!=='武器'&&availableForCraft(i))
const stock=()=>media().reduce((total,i)=>total+i.quantity,0)
function pay(count:number){
  const before=stock()
  if(!Number.isSafeInteger(count)||count<=0||count>before)throw Error('灵魂晶魄不足，请核对背包。')
  let rest=count
  for(const item of media()){
    if(!rest)break
    const take=Math.min(item.quantity,rest)
    useItems.getState().consumeItem(item.id,take)
    rest-=take
  }
  if(rest||before-stock()!==count)throw Error('消耗未完成，本次进修已取消。')
}
export function consecutiveWorlds(records:WorldRecord[],tier:number,since:number){
  const list=records.filter(r=>r.status==='left'&&r.departureTimestamp&&r.departureTimestamp>since)
    .sort((a,b)=>(b.departureTimestamp??0)-(a.departureTimestamp??0))
  const passed=new Set<string>()
  for(const r of list){
    if(tierIdxOf(r.tier)+1<tier)break
    if(r.id)passed.add(r.id)
    if(passed.size>=2)break
  }
  return passed.size
}

export function roamLessonEnv(s:RoamState):LessonEnv {
  const records=useWorldRecord.getState(),active=records.getActive()
  const hidden=roamHidden(), tier=roamTier(), world=roamWorld()
  const location=active?.name||useMisc.getState().worldName
  const present=hidden?[]:activeNpcs().filter(n=>n.id&&n.id!=='B1'&&n.onScene&&!n.archived&&!n.frozenAt&&!n.inCombat&&
    isActiveIn(n,location||'')&&
    !n.isDead&&!looksDead(n.status)&&(n.hp??1)>0&&n.favor>=0&&(n.isFriend||n.partyMember||(n.trust??0)>=40))
  const rossId=(name:string)=>/^(漫游猎人[·・ ]?)?罗斯$/.test(name)
  const ross=present.some(n=>rossId(n.name)&&/漫游猎人/.test([n.name,n.title,n.realm,n.profession,n.background].join(' ')))&&
    !Object.values(useNpc.getState().npcs).some(n=>rossId(n.name)&&(n.isDead||looksDead(n.status)))
  const witness=present.find(n=>/^格林[·・ ]?吉莉安$/.test(n.name)||/灭法之影|灭法者|魔镰/.test(n.profession||''))?.name
  const field=!!world&&active?.status==='active'&&tierIdxOf(active.tier)>=6
  return {world,place:active?active.name+' · 第'+active.instanceId+'次':undefined,field,hidden,tier,busy:roamJourneyBusy(s.journey),ross,witness,stock:stock(),pay,now:Date.now(),
    eligibleWorlds:(t,since)=>consecutiveWorlds(records.records,t,since)}
}
