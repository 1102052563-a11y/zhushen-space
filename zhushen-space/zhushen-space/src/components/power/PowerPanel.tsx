import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useResource } from '../../store/resourceStore';
import { usePlayer } from '../../store/playerStore';
import { useGame } from '../../store/gameStore';
import { useCombat } from '../../store/combatStore';
import { useMp } from '../../store/multiplayerStore';
import { playerMaxHp, playerMaxEp, playerResourceMax } from '../../systems/playerVitals';
import { blankBars, type PowerDraft } from '../../systems/powerRules';
import { changePowerForm, onlinePowerBlocked, powerCombat, powerEditorDraft, savePowerDraft } from '../../systems/powerSystem';
import { ResourcesEditor, FormsEditor, LinksEditor } from './PowerFields';
import { PowerMeter, PowerStyles } from './PowerMeter';
import Bar, { BAR_STYLES } from '../Bar';
import './PowerPanel.css';

export function VitalGauge({kind,label,value,max,legacy}:{kind:'hp'|'ep';label:string;value:number;max:number;legacy?:string}) {
  const p=useResource(s=>s.power);
  const active=p?.enabled ? p.forms.find(f=>f.id===p.activeId) : undefined;
  const styleId=active?.styleId??p?.styleId;
  return styleId===undefined
    ? <Bar kind={kind} value={value} max={max} label={label} color={kind==='hp'?'bg-blood':'bg-sky-500'} styleId={legacy}/>
    : <PowerMeter kind={kind} label={label} value={value} max={max} styleId={styleId} active={!!active}/>;
}

function Preview({draft:d}:{draft:PowerDraft}){
  const g=useGame(s=>s.player);
  const bars=d.enabled?d.bars:blankBars();
  const maxHp=playerMaxHp(bars),maxEp=playerMaxEp(bars);
  const pools=d.enabled?d.resources:[];
  return <div className="pow-preview">
    <div className="pow-kicker"><span>效果预览</span><span>{d.enabled?'自定义':'默认'}</span></div>
    {(['hp','ep'] as const).map(kind=>{
      const isHp=kind==='hp',max=isHp?maxHp:maxEp;
      const props={max,kind,label:(isHp?bars.hpLabel:bars.epLabel)?.trim() || (isHp?'生命 HP':'蓝量 EP'),value:Math.min(max,isHp?g.hp:g.mp)};
      return d.styleId===undefined?<Bar key={kind} {...props} color="" styleId={bars.barStyle}/>:
        <PowerMeter key={kind} {...props} styleId={d.styleId}/>;
    })}
    {pools.slice(0,3).map((r,i)=><PowerMeter key={r.id} styleId={d.styleId??0} kind="resource" label={r.name||'待命名 · '+(i+1)}
      value={r.cur} max={playerResourceMax(r)} color={r.tint} mark={d.forms.find(f=>f.fuel===r.id)?.gate}/>)}
    {pools.length>3&&<small>另有 {pools.length-3} 条能量</small>}
    {(maxHp<g.hp || maxEp<g.mp)&&<div className="pow-warn">上限降低后，超出的当前值会随保存扣减。切回不会补满。</div>}
  </div>;
}
type PanelProps={blocked:boolean;close:()=>void};
const tabs=['资源','形态','技能','样式'];
export default function PowerPanel({blocked,close}:PanelProps){
  const [original]=useState(powerEditorDraft);
  const [draft,set]=useState(original);
  const [tab,setTab]=useState(0);
  const [error,report]=useState('');
  const [discard,ask]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const active=useResource(s=>s.power?.activeId);
  const log=useResource(s=>s.power?.log);
  const fighting=useCombat(s=>!!s.battle?.active);
  useMp(s=>s.status);
  const reason=blocked?'当前回合结束后可以保存。':fighting?'战斗结束后可以修改配置。':onlinePowerBlocked()?'联机期间仅可查看。':'';
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close()},[]);
  const patch=(v:Partial<PowerDraft>)=>{set(prev=>({...prev,...v}));ask(false);report('')};
  const props={draft,patch};
  const leave=()=>{if(!discard && JSON.stringify(draft)!==JSON.stringify(original))ask(true);else close()};
  const apply=()=>{
    if(reason)return;
    try{
      const msg=savePowerDraft(draft,original);
      if(msg)report(msg);else close();
    }catch(e){report(e instanceof Error?e.message:'设置未保存，请重试。')}
  };
  return createPortal(
    <dialog aria-label="力量体系" className="pow-panel" ref={dialog} onCancel={e=>{e.preventDefault();leave()}}
      onKeyDown={e=>e.stopPropagation()}>
      <div className="pow-shell">
        <header className="pow-head">
          <svg aria-hidden="true" width="38" height="38" viewBox="0 0 40 40" fill="none" stroke="currentColor">
            <path d="M20 1 36 11V29L20 39 4 29V11ZM20 1V39M4 11L36 29M4 29L36 11" opacity=".58"/>
            <path d="M20 5 30 20 20 35 10 20Z" fill="var(--pp-base)"/><path d="M20 12 25 20 20 28 15 20Z" fill="currentColor"/>
          </svg>
          <div><h2>力量体系</h2><small>主角 · 当前存档</small></div>
          <button type="button" className="pow-close" aria-label="关闭力量体系" onClick={leave}>×</button>
        </header>
        <div className="pow-body">
          <aside>
            <div className="pow-modes" role="group" aria-label="体系模式">
              {[false,true].map(on=><button type="button" key={String(on)} aria-pressed={draft.enabled===on}
                onClick={()=>{patch({enabled:on});if(!on&&tab!==3)setTab(0)}}>{on?'自定义':'默认'}</button>)}
            </div>
            <Preview draft={draft}/>
            {!!log?.length&&<details className="pow-history"><summary>最近变动</summary>{log.map((line,i)=><div key={i}>{line}</div>)}</details>}
          </aside>
          <main>
            <nav className="pow-nav" aria-label="力量体系设置">
              {tabs.map((label,i)=><button key={label} type="button" aria-pressed={i===tab}
                disabled={!draft.enabled&&(i===1||i===2)} onClick={()=>{setTab(i);report('');ask(false)}}>{label}</button>)}
            </nav>
            <div className="pow-content" key={tab}>
              {!!active&&<div className="pow-note">{draft.enabled?'正在变身。可改血蓝和条样式，调整其它规则前请先在侧栏解除。':'切回默认将立即解除形态。'}</div>}
              {tab===3?<><h3>资源条样式</h3>
                <PowerStyles value={draft.styleId??-1} onChange={styleId=>patch({styleId})}/>
                <button type="button" className="pow-quiet" aria-pressed={draft.styleId===undefined} onClick={()=>patch({styleId:undefined})}>沿用原有显示</button>
                {draft.enabled&&draft.styleId===undefined&&<label>原有血蓝皮肤<select value={draft.bars.barStyle??'classic'} onChange={e=>patch({bars:{...draft.bars,barStyle:e.target.value}})}>
                  {BAR_STYLES.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}
                </select></label>}
              </>:!draft.enabled?<><h3>默认规则</h3>
                <div className="pow-default"><div>生命上限<b>体质 × 20</b></div><div>蓝量上限<b>智力 × 15</b></div></div>
                <small>装备、技能与真实属性倍率照常计算。切回默认会停用额外能量、形态和技能绑定，保留上次保存的自定义方案。</small>
                <button type="button" className="pow-add" onClick={()=>patch({enabled:true})}>切换到自定义</button>
              </>:tab===0?<ResourcesEditor {...props}/>:tab===1?<FormsEditor {...props}/>:<LinksEditor {...props}/>}
            </div>
          </main>
        </div>
        <footer className="pow-foot">
          <span role="status" className={error?'pow-warn':''}>{discard?'放弃未保存的修改？':error||reason||'保存后生效 · 不消耗 AI 次数'}</span>
          {discard?<><button type="button" onClick={()=>ask(false)}>继续编辑</button><button type="button" className="pow-danger" onClick={close}>放弃修改</button></>:
            <><button type="button" onClick={leave}>取消</button><button type="button" className="pow-primary" disabled={!!reason} onClick={apply}>保存设置</button></>}
        </footer>
      </div>
    </dialog>,document.body);
}

export function PowerStrip({blocked}:{blocked:boolean}){
  const rows=useResource(s=>s.resources);
  const p=useResource(s=>s.power);
  const battle=useCombat(s=>!!s.battle?.active);
  useMp(s=>s.status);
  const [selected,pick]=useState('');
  const [warning,report]=useState('');
  const [expand,show]=useState(false);
  const system=powerCombat();
  const now=p?.forms.find(f=>f.id===system.activeId);
  const choice=system.forms.find(f=>f.id===(now?.id||selected))??system.forms[0];
  const rules=p?.forms.find(f=>f.id===choice?.id);
  const highlight=rules?.fuel;
  const styleId=now?.styleId??p?.styleId;
  const primary=rows.find(r=>r.id===highlight);
  const label=usePlayer(s=>highlight==='@hp'?s.profile.hpLabel||'生命 HP':highlight==='@ep'?s.profile.epLabel||'蓝量 EP':'');
  const list=primary?[primary,...rows.filter(r=>r!==primary)]:rows;
  const visible=expand?list:list.slice(0,2);
  const reason=blocked?'回合结算中':battle?'请在战斗面板操作':!now?choice?.reason:'';
  const act=()=>{if(choice&&!reason)report(changePowerForm(now?'':choice.id))};
  return <>
    {visible.map(r=><PowerMeter key={r.id} kind="resource" label={r.name} value={r.cur} max={playerResourceMax(r)}
      active={!!now&&highlight===r.id} styleId={styleId??0} mark={!now&&r.id===highlight?rules?.gate:undefined} color={r.tint}/>)}
    {list.length>2&&<button type="button" className="pow-sm" onClick={()=>show(v=>!v)}>{expand?'收起能量条':'更多能量 · '+(list.length-2)}</button>}
    {choice&&<section className="pow-strip">
      <div><select aria-label="选择形态" disabled={!!now} value={choice.id} onChange={e=>{pick(e.target.value);report('')}}>
        {system.forms.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
      <button type="button" onClick={act} disabled={!!reason}>{now?'解除':'开启'}</button></div>
      <small>{warning||reason||(now?'生效中 · 攻击 +'+now.attackPct+'% / 防御 +'+now.defensePct+'%':
        (rules?.mode==='heat'?'启动增加 ':'启动消耗 ')+(rules?.cost||0)+' · '+(primary?.name||label))}</small>
      {now&&<small>{now.duration?'剩余 '+(now.duration-(p?.elapsed??0))+' 次 · ':''}每次{now.mode==='heat'?'增加':'消耗'} {now.upkeep} {primary?.name||label}</small>}
      {now?.appearance&&<details><summary>形态外观</summary>{now.appearance}</details>}
    </section>}
  </>;
}
