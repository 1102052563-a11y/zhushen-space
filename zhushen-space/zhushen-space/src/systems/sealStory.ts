import {useItems} from '../store/itemStore'
import {useCombat} from '../store/combatStore'
import {useCharacters} from '../store/characterStore'
import {useMp} from '../store/multiplayerStore'
import {sealWorldTier} from './sealCustodyCase'
import {sealActive,sealDraft,sealTransaction} from './seal'
import {deviceItem,writeDevice} from './sealCustody'
import {sealPresent} from './sealCombat'
import type {SealState} from './sealTypes'

type Phase='船舱'|'第三声'|'断讯'|'交接'|'回访'|'归档'
type Route='换胆'|'断扣'|'镇守'|'请人'
type Proof='磨痕'|'同拍'|'停钟'|'拓片'|'口令'|'外签'|'旧记录'|'维生波动'
export interface SealStoryState{
 world:string;phase:Phase;contract:'原样'|'查验'|'代办';proof:Proof[];authorized:boolean;actions:number
 erosion:number;damage:number;leak?:boolean;boat?:boolean;tower?:boolean;heard?:boolean
 route?:Route;tool?:string;saved?:boolean;intact:boolean;evidence?:boolean;handed?:boolean;method?:string
 payout?:number;visit?:string;traced?:boolean;trace?:'核账'|'查柜';notes:string[];replay?:SealStoryState
}
type Story=SealStoryState
type Choice={id:string;name:string;cost?:number;reason?:string;danger?:boolean;run:()=>string}
export const ferryMargin=(j:Story)=>j.damage>=3?-1:6-j.erosion-2*j.damage
export function traceReady(){
 return sealWorldTier()>=6
}
export function storyBlock(s:SealState){
 if(!s.enrolled||!sealActive()||s.pause)return '请先在副职业界面登记并恢复研习'
 if(useCombat.getState().battle.active)return '战斗中请先完成交战'
 if(['connecting','connected'].includes(useMp.getState().status))return '此委托限单人'
 if(!s.exams.includes(0))return '先在工会通过第一项实作，再来码头接单'
 return ''
}
function newFerry(s:SealState,contract:Story['contract']):Story{
 return {phase:'船舱',world:s.clock.world,contract,proof:s.career?.mentors?.[0]?['拓片']:[],notes:[],
   authorized:contract==='查验',actions:2,damage:0,erosion:2,intact:true}
}
function identity(j:Story){return j.proof.includes('口令')||j.heard}
function count(j:Story){return j.proof.filter(k=>k==='磨痕'||k==='同拍'||k==='停钟').length}
function clue(j:Story,k:Proof){if(!j.proof.includes(k))j.proof.push(k)}
function note(j:Story,msg:string){j.notes=[msg,...j.notes].slice(0,16);return msg}
const wage={原样:500,查验:400,代办:300}
export function ferryPay(j:Story){
 const rate=j.method==='原钥匙'?300:wage[j.contract]
 if(!j.saved)return j.handed&&j.intact?Math.round(rate*.4):0
 if(!j.handed)return Math.round(rate*.4)
 return Math.round(rate*(j.contract==='原样'&&!j.intact ? .6 : 1))
}
function result(j:Story,method:string,saved:boolean,handed:boolean){
 j.phase='交接';j.saved=saved;j.handed=handed;j.method=method
 j.evidence=!j.leak&&!!(j.proof.includes('旧记录')||j.route!=='断扣'&&j.proof.includes('拓片')&&identity(j))
 return method+' · '+(saved?'生命信号恢复':'未能确认获救')+'，'+(handed?'有接班回执':'尚缺值守')+'。'+(j.evidence?'记录可查，尚不能指认责任人。':'证据不足。')
}
function cut(j:Story,why:string){
 j.phase='断讯';j.actions=0
 return why+'。第四声后通讯沉寂，塔下还有一条救援路。'
}
function proofFromSkill(prof:string,name:string){
 return useCharacters.getState().characters.B1?.subProfessions?.some(p=>p.name===prof&&p.recipes?.some(r=>r.name===name))
}

// 只认已验图的出勤实物。复盘用教学件，不消耗工坊库存，不留见证。
function carried(){
 const item=sealPresent()
 if(item?.seal)return {id:item.id,stamp:JSON.stringify(item.seal),...item.seal}
}
function burn(id:string,why:string){
 const item=deviceItem(id)
 if(!item.seal.charges||item.seal.hold||item.seal.damage>=3)throw Error('封具缺料或正在保管')
 item.seal.charges--
 item.seal.witness='第四声 · '+why
 writeDevice(item.id,item.seal,'第四声 · '+why+'，印材 −1')
}
export function sealStoryQuote(){
 const d=carried()
 return JSON.stringify([sealDraft().clock.world,d?.id,d?.stamp,traceReady()])
}
function evidenceOptions(j:Story,s:SealState,add:(v:Choice)=>void){
 const observe=(k:Proof,name:string,what:string)=>{
   if(!j.proof.includes(k))add({id:k,name,run:()=>{clue(j,k);return what}})
 }
 observe('磨痕','摸查铜扣','铜扣只有内侧发亮，不能凭磨损推断动手的人。')
 observe('同拍','对照受托副印与钟摆','两次敲击都踩在岸塔钟摆的同一拍上。副印只回报状态。')
 observe('停钟','问船工借停钟记录','停钟后一段时间，敲击也停了。')
 if(s.learned.a1>=40||proofFromSkill('鉴定','封印研判'))observe('拓片','留下原签比对记录','留下外签拓片，只判断风险，不等于获准开窗。')
 if(proofFromSkill('侦查','静默观察')&&!j.proof.includes('同拍'))add({id:'scout',name:'侦查 · 复核声源',run:()=>{
   clue(j,'同拍');clue(j,'停钟');return '对表复核停钟时刻，确认两项记录；尚不知呼救者是谁。'
 }})
 if(count(j)>=2&&!j.authorized)add({id:'authorize',name:'出示两项证据，申请救援条款',run:()=>{
   j.authorized=true;return '站长通过船台签认救援条款，只准处理外扣和取证窗。'
 }})
 if(count(j)>=2&&j.authorized&&!identity(j))add({id:'hear',name:'通过船台请塔员当场复核',run:()=>{
   j.heard=true;return '塔员核对当日口令，确认守夜人被困。外扣控制讯息，内层维持呼吸。'
 }})
 if(j.authorized&&identity(j)&&proofFromSkill('医术','能量探诊'))observe('维生波动','医术 · 经守夜人同意检查外泄波动',
   '内层波动与塔员报告的呼吸节律同步。不能关闭内层。这份观测可供钟塔救援队定位。')
 if(s.career?.mentors?.[2])observe('外签','按样本课复查失效诱因','外窗已适应音频；再次加封会触发旧回锁。')
 add({id:'go',name:'起航，进入第三声',run:()=>{
   if(count(j)<2)throw Error('先取得两项独立线索')
   j.phase='第三声';return '船进浓雾。第三声响起，船工举起了灯。还可以操作两次。'
 },reason:count(j)<2?'至少找出磨痕、同拍、停钟中的两项':''})
}

function incident(s:SealState,j:Story,demo:boolean,add:(v:Choice)=>void){
 const d=carried()
 const can=(ids:string[])=>demo||!!(d&&ids.includes(d.effect)&&(s.learned[d.plan]>=40||s.learned[d.effect]>=40))
 const job=(id:string,name:string,allowed:string[],required:string,run:()=>string,danger=false)=>{
   const reason=required||(!can(allowed)?'请在工坊部署已验封具并装料':'')
   add({id,name,cost:1,reason,danger,run:()=>{
     if(!demo){burn(d!.id,name);j.tool=d!.effect}
     return run()
   }})
 }
 const choose=(id:string,name:string,run:()=>string,danger=false)=>add({id,name,cost:1,run,danger})
 const finish=(route:Route)=>{
   j.route=route
   if(route==='换胆')return result(j,'换胆接塔',true,true)
   if(route==='断扣'){
     if(j.leak||!j.proof.includes('旧记录'))return result(j,'请值班员协助验扣',true,true)
     return result(j,'只断外扣',true,true)
   }
   if(route==='镇守')return result(j,'临时隔离后交班',true,true)
   j.heard=true
   return result(j,'原钥匙',true,true)
 }
 if(j.route){
   const names:Record<Route,string>={换胆:'把原接口交给塔员',断扣:'断开已复核的外层囚禁扣',镇守:'请隔离站接锚交班',请人:'交出原钥匙，由值班员开启'}
   if(j.route==='断扣'&&(j.leak||!j.proof.includes('旧记录')))names.断扣='双层记录不全，请值班员协助验扣'
   choose('finish',names[j.route],()=>finish(j.route!))
   if(j.route==='镇守')choose('leave','只守本班，放弃交接',()=>result(j,'只保住这一班',true,false),true)
 }else{
   const consent=!j.authorized?'需站长授权或合同救援条款':''
   const known=!identity(j)?'需先由塔员确认身份':''
   const start=(route:Route,msg:string)=>{
     j.route=route
     // 获救的值班员已在船上，可以完成第二步。不会因此给玩家追加行动。
     if(j.boat&&j.actions===0)return msg+' 值班员接手。'+finish(route)
     return msg
   }
   job('a','封缄 · 蝉蜕双匣移内胆',['a3','a5'],consent||known,()=>{
     j.intact=false;return start('换胆','原签已断，内胆仍有呼吸起伏。交班前保留旧拓片。')
   })
   job('b','解封 · 验窗听口令',['b3','b5'],consent,()=>{
     clue(j,'口令')
     if(demo||d?.effect==='b5'||d?.kit==='trace')clue(j,'旧记录')
     return start('断扣','复述口令正确，确认被困者与两道独立扣位。'+
       (j.leak||!j.proof.includes('旧记录')?'缺少完整对照，需请值班员协助。':'已取得双层记录，可单独断开外扣。'))
   })
   job('c','禁忌 · 截住第四声',['c1','c2','c4','c5'],known,()=>start('镇守','已拦截本次回锁，还要把这处值守交给隔离站。'))
   if(j.actions>1)choose('call','通知站长带原钥匙来 · 按代办计费',()=>start('请人','值班员登船，带来能打开原锁的钥匙。'))
 }
 if(j.actions===1&&!j.route)choose('rescue','请赶来的值班员直接开锁 · 按代办计费',()=>finish('请人'))
 choose('wrong','依委托人要求继续加封 · 守夜人将失去呼吸通路',()=>cut(j,'第四声响在耳边，呼吸音却突然消失'),true)
}


function choices(s:SealState,j:Story,demo:boolean){
 const rows:Choice[]=[]
 const add=(v:Choice)=>rows.push(v)
 switch(j.phase){
 case '船舱':evidenceOptions(j,s,add);break
 case '第三声':incident(s,j,demo,add);break
 case '断讯':
   if(j.tower&&j.proof.includes('维生波动'))add({id:'triage',name:'转交呼吸定位记录，请塔员优先接通维生线路',run:()=>result(j,'按维生波动接应',true,true)})
   if(j.tower) add({id:'aid',name:'留在隔离站协助寻找接班人',run:()=>result(j,'塔下失联',false,true)})
   else add({id:'aid',name:'赶到塔下，交出原钥匙请求代救',run:()=>{
     j.heard=true;return result(j,'原钥匙',true,true)
   }})
   add({id:'abandon',name:'放弃最后救援时机',danger:true,run:()=>result(j,'未能接应',false,false)})
   break
 case '交接':{
   const gain=demo?0:ferryPay(j)
   add({id:'pay',name:demo?'复核本次结果':'签收结算 · '+gain+' 乐园币',run:()=>{
     if(j.payout!==undefined)throw Error('已结算')
     if(gain){
       const old=useItems.getState().currency.乐园币
       if(!Number.isSafeInteger(old+gain))throw Error('余额异常')
       useItems.getState().adjustCurrency('乐园币',gain,'雾渡 · 第四声',true)
       if(useItems.getState().currency.乐园币!==old+gain)throw Error('委托工费未能入账')
     }
     j.payout=gain;j.phase='回访'
     return '17 号匣交割 · '+j.method+'，'+(demo?'教学不发报酬':'已入账 '+gain+' 乐园币')+'。'+
       (j.saved&&j.handed?'隔离站愿意再次合作。':j.saved?'塔员只认可这一次临时救援。':'留下追责记录。')
   }})
   break
 }
 case '回访':
   add({id:'visit',name:'回到雾渡，听下一班的消息',run:()=>{
     j.visit=!j.saved?'塔里没有传来回应，船工正在逐户核对失联名单。':!j.handed?'无人接班，下一次鸣响仍会危及守夜人。':
       j.route==='换胆'?'接班人寄来一份新胆边缘的磨损拓片。':j.method==='请值班员协助验扣'?'值班员送来交接回执。证据不足，仍要补查旧记录。':j.route==='断扣'?'站长带你核对改写回锁的笔迹，尚未查明谁下令。':
       j.route==='镇守'?'隔离站有人接锚，守夜人已经康复。':'站长交还原钥匙，约定下次列明救援条款。'
     j.phase='归档'
     return j.visit
   }})
   break
 case '归档':
   if(demo)break
   if(j.saved&&!j.handed)add({id:'relief',name:'补派值夜人 · 不重结工费',run:()=>{
     j.handed=true;j.visit='补交值守记录，守夜人已获照料。';return j.visit
   }})
   if(traceReady()&&!j.traced){
     if(!j.trace)add({id:'trace',name:'第七个空位 · 核对转运账',run:()=>{
       j.trace='核账';return '隔离站寄来一张空白页。出站单写七件，签收只有六件，先核实编号。'
     }})
     if(j.trace==='核账'){
       add({id:'ledger',name:'比对两次过闸的拓片',run:()=>{
         j.trace='查柜';return '同一枚签被拓写两次，缺失的柜号并无实物入场记录。'
       }})
       add({id:'rush',name:'把空白页当作失窃真品的证明',run:()=> '凭空页无法确认真伪，驳回。请比对两次过闸的拓片。'})
     }
     if(j.trace==='查柜')add({id:'complete',name:'隔离仿品并提交拒收报告',run:()=>{
       j.traced=true;return '第七个空位 · 确认交易中混入仿品，已由隔离站截流。留空一页，只获溯源记录，未取得任何真品或持有权。'
     }})
   }
   add({id:'replay',name:'另试一条路线 · 教学沙盘',run:()=>{
     j.replay=newFerry(s,'查验');return '沙盘开启。课堂提供三脉演示件，只作推演，不改变报酬和原结局。'
   }})
   break
 }
 return rows
}

function availableStoryActions(s:SealState){
 const root=s.story,demo=!!root?.replay,j=root?.replay??root
 const rows:Choice[]=[]
 if(storyBlock(s))return rows
 if(!root||!j){
   for(const k of ['原样','查验','代办'] as const)rows.push({id:k,name:'承接'+k+' · '+wage[k]+' 乐园币',run:()=>{
     s.story=newFerry(s,k)
     return '第四声 · 已签'+k+'短约。受托检查 17 号匣，外窗'+(s.story.authorized?'可查验':'待授权')+'。'
   }})
   return rows
 }
 if(demo)rows.push({id:'stop',name:'结束推演，回到原结局',run:()=>{delete root.replay;return '本次推演已关闭。'}})
 const here=sealDraft().clock.world
 if(!demo&&here!==root.world&&root.phase!=='归档'){
   rows.push({id:'transfer',name:'已离开原世界 · 联系工会代管',danger:true,run:()=>{
     if(root.payout!==undefined){root.phase='归档';root.visit='委托已结，未能亲自回访。';return root.visit}
     result(root,'异地代管',false,true);root.payout=0;root.phase='归档';return '已回收委托物，未见证现场，未计工费。'
   }})
   return rows
 }
 return rows.concat(choices(s,j,demo))
}
export function storyOptions(s:SealState){
 return availableStoryActions(s).map(({id,name,cost,reason,danger})=>({id,name,cost,reason,danger}))
}
export function sealStoryAction(rev:number,choice:string,quote:string){
 const before=sealDraft(),demo=!!before.story?.replay||choice==='replay'
 return sealTransaction('雾渡 · 第四声',s=>{
   const block=storyBlock(s)
   if(block)throw Error(block)
   if(quote!==sealStoryQuote())throw Error('地点或封具已变化，请重新选择')
   const j=s.story?.replay??s.story
   const option=availableStoryActions(s).find(o=>o.id===choice)
   if(!option||option.reason)throw Error(option?.reason||'现场已经变化')
   if(option.cost&&j){if(j.actions<option.cost)throw Error('第四声已至');j.actions-=option.cost}
   let resultText=option.run()
   if(option.cost&&j&&j.phase==='第三声'&&j.actions<=0)resultText=cut(j,resultText)
   const active=s.story?.replay??s.story
   if(active&&choice!=='stop')note(active,resultText)
   return (demo?'课堂推演 · ':'第四声 · ')+resultText
 },rev,!demo)
}
export function ferryBattleSite(s:SealState){
 const j=s.story
 if(!j||j.replay||storyBlock(s)||j.world!==sealDraft().clock.world)return
 if(j.phase==='第三声'&&!j.boat&&!j.route&&j.actions===2)return '船'
 if(j.phase==='断讯'&&!j.tower)return '塔'
}
export function settleFerry(s:SealState,site:'船'|'塔',margin:number,erosion:number,damage:number,tick:boolean,won:boolean,leak:boolean){
 const j=s.story
 if(!j||j.replay||(site==='船'?j.phase!=='第三声'||j.boat||j.actions!==2:j.phase!=='断讯'||j.tower))
   throw Error('渡船委托已变化，请核实现场')
 j.damage=damage;j.erosion=erosion;j.leak=!!(j.leak||leak||margin<=0)
 if(site==='塔'){
   j.tower=true
   if(won){j.heard=true;return note(j,result(j,'钟塔救援',true,true))}
   return note(j,'塔楼保卫失利，船工正设法接应。')
 }
 j.boat=true
 if(tick)j.actions--
 if(!won||margin<=0)return note(j,cut(j,won?'封件已渗漏':'船头阵线失守'))
 j.heard=true;j.authorized=true
 return note(j,'守住渡船，值班员到场确认守夜人被困并签署救援条款。余 '+j.actions+' 次行动。')
}
export function sealStoryContext(s:SealState){
 const j=s.story
 if(!s.enrolled||s.pause||!j)return ''
 const evidence=j.proof.join('、')||'无'
 const who=identity(j)?'守夜人身份已核实':'尚未核实呼救者'
 return ['雾渡《第四声》 · 17 号匣',j.phase,j.contract+'合同',j.authorized?'已准外窗查验':'仅外观检查','证据 '+evidence,who,
   j.phase==='第三声'?'余量 '+ferryMargin(j)+'，余 '+j.actions+' 次动作':'',
   j.method&&[j.method,j.saved?'已救人':'未确认救下',j.intact?'原匣完好':'原签已破',j.evidence?'证据齐':'证据不足',j.handed?'已交班':'未交班'].join('，'),
   j.payout!==undefined?'已结 '+j.payout+' 乐园币，勿再发放':'',j.visit,traceReady()&&j.traced?'溯源已结，仅确认仿品':''
 ].filter(Boolean).join(' · ')
}
