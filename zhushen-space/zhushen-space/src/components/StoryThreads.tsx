import { useState } from 'react';
import { useMisc, type StoryThread } from '../store/miscStore';
import { editThread } from '../systems/storyMemory/actions';
import { applyProposal } from '../systems/proposalCard';
import { ThreadSettings } from './StoryMemorySettings';
import type { PlotThread } from '../systems/storyMemory/types';
import { matches, SaveButtons, Search, type SearchProps } from './StoryRecords';
import Icon from './SettingsIcon';

const labels = { open: '未完成', active: '持续有效', uncertain: '待确认', done: '已完成' };

function Thread({ thread, world, jump }: { thread: PlotThread; world?: string; jump?: SearchProps['jump'] }) {
  const [text, setText] = useState<string>();
  const [status, setStatus] = useState(thread.status);
  const [error, setError] = useState('');
  return <article className="sm-card sm-thread">
    <div className="sm-row">
      <span className="sm-number">{thread.id}</span>
      <span className="sm-meta">
        <button type="button" className="sm-ref" aria-label={'查看来源 ' + thread.source} onClick={() => jump?.(thread.source)}>{thread.source}</button>
        {world && ' · ' + world}</span>
      <span className="sm-state" data-state={thread.status}>{labels[thread.status]}</span>
    </div>
    {text == null ? <div className="sm-row sm-note">
      <span data-no-i18n>{thread.text}</span>
      <button type="button" className="sm-btn" onClick={() => { setStatus(thread.status); setText(thread.text); setError(''); }}>编辑</button>
    </div> : <form className="sm-stack" onSubmit={e => {
      e.preventDefault();
      if (!text.trim()) return;
      try { editThread(thread.id, { text, status }); setText(undefined); }
      catch (e) { setError(e instanceof Error ? e.message : '无法更新伏笔'); }
    }}>
      <textarea className="sm-editor" rows={3} value={text} aria-label="伏笔内容" onChange={e => setText(e.target.value)}/>
      {error && <p role="alert">{error}</p>}
      <div className="sm-row">
        <select aria-label="伏笔状态" className="sm-choice" value={status} onChange={e => setStatus(e.target.value as PlotThread['status'])}>
          {Object.entries(labels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
        <SaveButtons cancel={() => setText(undefined)} invalid={!text.trim()}/>
      </div>
    </form>}
  </article>;
}

// 旧档线索保留原来的 ID 和状态，变更后同步到剧情栏。
function SavedThread({ row }: { row: StoryThread }) {
  const [draft, setDraft] = useState<StoryThread>();
  const states = [...new Set([row.state, '埋下', '推进中', '已回收', '已废弃'].filter(Boolean))];
  return <article className="sm-card sm-thread">
    <div className="sm-row">
      <span className="sm-meta">{['存档线索 ' + row.id, row.world, row.time, row.subject].filter(Boolean).join(' · ')}</span>
      <span className="sm-state">{row.state}</span>
    </div>
    {!draft ? <>
      <div className="sm-row sm-note">
        <span data-no-i18n>{row.title}</span>
        <button type="button" className="sm-btn" onClick={() => setDraft(row)}>编辑</button>
      </div>
      {row.note && <p data-no-i18n>{row.note}</p>}
      {row.expect && <p>预期　<span data-no-i18n>{row.expect}</span></p>}
    </> : <form className="sm-stack" onSubmit={e => {
      e.preventDefault();
      if (!draft.title.trim()) return;
      useMisc.setState(s => ({ storyThreads: s.storyThreads.map(t => t === row
        ? { ...draft, title: draft.title.trim(), touched: s.turnCount } : t) }));
      setDraft(undefined);
    }}>
      <label className="sm-field">线索<input value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })}/></label>
      <label className="sm-field">备注<textarea rows={2} value={draft.note || ''} onChange={e => setDraft({ ...draft, note: e.target.value })}/></label>
      <label className="sm-field">预期<input value={draft.expect || ''} onChange={e => setDraft({ ...draft, expect: e.target.value })}/></label>
      <div className="sm-row">
        <select className="sm-choice" aria-label="线索状态" value={draft.state} onChange={e => setDraft({ ...draft, state: e.target.value })}>
          {states.map(v => <option key={v}>{v}</option>)}
        </select>
        <SaveButtons cancel={() => setDraft(undefined)} invalid={!draft.title.trim()}/>
      </div>
    </form>}
  </article>;
}

function AddThread({ close, saved }: { close(): void; saved(): void }) {
  const world = useMisc(s => s.worldName);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  return <form className="sm-card sm-stack sm-thread-new" onSubmit={e => {
    e.preventDefault();
    if (!title.trim()) return;
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const result = applyProposal({ kind: 'thread', id: 'manual', raw: '', data });
    if (!result.ok) { setError(result.msg); return; }
    saved();
  }}>
    <h3><Icon name="pen"/>新建伏笔{world && <small>{world}</small>}</h3>
    <label className="sm-field">线索<input autoFocus required name="title" maxLength={160}
      placeholder="例如，信封上的印章与城门上的纹路相同" value={title} onChange={e => setTitle(e.target.value)}/></label>
    <div className="sm-grid">
      <label className="sm-field">涉及对象<input name="subject" maxLength={120} placeholder="人物、地点或物品"/></label>
      <label className="sm-field">预期回收<input name="expect" maxLength={240} placeholder="什么情况下跟进"/></label>
    </div>
    <label className="sm-field">备注<input name="note" maxLength={320} placeholder="其他细节（选填）"/></label>
    {error && <p role="alert" className="sm-warning">{error}</p>}
    <SaveButtons cancel={close} invalid={!title.trim()}/>
  </form>;
}

export default function StoryThreads({ threads, query, search, jump }: SearchProps & { threads: PlotThread[] }) {
  const other = useMisc(s => s.storyThreads);
  const small = useMisc(s => s.storyMemory.small);
  const [filter, setFilter] = useState('all');
  const [creating, setCreating] = useState(false);
  const worlds = new Map(small.map(s => [s.id, s.world]));
  const include = (done: boolean) => filter === 'all' || (filter === 'done') === done;
  const list = threads.filter(t => include(t.status === 'done') &&
    matches(query, [t.id, t.source, t.text, labels[t.status], worlds.get(t.source)])).reverse();
  const savedThreads = other.filter(t => include(/已回收|已废弃/.test(t.state)) &&
    matches(query, [t.id, t.title, t.state, t.subject, t.note, t.time, t.world, t.expect])).reverse();
  return <>
    <div className="sm-row">
      <h3>剧情伏笔 <small>共 {threads.length + other.length} 条</small></h3>
      <button type="button" className="sm-btn sm-primary" aria-expanded={creating}
        onClick={() => setCreating(!creating)}>{creating ? '收起' : '新建伏笔'}</button>
    </div>
    {creating && <AddThread close={() => setCreating(false)} saved={() => {
      setFilter('all'); search(''); setCreating(false);
    }}/>}
    <ThreadSettings expanded={!query && !creating}/>
    <div className="sm-filters">
      <Search label="搜索伏笔、编号或世界" hint="搜索伏笔" query={query} search={search}/>
      <select className="sm-choice" aria-label="显示伏笔" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">全部</option><option value="open">未了</option><option value="done">已结束</option>
      </select>
    </div>
    {!creating && !list.length && !savedThreads.length && <div className="sm-empty">
      <Icon name="preset" size={32}/>
      {threads.length || other.length ? '没有符合条件的伏笔' : '还没有伏笔。可以手动添加，也可以让参谋起草。'}
    </div>}
    {savedThreads.map(t => <SavedThread key={'saved-' + t.id} row={t}/>)}
    {list.map(t => <Thread key={t.id} thread={t} world={worlds.get(t.source)} jump={jump}/>)}
  </>;
}
