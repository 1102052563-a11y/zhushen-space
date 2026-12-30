import { useState } from 'react';
import { useAdvisor } from '../store/advisorStore';
import type { CodexEntry } from '../systems/worldCodexContext';
import type { PanelId } from '../systems/panelNavigation';
import type { Journal } from '../store/worldCodexStore';
import { Citations, labels } from './WorldCodexResearch';
import type { Article } from '../store/codexLibraryStore';
import GameGlyph from './GameGlyph';

type Props = {
  entry:CodexEntry; all:CodexEntry[]; journal:Journal;
  article?:Article; hasRun:boolean; work:string;
  toggleStar():void; editNote?():void; remove?():void;
  open:(p:PanelId|'story',id?:string)=>void;
  update:(patch:Partial<Journal>)=>void;
  ask:(question:string,chapter?:boolean)=>void;
  follow:(id:string)=>void;
  goBack:()=>void;
};

function Prose({ text }:{text:string}) {
  return <div className="wc-prose">{text.split(/\r?\n/).map((line,i) => {
    const clean = line.trim().replace(/^#{1,6}\s*/, '').replace(/^[-*]\s+/,'• ');
    if (!clean) return null;
    return <p key={i} className={/^#{1,6}\s/.test(line.trim())?'wc-sub':''}>{clean.split(/\*\*(.*?)\*\*/).map((t,j) =>
      j%2 ? <strong key={j}>{t}</strong> : t)}</p>;
  })}</div>;
}

export default function WorldCodexEntry({entry:e, all, journal, article, work, hasRun, toggleStar, editNote, remove, open, update, ask, follow, goBack}:Props) {
  const mark = journal.marks?.[e.id];
  const [editing,setEditing] = useState(false);
  const [status,setStatus] = useState(mark?.state || e.change || '无法判断');
  const [evidence,setEvidence] = useState(mark?.evidence || '');
  const star = journal.stars.includes(e.id);
  const plot = e.key === 'key_plot_points';
  const peers = e.key==='notes' ? [] : all.filter(x => x.id !== e.id && x.title === e.title && x.source !== e.source && x.key !== 'notes'
    && (x.key===e.key || (x.key==='run' && !e.comparison) || e.key==='run'));
  const sections = e.key==='canon_characters_bio' ?
    e.body.split(/\n|[；｜|]/).filter(t => /幼年|童年|初登场|初期|前期|中期|后期|全盛|结局|晚年|最终|时期/.test(t)) : [];
  const [period,setPeriod] = useState(-1);
  const draft = () => {
    const a = useAdvisor.getState();
    const question = '请结合本局时间、已知情报和我的实力分析《'+work+'》的「'+e.title+'」，比较风险、收益和可行性。以下为百科参考，不能视为本局事实。\n'+e.body.slice(0,900);
    a.setDraft([a.draft.trimEnd(),question].filter(Boolean).join('\n\n'));
    open('advisor');
  };
  return <section className="wc-detail">
    <div className="wc-line">
      <button onClick={goBack}><GameGlyph name="back" />返回列表</button>
      <button aria-pressed={star} onClick={toggleStar}>{star?'★ 已收藏':'☆ 收藏词条'}</button>
    </div>
    <small>{labels[e.key]}　/　{e.source}</small>
    <h2>{e.title}</h2>
    {!!e.aliases?.length && <p className="wc-hint">别名　{e.aliases.join('、')}</p>}
    <div className="wc-row">{[...new Set([e.category,e.faction,e.stage,...e.tags||[],e.change])].filter(Boolean).map(t=><span key={t} className="wc-tag">{t}</span>)}</div>
    {sections.length>1 && <div className="wc-row">
      <select aria-label="人物时期" value={period} onChange={ev=>setPeriod(Number(ev.target.value))}>
        <option value="-1">全部时期</option>{sections.map((s,i)=><option key={i} value={i}>{s.replace(/\*/g,'').slice(0,28)}</option>)}
      </select>
    </div>}
    <Prose text={sections[period] || e.body} />
    {article && <Citations article={article} />}
    {e.condition && <div className="wc-compare"><h4>前置条件</h4>{e.condition}</div>}
    {e.comparison && <div className="wc-compare"><h4>本局对照</h4>{e.comparison}</div>}
    {peers.map(p=><div className="wc-compare" key={p.id}><h4>{p.source}</h4><Prose text={p.body} />
      <button onClick={()=>follow(p.id)}>查看对应词条</button></div>)}
    {mark && <div className="wc-compare"><h4>玩家标记 · {mark.state}</h4>{mark.evidence}</div>}
    {e.turn!=null && <p className="wc-hint">本局第 {e.turn} 回合</p>}
    {plot && <div className="wc-row">
      <button onClick={()=>update({through:journal.through===e.id?undefined:e.id})}>
        {journal.through===e.id?'清除阅读进度':'将本篇设为阅读进度'}</button>
      {hasRun && <button onClick={()=>setEditing(v=>!v)}>记录本局变化</button>}
      <button onClick={()=>ask(e.title,true)}>展开篇章查询</button>
    </div>}
    {editing && <div className="wc-write">
      <select aria-label="本局事件状态" value={status} onChange={ev=>setStatus(ev.target.value)}>
        {['原著一致','已改变','条件变化','尚未发生','无法判断'].map(t=><option key={t}>{t}</option>)}
      </select>
      <textarea aria-label="变化依据" placeholder="记录发生变化的回合、原因和已确认的结果" rows={3} maxLength={2000} value={evidence} onChange={ev=>setEvidence(ev.target.value)} />
      <div className="wc-row">
        <button disabled={!evidence.trim()} onClick={()=>{update({marks:{...journal.marks,[e.id]:{state:status,evidence:evidence.trim()}}});setEditing(false);}}>保存本局标记</button>
        {mark && <button onClick={()=>{const marks={...journal.marks};delete marks[e.id];update({marks});setEditing(false);}}>清除标记</button>}
      </div>
    </div>}
    <div className="wc-row wc-links">
      {e.target && <button onClick={()=>open(e.target!.panel,e.target!.id)}>{e.target.label} ↗</button>}
      {e.messageId!=null && <button onClick={()=>open('story',String(e.messageId))}>查看对应正文</button>}
      {e.key==='power_system' && <><button onClick={()=>open('loadout')}>我的体系</button><button onClick={()=>open('skillTree')}>技能树</button><button onClick={()=>open('subProf')}>副职业</button></>}
      <button onClick={()=>ask(e.title)}>专项查询</button>
      {hasRun && <button onClick={draft}>带到参谋草稿</button>}
      {editNote && <button onClick={editNote}>修订与历史</button>}
      {remove && <button onClick={remove}>删除笔记</button>}
    </div>
  </section>;
}
