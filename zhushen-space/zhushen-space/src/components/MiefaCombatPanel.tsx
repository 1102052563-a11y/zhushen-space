import { useState } from 'react';
import type { BattleState, Combatant } from '../store/combatStore';
import { prepareMiefaPlan } from '../systems/combatPower';
import { bladeLine, ex, form, has, internal, maxStage, noSpirit, shadowForecast, upkeep, type MiefaPlan } from '../systems/miefaCombat';
import { miefaMoves, MIEFA_PREFIX } from '../systems/miefaCombatActions';
import { DaomoCombatPanel } from './DaomoCombatPanel';

type Props={ battle:BattleState; actor:Combatant; target?:string; cast:(targets:string[],skill:string,authorization?:string)=>void };
/** 开关写入准备计划；只有 settleAction 中的克隆能扣费。自选招式只能提交给主版回合驱动。 */
export function MiefaCombatPanel({battle,actor,target,cast}:Props) {
  const [selected,setSelected]=useState('');
  const [aim,setAim]=useState('');
  const m=actor.miefa!;
  const {s,plan:p,report:r}=m;
  const forecast=shadowForecast(m);
  const moves=miefaMoves(battle,actor).filter(v=>!v.daomo);
  const move=moves.find(v=>v.name===selected)??moves[0];
  const targets=battle.order.filter(id=>{
    const v=battle.participants[id];
    return v.curHp>0 && !v.left && id!==actor.id && (v.side===actor.side)===(move?.target==='ally');
  });
  const pick=move?.target==='self'?actor.id:targets.includes(aim)?aim:target && targets.includes(target)?target:targets[0];
  const command=miefaMoves(battle,actor,battle.participants[pick]).find(v=>!v.daomo && v.name===move?.name);
  const risk=p.heart==='魔影' && r.corruption<=70 && forecast.corruption>70;
  function modify(change:Partial<MiefaPlan>) {
    prepareMiefaPlan(battle,actor.id,change);
  }
  const modes:MiefaPlan['mode'][]=['关','常态'];
  if(s.qStage>0 && s.qStage<13 && form(m)!=='极限者')modes.push('低耗','峰值');
  if(form(m)==='剧烈沸腾')modes.push('剧烈沸腾');
  const detail=[s.core&&'核心·'+s.core,form(m),s.ultimate && '奥义·'+s.ultimate,r.soul&&r.soul+'核',m.blades&&m.blades+'刃',m.copies&&m.copies+'具化身',
    m.barrier&&'护盾 '+m.barrier,has(m,'D2')&&'魔灵'+r.spirit,m.armor&&'战甲 '+m.armor+' 层',
    m.channel&&'震爆蓄力中',m.crystalOut&&'放逐离体',r.burned&&'已燃 '+r.burned,r.damage&&'真伤 '+r.damage].filter(Boolean).join(' · ');
  const toggle=(key:'blade'|'crystal'|'interrupt'|'share'|'spread',label:string,disabled=false)=>
    <label><input type="checkbox" checked={p[key]} disabled={disabled} onChange={e=>modify({[key]:e.target.checked})}/> {label}</label>;
  return <section className="cb-miefa" aria-label="灭法之影">
    <div className="mf-row">
      <b>青钢影 {ex(m)?'EX':maxStage(m)?'MAX':'Lv.'+s.qing}</b>
      {modes.map(mode=><button key={mode} type="button" aria-pressed={mode===p.mode} disabled={mode==='剧烈沸腾' && m.boils>=2}
        onClick={()=>modify({mode})}>{mode}</button>)}
      <span>{p.mode==='关'?'未维持':'每行动 '+upkeep(m)+(maxStage(m)?' 心核':' EP')}</span>
    </div>
    {detail && <div>{detail}</div>}
    {has(m,'D3') && noSpirit(m) && !internal(m) && <div>{r.spirit==='休眠'||r.spirit==='消化'?'魔灵恢复前暂停魔刃。':'须装备完好的本命武器才能释放魔刃。'}</div>}
    {m.reseal && <strong>本次行动自动重封魔灵。</strong>}
    {m.chain.length>0 && <strong>追移中，下一刀须斩杀新目标，否则进入五日休眠。</strong>}
    {s.traits['第二心核']>0 && <div className="mf-row">
      <label>心核 {r.heart}/100 <select value={p.heart} onChange={e=>modify({heart:e.target.value as MiefaPlan['heart'],consent:false})}>
        <option>收势</option><option disabled={!forecast.canKeep}>魔影</option><option disabled={!forecast.canEnd}>绝灭影</option>
      </select></label>
      <span>{m.daomo ? p.heart==='魔影'?'维持魔影 +'+forecast.gain:'已选'+p.heart :
        '刀魔化 '+r.corruption+'%'+(p.heart==='魔影'?' → '+forecast.corruption+'%':'')} · 收招预留 {forecast.reserve}</span>
      {risk && m.daomo && <span className="mf-alert">普通行动自动收势。越线须在下方选择刀魔招式并亲自确认。</span>}
      {risk && !m.daomo && <label className="mf-alert"><input type="checkbox" checked={p.consent} onChange={e=>modify({consent:e.target.checked})}/>
        确认本轮越过 70%，刀魔化不可逆。未勾选自动收势。</label>}
    </div>}
    {m.daomo && <DaomoCombatPanel key={target} battle={battle} actor={actor} target={target} cast={cast}/>}
    {(moves.length>0 || s.qStage>=5 || has(m,'D3')) && <details>
      <summary>灭法招式与反应 {p.blade?'· 魔刃 '+bladeLine(m,battle.initialState[actor.id])+'%':''}{p.interrupt?' · 阻断':''}</summary>
      <div className="mf-row">
        {has(m,'D3') && !internal(m) && toggle('blade','魔刃 '+bladeLine(m,battle.initialState[actor.id])+'% · 成功休眠五日',noSpirit(m)||r.spirit==='外放'||s.vessel==='sealed'&&!m.open)}
        {has(m,'C1') && toggle('crystal','晶体层 · 下次受击付 5%',!!m.crystalOut)}
        {s.qStage>=5 && toggle('interrupt','阻断 · 另付 5%')}
        {s.core==='掌控者' && toggle('share','半数燃能转盾')}
        {s.vessel==='full' && has(m,'灰烬蔓延') && toggle('spread','余烬转灰烬蔓延')}
        {has(m,'时·支配者') && <label>破绽追加 <select value={p.time} onChange={e=>modify({time:e.target.value as MiefaPlan['time']})}>
          <option>格挡</option><option>撤步</option><option>补刀</option></select></label>}
        {m.souls.length>0 && <><label>主核 <select value={p.soul} onChange={e=>modify({soul:e.target.value})}>
          {m.souls.map(v=><option key={v}>{v}</option>)}</select></label>
          <label>部位 <select value={p.part} onChange={e=>modify({part:e.target.value})}>
            <option>躯干</option><option>左臂</option><option>右臂</option><option>左腿</option><option>右腿</option></select></label></>}
      </div>
      {p.soul==='黑暗' && r.soul!==p.soul && <strong>进入黑暗核需要稳定环境和完整的一次行动。</strong>}
      {command && <>
        <div className="mf-row">
          <select aria-label="灭法招式" value={command.name} onChange={e=>{setSelected(e.target.value);setAim('')}}>
            {moves.map(v=><option key={v.name} value={v.name}>{v.name} · {v.cost} EP</option>)}
          </select>
          {command.target!=='self' && <select aria-label="灭法目标" value={pick??''} onChange={e=>setAim(e.target.value)}>
            {!targets.length && <option value="">无可用目标</option>}
            {targets.map(id=><option key={id} value={id}>{battle.initialState[id].name}</option>)}
          </select>}
          <button type="button" className="mf-cast" disabled={!!command.locked || p.soul==='黑暗' && r.soul!==p.soul}
            onClick={()=>cast([pick],MIEFA_PREFIX+command.name)}>施展</button>
        </div>
        <div>{command.note} · 占主行动{command.locked && <strong> · {command.locked}</strong>}</div>
      </>}
    </details>}
  </section>;
}
