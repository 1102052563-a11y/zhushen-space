import {useState} from 'react'
import {useItems} from '../store/itemStore'
import {useWorldRecord} from '../store/worldRecordStore'
import {usePlayer} from '../store/playerStore'
import {sealTier} from '../systems/seal'
import {caseStage,pressureBook,sealWorldTier,activeSealWorld,caseOps} from '../systems/sealCustodyCase'
import {sealCargo,holdMargin,holdFit,sealMargin,sealFit,loadOf,sampleOf,samples,marginLabel,nextImpulse} from '../systems/sealWorkParts'
import type {SealDevice,SealState} from '../systems/sealTypes'
import type {SealOrder} from '../systems/sealWork'

type Propose=(order:SealOrder)=>void
export function SealCustodyPane({s,d,id,grade,propose}:{s:SealState;d:SealDevice;id:string;grade:string;propose:Propose}){
  const items=useItems(x=>x.items)
  const [which,choose]=useState(''),[route,setRoute]=useState<'road'|'rain'>('road')
  const h=d.hold?s.work?.holds?.[d.hold]:undefined
  const unit=items.filter(i=>i.seal&&!i.seal.hold&&i.seal.uid!==s.deployed&&i.seal.uid!==s.work?.night?.uid&&i.id!==id)
  const cargo=items.filter(sealCargo),target=cargo.find(i=>i.id===which)??cargo[0],to=unit.find(i=>i.id===which)??unit[0]
  const act=(action:SealOrder['action'])=>propose({action,device:id,grade,target:target?.id,next:to?.id,route})
  if(s.work?.night?.uid===d.uid)return <p>本件交由隔离站管理，请在隔离站办理换守。</p>
  if(d.hold&&!h)return <p className="seal-warn">未找到原件记录，已冻结本匣。请核对存档或恢复最近一次完整交接。</p>
  if(!h){
    if(s.pause)return <p>此匣未收容原件，暂停期间不接新单。</p>
    if(s.deployed===d.uid)return <p>已安排单人出战，撤下后可作保管容器。</p>
    if(!target)return <p>请备一件未上锁、未借入的普通材料、工具或凡物。可从工会代购一只镇守锚试运声迹，须为单件。任务物与真品不得在这里封入。</p>
    const sample=sampleOf(target),pressure=loadOf(target),fit=sealFit(d,sample),r=sealMargin(d,sample,pressure,0)
    return <div className="seal-stack">
      <label>待封原件 <select value={target.id} onChange={e=>choose(e.target.value)}>
        {cargo.map(i=><option key={i.id} value={i.id}>{i.name} · {i.id.slice(-8)} · {samples[sampleOf(i)]}</option>)}
      </select></label>
      {d.box!=='cabinet'&&<label>预定路线 <select value={route} onChange={e=>setRoute(e.target.value as 'rain'|'road')}>
        <option value="road">陆行 · 颠簸 2，共鸣 1，靠岸 2</option>
        <option value="rain">渡水 · 浸水 2，共鸣 1，靠岸 2</option>
      </select></label>}
      {fit<0?<p className="seal-warn">样本与媒介或壳体相斥。潮湿样本不接受晶砂或蜡封筒，声迹不用蜡线。</p>:
        <p>媒介契合 +{fit} · 目标常压 {pressure} · 预计余量 {r}（{marginLabel(r)}）</p>}
      {r<3?<p className="seal-warn">必须留出至少 3 点余量。请换壳、加固或调印。</p>:<button className="seal-main" onClick={()=>act('seal')}>查看封入与移交条款</button>}
      <p className="seal-muted">普通自有单件随匣保管，按确认的行程或实际遭遇受冲击，离线不计时。只有真品专案走隔离站。</p>
    </div>
  }
  const r=holdMargin(d,h),step=nextImpulse(h)
  return <div className="seal-stack">
    <div className="seal-row"><h3>{h.item.name} · {samples[h.sample]}</h3><b className={r<3?'seal-warn':'seal-tag'}>余量 {r} · {marginLabel(r)}</b></div>
    <p>常压 {h.pressure} · 契合 +{holdFit(d,h)} · 已积侵蚀 {h.erosion} · 交接号 {h.id.slice(-8)}</p>
    <p className="seal-muted">{h.item.id} · 自有原件 · {h.step}/3 站 · {d.box==='cabinet'?'固定柜，不推进行程':step?'下一站 '+step:'已到站'} {h.echo} {h.stamp}</p>
    {h.leaked&&<p className="seal-warn">{h.isolated?'破封后已隔离，联系保管站或应急移封。':'已有渗漏痕迹。继续行程前请先止险，补缝不能抹除记录。'}</p>}
    {h.lockedPort&&<p className="seal-warn">牺牲闩锁死，请先送站解锁维护口。</p>}
    {h.adapted&&<p className="seal-warn">适应性侵蚀 · 原契合暂失效。普通补缝不能解决，可重验声迹或改用另一媒介移封。</p>}
    {h.recoil&&<div className="seal-row"><span className="seal-warn">返震 · 外扣回锁</span><button onClick={()=>act('restLatch')}>等一手回稳 · 不耗料</button></div>}
    {!h.isolated&&!h.recoil&&<div className="seal-row">
      {h.adapted&&!h.lockedPort&&<button onClick={()=>act('rematch')}>重新比样 · 印材 ×1</button>}
      {!s.pause&&h.step===1&&r>0&&!h.lockedPort&&!h.sprung&&s.work?.escort!==h.id&&h.sample!=='paper'&&h.sample!=='ore'&&
        <button onClick={()=>act('reverse')}>逆序取证 · 预览返震风险</button>}
      {!s.pause&&step&&d.box!=='cabinet'&&<button className="seal-main" onClick={()=>act('advance')}>预判下一站 · {step}</button>}
      {!s.pause&&d.box!=='cabinet'&&r>0&&<button onClick={()=>act('escort')}>{s.work?.escort===h.id?'撤下护送':'随身护送'}</button>}
      <button onClick={()=>act('inspect')}>验漏</button>
      {h.erosion>0&&!h.lockedPort&&<button onClick={()=>act('stitch')}>补缝 · 印材 ×1</button>}
      {(h.lockedPort||d.damage>0)&&<button onClick={()=>act('patch')}>送站检修 · 外壳 ×1</button>}
      {!s.pause&&r>=3&&!h.lockedPort&&<button onClick={()=>act('open')}>普通解封</button>}
    </div>}
    {!h.recoil&&to?.seal&&<div className="seal-row">
      <select aria-label="移封目标" value={to.id} onChange={e=>choose(e.target.value)}>
        {unit.map(i=><option key={i.id} value={i.id}>{i.name} · {i.seal!.uid.slice(-8)}</option>)}
      </select>
      <button onClick={()=>act('transfer')}>预览移封</button>
    </div>}
    <button onClick={()=>act('return')}>交站员处理并取回原件</button>
  </div>
}
export function SealCasePane({s,propose}:{s:SealState;propose:Propose}){
  useWorldRecord(x=>x.activeId)
  usePlayer(x=>x.profile)
  const items=useItems(x=>x.items)
  const [key,set]=useState(''),[count,n]=useState(3)
  const scene=activeSealWorld(),tier=sealWorldTier()
  const t=s.work?.night
  const stash=items.filter(i=>i.seal?.box==='signed'&&i.seal.signed&&!i.seal.hold)
  const device=stash.find(i=>i.id===key)??stash[0]
  const b=pressureBook(count,10)
  function button(action:keyof typeof caseOps,answer?:string,label?:string){
    return <button onClick={()=>propose({action,answer,device:device?.id})}>{label||answer||caseOps[action]}</button>
  }
  if(tier<6&&!t)return <article className="seal-card"><h3>隔离站</h3><p>暂无合规案件。可先在压力试算中模拟转运。</p></article>
  if(!s.story?.traced&&!t)return <article className="seal-card"><h3>隔离站 · 第七个空位</h3><p>先在《第四声》回访里追查踪迹，提交拒收报告后可继续申请专案。</p></article>
  const waiting=!!t&&t.stage!=='returned'
  return <div className="seal-stack">
    <article className="seal-card seal-stack">
      <h3>隔离站 · {tier>=9?'只保管一夜':'外围协助'}</h3>
      {!t&&<>
        <p>流转链已切断，仿品已交回。高危保管另行授权，拒绝不损失职业熟练。</p>
        {tier>=9&&<><p>九阶以上活动世界 · {scene?.name??'待进入'}。须宗师、十项实作、本脉终考及单封预备课。当地保管会持有，本人不获得物品。</p>
          {sealTier()===4&&s.career?.mentors?.[3]&&s.masters.length>0&&button('visit')}</>}
      </>}
      {t&&<>
        <p>{t.owner} · {t.location} · {caseStage[t.stage]}</p>
        <p className="seal-muted">{t.source} · 接手人 {t.receiver} · {t.cause}</p>
        {t.world!==scene?.id&&<p className="seal-warn">原件留在原世界，不可跨界操作。可以依预案联系站长交接。</p>}
        {t.report&&<p>{t.report}</p>}
        <div className="seal-row">
          {t.stage==='exhibit'&&<>{button('examine','只凭器物名字核验')}{button('examine','内签与原存根双验，保留原持有人')}</>}
          {t.stage==='sample'&&<>{button('trial','撤去外援后仍留两份独立供给')}{button('trial','有一名外援就足够')}</>}
          {t.stage==='permit'&&<>
            <p>预审要求 · 本人署名专封器，晶砂适配、无损、至少四层、印材满载。锁定三更，供给上限两份，交接不转移因果。</p>
            {device?<><select aria-label="专案容器" value={device.id} onChange={e=>set(e.target.value)}>{stash.map(x=><option key={x.id} value={x.id}>{x.name} · {x.seal!.uid.slice(-8)}</option>)}</select>{button('authorize')}</>:<p>尚无空闲的署名单封器。</p>}
          </>}
          {t.stage==='signed'&&button('accept')}
          {t.stage==='inspect'&&button('standBy')}
          {t.stage==='surge'&&<>{button('divert')}{button('spend')}{button('delay')}</>}
          {t.stage==='finish'&&button('giveBack')}
          {waiting&&button('abandon')}
          {t.outcome&&<p>{t.outcome}</p>}
          {t.stage==='returned'&&tier>=10&&!t.archived&&!t.board&&button('board')}
          {t.board==='review'&&<><p>井中三件原罪物互相牵制，合计负荷 7/10。留空井页，或先用一件标准白色镇守锚代为支撑再换守。</p>{button('refuse')}{button('brace')}</>}
          {t.board==='braced'&&button('move')}
          {t.board==='sealed'&&<p>已拒收第四件，牵制关系保留。</p>}
          {t.board==='handed'&&<p>左井已移交，其余两井负荷 3/10。</p>}
        </div>
      </>}
    </article>
    {tier>=9&&<article className="seal-card seal-stack"><h3>多件牵制 · 仅作演算</h3>
      <label>同级件数 <select value={count} onChange={e=>n(Number(e.target.value))}>{[1,2,3,4,5,6,7,8].map(x=><option key={x}>{x}</option>)}</select></label>
      <p>示例上限 {b.capacity}，当前负荷 {b.used}，下一件需要 {2*b.used+1}。{b.canReceive?'未超载，仍需核对牵制与共同侵蚀。':'无法再收，空页不代表可以承压。'}</p>
    </article>}
  </div>
}
