import { useRef, useState } from 'react';
import { downloadFile, jsonFileTypes } from '../platform/downloadFile';
import { useWorldCodex } from '../store/worldCodexStore';
import { DEFAULT_EDITION, editionKey, exportBook, importBook, useCodexLibrary, type WorkBook } from '../store/codexLibraryStore';
import { useCodexJobs } from '../systems/worldCodexJobs';
import { CODEX_MODULES } from '../worldCodexModules';
import type { useCodexContext } from '../systems/worldCodexContext';

interface Props {
  ctx: ReturnType<typeof useCodexContext>;
  edition: string;
  visit(id?: string): void;
  choose(name: string, edition: string, bind: boolean): void;
}

export default function WorldCodexShelf({ ctx, edition, visit, choose }: Props) {
  const [name, setName] = useState(ctx.workName);
  const [version, setVersion] = useState(edition);
  const [message, setMessage] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const { books, save, remove } = useCodexLibrary();
  const old = useWorldCodex(s => s.byWorld);
  const clearOld = useWorldCodex(s => s.clearWorld);
  const [oldId, setOld] = useState<string>();
  const legacy = oldId !== undefined ? old[oldId] : undefined;
  const cancelJobs = (id: string) => {
    const queue = useCodexJobs.getState();
    for (const j of Object.values(queue.jobs)) if (editionKey(j.task.ipName, j.task.edition) === id) queue.cancel(j.task.id);
  };
  function read(book: WorkBook) {
    const key = editionKey(book.ipName, book.edition);
    if (books[key] && !confirm('书架已经有这部作品。覆盖同名栏目并保留上一版？')) return;
    cancelJobs(key);
    save(book);
    choose(book.ipName, book.edition, false);
  }
  const latest = (book: WorkBook) => Math.max(0, ...Object.values(book.sections).map(s => s.updatedAt));
  return <div className="wc-shelf">
    <h3>查阅作品</h3>
    <form className="wc-row" onSubmit={e => { e.preventDefault(); if (name.trim()) choose(name.trim(), version.trim() || DEFAULT_EDITION, !ctx.home && ctx.related); }}>
      <input aria-label="作品名" placeholder="输入完整作品名" maxLength={120} value={name} onChange={e => setName(e.target.value)} />
      <input aria-label="作品版本" placeholder="原著正篇" maxLength={120} list="wc-editions" value={version} onChange={e => setVersion(e.target.value)} />
      <datalist id="wc-editions">{['原著正篇','漫画版','小说版','动画版','游戏版'].map(t => <option key={t}>{t}</option>)}</datalist>
      <button className="wc-main" disabled={!name.trim()}>确认查阅</button>
    </form>
    <p className="wc-hint">不同版本分别保存。仅确认后才会切换，模糊匹配不会改写已有作品。</p>
    {ctx.workCandidates.length > 0 && <div className="wc-row">相近作品{ctx.workCandidates.map(c =>
      <button key={c} onClick={() => setName(c)}>{c}</button>)}</div>}
    <div className="wc-line"><h3>本档世界记录</h3><button onClick={() => visit()}>返回当前世界</button></div>
    {!ctx.records.length && <p className="wc-hint">尚未入场。可以先查阅作品或导入资料。</p>}
    {ctx.records.map(r => <button className="wc-visit" key={r.id} onClick={() => visit(r.status==='active'?undefined:r.id)}>
      <span>{r.name}</span><small>第 {r.instanceId} 次 · {r.status === 'active' ? '当前' : '已离场'}</small>
    </button>)}
    <div className="wc-line">
      <h3>本机书架 · 跨存档</h3>
      <input hidden ref={file} type="file" accept={jsonFileTypes} onChange={async e => {
        const f = e.target.files?.[0]; e.target.value = '';
        if (!f) return;
        try {
          if (f.size > 6_000_000) throw Error();
          const book = importBook(await f.text());
          if (confirm('导入《' + book.ipName + '》' + book.edition + '，共 ' + Object.keys(book.sections).length + ' 栏？')) read(book);
        } catch { setMessage('无法导入。请使用由世界百科导出的单部作品 JSON。'); }
      }} />
      <button onClick={() => file.current?.click()}>导入作品</button>
    </div>
    <p className="wc-hint">只包含生成和修订的作品资料。导出不含存档、问答或接口配置。</p>
    {message && <div role="status">{message}</div>}
    {Object.entries(books).sort(([,a],[,b]) => latest(b)-latest(a)).map(([id,b]) =>
      <div className="wc-line" key={id}>
        <button className="wc-book" onClick={() => choose(b.ipName, b.edition, false)}>
          <strong>{b.ipName}</strong><small>{b.edition} · {Object.keys(b.sections).length}/{CODEX_MODULES.length} 栏 · {new Date(latest(b)).toLocaleDateString()}</small>
        </button>
        <button onClick={async () => {
          try {
            await downloadFile(new Blob([exportBook(b)], { type:'application/json' }),
              ('世界百科-' + b.ipName + '-' + b.edition).replace(/[\\/:*?"<>|]/g, '_').slice(0,100) + '.json');
            setMessage('已打开系统下载或分享。');
          } catch (e) { if ((e as Error).name !== 'AbortError') setMessage('导出未完成，请重试。'); }
        }}>导出</button>
        <button onClick={() => { if (confirm('从本机跨档书架删除《' + b.ipName + '》' + b.edition + '？此操作无法撤销。')) { cancelJobs(id); remove(id); } }}>删除</button>
      </div>)}
    {Object.keys(old).length > 0 && <><h3>旧版随档资料</h3><p className="wc-hint">旧资料可能有剧透。请检查作品名和内容，再决定是否加入跨档书架。</p></>}
    {Object.entries(old).map(([id,b]) => <div className="wc-line" key={id}>
      <button className="wc-book" onClick={() => setOld(id === oldId ? undefined : id)}>{b.ipName || id || '未命名资料'} · 展开旧版</button>
      <button onClick={() => { if (confirm('删除这份随档旧资料？')) { clearOld(id); setOld(undefined); } }}>删除旧页</button>
    </div>)}
    {legacy && <div className="wc-prose">
      {Object.entries(legacy.sections).map(([k,v]) => <details key={k}><summary>{CODEX_MODULES.find(m => m.key === k)?.title || k}</summary>{v.content}</details>)}
      <button onClick={() => {
        const ipName = prompt('确认这份旧资料的作品名', legacy.ipName || oldId)?.trim();
        if (!ipName) return;
        try { read(importBook(exportBook({ ...legacy, ipName, edition: version.trim() || DEFAULT_EDITION }))); }
        catch { setMessage('旧资料内容不完整，请在原页查看。'); }
      }}>将旧资料复制到书架</button>
    </div>}
  </div>;
}
