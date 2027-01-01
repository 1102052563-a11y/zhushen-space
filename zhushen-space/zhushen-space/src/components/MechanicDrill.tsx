import { useState } from 'react'
import { useItems } from '../store/itemStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import type { BattleState, CombatStatBlock } from '../store/combatStore'
import { assembleBattle, settleAction } from '../systems/combatEngine'
import { mechPresent } from '../systems/mechanicCombat'
import { MechanicCombat } from './MechanicCombat'

// 试战不注册 useCombat，不走正式行动、物品扣除、回合存档与胜负结算。只在本地副本上调用引擎试算。
export function mechDrillBattle(){
  const block=(name:string,side:'player'|'enemy'):CombatStatBlock=>({
    name,side,attrs:{str:10,agi:10,con:10,int:10,cha:10,luck:10},level:1,tier:'一阶',bioStrength:'T2',
    patk:90,pdef:10,matk:15,mdef:10,maxHp:1000,maxEp:100,
  })
  const b=assembleBattle({B1:block('试机员','player'),MTR:{...block('运料车','player'),artificial:true},MDK:block('铁壳守卫','enemy')},
    {training:true,reason:'机械工会试战',location:'热站模拟间',endConditions:[],rules:'duel-v2'})
  const f=b.mechanic
  if(!f)return
  // 构造明确的失败样本与目标条件，复用正式战斗指令校验、热限、护壳与控制流程。
  b.order=['B1','MTR','MDK'];b.turn=0;b.stage='awaiting_player'
  b.participants.B1.curHp=900
  b.participants.MTR.curHp=700
  if(f.effect!=='b3b')b.participants.MDK.curShield=b.participants.MDK.maxShield=90
  f.marks.B1=['可拖曳','出口','危险区','迷向']
  f.marks.MTR=['可拖曳','出口','危险区','负重','过重迟滞','供能中断']
  f.marks.MDK=['扫击','击退','外壳','裂缝','声源','残影']
  if(f.effect==='r1'||f.effect==='r3')f.marks.B1.push('断路')
  if(f.effect==='r1b')f.marks.MDK.push('松脱')
  if(f.effect==='r3b')f.marks.MDK.push('强扰动')
  if(f.effect==='r2')f.marks.B1.push('装备抖动')
  if(f.effect==='r2b')f.marks.B1.push('镜座遮挡')
  if(f.effect==='s3')b.participants.MDK.charging={skillId:'drill',name:'锤落',targetIds:['MTR'],turnsTotal:1,turnsLeft:1,epPerTurn:1}
  if(f.effect==='s4'||f.effect==='s5b')f.sample={source:'MDK',target:'MTR',title:'普通攻击'}
  return b
}
export function mechDrillStep(b:BattleState,id:string,cmd?:string){
  const probe={critical:false}
  const sent=settleAction({state:b,actorId:'B1',kind:cmd?'item':'attack',targetIds:[id],itemId:cmd,probe})
  const log=[...sent.logLines]
  const st=sent.state
  if(sent.skipped)return {battle:b,log}
  delete st.participants.MDK.charging
  const car=settleAction({state:st,actorId:'MTR',kind:'attack',targetIds:['MDK'],probe})
  log.push(...car.logLines)
  const out=settleAction({state:car.state,actorId:'MDK',kind:'attack',targetIds:['B1'],probe})
  log.push(...out.logLines)
  out.state.round++
  return {battle:out.state,log}
}
export function MechanicDrill(){
  useItems(s=>s.items)
  useSubProfTree(s=>s.progress.B1?.mechanic?.deployed)
  const [sim,setSim]=useState<{battle:BattleState;log:string[]}>()
  const row=mechPresent()
  if(!row)return null
  const b=sim?.battle
  const go=(id:string,cmd?:string)=>{if(b)setSim(mechDrillStep(b,id,cmd))}
  const restart=()=>{const battle=mechDrillBattle();setSim(battle?{battle,log:[]}:undefined)}
  return <div className="space-y-2 text-xs text-sky-200">
    <button type="button" className="min-h-10 rounded bg-sky-900 px-3" onClick={restart}>{b?'重新试战':'工会试战'} · {row.name}</button>
    {b&&mechPresent(b.mechanic)&&<>
      <p>热站模拟间 · 铁壳守卫每轮扫击。消耗仅在试战内生效，离开即清空。</p>
      <p>第 {b.round} 轮 · 试机员 HP {b.participants.B1.curHp} · 守卫 HP {b.participants.MDK.curHp} / 壳 {b.participants.MDK.curShield}</p>
      {b.participants.MDK.curHp>0&&b.participants.B1.curHp>0&&b.round<=6?<><MechanicCombat battle={b} send={go} practice/>
        <button type="button" className="min-h-10 rounded bg-slate-700 px-3" onClick={()=>go('MDK')}>普通攻击 · 散热 2</button></>:<p>试战结束，未扣实物。</p>}
      <div aria-live="polite" className="space-y-1 break-words">{sim?.log.map((line,i)=><div key={i}>{line}</div>)}</div>
      <button type="button" className="min-h-9 px-2" onClick={()=>setSim(undefined)}>退出试战</button>
    </>}
  </div>
}
