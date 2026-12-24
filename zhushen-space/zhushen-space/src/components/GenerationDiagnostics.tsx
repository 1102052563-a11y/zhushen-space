import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { generationLog, type GenerationEvent } from '../systems/generationDiagnostics';
import './GenerationDiagnostics.css';

const open = 'lunhui:generation-log';
const clock = (e: GenerationEvent) => new Date(e.at).toLocaleTimeString('zh-CN', { hour12: false });
const state = (e: GenerationEvent) => e.recovered ? '重试已恢复' : e.problem ? e.stage + '失败' : e.repairs?.length ? '已本地修复' : '收到回复';
const useLog = () => useSyncExternalStore(generationLog.subscribe, generationLog.snapshot, generationLog.snapshot);

export function GenerationLogButton() {
  const failures = useLog().filter(e => e.problem && !e.recovered).length;
  return <button type="button" title="查看本次运行的失败原因与模型返回" className="gen-open"
    onClick={() => window.dispatchEvent(new CustomEvent(open))}>
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round">
      <path d="M4 2.5h12v15H4ZM7 6h6M7 10h6M7 14h3"/>
    </svg>生成记录{failures > 0 && <b>{failures}</b>}
  </button>;
}

function LogDetail({ event }: { event: GenerationEvent }) {
  const [copy, setCopy] = useState('');
  const meta = [clock(event), event.model, event.status && 'HTTP ' + event.status, event.attempt && '第 ' + event.attempt + ' 次',
    event.ms != null ? (event.ms/1000).toFixed(2)+' 秒' : ''].filter(Boolean).join('  ·  ');
  const summary = [event.label,meta,state(event),event.problem,event.repairs?.join('、'),event.reply].filter(Boolean).join('\n');
  return <article className="gen-detail">
    <div className="gen-name"><strong>{event.label}</strong><span>{state(event)}</span></div>
    <div className="gen-meta">{meta}</div>
    {event.problem && <div className="gen-error"><h3>失败原因</h3>
      <p>{event.problem}</p><small>{event.recovered ? '同一请求后续已收到回复。' : event.hint}</small>
    </div>}
    {!!event.repairs?.length && <section className="gen-error gen-repairs">
      <h3>{event.problem ? '失败前已尝试的本地修复' : '本地自动修复'}</h3>
      <ul>{event.repairs.map(note => <li key={note}>{note}</li>)}</ul>
      <small>未为这次格式修复调用模型。下方保留修复前的返回，实际变更以回合记录为准。</small>
    </section>}
    <div className="gen-caption"><h3>实际返回{event.shortened ? ' · 已截取首尾' : ''}</h3>
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(summary); setCopy('已复制'); }
        catch { setCopy('请选中文字复制'); }
      }}>{copy || '复制记录'}</button></div>
    {event.reply ? <pre dir="auto" translate="no" className="notranslate">{event.reply}</pre> :
      <p className="gen-none">{event.status ? '响应为空，或没有可展示的文本。' : '没有收到可展示的响应。'}</p>}
  </article>;
}

function History({ initial, close }: { initial: number; close(): void }) {
  const logs = useLog();
  const ref = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState(initial);
  const [filter, change] = useState<'failed'|'fixed'|'all'>(logs.some(e => e.problem) ? 'failed' : 'all');
  const [query, search] = useState('');
  const [confirming, confirm] = useState(false);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const entries = logs.filter(e => (filter === 'all' || (filter === 'fixed' ? !e.problem && e.repairs?.length : e.problem))
    && [e.label,e.model,e.status,e.problem,e.repairs].join(' ').toLowerCase().includes(query.toLowerCase().trim()));
  const current = entries.find(e => e.id === selected) ?? entries[0];
  return <dialog className="gen-dialog" aria-label="生成记录" ref={ref} onCancel={close}
    onClick={e => { if (e.target === ref.current) close(); }} onKeyDown={e => e.stopPropagation()}>
    <div className="gen-frame">
      <header><h2>生成记录</h2>
        <div>{confirming ? <><button onClick={()=>{ generationLog.clear(); confirm(false); }}>确认清空记录</button>
          <button onClick={()=>confirm(false)}>取消</button></> : <button disabled={!logs.length} onClick={()=>confirm(true)}>清空记录</button>}
          <button aria-label="关闭生成记录" onClick={close}>✕</button></div></header>
      <div className="gen-filters">
        <button aria-pressed={filter==='failed'} onClick={()=>change('failed')}>失败尝试 {logs.filter(e=>e.problem).length}</button>
        <button aria-pressed={filter==='fixed'} onClick={()=>change('fixed')}>已修复</button>
        <button aria-pressed={filter==='all'} onClick={()=>change('all')}>全部</button>
        <input value={query} onChange={e=>search(e.target.value)} type="search" aria-label="搜索生成记录" placeholder="功能、模型或状态码" />
      </div>
      {current ? <div className="gen-split">
        <div className="gen-list" role="group" aria-label="生成请求">
          {entries.map(e => <button key={e.id} aria-pressed={current.id===e.id} onClick={()=>select(e.id)}>
            <strong>{e.label}</strong><small>{clock(e)} · {e.status || e.stage} · {e.recovered ? '已恢复' : e.problem ? '失败' : e.repairs?.length ? '已修复' : '收到'}</small>
          </button>)}
        </div>
        <LogDetail event={current} key={current.id}/>
      </div> : <p className="gen-none">{query ? '没有匹配的生成记录' : filter==='failed' ? '暂时没有失败记录' : filter==='fixed' ? '暂时没有本地修复记录' : '本次运行还没有生成记录'}</p>}
      <footer>仅在本次运行保留近期记录，刷新后清空。已过滤常见密钥、媒体和推理字段。分享前请检查剧情隐私。</footer>
    </div>
  </dialog>;
}

export function GenerationDiagnostics() {
  const logs = useLog();
  const [active, setActive] = useState<number>();
  const [dismissed, dismiss] = useState(0);
  const latest = logs.find(e=>e.problem && !e.recovered);
  const id = latest?.id;
  useEffect(() => {
    const show = () => setActive(0);
    window.addEventListener(open,show);
    return () => window.removeEventListener(open,show);
  }, []);
  useEffect(() => {
    if (!id || active !== undefined) return;
    const t = window.setTimeout(()=>dismiss(id),12000);
    return () => clearTimeout(t);
  }, [id,active]);
  if (active !== undefined) return <History initial={active} close={()=>{dismiss(id ?? 0);setActive(undefined);}} />;
  if (!latest || latest.id===dismissed) return null;
  return <div className="gen-toast" role="status">
    <button onClick={()=>setActive(latest.id)}>
      <strong>{latest.label} · {state(latest)}{latest.status ? ' · '+latest.status : ''}</strong>
      <span>{latest.problem}</span>
      <small>{latest.reply ? '返回「'+latest.reply.trim().slice(0,100)+'」' : '无可展示的返回文本'}</small>
      <b>查看生成记录 ›</b>
    </button>
    <button aria-label="收起生成失败提示" onClick={()=>dismiss(latest.id)}>✕</button>
  </div>;
}
