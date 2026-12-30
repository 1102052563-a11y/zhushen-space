import { createContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { finishLabel } from '../systems/completionStatus';
import { generationLog, generationProblem, needsGenerationAttention, type GenerationEvent } from '../systems/generationDiagnostics';
import './GenerationDiagnostics.css';

const open = 'lunhui:generation-log';
const clock = (e: GenerationEvent) => new Date(e.at).toLocaleTimeString('zh-CN', { hour12: false });
function state(e: GenerationEvent, short = false) {
  if (e.mvuResult) return e.mvuResult;
  if (e.localFallback === 'applied') return '已退回本地';
  if (e.localFallback === 'pending') return '等待判定';
  if (e.recovered) return short ? '已恢复' : '重试已恢复';
  if (e.problem) return short ? '失败' : e.stage + '失败';
  if (e.repairs?.length) return short ? '已修复' : '已本地修复';
  return short ? '收到' : '收到回复';
}
const useLog = () => useSyncExternalStore(generationLog.subscribe, generationLog.snapshot, generationLog.snapshot);
const reviewText = (e: GenerationEvent) => e.review?.length ? ['核对摘要', ...e.review].join('\n') : '';

export function GenerationLogButton() {
  const failures = useLog().filter(needsGenerationAttention).length;
  return <button type="button" title="查看本次运行的失败原因与模型返回" className="gen-open"
    onClick={() => window.dispatchEvent(new CustomEvent(open))}>
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round">
      <path d="M4 2.5h12v15H4ZM7 6h6M7 10h6M7 14h3"/>
    </svg>生成记录{failures > 0 && <b>{failures}</b>}
  </button>;
}

function LogDetail({ event }: { event: GenerationEvent }) {
  const [copy, setCopy] = useState('');
  const resolved = event.mvuResult === '已由 AI 修复' || event.mvuResult === '重算已通过';
  const meta = [clock(event), event.model, event.status && 'HTTP ' + event.status, event.attempt && '第 ' + event.attempt + ' 次',
    finishLabel(event.finish), event.ms != null ? (event.ms/1000).toFixed(2)+' 秒' : ''].filter(Boolean).join('  ·  ');
  const output = event.mvuCode ?? event.reply;
  const pending = event.mvuResult === '已修复所选项' ? '其余待核对项请在「MVU 结算」中查看。' : '';
  const summary = [event.label,meta,state(event),event.problem,event.repairs?.join('、'),reviewText(event),pending,output].filter(Boolean).join('\n');
  return <article className="gen-detail">
    <div className="gen-name"><strong>{event.label}</strong><span>{state(event)}</span></div>
    <div className="gen-meta">{meta}</div>
    {event.problem && <div className="gen-error"><h3>{event.mvuResult === '部分应用' ? '待核对项' : resolved ? '原始报错' : '失败原因'}</h3>
      <p>{event.problem}</p><small>{event.localFallback === 'applied'
        ? '本次行动已按本地规则判定。' + event.hint
        : resolved ? '后续更新已通过校验并写入本楼。'
        : event.recovered ? '同一请求后续已收到回复。' : event.hint}</small>
    </div>}
    {!!event.repairs?.length && <section className="gen-error gen-repairs">
      <h3>{event.problem ? '失败前已尝试的本地修复' : '本地自动修复'}</h3>
      <ul>{event.repairs.map(note => <li key={note}>{note}</li>)}</ul>
      <small>未为这次格式修复调用模型。实际变更以回合记录为准。</small>
    </section>}
    {!!event.review?.length && <section className="gen-review my-4 rounded-lg border border-[var(--gd-line)] bg-[var(--gd-panel)] px-4 py-3 select-text">
      <h3 className="font-semibold text-[var(--gd-accent)]">核对摘要</h3>
      <ul className="mt-2 list-disc pl-5">{event.review.map(note => <li key={note}>{note}</li>)}</ul>
    </section>}
    <div className="gen-caption"><h3>{event.mvuCode ? '修复后合并代码' : '实际返回' + (event.shortened ? ' · 已截取首尾' : '')}</h3>
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(summary); setCopy('已复制'); }
        catch { setCopy('请选中文字复制'); }
      }}>{copy || '复制记录'}</button></div>
    {event.mvuCode && <p className="gen-merged">已按原顺序合并正确操作与本次修正。{pending}</p>}
    {output ? <pre dir="auto" translate="no" className="notranslate">{output}</pre> :
      <p className="gen-none">{event.media ? '生成记录仅保留核对信息，不保存媒体或向量数据。'
        : event.status ? '响应为空，或没有可展示的文本。' : '没有收到可展示的响应。'}</p>}
    {event.mvuCode && event.reply && <details className="gen-raw">
      <summary>查看模型原始返回{event.shortened ? ' · 已截取首尾' : ''}</summary>
      <pre dir="auto" translate="no" className="notranslate">{event.reply}</pre>
    </details>}
  </article>;
}

function History({ initial, close }: { initial: number; close(): void }) {
  const logs = useLog();
  const ref = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState(initial);
  const [filter, change] = useState<'failed'|'fixed'|'all'>(logs.some(needsGenerationAttention) && !logs[0]?.mvuResult ? 'failed' : 'all');
  const [query, search] = useState('');
  const [confirming, confirm] = useState(false);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const entries = logs.filter(e => (filter === 'all' || (filter === 'fixed' ? !e.problem && (e.repairs?.length || e.mvuResult?.startsWith('已修复')) : e.problem))
    && [e.label,e.model,e.status,state(e),e.problem,e.repairs,reviewText(e)].join(' ').toLowerCase().includes(query.toLowerCase().trim()));
  const current = entries.find(e => e.id === selected) ?? entries[0];
  return <dialog className="gen-dialog" aria-label="生成记录" ref={ref} onCancel={close}
    onClick={e => { if (e.target === ref.current) close(); }} onKeyDown={e => e.stopPropagation()}>
    <div className="gen-frame">
      <header><h2>生成记录</h2>
        <div>{confirming ? <><button onClick={()=>{ generationLog.clear(); confirm(false); }}>确认清空记录</button>
          <button onClick={()=>confirm(false)}>取消</button></> : <button disabled={!logs.length} onClick={()=>confirm(true)}>清空记录</button>}
          <button aria-label="关闭生成记录" onClick={close}>✕</button></div></header>
      <div className="gen-filters">
        <button aria-pressed={filter==='failed'} onClick={()=>change('failed')}>{logs.some(e => e.mvuResult) ? '待核对与失败' : '失败尝试'} {logs.filter(e=>e.problem).length}</button>
        <button aria-pressed={filter==='fixed'} onClick={()=>change('fixed')}>已修复</button>
        <button aria-pressed={filter==='all'} onClick={()=>change('all')}>全部</button>
        <input value={query} onChange={e=>search(e.target.value)} type="search" aria-label="搜索生成记录" placeholder="功能、模型、状态码或摘要" />
      </div>
      {current ? <div className="gen-split">
        <div className="gen-list" role="group" aria-label="生成请求">
          {entries.map(e => <button key={e.id} aria-pressed={current.id===e.id} onClick={()=>select(e.id)}>
            <strong>{e.label}</strong><small>{clock(e)} · {e.status || e.stage} · {state(e, true)}</small>
          </button>)}
        </div>
        <LogDetail event={current} key={current.id}/>
      </div> : <p className="gen-none">{query ? '没有匹配的生成记录' : filter==='failed' ? '暂时没有失败记录' : filter==='fixed' ? '暂时没有修复记录' : '本次运行还没有生成记录'}</p>}
      <footer>仅在本次运行保留近期记录，刷新后清空。已过滤常见密钥、媒体和推理字段。分享前请检查剧情隐私。</footer>
    </div>
  </dialog>;
}

// 模态面板可为失败提示预留位置，避免浮层遮住面板的关闭和切换按钮。
export const GenerationNoticeTarget = createContext<(node: HTMLDivElement | null) => void>(() => {});

export function GenerationDiagnostics({ target }: { target?: HTMLDivElement | null }) {
  const logs = useLog();
  const [active, setActive] = useState<number>();
  const [dismissed, dismiss] = useState(0);
  const latest = logs.find(needsGenerationAttention);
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
  const problem = generationProblem(latest.problem);
  const showStatus = latest.status && latest.status >= 400 && !problem.includes('HTTP ' + latest.status);
  // 正文接口错误在本轮下方持续显示，浮窗只补处理建议。
  const inline = latest.label === '正文生成' && /^HTTP [45]\d{2}\b/.test(problem) && !!latest.hint;
  const toast = <div className="gen-toast" role="status">
    <button onClick={()=>setActive(latest.id)}>
      <strong>{latest.label} · {state(latest)}{showStatus ? ' · '+latest.status : ''}</strong>
      {!inline && <span>{problem}</span>}
      {latest.hint && <small>{latest.hint}</small>}
      <b>查看生成记录 ›</b>
    </button>
    <button aria-label="收起生成失败提示" onClick={()=>dismiss(latest.id)}>✕</button>
  </div>;
  return target ? createPortal(toast, target) : toast;
}
