import { useItems, markAccountedRemoval, type InventoryItem as Item } from '../store/itemStore'
import { useSkillTree } from '../store/skillTreeStore'
import { useEnhance } from '../store/enhanceStore'
import { stockUnlocked } from './materialStock'
import { sealFit, holdFit, holdMargin, loadOf, marginLabel, nextImpulse, sampleOf, samples, sealCargo, sealIntegrity, shock, type SealHold } from './sealWorkParts'
import type { SealDevice, SealState } from './sealTypes'
import type { SealJob } from './sealWork'

export function sealInventory(){
  const bag=useItems.getState()
  const vault:Item[]='personalVault' in bag&&Array.isArray(bag.personalVault)?bag.personalVault:[]
  return [...bag.items,...vault,...bag.recentlyDeleted]
}
export function onlyItem(id:string|undefined) {
  const i=useItems.getState().items.find(i=>i.id===id)
  if(!i||!id||sealInventory().filter(x=>x.id===id).length!==1||!stockUnlocked(i.seal?{...i,locked:false,seal:undefined}:i)||i.quantity!==1||
    useEnhance.getState().session?.itemId===id||useSkillTree.getState().progress.B1?.miefa?.weapon===id)
    throw Error('请核实单件原物编号。借件、挂锁、在制品和传承武器不可使用')
  return i
}
export function deviceItem(id:string|undefined){
  const i=onlyItem(id)
  if(!i.seal||i.category!=='工具'||sealInventory().filter(x=>x.seal?.uid===i.seal!.uid).length!==1)
    throw Error('缺少工号唯一的封具，请先核对库存')
  const issue=sealIntegrity(i.seal)
  if(issue)throw Error(issue)
  return {...i,seal:structuredClone(i.seal)}
}
// 保管簿保存唯一原件。核准工单与战斗结算是仅有的封具状态写入口。
export function writeDevice(id:string,d:SealDevice,note:string) {
  const item=deviceItem(id)
  if(item.seal.uid!==d.uid||sealIntegrity(d))throw Error('封具档案异常')
  d.history=[...(d.history??[]).slice(-19),note]
  const list=useItems.getState().items.map(i=>i.id===id?{...i,seal:d}:i)
  useItems.setState({items:list})
  if(useItems.getState().items.find(i=>i.id===id)?.seal!==d)throw Error('封具变更没有生效')
}
function paired(s:SealState,d:SealDevice){
  const linked=Object.values(s.work?.holds??{}).filter(h=>h.uid===d.uid)
  const h=linked[0]
  if(!h||linked.length!==1||!d.hold||h.id!==d.hold||s.work?.holds[d.hold]!==h||!h.item?.id||
    h.sample!==sampleOf(h.item)||h.pressure!==loadOf(h.item)||!Number.isSafeInteger(h.erosion)||h.erosion<0||
    Object.values(s.work.holds).filter(x=>x.item.id===h.item.id).length!==1||
    sealInventory().some(i=>i.id===h.item.id))throw Error('交接记录冲突，暂时冻结。请检查重复编号或恢复最近的完整交接')
  return h
}
export function safeToFill(s:SealState,d:SealDevice){
  if(d.hold||s.deployed===d.uid||Object.values(s.work?.holds??{}).some(h=>h.uid===d.uid))throw Error('请先撤下出战或办理交接')
  if(d.damage>=3)throw Error('壳体已破裂，请先进站修复')
}
function gate(d:SealDevice,h:SealHold){
  if(sealFit(d,h.sample)<0)throw Error('样本与壳体或媒介相斥，不得封入')
  if(holdMargin(d,h)<3)throw Error('封入后余量不足 3，请换壳、调印或增层')
}
export const marginText=(d:SealDevice,h:SealHold)=>{
  const r=holdMargin(d,h)
  return '余量 '+r+' · '+marginLabel(r)
}
export function custodyJob(j:SealJob,i:Item,d:SealDevice):()=>void{
  const {s,o,q,w,fee,need}=j
  let other:Item|undefined
  let attach:Item|undefined,release:Item|undefined
  if(o.action==='seal'){
    safeToFill(s,d)
    const it=onlyItem(o.target)
    if(!sealCargo(it)||Object.values(w.holds).some(x=>x.item.id===it.id)||w.night?.uid===d.uid)
      throw Error('仅限本人持有的单件普通材料、工具和凡物。禁止任务物、装备和真品')
    if(o.route!=='road'&&o.route!=='rain')throw Error('请核对行程')
    const h:SealHold={id:j.serial,uid:d.uid,item:structuredClone(it),sample:sampleOf(it),pressure:loadOf(it),erosion:0,
      route:o.route,step:0,spent:false,leaked:false,isolated:false}
    gate(d,h)
    d.hold=h.id;w.holds[h.id]=h;attach=it
    q.detail='封入 '+it.name+'〔'+it.id+'〕 · '+samples[h.sample]+' · '+marginText(d,h)
    q.loss='原物移入保管簿，须解封才能放回原编号。'+(d.box==='cabinet'?'已锚定，不可移动。':'首次外冲为'+nextImpulse(h)+' 2。')+
      (h.sample==='echo'?'第二站完整回声会使契合暂降为 0，可重做比样。':'')
    fee('封口',.06)
  }else{
    const h=paired(s,d)
    const current=holdMargin(d,h)
    q.rows.push(h.item.name+'〔'+h.item.id+'〕 · '+marginText(d,h))
    if(h.isolated&&o.action!=='return'&&o.action!=='transfer')throw Error('隔离中，请移封至合格容器或请保管站接手')
    if(h.recoil&&o.action!=='restLatch'&&o.action!=='return')throw Error('返震中，先等待一手让外扣回稳，或交站员接手')
    if(w.escort===h.id&&!['escort','advance','stitch','return','transfer','patch','open','inspect','rematch'].includes(o.action))
      throw Error('先撤下随身护送')
    if(o.action==='escort'){
      if(d.box==='cabinet')throw Error('固定柜不能随身护送')
      if(w.escort===h.id){delete w.escort;q.detail='保留原印，撤下护送'}
      else{
        if(current<=0||w.escort)throw Error('请先止险或撤下另一单护送')
        w.escort=h.id;q.detail='随身护送 · '+h.item.name+'，正式遭遇会承担现场冲击'
      }
    }else if(o.action==='reverse'){
      if(!['wet','echo'].includes(h.sample)||h.step!==1||h.sprung||h.lockedPort||current<1)
        throw Error('仅在第一站有声迹或潮湿样本的试扣窗口可选择逆序')
      need(['印材'])
      h.sprung=true
      h.recoil=d.effect!=='b4'
      h.stamp='外扣反锁纹路已拓下，未触及内封'
      q.detail=h.recoil?'逆序取证会触发返震，外扣回锁，须等一手才能继续':'返路图标记复位，留痕后立即恢复外扣'
      q.loss='限本单一次，耗一份印材，不退还。可取消本次试开，正常行程无需逆序'
    }else if(o.action==='restLatch'){
      if(!h.recoil)throw Error('无返震，无需等待')
      h.recoil=false
      q.detail='停手等外扣回稳 · 保留已取得的反锁纹路，行程不推进'
    }else if(o.action==='rematch'){
      if(!h.adapted||h.sample!=='echo'||h.lockedPort)throw Error('无须重新比样或维护口锁止')
      need(['印材'])
      delete h.adapted
      q.detail='重验声迹 · 恢复媒介契合，未减已积侵蚀 · '+marginText(d,h)
    }else if(o.action==='advance'){
      if(d.box==='cabinet')throw Error('固定柜未移封，不可移动')
      const k=nextImpulse(h)
      if(!k)throw Error('已到站，请验收交接')
      const result=shock(d,h,k)
      h.step++
      q.detail='第 '+h.step+' 站 · '+result+' → '+marginText(d,h)
      if(holdMargin(d,h)<=0)deleteEscort(j,h)
      q.loss=h.isolated?'破封后仅可隔离交接或应急移封':holdMargin(d,h)===0?'将留下一次渗漏记录，下一站前请先止险':'本段只结算一次，已耗掉的内衬不能重用'
    }else if(o.action==='inspect'){
      const proof=[h.step,d.damage,h.erosion,d.layers,d.medium,h.sprung,h.adapted].join('-')
      if(h.report===proof)throw Error('本版本已有验漏报告，无需重复付费')
      h.report=proof
      q.detail='外扣完好度已核 · '+(h.leaked?'有渗漏记录':'暂未发现外泄')+' · '+(h.stamp??'不推断内容物身份')
      if(!s.career?.mentors?.[0])fee('验漏',.02)
    }else if(o.action==='stitch'){
      if(h.lockedPort)throw Error('牺牲闩已锁死，请先送站')
      if(!h.erosion)throw Error('无已积侵蚀，不能空补')
      need(['印材']);fee('补缝',.06)
      h.erosion=Math.max(0,h.erosion-2)
      q.detail='补缝 · '+marginText(d,h)+(h.leaked?'，既有渗漏痕迹保留':'')
      if(holdMargin(d,h)<=0)q.loss='补缝仍不足以恢复，请应急移封或隔离交接'
    }else if(o.action==='patch'){
      if(!d.damage&&!h.lockedPort)throw Error('无需进站检修')
      need(['封具外壳']);fee('检修',.12)
      h.lockedPort=false;d.damage=0;q.detail='修复外壳及维护口 · '+marginText(d,h)
    }else if(o.action==='transfer'){
      const fresh=deviceItem(o.next),newBox=fresh.seal
      safeToFill(s,newBox)
      if(fresh.id===i.id||w.night?.uid===newBox.uid)throw Error('目标匣已占用')
      const protectedMove=d.effect==='a3'||newBox.effect==='a3'
      if(!protectedMove&&current<=0)throw Error('渗漏后只有蝉蜕双匣可应急移封，或请保管站接手')
      if(!protectedMove)h.erosion++
      if(d.medium!==newBox.medium)delete h.adapted
      gate(newBox,h)
      deleteEscort(j,h)
      delete d.hold
      h.uid=newBox.uid;h.isolated=false;h.spent=false;h.lockedPort=false
      delete h.report;delete h.echo
      newBox.hold=h.id;other=fresh
      if(protectedMove){
        if(d.effect==='a3')d.witness='保全移封 '+h.id
        if(newBox.effect==='a3')newBox.witness='保全移封 '+h.id
      }
      fee('移封',.15)
      q.detail='移至 '+fresh.name+'〔'+newBox.uid+'〕 · '+marginText(newBox,h)
      q.loss=protectedMove?'内封不断，旧匣腾空，原件仍为一份':'切换时增加 1 侵蚀，原件与历史一并移交'
    }else if(o.action==='open'||o.action==='return'){
      const handoff=o.action==='return'
      if(!handoff&&(current<3||h.lockedPort||h.isolated))throw Error('普通解封需稳封且维护口完好，可改请有资质的保管站接手')
      if(handoff&&d.effect==='a5'&&d.charges>0&&h.erosion>0&&current>=0){
        d.charges--;h.erosion=Math.max(0,h.erosion-2);q.rows.push('受训站员用随匣预存料补缝一次 · '+marginText(d,h))
        d.witness='接班实作 '+h.id
      }
      if(h.step===3&&current>=3&&!h.leaked&&d.branch==='a'&&d.tier===4)d.witness='安全交班 '+h.id
      const txt=handoff?(current<3?'站员隔离处置后归还普通原件':'站员签收后当场归还普通原件'):'核对原签，依序解封'
      q.detail=txt+' · '+h.item.name+'〔'+h.item.id+'〕'
      q.loss=[h.leaked?'保留渗漏记录':'原件编号不变',h.stamp,h.echo].filter(Boolean).join(' · ')
      w.receipts=[h.id+' · '+q.detail+' · '+q.loss,...(w.receipts??[])].slice(0,20)
      deleteEscort(j,h)
      release=h.item;delete w.holds[h.id];delete d.hold
    }else throw Error('未知保管工序')
  }
  return ()=>{
    if(other?.seal)writeDevice(other.id,other.seal,q.detail)
    writeDevice(i.id,d,q.detail)
    if(attach){
      markAccountedRemoval(attach.id)
      useItems.setState(st=>({items:st.items.filter(row=>row.id!==attach?.id)}))
    }
    if(release){
      const item=release
      if(sealInventory().some(x=>x.id===item.id))throw Error('原编号已被占用，请先排查')
      useItems.setState(st=>({items:[...st.items,item]}))
    }
  }
}
function deleteEscort(j:SealJob,h:SealHold){
  if(j.w.escort===h.id)delete j.w.escort
}
export function sealEscort(s:SealState){
  if(!s.enrolled||s.pause||!s.work?.escort)return
  const h=s.work.holds[s.work.escort]
  if(!h||h.isolated||s.deployed===h.uid)return
  try{
    const d=deviceItem(useItems.getState().items.find(i=>i.seal?.uid===h.uid)?.id).seal
    if(d.box==='cabinet'||paired(s,d)!==h||holdMargin(d,h)<1)return
    return {id:h.id,uid:h.uid,name:h.item.name,erosion:h.erosion,damage:d.damage,margin:holdMargin(d,h),fit:holdFit(d,h)}
  }catch{return}
}
export function sealEscortSettle(s:SealState,id:string,erosion:number,damage:number):string{
  const at=sealEscort(s)
  if(!at||at.id!==id||!Number.isInteger(erosion)||erosion<0||!Number.isInteger(damage)||damage<at.damage||damage>3)throw Error('护送单已变化，未写入损耗')
  const item=deviceItem(useItems.getState().items.find(i=>i.seal?.uid===at.uid)?.id), d=item.seal
  const h=paired(s,d)
  h.erosion=erosion;d.damage=damage
  if(holdMargin(d,h)<=0){
    h.leaked=true;h.isolated=holdMargin(d,h)<0;delete s.work!.escort
  }
  const note='战后护送 · '+marginText(d,h)
  writeDevice(item.id,d,note)
  return note
}
