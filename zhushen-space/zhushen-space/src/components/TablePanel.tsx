import { useRef, useState } from 'react';
import { detail, inspire, seePlan, supportLabel, talkDetail, throwPlan,
  type Receipt, type Support, type TablePlan } from '../systems/tableDesk';
import type { TableResult } from '../systems/tableRules';
import './TablePanel.css';
import './SettlementReports.css';

const signed=(n:number)=>n>=0?'+'+n:String(n);
const formula=(r:TableResult)=>r.breakdown.map(t=>t.label+' '+signed(t.value)).join('　');
const edge={norm:'普通',adv:'优势 · 取高',dis:'劣势 · 取低'};
const source={local:'本地识别',ai:'AI 识别',fallback:'本地回退',choice:'D20 候选行动'};
function DiceMark({value,active}:{value:string;active?:boolean}){
  return <svg aria-hidden="true" className={'tp-die'+(active?' thrown':'')} viewBox="0 0 104 110">
    <path d="M52 3 98 29V81L52 107 6 81V29Z" fill="#193347" stroke="currentColor" strokeWidth="2"/>
    <path d="M52 3 52 24 98 29 77 72 98 81 52 94 52 107 52 94 6 81 27 72 6 29 52 24Z" stroke="currentColor" fill="#102636" strokeLinejoin="round"/>
    <path d="M52 24 27 72 77 72Z M27 72 52 94 77 72" stroke="currentColor" fill="#21455b"/>
    <text x="52" y="64" textAnchor="middle" fill="#fff3ce" fontSize="22" fontFamily="Georgia,serif" fontWeight="bold">{value}</text>
  </svg>;
}

export function ReceiptView({receipt:c}:{receipt:Receipt}){
  const r=c.result;
  const rolled=r.dice.length>0;
  const outcome=[r.outcome,r.social?.grade&&r.social.grade!==r.outcome&&r.social.grade!=='待定'?'交涉'+r.social.grade:''].filter(Boolean).join(' · ');
  return <section className="tp tp-receipt" data-success={r.success} data-settle-report="table" data-roll-tone={r.success?'yes':'no'}>
    <div className="tp-line"><b>{c.name}{r.intent.target?' → '+r.intent.target:''}</b><span>{rolled||r.passive?r.skill+' · '+edge[r.edge]:'免掷'}</span></div>
    <div className="tp-action">{r.intent.action}</div>
    <div className="tp-out">
      {rolled && (r.dice.length > 1 ? <div className="tp-pair" aria-hidden="true">
        {r.dice.map((n,i)=><div key={i} data-chosen={n===r.chosen}><DiceMark value={String(n)} active/></div>)}
      </div> : <DiceMark key={c.draws.length} value={String(r.chosen)} active/>)}
      <div><strong>{outcome}</strong>
        {(rolled||r.passive)&&<div>{detail(r)}</div>}
        <div className="tp-faint">{formula(r)}</div>
      </div>
    </div>
    {r.social?.kind==='long'&&<div className="tp-talk">{talkDetail(r)}</div>}
    <div className="tp-effect">{r.consequence}</div>
    {supportLabel(c)&&<div className="tp-faint">{supportLabel(c)}</div>}
    {r.reason&&r.reason!==r.consequence&&<div className="tp-faint">{r.reason}</div>}
    {!!c.draws.length&&<div className="tp-ledger">{c.draws.map(d=><span key={d.label} title={d.purpose}>{d.label} <b>{d.value}</b></span>)}</div>}
  </section>;
}
type Props={plans:TablePlan[];onCancel?:()=>void;onConfirm?:(values:Receipt[])=>void;confirmLabel?:string;onStart?:()=>void};
export default function TablePanel({plans,onCancel,onConfirm,confirmLabel='确认并续写',onStart}:Props){
  const [receipts,show]=useState<Receipt[]>([]);
  const [support,update]=useState<Support>({});
  const count=receipts.length;
  const gate=useRef(0);
  const replacing=useRef(false);
  const p=plans[count];
  const r=p&&seePlan(p,support);
  const spent=receipts.some(c=>c.inspiration);
  const used=(name?:string)=>!!name&&receipts.some(c=>c.helper===name||c.guide===name);
  function settle(){
    if(!p||gate.current!==count)return;
    const next=throwPlan(p,support,receipts.flatMap(c=>c.draws));
    gate.current++;
    onStart?.();
    show([...receipts,next]);
    update({});
  }
  function replace(index:number){
    if(spent||replacing.current||gate.current!==count)return;
    replacing.current=true;
    const i=count-1;
    const next=inspire(plans[i],receipts[i],index,receipts.flatMap(c=>c.draws));
    show([...receipts.slice(0,i),next]);
  }
  const before=r?.social?.before;
  return <div className="tp-stack">
    <div aria-live="polite">{receipts.map((c,i)=><div key={i}>
      <ReceiptView receipt={c}/>
      {plans[i].inspiration&&!spent&&i===count-1&&c.result.dice.length>0&&
        <div className="tp tp-inspire">
          <span>英雄激励 · 重投一枚，必须接受新点数</span>
          <div className="tp-row">{c.result.dice.map((d,j)=><button type="button" key={j} onClick={()=>replace(j)}>重投 {c.draws[j+(c.result.rerolledPair?2:0)]?.label}（{d}）</button>)}</div>
        </div>}
    </div>)}</div>
    {p&&r&&<div className="tp tp-preview">
      <div className="tp-line"><span>{p.name}　{p.intent.target?'→ '+p.intent.target:''}</span><small>{source[p.source]} {plans.length>1&&(count+1)+' / '+plans.length}</small></div>
      <div className="tp-action">{p.intent.action}</div>
      {r.outcome==='pending'?<>
        <div className="tp-stats">
          <div><span>{r.abilityLabel} · Lv.{r.level}</span><b>{r.skill}</b></div>
          <div><span>难度</span><b>DC {r.dc}</b></div>
          <div><span>总加值</span><b>{signed(r.modifier)}{support.guidance?' + D4':''}</b></div>
          <div><span>通过率</span><b>{Number(r.chance.toFixed(2))}%</b></div>
        </div>
        <div className="tp-faint">{formula(r)}{!r.proficiency?'　无熟练加值':''}</div>
        {r.luckyPair&&<div className="tp-faint">幸运护佑生效 · 双一自动重掷一次</div>}
        <div className="tp-faint">{r.reason}</div>
        {before&&<div className="tp-talk">长交涉　兴趣 {before.interest}/5 · 耐心 {before.patience}/3{r.social?.hitMotive?' · 切中动机':''}</div>}
        <div className="tp-risk">{before?'只判定本条论点。耐心耗尽时按兴趣决定最终结果。':<><div><b>成功</b>{p.intent.good}</div><div><b>失败</b>{p.intent.bad}</div></>}</div>
        {(p.helper||p.guide)&&<div className="tp-row">
          {p.helper&&!used(p.helper)&&<label><input type="checkbox" checked={!!support.help} onChange={e=>update({...support,help:e.target.checked,guidance:p.helper===p.guide?false:support.guidance})}/>{p.helper} 协助</label>}
          {p.guide&&!used(p.guide)&&<label><input type="checkbox" checked={!!support.guidance} onChange={e=>update({...support,guidance:e.target.checked,help:p.helper===p.guide?false:support.help})}/>{p.guide} 神导术 +D4</label>}
        </div>}
        <div className="tp-cast"><DiceMark value="20"/><div>
          <div className="tp-faint">{edge[r.edge]} · {r.edge==='norm'?'1D20':'2D20'} {p.inspiration&&!spent?' · 激励可用':''}</div>
          <button className="tp-primary" type="button" onClick={settle}>掷出 D20</button>
        </div></div>
      </>:<>
        <b>{r.outcome}{r.passive?' · '+r.skill+' · '+detail(r):''}</b>
        {r.reason!==r.consequence&&<div className="tp-faint">{r.reason}</div>}<div>{r.consequence}</div>
        <button type="button" onClick={settle}>确认免掷</button>
      </>}
    </div>}
    <div className="tp tp-actions">
      {!count&&onCancel&&<button type="button" onClick={onCancel}>取消行动</button>}
      {!p&&onConfirm&&<button type="button" className="tp-primary" onClick={()=>onConfirm(receipts)}>{confirmLabel}</button>}
    </div>
  </div>;
}
