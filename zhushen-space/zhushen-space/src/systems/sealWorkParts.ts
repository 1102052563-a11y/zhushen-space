import type { InventoryItem as Item } from '../store/itemStore'
import { gradeToNum, ITEM_GRADES } from '../store/itemStore'
import { isMaterialAvailable } from './materialStock'
import type { SealDevice, SealPlan } from './sealTypes'
import { SEAL_PLANS, sealKitChoices } from './sealCatalog'

export const sealBoxes = {
  tube: { name:'蜡封筒', base:3, layers:1, tier:0 },
  bronze: { name:'铜骨匣', base:4, layers:3, tier:1 },
  double: { name:'换胆双匣', base:5, layers:3, tier:2 },
  cabinet: { name:'锚定柜', base:7, layers:4, tier:3 },
  signed: { name:'署名单封器', base:8, layers:5, tier:4 },
}
export type SealBox = keyof typeof sealBoxes
export const media = { wax:'蜡线', wire:'金属丝', fibre:'亲水纤维', sand:'晶砂' }
export type Medium = keyof typeof media
export const components = ['封具外壳','印材','封缄扣','解封针','镇守锚','署名铭片']
const substitute:Record<string,string> = { 合金板:'封具外壳',稳定胶:'印材',纹路底板:'封缄扣',观察片:'解封针',换胆夹具:'镇守锚' }
const forbidden = /锁定|自定义|唯一|寄存|传承|封签|借件|托管|教学|剧情|绑定|任务|专属|不可分解|已上架|原罪物|深渊/
function plain(i:Item){
  return !('tactical' in i && i.tactical) && !('settlementChestId' in i && i.settlementChestId) &&
    !i.seal && !i.jewel && !i.smith && !i.enchant && !i.alchemy && !i.activeEffect && !i.gems?.length &&
    !i.craft && !i.molianBinding && i.acquisition!=='自定义' && !i.tags?.some(t=>forbidden.test(t)) && isMaterialAvailable(i)
}
export function sealComponent(i:Item):string|undefined {
  if(i.category!=='材料'||!plain(i)||!ITEM_GRADES.some(g=>g===i.gradeDesc))return
  const hits=components.filter(c=>i.subType===c||i.tags?.includes('封印·'+c)||substitute[i.subType??'']===c)
  if(hits.length===1)return hits[0]
}
export function sealRequirements(p:SealPlan,layers=1){
  const part={a:'封缄扣',b:'解封针',c:'镇守锚'}[p.branch]
  return ['封具外壳',...Array<string>(p.tier+layers).fill('印材'),part,...(p.effect.endsWith('b')?[part]:[]),...(p.tier===4?['署名铭片']:[])]
}
export function sealCargo(i:Item){
  return plain(i)&&i.quantity===1&&['材料','工具','凡物','其他物品'].includes(i.category)&&
    !forbidden.test(i.name+' '+(i.subType??''))&&!/原罪之书|死灵之书|猩红权杖|幽冥骨戒|太阳面具|收藏家|灵魂王冠|命运金币|旧日眼眸/.test(i.name)
}
export function sealIntegrity(d:SealDevice):string {
  const p=SEAL_PLANS.find(x=>x.id===d.effect)
  if(!p||!d.uid||!d.plan||!d.maker||!Number.isInteger(d.version)||d.version<1||d.tier!==p.tier||d.branch!==p.branch||
    !sealKitChoices(d.effect).includes(d.kit))return '图纸或工号异常'
  if(!Object.hasOwn(sealBoxes,d.box)||!Object.hasOwn(media,d.medium)||!Number.isInteger(d.layers)||d.layers<1||
    d.layers>sealBoxes[d.box as SealBox].layers)return '壳体、媒介或层位异常'
  if(!Number.isInteger(d.damage)||d.damage<0||d.damage>3||!Number.isInteger(d.charges)||d.charges<0||d.charges>2)return '裂损或装填记录异常'
  return ''
}
export type Sample = 'paper'|'wet'|'ore'|'echo'
export const samples:Record<Sample,string>={paper:'干燥封件',wet:'潮湿样本',ore:'易震器物',echo:'残留回声'}
export function sampleOf(i:Item):Sample {
  if(i.tags?.includes('湿样')||i.subType==='药液'||i.subType==='稳定胶')return 'wet'
  if(i.tags?.includes('声迹')||i.subType==='镇守锚')return 'echo'
  if(i.category==='工具'||i.subType==='合金板')return 'ore'
  return 'paper'
}
export function loadOf(i:Item){
  return sampleOf(i)==='wet'||sampleOf(i)==='echo'?Math.max(4,2+Math.floor((gradeToNum(i.gradeDesc)-1)/2)):2+Math.floor((gradeToNum(i.gradeDesc)-1)/2)
}
const fit:Record<Sample,Record<Medium,number>>={
  paper:{wax:3,wire:0,fibre:1,sand:1}, wet:{wax:0,wire:1,fibre:3,sand:-1},
  ore:{wax:1,wire:3,fibre:0,sand:1},echo:{wax:-1,wire:1,fibre:0,sand:3},
}
type Shell=Pick<SealDevice,'box'|'medium'|'damage'|'layers'>
export function sealFit(d:Shell,sample:Sample){
  if(d.box==='tube'&&!['paper','echo'].includes(sample))return -1
  if(d.box==='double'&&sample==='wet'&&d.medium==='fibre')return 0
  return fit[sample]?.[d.medium as Medium]??-1
}
export const marginLabel=(n:number)=>n>=3?'稳封':n>0?'承压':n===0?'渗漏':'破封'
export function sealMargin(d:Shell,sample:Sample,pressure:number,erosion:number){
  const box=sealBoxes[d.box as SealBox], match=sealFit(d,sample)
  if(!box||match<0||d.damage>=3)return -1
  return box.base+d.layers+match-2*d.damage-pressure-erosion
}
export type SealImpulse='浸水'|'颠簸'|'共鸣'|'靠岸'|'撞壳'
export const impulses:Record<SealImpulse,number>={浸水:2,颠簸:2,共鸣:1,靠岸:2,撞壳:0}
export type SealHold={
  id:string; uid:string; item:Item; sample:Sample; pressure:number; erosion:number; step:number; route:'rain'|'road'
  spent:boolean; leaked:boolean; isolated:boolean; report?:string; lockedPort?:boolean; sprung?:boolean; recoil?:boolean
  adapted?:boolean; echo?:string; stamp?:string
}
export const holdFit=(d:Shell,h:SealHold)=>h.adapted?0:sealFit(d,h.sample)
export const holdMargin=(d:Shell,h:SealHold)=>sealMargin(d,h.sample,h.pressure,h.erosion)-(h.adapted&&d.damage<3?Math.max(0,sealFit(d,h.sample)):0)
export const nextImpulse=(h:SealHold):SealImpulse|undefined=>
  ([h.route==='rain'?'浸水':'颠簸','共鸣','靠岸'] as SealImpulse[])[h.step]
// 预览与正式工单走同一套运算。传入的是工单内的副本，不会变更背包。
export function shock(d:SealDevice,h:SealHold,kind:SealImpulse){
  let n=impulses[kind],note=''
  const damp=(d.effect==='a2')!==(d.kit==='bias')?'浸水':'颠簸'
  if(kind==='撞壳'){
    if(!h.spent&&d.effect==='a3b'){h.spent=true;note='护胆裙代受，已报废'}
    else{d.damage=Math.min(3,d.damage+1);note='外壳裂损 +1'}
  }else if(!h.spent){
    if((d.effect==='a2'||d.effect==='a2b')&&kind===damp){h.spent=true;n--;note='内衬减免 1'}
    if(d.effect==='a4'&&d.damage>0){n=Math.max(0,n-2);h.spent=true;note='轮替闩代受'}
    if(d.effect==='a4b'){n=Math.max(0,n-3);h.lockedPort=true;h.spent=true;note='牺牲闩锁止'}
    if(d.effect==='c1'&&kind==='共鸣'){n=0;h.spent=true;note='收声钉耗尽'}
  }
  h.erosion+=n
  // 残留声迹受到第二段完整回声后适应原媒介。普通补缝只处理已积侵蚀，不能重做适配。
  if(kind==='共鸣'&&h.sample==='echo'&&n>0&&sealFit(d,h.sample)>0){
    h.adapted=true
    note='适应性侵蚀，契合暂降为 0。须重新比样或用另一种媒介移封'
  }
  if(d.effect==='a5b'&&!h.spent&&[1,2].includes(holdMargin(d,h))&&h.erosion){
    h.spent=true;h.erosion--;note='独行灯自补 1'
  }
  if(d.effect==='c3'&&!h.echo)h.echo=d.kit==='silent'?'本人腕印显灰线':'副印同步了一次变化'
  if(d.kit==='trace'||['a1','b1b','b4b'].includes(d.effect))h.stamp='第 '+(h.step+1)+' 站校记 · '+kind
  const r=holdMargin(d,h)
  if(r<=0)h.leaked=true
  if(r<0)h.isolated=true
  return [kind,n?'侵蚀 +'+n:'',note,h.echo].filter(Boolean).join(' · ')
}
