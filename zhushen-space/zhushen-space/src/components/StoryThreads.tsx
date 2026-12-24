import { useState } from 'react';
import { useMisc, type StoryThread } from '../store/miscStore';
import { editThread } from '../systems/storyMemory/actions';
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
      <span className="sm-meta">{['存档线索', row.world, row.time, row.subject].filter(Boolean).join(' · ')}</span>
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

export default function StoryThreads({ threads, query, search, jump }: SearchProps & { threads: PlotThread[] }) {
  const other = useMisc(s => s.storyThreads);
  const small = useMisc(s => s.storyMemory.small);
  const [filter, setFilter] = useState('all');
  const worlds = new Map(small.map(s => [s.id, s.world]));
  const include = (done: boolean) => filter === 'all' || (filter === 'done') === done;
  const list = threads.filter(t => include(t.status === 'done') &&
    matches(query, [t.id, t.source, t.text, labels[t.status], worlds.get(t.source)])).reverse();
  const savedThreads = other.filter(t => include(/已回收|已废弃/.test(t.state)) &&
    matches(query, [t.title, t.state, t.subject, t.note, t.time, t.world, t.expect])).reverse();
  return <>
    <div className="sm-filters">
      <Search label="搜索伏笔、编号或世界" query={query} search={search}/>
      <select className="sm-choice" aria-label="显示伏笔" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">全部</option><option value="open">未了</option><option value="done">已结束</option>
      </select>
    </div>
    {!list.length && !savedThreads.length && <div className="sm-empty">
      <Icon name="preset" size={32}/>
      {threads.length || other.length ? '没有符合条件的伏笔' : '小总结中记录的约定和线索会显示在这里。'}
    </div>}
    {list.map(t => <Thread key={t.id} thread={t} world={worlds.get(t.source)} jump={jump}/>)}
    {savedThreads.map(t => <SavedThread key={'saved-' + t.id} row={t}/>)}
  </>;
}
