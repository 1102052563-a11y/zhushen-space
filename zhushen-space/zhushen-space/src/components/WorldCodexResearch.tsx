import { useState } from 'react';
import { CODEX_MODULES } from '../worldCodexModules';
import { useCodexJobs, type CodexTask, type Job } from '../systems/worldCodexJobs';
import { editionKey, safeCitations, useCodexLibrary, versioned, type Article, type WorkBook } from '../store/codexLibraryStore';
import { useWorldCodex } from '../store/worldCodexStore';
import type { CodexEntry } from '../systems/worldCodexContext';

export const labels: Record<string, string> = {
  world_summary: '世界概览', key_plot_points: '时间线', canon_characters_bio: '人物志',
  factions: '势力', power_system: '力量体系', unique_assets: '世界至宝', hidden_arc: '隐藏情报',
  run: '本局对照', notes: '问答与笔记', stars: '我的收藏', recent: '最近阅读',
  question: '专项问答', chapter: '篇章详解', brief: '入场速览',
};
export const tabs = Object.keys(labels).slice(0, 11);
const states = { queued: '等待中', running: '生成中', done: '已完成', failed: '未完成', cancelled: '已停止' };
export const running = (j?:Job) => j?.status === 'running' || j?.status === 'queued';
const shared = (key:string) => CODEX_MODULES.some(m => m.key === key);
export const taskId = (scope:string, book:string, key:string, q?:string) => JSON.stringify([shared(key) ? book : scope,key,q || '']);

export function useResearch(ipName:string, edition:string, scope:string, anchor:string) {
  const { jobs, start, cancel } = useCodexJobs();
  const { web, books, save } = useCodexLibrary();
  const edit = useWorldCodex(s => s.edit);
  const id = editionKey(ipName,edition);
  const book = books[id];
  const localJobs = Object.values(jobs).filter(({task:t}) => t.id === taskId(scope,id,t.key,t.question));
  const busy = localJobs.some(running);
  const missing = CODEX_MODULES.filter(m => !book?.sections[m.key]?.content);
  function request(keys:string[], question?:string, context?:string) {
    if (!ipName) return;
    const tasks:CodexTask[] = keys.map(key => ({
      id: taskId(scope,id,key,question), key, ipName, edition, web,
      ...(!shared(key) ? { question, anchor, context } : {}),
    }));
    start(tasks, (task, result) => {
      const section:Article = { ...result, author:'ai', sources:safeCitations(result.sources), updatedAt:Date.now() };
      if (shared(task.key)) {
        save({ipName, edition, sections:{[task.key]:section}});
      } else {
        const title = labels[task.key] + (task.question ? ' · ' + task.question : '');
        const key = task.id;
        edit(scope, prev => ({ notes:{ ...prev.notes, [key]:versioned({ ...section,title },prev.notes[key]) } }));
      }
    });
  }
  return {request, localJobs, missing, busy, cancel, book};
}
type Research = ReturnType<typeof useResearch>;
type Props = {
  research: Research;
  anchor:string;
  go: (key:string, focus?:string) => void;
  seed?:{query:string;chapter?:boolean};
  references: CodexEntry[];
};
export function ResearchPanel({ research:r, anchor, go, seed, references }:Props) {
  const full=useCodexLibrary(s=>s.mode==='full');
  const [query, setQuery] = useState(seed?.query || '');
  const [chapter,setChapter] = useState(!!seed?.chapter);
  const [attach,setAttach] = useState(false);
  const sample = references.slice(0,3).map(e => e.title + '\n' + e.body.slice(0,800)).join('\n\n');
  const count = CODEX_MODULES.length;
  return <section className="wc-research">
    <div className="wc-line"><h3>按需考据</h3><small>已保存 {count-r.missing.length}/{count} 栏</small></div>
    <div className="wc-row">
      <button disabled={r.busy} onClick={() => r.request(['brief'])}>快速了解 · 1 次</button>
      {!!r.missing.length && <button className="wc-main" disabled={r.busy}
        onClick={() => r.request(r.missing.map(m => m.key))}>{r.missing.length === count ? '完整深挖' : '仅补缺失'} · {r.missing.length} 栏</button>}
      {r.missing.length < count && <button disabled={r.busy} onClick={() => {
        if (confirm('重新请求全部 ' + count + ' 栏？成功后会保留上一版，失败不会覆盖。')) r.request(CODEX_MODULES.map(m => m.key));
      }}>全部刷新 · {count} 栏</button>}
    </div>
    <p className="wc-hint">每栏单独请求，可能触发接口重试。作品资料在本机跨档共享。速览和问答仅随本档保存。</p>
    <form onSubmit={e => {
      e.preventDefault();
      if (query.trim()) r.request([chapter?'chapter':'question'],query.trim(),attach?sample:undefined);
    }}>
      <div className="wc-row">
        <select aria-label="查询方式" value={chapter?'chapter':'question'} onChange={e=>setChapter(e.target.value==='chapter')}>
          <option value="question">专项问答</option><option value="chapter">篇章详解</option>
        </select>
        <input aria-label="查询内容" maxLength={450} value={query} onChange={e=>setQuery(e.target.value)}
          placeholder={chapter?'输入篇章名':'输入具体问题'} />
        <button className="wc-main" disabled={!query.trim()||r.busy}>查询 · 1 次</button>
      </div>
      {!!sample && <label className="wc-check"><input type="checkbox" checked={attach} onChange={e=>setAttach(e.target.checked)} />附上当前可见的作品资料摘录（最多三条）</label>}
      {attach && !!sample && <details><summary>查看附加内容</summary><p className="wc-prose">{sample}</p></details>}
      {anchor && <div className="wc-hint">速览、篇章与问答会带上切入点。{anchor.slice(0,500)}</div>}
    </form>
    {r.localJobs.length>0 && <>
      <div className="wc-line"><h3>请求进度</h3>{r.busy && <button onClick={()=>r.localJobs.filter(running).forEach(j=>r.cancel(j.task.id))}>停止本页全部</button>}</div>
      {r.localJobs.slice().reverse().sort((a,b)=>Number(running(b))-Number(running(a))).map(j =>
        <div className="wc-task" key={j.task.id}>
          <div className="wc-line">
            <span>{labels[j.task.key]} {full ? j.task.question : ''}</span>
            <small>{states[j.status]}{j.chars?' · '+j.chars+' 字':''}</small>
            {running(j)?<button onClick={()=>r.cancel(j.task.id)}>停止</button>
              :j.status==='done'?<button onClick={()=>go(shared(j.task.key)?j.task.key:'notes',j.task.id)}>阅读</button>
              :<button onClick={()=>r.request([j.task.key],j.task.question,j.task.context)}>重试</button>}
          </div>
          {j.error && <div className="wc-error">{full?j.error:'本次请求未完成，已保留旧资料。'}</div>}
        </div>)}
    </>}
  </section>;
}

export function ArticleEditor({ title, article, commit, close }: {
  title:string; article?:Article; commit:(value:Article)=>void;close:()=>void;
}) {
  const [text,setText]=useState(article?.content||'');
  return <section className="wc-write">
    <h3>{title}</h3>
    <textarea autoFocus aria-label="修订内容" value={text} onChange={e=>setText(e.target.value)} maxLength={200000} rows={11}/>
    {article?.previous && <details><summary>上一版 · {new Date(article.previous.updatedAt).toLocaleString()}</summary>
      <p className="wc-prose">{article.previous.content}</p>
      <button onClick={()=>{ if (article.previous) { commit(article.previous); close(); } }}>恢复上一版</button></details>}
    <div className="wc-row">
      <button className="wc-main" disabled={!text.trim()} onClick={()=>{commit({title:article?.title,author:'player',content:text.trim(),updatedAt:Date.now()});close();}}>保存修订</button>
      <button onClick={close}>取消</button>
    </div>
  </section>;
}

export function Citations({article}:{article:WorkBook['sections'][string]}) {
  const links=safeCitations(article.sources);
  return <div className="wc-row wc-hint">
    {new Date(article.updatedAt).toLocaleString()}
    {links.map((s,i)=><a href={s} target="_blank" rel="noopener noreferrer" key={s}>{i+1} · {new URL(s).hostname}</a>)}
  </div>;
}
