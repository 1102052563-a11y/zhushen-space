import {useItems} from '../store/itemStore'
import {sealPlans,sealMaker,sealBlock} from './seal'
import {deviceItem,safeToFill,writeDevice} from './sealCustody'
import type {SealState,SealDevice} from './sealTypes'

interface Evidence {
 effect:string
 finding:string
 result:string
 uid:string
}
export interface Gallery {
 reports:Evidence[]
}
interface Site {
 task:string
 target:string
 refused:string
 reason:string
 finding:string
 result:string
}
// 每处都有明确的授权和一次性目标，区分工具真正完成的事与玩家对线索的猜测。
const sites:Record<string,Site>={
 a1b:{task:'外签还完好，委托人允许在交货处检查一只旧箱。',target:'验货台的内沿隐签',refused:'途中据外观出具完整证明',reason:'隐签要到验货时查看。',finding:'防拆',result:'验货发现内沿断纹。货物被复开，操作者未明。'},
 b1:{task:'巡夜人带来两副完全相同的门扣，左边那副已有检查授权。',target:'左侧外扣的开合方向',refused:'右侧密闭箱中的物件',reason:'薄镜只检查获准的外扣。',finding:'扣向',result:'左侧门扣的开合方向与原装相反。'},
 b1b:{task:'旧钥匙上有两道磨痕，交班记录里只有一道。',target:'比对原拓片与现有磨痕',refused:'据磨痕认定开锁人的身份',reason:'差异不能指认身份。',finding:'磨损',result:'第二道磨痕晚于上班记录，拓片已交件。'},
 b2:{task:'值班人书面授权试开临时外扣，不准动内锁。',target:'依照门牌次序试开授权外扣',refused:'跳过门牌次序直开内锁',reason:'凭证仅覆盖这枚临时外扣。',finding:'试开',result:'外扣已复位，锁舌仍可使用。'},
 b2b:{task:'一只活动卡舌已经报废，管理人指定它作为一次性开口。',target:'撤去允许牺牲的卡舌',refused:'拆毁邻门仍在使用的锁舌',reason:'只有已指定的锁舌允许报废。',finding:'换锁',result:'牺牲旧锁舌后打开临时窗，无法复位。'},
 b4:{task:'试开的窗即将触发回锁。工会要求保留原锁。',target:'标记可逆窗扣，回锁时按原路复位',refused:'先拆锁，要求失误后退还印材',reason:'返路图不返还已用印材。',finding:'复位',result:'窗扣已复位，原锁保全，材料已用。'},
 b4b:{task:'接手人留下两个不同日期的涂改，墨色完全相同。',target:'对照锁簿两条改笔的叠压',refused:'将任意登记改回前一日',reason:'追笔图只能复核次序。',finding:'笔序',result:'先改交班人，后补钥匙号。登记未被重写。'},
 b5b:{task:'旧钥匙误开了通向冷库的单向支路。栓闩完好，已确认无人滞留。',target:'关回已开启的可逆支路',refused:'用逆门契拆开相邻囚禁扣',reason:'退回现有机关只能关路，不能解困。',finding:'闭路',result:'错误通道已关闭，隔壁的护命和囚禁回路都未改变。'},
 c1b:{task:'铜管里传来敲击，守夜人要辨明它从哪边传来。',target:'等下一声敲击，定位铜管',refused:'同时压住整条巷子的声音',reason:'鸣针只定位，不吸收声响。',finding:'声源',result:'鸣针在东侧管壁显形。回声仍在。'},
 c3b:{task:'两只柜体同时传出嗡鸣，值守区和异地仓库均有副印。',target:'靠近值守区，查本地共振源',refused:'从远处读出异地仓库内容物',reason:'哨线已放弃远报。',finding:'共振',result:'两柜由同一条旧锁链引发共鸣，已圈出现场连接点。'},
 c5b:{task:'引路人要继续走，值夜人自愿留在刻度盘前等待回声结束。',target:'询得同意，在值守点守住值夜人',refused:'让引路人边跑边带走安全区',reason:'仅能保护一位同意且不移动的留守者。',finding:'值守',result:'拦住一次可隔离回声。值夜人坚持到换班才离开。'}
}
function view(d:SealDevice){
 const site=sites[d.effect]
 if(!site)throw Error('此图用于其他工单或战斗')
 let result=site.result
 if(d.kit==='silent')result='只有本人腕扣提示东侧铜管，其他值守者没有收到声讯。'
 if(d.kit==='snap')result='免去拆具准备，授权外扣的锁舌耗尽，须另配新锁。'
 if(d.kit==='trace')result='未即时通知，交验记录显示旧扣正装、新扣反装。'
 return {...site,result}
}
function check(s:SealState,id:string){
 const item=deviceItem(id),d=item.seal
 if(s.strain>=3||s.work?.night?.uid===d.uid||d.box==='cabinet'||d.damage||d.charges<1)
  throw Error('请选择未占用、完好的便携封具，至少装填一份印材，且认知负担不能满')
 safeToFill(s,d)
 const p=sealPlans(s).find(v=>v.id===d.plan)
 const version=s.prints.find(v=>v.id===d.plan)?.version??1
 if(!p||p.effect!==d.effect||p.tier!==d.tier||p.branch!==d.branch||(p.kit??'standard')!==d.kit||
    version!==d.version||sealBlock(s,p)||!(s.learned[p.id]>=40)||!s.known.includes(p.id))
  throw Error('请核实图样与实物的对应关系')
 if(s.flags.includes('实物交验:'+d.uid)||s.career?.gallery?.reports.some(r=>r.uid===d.uid))throw Error('这件封具已经交验')
 const site=view(d)
 return {id,name:item.name,d,site,version:JSON.stringify([id,d.uid,d.plan,d.version,d.charges,d.kit,d.damage,d.medium,d.layers])}
}
export function galleryOptions(s:SealState){
 return useItems.getState().items.flatMap(item=>{
  if(!item.seal||!sites[item.seal.effect])return []
  try{return [check(s,item.id)]}catch{return []}
 })
}
export type GalleryAction={type:'gallery';id:string;version:string;target:string}

export function inspectGallery(s:SealState,order:GalleryAction){
 const {d,site,version}=check(s,order.id)
 if(version!==order.version)throw Error('现场封具已变化，请重查受托范围')
 if(order.target!==site.target)throw Error(site.reason+' 未消耗印材。')
 if(!s.career)throw Error('工会档案尚未建立')
 const gallery:Gallery=s.career.gallery??={reports:[]}
 const note='错钥回廊 · '+site.result
 d.charges--
 if(d.tier===4&&d.maker===sealMaker()&&s.masters.includes(d.branch)&&s.made[d.plan]>0)d.witness='工会观测案 · '+site.finding
 writeDevice(order.id,d,note)
 s.flags.push('实物交验:'+d.uid)
 gallery.reports=[{effect:d.effect,finding:site.finding,result:site.result,uid:d.uid},...gallery.reports].slice(0,30)
 return note+' 预装印材 −1，余 '+d.charges+'。'
}

export function galleryReport(g?:Gallery){
 if(!g?.reports.length)return ''
 const clues=new Set(g.reports.map(r=>r.finding))
 const next=clues.has('闭路')&&clues.has('值守')?'通道已关，守夜人安全交班。':
   clues.has('笔序')&&(clues.has('磨损')||clues.has('防拆'))?'复核日期，转交异常签收案。':
   clues.has('共振')&&clues.has('声源')?'两条现场线索吻合，维修队找到回声来路。':'现有记录尚不足以认定调包者。'
 return '错钥回廊 · '+g.reports[0].result+' '+next
}
