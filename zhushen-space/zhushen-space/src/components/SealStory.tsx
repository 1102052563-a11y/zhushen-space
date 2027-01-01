import {useState} from 'react'
import {useItems} from '../store/itemStore'
import {usePlayer} from '../store/playerStore'
import {useMisc} from '../store/miscStore'
import {useCombat} from '../store/combatStore'
import {useWorldRecord} from '../store/worldRecordStore'
import {sealPresent} from '../systems/sealCombat'
import {ferryBattleSite, ferryMargin, sealStoryAction, sealStoryQuote, storyBlock, storyOptions, traceReady, type SealStoryState} from '../systems/sealStory'
import {ferryPositions,startSealBattle,type FerryPosition} from '../systems/sealStoryBattle'
import type {SealState} from '../systems/sealTypes'

const scenes:Record<SealStoryState['phase'],string>={
 船舱:'药匣传出三声敲击。委托人说，听见第四声就加封。可船工却说，这像守夜人回家时敲门的暗号。',
 第三声:'窗外雾气翻卷。每次处置花一次行动，查看记录不计时。两步之内没有完成交班，回锁就会扣死。',
 断讯:'塔里突然安静了。最后一班渡船正驶向岸边。把钥匙交给站长，或到塔下抢救。',
 交接:'隔离站要核对四项记录。救下人和保住原签是两件不同的事。',
 回访:'夜班换岗后，灯塔亮了几下。来看看昨夜留下的选择。',
 归档:'受托物已交回。可以另借工会的教学件，看看其他处理方式。'
}

export function SealStoryPane({s,notify,onClose}:{s:SealState;notify:(message:string)=>void;onClose?:()=>void}){
 const [confirm,setConfirm]=useState('')
 const [position,setPosition]=useState<FerryPosition>('船舷')
 useItems(st=>st.items)
 usePlayer(st=>st.profile)
 useWorldRecord(st=>st.activeId)
 useMisc(st=>st.worldName)
 useCombat(st=>st.battle.active)
 const root=s.story,j=root?.replay??root,demo=!!root?.replay
 const block=storyBlock(s),options=storyOptions(s),site=ferryBattleSite(s)
 const d=sealPresent(),quote=sealStoryQuote()
 function act(id:string,danger=false){
   const key=s.revision+'/'+quote+'/'+id
   if(danger&&confirm!==key){setConfirm(key);return}
   setConfirm('')
   try{
     if(id==='battle'){
       notify(startSealBattle(s.revision,quote,position))
       onClose?.()
     }else notify(sealStoryAction(s.revision,id,quote))
   }catch(err){notify(err instanceof Error?err.message:String(err))}
 }
 return <div className="seal-stack">
  <div className="seal-card">
   <div className="seal-row"><span className="seal-tag">{demo?'教学沙盘':'雾渡镇 · 行会短约'}</span>
    <h3>第四声 · {j?.phase??'码头'}</h3></div>
   <p>{j?scenes[j.phase]:'日落前，把 17 号药匣原样送到隔离站。听见第四声，就在盖子上加一道封。'}</p>
   {!j&&<div className="seal-muted">可选单人委托，接单才进入雾渡。原样运输只准查外签，破签后限领六成。查验合同允许开外窗。代办或请人使用原钥匙最多 300 乐园币。失败或未交班将折减，接单时不扣款。</div>}
   {demo&&<p className="seal-warn">推演中 · 不扣实物、不出战、不改变真实结果。</p>}
   {block&&<p className="seal-warn">{block}</p>}
  </div>
  {j&&<div className="seal-card">
    <div className="seal-row"><b>17 号药匣</b><span className="seal-tag">{j.contract}合同</span>
      <span>{j.intact?'原签完好':'原签断开'} · {j.authorized?'外窗已获准':'只准查外观'}</span></div>
    <p>余量 {ferryMargin(j)}　侵蚀 {j.erosion}　裂损 {j.damage}/3 {j.leak&&' · 曾发生渗漏'}</p>
    <p>证据 · {j.proof.join('、')||'尚未采集'}　{j.heard||j.proof.includes('口令')?'守夜人身份已核实':'呼救者身份未明'}</p>
    {j.phase==='第三声'&&<>
      <p className="seal-warn">剩余 {j.actions} 次行动 {j.route&&' · 待完成'+j.route}</p>
      {!demo&&<p className="seal-muted">当前部署 · {d?.name??'未部署'} {d?.seal&&'余料 '+d.seal.charges}。换胆需蝉蜕双匣或不熄灯匣，验窗需只开一线或留一道活扣，镇守可用收声钉、截流环、分潮阵或守夜庭。专精操作各花一份印材。</p>}
    </>}
    {j.method&&<p>{j.method} · {j.saved?'已救人':'未确认救下'} · {j.evidence?'证据齐':'证据不足'} · {j.handed?'已交班':'缺少值守'}</p>}
    {j.payout!==undefined&&<p>已结算 {j.payout} 乐园币 {j.visit}</p>}
    {j.phase==='归档'&&traceReady()&&!demo&&<p>第七个空位 · {j.traced?'已查明仿品，保留溯源记录':j.trace||'收到一张空白页'}</p>}
  </div>}
  {options.length>0&&<div className="seal-card">
    <h3>{!j?'选择合同':j.phase==='归档'?'后续':'可选行动'}</h3>
    <div className="seal-grid">{options.map(o=>{
       const danger=!!o.danger||!j||!!o.cost&&['a','b','c'].includes(o.id)&&!demo
       return <div key={o.id} className="seal-stack">
         <button type="button" className="seal-btn" disabled={!!o.reason} onClick={()=>act(o.id,danger)}>
          {confirm===s.revision+'/'+quote+'/'+o.id?'再次确认 · ':''}{o.name}{o.cost?' · 1 步':''}
         </button>
         {o.reason&&<small className="seal-muted">{o.reason}</small>}
       </div>
    })}</div>
    {site&&<div className="seal-stack">
      {site==='船'&&<><label>选择守位 <select aria-label="渡船守位" value={position} onChange={e=>{setConfirm('');setPosition(e.target.value as FerryPosition)}}>
        {Object.keys(ferryPositions).map(k=><option key={k} value={k}>{k}</option>)}
      </select></label><p>每轮冲击 · {ferryPositions[position]}</p></>}
      <p className="seal-warn">
      {site==='船'?'首个轮末仅推进一次委托动作。余量耗尽将断讯，胜利则由获救的值班员协助交班。':'塔门回锁偶已醒，击退它可以救人。'}
      单人正式战，按实结算生命、法力和印材，任务匣替代其他护送物。
    </p><button type="button" className="seal-main" onClick={()=>act('battle',true)}>
     {confirm===s.revision+'/'+quote+'/battle'?'确认交战':'主动应战'} · {site==='船'?'渡船遇袭':'赶到钟塔'}
    </button></div>}
    {confirm&&<button type="button" className="seal-btn" onClick={()=>setConfirm('')}>取消确认</button>}
  </div>}
  {!!j?.notes.length&&<div className="seal-card"><h3>渡船日志</h3>
    {j.notes.map((v,i)=><p className={i?'seal-muted':''} key={i}>{v}</p>)}</div>}
 </div>
}
