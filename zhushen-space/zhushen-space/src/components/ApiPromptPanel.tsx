import { useEffect, useMemo, useState } from 'react';
import { DEBUG_LOG_MIB, useApiDebugLog, type ApiCallLog } from '../systems/apiDebugLog';

import { formatPrompt } from '../systems/narrativeDiagnostics';
import { PreviewText } from './PreviewText';

const tok = (s: string) => Math.round((s || '').length / 3.5);
const fmtTime = (ts: number) => new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });

/* 开发者 · API 调试台：分选项卡浏览每一次 API 调用（正文 + 所有演化阶段/功能）的
   输入（正文带结构化分段：预设块/后历史/深度注入…；其他显示原始消息含聊天记录）+ 返回。
   左栏＝调用列表（选项卡），右栏＝该调用的紧凑可展开卡片。数据来自全局 apiDebugLog。 */
export default function ApiPromptPanel({ onClose }: { onClose: () => void }) {
  const calls = useApiDebugLog((s) => s.calls);
  const clear = useApiDebugLog((s) => s.clear);
  const capturing = useApiDebugLog((s) => s.capturing);
  const setCapturing = useApiDebugLog((s) => s.setCapturing);
  const [selId, setSelId] = useState<number | null>(null);
  const [copiedTag, setCopied] = useState<{ id: number; tag: string; failed: boolean }>();
  useEffect(() => {
    if (!copiedTag) return;
    const timer = setTimeout(() => setCopied(undefined), 1200);
    return () => clearTimeout(timer);
  }, [copiedTag]);
  const [view, setView] = useState<'parts' | 'raw'>('parts');
  const [showStats, setShowStats] = useState(false);

  const cur = calls.find((c) => c.id === selId) ?? calls[0];
  const copied = copiedTag && copiedTag.id === cur?.id ? copiedTag.tag : '';

  async function copy(text: string, tag: string) {
    if (!cur) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ id: cur.id, tag, failed: false });
    } catch {
      setCopied({ id: cur.id, tag: '', failed: true });
    }
  }

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex flex-col" onClick={onClose}>
      <div data-sheet="ApiPrompt" className="flex-1 flex flex-col max-w-6xl w-full mx-auto px-3 py-4 min-h-0" onClick={(e) => e.stopPropagation()}>

        {/* 标题栏 */}
        <div className="shrink-0 flex flex-wrap items-center gap-3 mb-2">
          <h2 className="text-lg font-bold text-slate-100">API 调试台</h2>
          <span className="text-[10px] font-mono text-god/60" title={`最多保留最近 60 条，按 ${DEBUG_LOG_MIB} MiB 文本预算淘汰旧记录。最新一条始终完整保留。`}>{calls.length} 条调用</span>
          <label className="text-[10px] font-mono text-dim flex items-center gap-1 cursor-pointer select-none">
            <input type="checkbox" checked={capturing} onChange={(e) => setCapturing(e.target.checked)} /> 捕获
          </label>
          <button onClick={clear} className="text-[10px] font-mono px-2 py-0.5 border border-edge rounded text-dim hover:text-slate-200 transition-colors">清空</button>
          <button onClick={() => setShowStats((v) => !v)}
            className={`text-[10px] font-mono px-2 py-0.5 border rounded transition-colors ${showStats ? 'border-god/50 text-god bg-god/10' : 'border-edge text-dim hover:text-slate-200'}`}>
            📊 消耗排行
          </button>
          <span className="ml-auto text-[10px] text-dim/60 hidden sm:inline">正文＝结构化分段 · 其他阶段＝原始消息+返回</span>
          <button onClick={onClose} className="text-[11px] font-mono px-3 py-1 border border-edge rounded text-dim hover:text-slate-200 transition-colors">← 返回</button>
        </div>

        {/* 📊 按来源聚合的消耗排行（借鉴 SoulLink 思想·最近 {CAP} 条环形窗口）：谁在吃 token 一眼看穿 */}
        {copiedTag?.failed && copiedTag.id === cur?.id && <div role="status" className="text-amber-300 text-xs">复制失败，请手动选择文本复制。</div>}
        {showStats && <StatsBar calls={calls} />}

        <div className="flex-1 min-h-0 flex flex-col sm:flex-row gap-2">
          {/* 左：调用列表（选项卡） */}
          <div className="flex sm:block w-full sm:w-52 shrink-0 overflow-auto rounded-lg border border-edge bg-panel/40 p-1.5 gap-1 sm:space-y-1 max-sm:max-h-[17dvh]">
            {calls.length === 0 && <div className="text-center text-dim text-[11px] py-8 leading-relaxed">还没有调用<br />发一条消息 / 跑个演化阶段试试</div>}
            {calls.map((c) => {
              const active = cur?.id === c.id;
              return (
                <button key={c.id} onClick={() => setSelId(c.id)}
                  className={`w-40 shrink-0 sm:w-full text-left px-2 py-1.5 rounded text-[11px] transition-colors border ${active ? 'border-god/50 bg-god/10 text-slate-100' : 'border-transparent hover:bg-void/50 text-dim'}`}>
                  <div className="flex items-center gap-1.5">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${c.pending ? 'bg-amber-400 animate-pulse' : c.ok ? 'bg-emerald-400' : 'bg-rose-500'}`} />
                    <span className="flex-1 truncate font-semibold">{c.label}</span>
                  </div>
                  <div className="text-[9px] font-mono text-dim/70 mt-0.5">
                    {fmtTime(c.ts)} · {c.messages.length}条 · 入{fmtK(c.charsIn ?? 0)}字{c.charsOut != null ? `/出${fmtK(c.charsOut)}` : ''}
                    {c.usage?.total != null ? ` · ${fmtK(c.usage.total)}tok` : ''}
                    {c.timing ? ' · 全程 ' + elapsed(c.timing.totalMs) : c.ms != null ? ' · ' + c.ms + 'ms' : c.pending ? ' · …' : ''}
                  </div>
                </button>
              );
            })}
          </div>

          {/* 右：选中调用详情 */}
          <div className="flex-1 min-w-0 min-h-0 overflow-y-auto [overflow-wrap:anywhere] rounded-lg border border-edge bg-panel/40 p-2 space-y-1.5">
            {!cur && <div className="text-center text-dim text-sm py-16">选择一条调用查看其输入与返回</div>}
            {cur && (
              <>
                <div className="text-[10px] font-mono text-dim/70 px-1 pb-0.5 flex items-center gap-2 flex-wrap">
                  <span>{cur.label} · {fmtTime(cur.ts)} · {cur.pending ? '生成中…' : cur.timing?.aborted ? '已中止' : cur.ok ? '成功' : '失败'}
                    {!cur.timing && cur.ms != null && ` ${cur.ms}ms`}</span>
                  {cur.model && (
                    <span className="text-god/60">
                      {cur.model}{cur.host ? ` @ ${cur.host}` : ''}{(cur.attempt ?? 1) > 1 ? ` · 第${cur.attempt}条接口(前面的失败回退)` : ''}
                    </span>
                  )}
                  <span>
                    入{fmtK(cur.charsIn ?? 0)}字{cur.charsOut != null ? ` / 出${fmtK(cur.charsOut)}字` : ''}
                  </span>
                  {cur.usage ? (
                    <span className="break-words" title="缓存读取和推理只列明细，不另加到合计。横线表示接口未报告。">
                      {`用量（tokens） · 输入 ${cur.usage.prompt ?? '—'} · 输出 ${cur.usage.completion ?? '—'} · 合计 ${cur.usage.total ?? '—'}`}
                      {` · 缓存读取 ${cur.usage.cached ?? '—'} · 推理 ${cur.usage.reasoning ?? '—'}`}
                    </span>
                  ) : !cur.pending && <span>接口未报告用量</span>}
                  {/* 正文有结构化分段时给个切换：结构化 ⇄ 原始消息（实际发给模型的消息数组，一条不漏）。其他调用只有原始消息。 */}
                  {cur.parts ? (
                    <span className="inline-flex rounded border border-edge overflow-hidden ml-auto text-[10px]">
                      <button onClick={() => setView('parts')} className={`px-2 py-0.5 ${view === 'parts' ? 'bg-god/20 text-god' : 'text-dim hover:text-slate-200'}`}>结构化分段</button>
                      <button onClick={() => setView('raw')} className={`px-2 py-0.5 border-l border-edge ${view === 'raw' ? 'bg-god/20 text-god' : 'text-dim hover:text-slate-200'}`}>原始消息（实发 {cur.messages.length} 条）</button>
                    </span>
                  ) : <span className="ml-auto">原始消息 · {cur.messages.length} 条</span>}
                </div>
                {cur.timing && <NarrativeTimingPanel timing={cur.timing} />}
                {cur.parts && view === 'parts'
                  ? <>
                    {cur.parts.map((p, i) => <DbgCard key={cur.id + '-p' + i} label={p.label} role={p.role} content={p.content}
                      onCopy={copy} tag={'p' + i} copied={copied} defaultOpen={p.role === 'info' && p.label === '正文输入统计'} />)}
                    <DbgCard key={cur.id + '-all'} label="② 完整发送序列（全部消息）" role="all" content="" full={cur}
                      onCopy={copy} tag="all" copied={copied} />
                  </>
                  : cur.messages.map((m, i) => <DbgCard key={cur.id + '-m' + i} label={'#' + (i + 1) + ' · ' + m.role} role={m.role} content={m.content} onCopy={copy} tag={'m' + i} copied={copied} defaultOpen={cur.messages.length <= 3} />)}
                <DbgCard key={cur.id + '-response'} label="↩ 返回 response" role={cur.ok ? 'ok' : cur.pending ? '…' : 'error'}
                  content={cur.pending ? '（生成中…）' : cur.response || cur.error || '（空）'}
                  onCopy={copy} tag="resp" copied={copied} defaultOpen />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const fmtK = (n: number) => (n >= 10000 ? (n / 1000).toFixed(0) + 'k' : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n));

function elapsed(ms?: number) {
  if (ms == null) return '—';
  return ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' 秒';
}

function NarrativeTimingPanel({ timing }: { timing: NonNullable<ApiCallLog['timing']> }) {
  const { prepareMs, firstByteMs, reasoningMs, reasoningEndMs, visibleMs, totalMs, attempts } = timing;
  const startToText = prepareMs != null && visibleMs != null ? prepareMs + visibleMs : undefined;
  return (
    <section aria-label="正文耗时" className="rounded border border-god/40 bg-god/5 px-2.5 py-2 text-[11px] text-dim space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h3 className="text-xs font-semibold text-slate-200">正文耗时</h3>
        <span>请求 {attempts} 次</span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
        <span className="w-full sm:w-24 whitespace-nowrap text-slate-300">从发起生成算起</span>
        <span>发出请求 <b className="text-slate-200">{elapsed(prepareMs)}</b></span>
        <span>正文首字 <b className="text-god">{elapsed(startToText)}</b></span>
        <span>收完回复 <b className="text-slate-200">{elapsed(timing.storyCompleteMs)}</b></span>
        <span>正文请求总计 <b className="text-slate-200">{elapsed(totalMs)}</b></span>
        <span>结算完成 <b className="text-slate-200">{elapsed(timing.variablesMs)}</b></span>
        <span>操作解锁 <b className="text-slate-200">{elapsed(timing.readyMs)}</b></span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
        <span className="w-full sm:w-24 whitespace-nowrap text-slate-300">从首次请求算起</span>
        <span>首包 <b className="text-slate-200">{elapsed(firstByteMs)}</b></span>
        <span>首次推理信号 <b className="text-slate-200">{elapsed(reasoningMs)}</b></span>
        <span>推理结束信号 <b className="text-slate-200">{elapsed(reasoningEndMs)}</b></span>
        <span>正文首字 <b className="text-slate-200">{elapsed(visibleMs)}</b></span>
      </div>
      <p className="border-t border-edge/60 pt-1.5 leading-relaxed">首包可能只含心跳，正文首字以内容可见为准。推理结束时间取自上游结束标志，或根据推理后的首段普通文本推算。各项无需相加，「—」表示未检测到。</p>
    </section>
  );
}

/* 📊 按 label 聚合最近调用的消耗（环形窗口内）：输入字符量降序＝谁最烧一眼可见；
   tokens 列只有上游真给了 usage 才有数（多数中转不带，字符量是恒定可用的口径）。 */
function StatsBar({ calls }: { calls: ApiCallLog[] }) {
  const done = calls.filter((c) => !c.pending);
  const by = new Map<string, { n: number; fails: number; cin: number; cout: number; tok: number; ms: number }>();
  for (const c of done) {
    const g = by.get(c.label) ?? { n: 0, fails: 0, cin: 0, cout: 0, tok: 0, ms: 0 };
    g.n++; if (!c.ok) g.fails++;
    g.cin += c.charsIn ?? 0; g.cout += c.charsOut ?? 0; g.tok += c.usage?.total ?? 0; g.ms += c.ms ?? 0;
    by.set(c.label, g);
  }
  const rows = [...by.entries()].sort((a, b) => b[1].cin - a[1].cin).slice(0, 10);
  const tot = { cin: 0, cout: 0, tok: 0 };
  for (const [, g] of by) { tot.cin += g.cin; tot.cout += g.cout; tot.tok += g.tok; }
  return (
    <div className="shrink-0 max-h-[28dvh] overflow-y-auto mb-2 rounded-lg border border-edge bg-panel/40 px-3 py-2">
      <div className="text-[10px] font-mono text-dim/60 mb-1.5">
        窗口内 {done.length} 次调用 · 合计 入{fmtK(tot.cin)}字 / 出{fmtK(tot.cout)}字{tot.tok > 0 ? ` · ${fmtK(tot.tok)}tok(仅上游报了usage的)` : ''} · 按输入量降序——某阶段异常靠前＝检查它的注入/裁剪
      </div>
      {rows.length === 0
        ? <div className="text-[11px] font-mono text-dim/50 py-1">还没有完成的调用</div>
        : (
          <div className="overflow-x-auto">
            <table className="text-[10px] font-mono text-dim w-full min-w-[520px]">
              <thead><tr className="text-dim/50 text-left"><th className="pr-3 py-0.5 font-normal">来源</th><th className="pr-3 font-normal">次数</th><th className="pr-3 font-normal">入(字)</th><th className="pr-3 font-normal">出(字)</th><th className="pr-3 font-normal">tokens</th><th className="pr-3 font-normal">均耗时</th></tr></thead>
              <tbody>
                {rows.map(([label, g]) => (
                  <tr key={label} className="border-t border-edge/30">
                    <td className="pr-3 py-0.5 text-slate-300 truncate max-w-[180px]">{label}{g.fails > 0 ? <span className="text-rose-400/80">（败{g.fails}）</span> : null}</td>
                    <td className="pr-3">{g.n}</td>
                    <td className="pr-3 text-god/70">{fmtK(g.cin)}</td>
                    <td className="pr-3">{fmtK(g.cout)}</td>
                    <td className="pr-3">{g.tok > 0 ? fmtK(g.tok) : '—'}</td>
                    <td className="pr-3">{g.n ? Math.round(g.ms / g.n) + 'ms' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}

function DbgCard({ label, role, content, full, onCopy, tag, copied, defaultOpen }: {
  label: string; role: string; content: string; full?: ApiCallLog;
  onCopy: (t: string, tag: string) => void; tag: string; copied: string; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(!!defaultOpen);
  const rows = full?.messages;
  const preview = useMemo(() => open && rows ? formatPrompt(rows, true) : content, [open, rows, content]);
  const tk = full ? Math.round((full.charsIn ?? full.messages.reduce((n, m) => n + m.content.length, 0)) / 3.5) : tok(content);
  const isInj = label.startsWith('⚡');
  const isOv = role === 'info' || label.startsWith('📊');
  const isResp = label.startsWith('↩');
  const isTail = label.startsWith('📜');
  const isWb = label.startsWith('📚');
  const isPreset = label.startsWith('📦');
  const cls = isResp || isOv ? 'border-god/40 bg-god/5'
    : isInj ? 'border-emerald-500/40 bg-emerald-900/10'
    : isWb ? 'border-amber-500/40 bg-amber-900/10'
    : isPreset ? 'border-violet-500/40 bg-violet-900/10'
    : isTail ? 'border-sky-500/30 bg-sky-900/10'
    : 'border-edge bg-void/40';
  return (
    <div className={`rounded border ${cls}`}>
      <div className="flex items-center gap-2 px-2.5 py-1.5 cursor-pointer" onClick={() => setOpen((o) => !o)}>
        <span className="flex-1 text-[12px] font-semibold text-slate-200 truncate">{label}</span>
        <span className="shrink-0 text-[9px] font-mono px-1 py-0.5 rounded border border-edge text-dim">{role === 'info' ? '仅供调试' : role}</span>
        {role !== 'info' && <span className="shrink-0 text-[9px] font-mono text-dim/60 w-12 text-right">~{tk}词</span>}
        <button onClick={(e) => { e.stopPropagation(); onCopy(rows && !open ? formatPrompt(rows, true) : preview, tag); }}
          className="shrink-0 text-[10px] font-mono text-dim hover:text-god transition-colors">{copied === tag ? '✓' : '复制'}</button>
        <span className="shrink-0 text-dim text-[10px] w-3 text-center">{open ? '∧' : '∨'}</span>
      </div>
      {open && (
        <div className="border-t border-edge/40 px-2.5 py-2 max-h-[42dvh] overflow-y-auto">
          <PreviewText text={preview || '（空）'} />
        </div>
      )}
    </div>
  );
}
