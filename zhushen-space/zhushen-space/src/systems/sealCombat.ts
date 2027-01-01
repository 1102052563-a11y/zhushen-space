import { useCharacters } from '../store/characterStore'
import { useItems } from '../store/itemStore'
import { useMp } from '../store/multiplayerStore'
import { newLogId, type BattleState, type CombatActionKind, type CombatStatBlock } from '../store/combatStore'
import { sealActive, sealBase, sealPlans, sealState } from './seal'
import type { SealDevice } from './sealTypes'
import { sealEscort, deviceItem } from './sealCustody'
import { miefaMoves } from './miefaCombatActions'

// 每个标记对应一个确实会在轮末结算的外部节点。封具名称、词条和 AI 描述均不参与判定。
const TAGS=['泄口','撞匣','共振','脉冲','外纹','回声','双锚位','可落锚','断锚'] as const
type Tag=typeof TAGS[number]
export const SEAL_ORDER='@seal/'
export const isSealOrder=(id?:string)=>!!id?.startsWith(SEAL_ORDER)
export type Escort={id:string;uid:string;name:string;margin:number;erosion:number;damage:number;fit?:number}
export type SealFight={
 uid:string;item:string;name:string;stamp:string;effect:string;charges:number;start:number
 revision:number;escort?:Escort;initial?:Escort;story?:'船'|'塔'
 marks:Record<string,Tag[]>;actions:string[];facts:string[];applied:boolean
 usedAt?:number;lastRound?:number;lastCut?:Record<string,number>;needle?:string[]
 patch?:boolean;personal?:boolean;thread?:boolean;joined?:boolean;residue?:string;shade?:boolean
 stop?:{id:string;tag:Tag;last:number};shelter?:{last:number;left:number}
 brace?:{last:number;amount:number};leak?:boolean
}

function stamp(d:SealDevice){
 return JSON.stringify([d.uid,d.plan,d.version,d.effect,d.branch,d.tier,d.kit,d.box,d.medium,d.layers,d.damage,d.charges])
}
function solo(){return !['connecting','connected'].includes(useMp.getState().status)}
export function sealPresent(f?:SealFight){
 const s=sealState()
 if(!s?.deployed||!sealActive()||s.pause||s.strain>=3||(f&&f.revision!==s.revision))return
 const items=useItems.getState().items,rows=items.filter(it=>it.seal?.uid===s.deployed)
 const it=rows[0],d=it?.seal
 if(!d||rows.length!==1||it.equipped||it.sealHold||d.hold||
    d.box==='cabinet'||!Number.isInteger(d.charges)||d.charges<1||d.charges>2||!Number.isInteger(d.damage)||d.damage<0||d.damage>=3)return
 if(s.work?.night?.uid===d.uid||Object.values(s.work?.holds??{}).some(h=>h.uid===d.uid))return
 try{deviceItem(it.id)}catch{return}
 const p=sealBase(d.effect),plan=sealPlans(s).find(x=>x.id===d.plan)
 if(!p||plan?.effect!==d.effect||p.branch!==d.branch||p.tier>d.tier||plan.tier!==d.tier||(plan.kit??'standard')!==d.kit)return
 if(f&&(f.item!==it.id||f.uid!==d.uid||f.stamp!==stamp(d)||f.effect!==d.effect||d.charges!==f.start))return
 return it
}
export function prepareSeal(blocks:Record<string,CombatStatBlock>,story?:{site:'船'|'塔';target:Escort}):SealFight|undefined{
 const s=sealState()
 if(!s?.enrolled||s.pause||!sealActive()||!solo()||!blocks.B1||blocks.B1.side!=='player'||blocks.B1.isTransient||
    Object.keys(blocks).some(k=>k.startsWith('MP_')))return
 const it=sealPresent(),d=it?.seal
 const escort=story?.target??sealEscort(s)
 if(!d&&!escort)return
 const marks:SealFight['marks']={}
 for(const id of Object.keys(blocks)){
   const traits=blocks[id].isTransient?undefined:useCharacters.getState().characters[id]?.traits
   marks[id]=TAGS.filter(t=>traits?.some(v=>v.name==='封印·'+t))
 }
 return {uid:d?.uid??'',item:it?.id??'',name:it?.name??'未部署战术封具',stamp:d?stamp(d):'',effect:d?.effect??'',
   revision:s.revision,charges:d?.charges??0,start:d?.charges??0,marks,facts:[],actions:[],applied:false,
   ...(escort?{escort:{...escort},initial:{...escort}}:{}),...(story?{story:story.site}:{})}
}
export function localSeal(b:BattleState){
 if(!b.seal||b.raid||b.context.arena||b.participants.B1?.side!=='player'||Object.keys(b.participants).some(k=>k.startsWith('MP_')))return
 return b.seal
}
function live(b:BattleState,id:string){const a=b.participants[id];return a&&!a.left&&a.curHp>0&&!!b.initialState[id]}
function has(f:SealFight,id:string,t:Tag){return !!f.marks[id]?.includes(t)}
function activeNode(b:BattleState,f:SealFight,t:Tag){
 return Object.keys(f.marks).some(k=>live(b,k)&&has(f,k,t))
}
export function sealMargin(e:Escort){return e.damage>=3?Math.min(-1,e.margin):e.margin}
function logSeal(f:SealFight,msg:string,lines:string[]){
 lines.push('【封印】'+msg);f.facts=[...f.facts,msg].slice(-16)
}
type Move={key:string;label:string;detail:string;cost:number;tag?:Tag;enemy?:boolean}
const tactical:Record<string,Move>={
 c5b:{key:'c5b',label:'一人庭',detail:'本人原地守到下次行动，挡一次敌方可清除的中毒或灼烧，不拦直接伤害',cost:1},
 c1:{key:'c1',label:'收声钉',detail:'吸收一次普通回声',cost:1,tag:'回声'},
 a3b:{key:'a3b',label:'护胆裙',detail:'到下次本人行动前，替封件挡一次裂损，护裙随即报废',cost:1},
 a4:{key:'a4',label:'双闩轮替',detail:'一轮内替封件抵消一次外冲，最多 2 点',cost:1},
 b3b:{key:'b3b',label:'隔纹针',detail:'抑制一个已暴露外纹到轮末。每处限一次，不影响本体',cost:1,tag:'外纹'},
 c2:{key:'c2',label:'截流环',detail:'本轮跳过一次泄口喷发，下一轮同处免疫',cost:1,tag:'泄口'},
 c2b:{key:'c2b',label:'导流槽',detail:'以一只空槽接住喷发，保留痕迹，本战一次',cost:1,tag:'泄口'},
 c4:{key:'c4',label:'分潮阵',detail:'隔开一次指定共振，需双锚位，断锚即止，最长两轮',cost:2,tag:'共振'},
 c4b:{key:'c4b',label:'载厄锚',detail:'代受下一次外冲至多 2 点，锚碎即止',cost:1},
 c5:{key:'c5',label:'守夜庭',detail:'最多两轮，每轮拦第一次普通环境脉冲，不挡攻击',cost:2}
}
export function sealMoves(b:BattleState){
 const f=localSeal(b),list:Move[]=[]
 if(!f||!f.uid)return list
 if(tactical[f.effect])list.push(tactical[f.effect])
 list.push({key:'patch',label:'补缝',detail:'在押普通封件累计侵蚀 −2，不能修壳',cost:1})
 const me=b.participants.B1
 if(me.miefa?.nodes.includes('C2'))list.push({key:'thread',label:'灵影线合媒',detail:'占一手，勉强适配临时 +1 至下次行动。额外付最大法力 3%',cost:1})
 if(me.miefa?.daomo)list.push({key:'shade',label:'封存外泄残迹',detail:'隔离已出现的魔灵泄漏痕迹，不能重封魔灵或改变刀魔化',cost:1})
 if(me.molian)list.push({key:'residue',label:'封源留证',detail:'给已封源的残留加运输壳，只保留交接证据',cost:1,enemy:true})
 return list
}
export function sealOrderIssue(b:BattleState,actor:string,kind:CombatActionKind,ids:string[],cmd:string,auto=false){
 const f=localSeal(b),s=sealState()
 if(!f||actor!=='B1'||kind!=='item'||auto||!b.active||b.stage==='ended'||b.retreat||!solo()||!sealActive()||s?.pause)return '当前不能使用封具'
 const owner=b.participants.B1
 if(!live(b,actor)||owner.charging||owner.smith?.yieldAttack||owner.status.some(v=>v.combat?.cannotAct)||owner.miefa?.reseal)return '当前无法施印'
 const opt=sealMoves(b).find(o=>SEAL_ORDER+o.key===cmd)
 if(!opt||!sealPresent(f))return '封具、库存或在押记录已变动'
 const id=ids[0],t=b.participants[id]
 if(ids.length!==1||!live(b,id)||(opt.tag||opt.enemy?t.side!=='enemy':id!=='B1'))return '请选择合法目标'
 if(f.charges<opt.cost)return '印材不足，回工坊装填'
 if(f.usedAt===b.round)return '本轮已施印'
 if(opt.key==='residue')return !t.molianSealed||!owner.molian?.report.sealed?'须先亲自实际封源':f.residue?'本场已留证':''
 if(opt.key==='shade')return f.shade?'已隔离本次残迹':!owner.miefa?.daomo?.residual?'尚无已分离的外泄残迹':''
 if(opt.key==='c5b')return ''
 if(opt.tag&&!has(f,id,opt.tag))return '未发现可处理的'+opt.tag
 if(!f.escort)return '未携带普通护送封件'
 if(sealMargin(f.escort)<0)return '封件已破，战后须隔离处置'
 if(opt.key==='patch'&&f.escort.erosion<=0)return '没有可补的侵蚀'
 if(opt.key==='a3b'&&f.patch!==undefined)return '护裙已拆用'
 if(opt.key==='b3b'&&f.needle?.includes(id))return '该处外纹本战已处理'
 if(opt.tag==='泄口'&&b.round<=(f.lastCut?.[id]??-3)+1)return '同处下一轮免疫'
 if(opt.key==='c2b'&&f.joined)return '导流槽已装物'
 if(opt.key==='c4'&&!activeNode(b,f,'双锚位'))return '此处无法布双锚'
 if(opt.key==='c5'&&!activeNode(b,f,'可落锚'))return '没有可落锚的安全区'
 if(opt.key==='thread'){
  if(f.escort.fit!==0)return '只能临时提升勉强适配的媒介'
  const act=miefaMoves(b,owner,owner).find(o=>o.name==='灵影线·缝合')
  if(!act||!owner.miefa?.nodes.includes('B3'))return '需要傲歌与灵影线'
  if(act.locked)return act.locked
 }
 return ''
}

// 只变更战斗克隆。事务确认并结束整场战斗后才改变实物。
export function applySealOrder(b:BattleState,cmd:string,id:string,lines:string[]){
 const f=b.seal!,opt=sealMoves(b).find(v=>SEAL_ORDER+v.key===cmd)!,e=f.escort
 const owner=b.participants.B1
 let result=''
 switch(opt.key){
 case 'thread':{
   const move=miefaMoves(b,owner,owner,true).find(v=>v.name==='灵影线·缝合')
   if(!move||move.locked||!e||e.fit!==0){logSeal(f,'灵影线当前不可维持，未扣印材。',lines);return}
   owner.curEp-=move.cost;f.thread=true
   result='耗法力 '+move.cost+'，暂时承托 1 点余量至本人下次行动；不解除禁忌'
   break
 }
 case 'residue': f.residue=id;result='已封源残迹装入运输外壳，仅留交接证据，封源仍在本战结束时失效';break
 case 'shade': f.shade=true;result='只隔离已外泄的余势痕迹，本体、刀魔化与试炼不变';break
 case 'patch':{
   const n=Math.min(2,e!.erosion)
   e!.erosion-=n;e!.margin+=n;result='侵蚀 −'+n+'，余量 '+e!.margin;break
 }
 case 'a3b': f.patch=true;result='预付一次护胆，至下次本人行动';break
 case 'c5b': f.personal=true;delete owner.stance;result='本人原地留守至下次行动，可拦一次可清除的中毒或灼烧';break
 case 'a4':
 case 'c4b':f.brace={last:b.round,amount:2};result='一轮内抵一次外冲，最多 2 点';break
 case 'c5': f.shelter={last:b.round+1,left:2};result='预置两锚，仅隔绝每轮第一次普通环境脉冲，至第 '+(b.round+1)+' 轮末';break
 default:
   f.stop={id,tag:opt.tag!,last:b.round+(opt.key==='c4'?1:0)}
   if(opt.tag==='泄口')(f.lastCut??={})[id]=b.round
   if(opt.key==='b3b')(f.needle??=[]).push(id)
   result='针对'+b.initialState[id].name+'的'+opt.tag+'预付一次，不影响本体'
 }
 f.charges-=opt.cost;f.usedAt=b.round
 f.actions.push([b.round,b.turn,opt.key,opt.cost].join('/'))
 if(opt.key!=='patch'&&!opt.tag&&!['a3b','a4','c4b','c5','c5b'].includes(opt.key))f.applied=true
 if(opt.key===f.effect&&opt.tag==='泄口'&&opt.key==='c2b')f.joined=true
 logSeal(f,opt.label+' · 印材 −'+opt.cost+'，余 '+f.charges+'。'+result,lines)
}
export function beforeSealHand(b:BattleState,lines:string[]){
 const f=localSeal(b)
 if(!f)return
 if(f.patch){f.patch=false;logSeal(f,'护裙到期，本次未遇裂损，预付不返。',lines)}
 if(f.personal){delete f.personal;logSeal(f,'一人庭到期，本班无异常，印材不返。',lines)}
 if(f.thread){
   f.thread=false
   logSeal(f,'灵影线已收回，封件余量 '+(f.escort?.margin??0),lines)
 }
}

const losses:Partial<Record<Tag,number>>={'泄口':2,'撞匣':2,'回声':1,'共振':2,'脉冲':1,'外纹':1}
export function sealHazards(b:BattleState){
 const f=localSeal(b)
 if(!f?.escort||sealMargin(f.escort)<0)return []
 return Object.entries(f.marks).flatMap(([id,marks])=>live(b,id)&&b.participants[id].side==='enemy'
   ?marks.filter(t=>losses[t]||t==='断锚').map(tag=>({id,tag,amount:losses[tag]??0})):[])
}
export function sealRound(b:BattleState){
 const f=localSeal(b),e=f?.escort
 if(!f||!e||f.lastRound===b.round)return
 if(f.story&&f.lastRound===undefined){
   f.facts.push(f.story==='船'?'渡船遇袭 · 第三声仅推进一次':'钟塔救援 · 退路尚在')
 }
 f.lastRound=b.round
 const log=(msg:string)=>{
   const lines:string[]=[];logSeal(f,msg,lines)
   b.log.push({id:newLogId(),round:b.round,type:'system',actorId:'B1',text:lines[0],timestamp:Date.now()})
 }
 let wave=false
 for(const {id,tag,amount} of sealHazards(b)){
   if(sealMargin(e)+(f.thread?1:0)<0||e.damage>=3)break
   const source=b.initialState[id].name+' · '+tag
   if(tag==='断锚'){
     if(f.stop?.tag==='共振'){delete f.stop;log('分潮阵断锚，隔离终止')}
     if(f.shelter){delete f.shelter;log('守夜庭断锚，区域不再受保护')}
     continue
   }
   if(f.stop?.tag===tag&&f.stop.id===id&&f.stop.last>=b.round){
     delete f.stop;f.applied=true
     log(source+'已被拦截一次'+(f.effect==='c2b'?'，空槽留有痕迹':''));continue
   }
   if(tag==='脉冲'&&!wave&&f.shelter?.left&&f.shelter.last>=b.round){
     wave=true;f.shelter.left--;f.applied=true
     log('守夜庭抵消'+source+'，余锚 '+f.shelter.left);continue
   }
   if(tag==='撞匣'&&f.patch){f.patch=false;f.applied=true;log('护胆裙为封件承受一次裂损，护裙报废');continue}
   let n=amount
   if(f.brace&&f.brace.last>=b.round){
     n=Math.max(0,n-f.brace.amount);delete f.brace;f.applied=true
     log('替封件抵御'+source+' '+(amount-n)+' 点。')
     if(!n)continue
   }
   if(tag==='撞匣')e.damage++
   else e.erosion+=n
   e.margin-=n
   if(f.thread&&n>1){f.thread=false;log('锚点过载，灵影线断开')}
   const rest=sealMargin(e)+(f.thread?1:0)
   if(rest<=0)f.leak=true
   log(source+(tag==='撞匣'?'导致裂损 +1':'，侵蚀 +'+n)+'，余量 '+rest+(rest<0?'，封件破损，转入应急隔离':rest===0?'，已渗漏，下一次冲击前请应急处理':''))
 }
 if(f.stop&&f.stop.last<=b.round)delete f.stop
 if(f.brace&&f.brace.last<=b.round)delete f.brace
 if(f.shelter&&f.shelter.last<=b.round)delete f.shelter
}
