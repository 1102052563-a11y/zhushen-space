import { useMemo, useState, type ReactNode } from 'react';
import { useSettings } from '../store/settingsStore';
import { editStory, pinStory, storySource } from '../systems/storyMemory/actions';
import { unarchivedSmall } from '../systems/storyMemory/summaryManager';
import type { StoryMemory, StorySummary } from '../systems/storyMemory/types';
import { matches, Notes, SaveButtons, Search, type SearchProps } from './StoryRecords';
import Icon from './SettingsIcon';

type Controls = { busy: boolean; generate(id?: string): void; jump?: SearchProps['jump'] };
type Archive = Controls & SearchProps & { memory: StoryMemory; itemsOnly?: boolean };

function periods(summary: StorySummary) {
  if (!summary.from) return summary.legacyFact ? '旧档事实' : '旧档记录';
  return '第 ' + (summary.from === summary.to ? summary.from : summary.from + '–' + summary.to) + ' 回合';
}

export function matchingSummaries(memory: StoryMemory, query: string) {
  return [...memory.large, ...memory.small].filter(s => matches(query,
    [s.id, s.title, s.text, s.world, periods(s), s.characters, s.items, s.threadIds, s.legacyFact?.id, s.legacyFact?.keywords]))
    .sort((a, b) => b.to - a.to || b.from - a.from);
}

function names(text: string) {
  return [...new Set(text.split(/[、,，\n]/).map(x => x.trim()).filter(Boolean))];
}

function SummaryEdit({ row, finish }: { row: StorySummary; finish(): void }) {
  const [title, setTitle] = useState(row.title);
  const [text, setText] = useState(row.text);
  const [characters, setCharacters] = useState(row.characters.join('、'));
  const [items, setItems] = useState(row.items.join('、'));
  const [error, setError] = useState('');
  return <form className="sm-stack" onSubmit={e => {
    e.preventDefault();
    if (!title.trim() || !text.trim()) return;
    try {
      editStory(row.id, { title, text, characters: names(characters), items: names(items) });
      finish();
    } catch (e) { setError(e instanceof Error ? e.message : '无法保存总结'); }
  }}>
    <label className="sm-field">标题<input value={title} onChange={e => setTitle(e.target.value)}/></label>
    <label className="sm-field">总结内容<textarea rows={row.children?.length ? 10 : 6} value={text} onChange={e => setText(e.target.value)}/></label>
    <div className="sm-grid">
      <label className="sm-field">关联人物<input placeholder="用顿号分隔" value={characters} onChange={e => setCharacters(e.target.value)}/></label>
      <label className="sm-field">关联物品<input placeholder="用顿号分隔" value={items} onChange={e => setItems(e.target.value)}/></label>
    </div>
    {error && <p role="alert">{error}</p>}
    <SaveButtons cancel={finish} invalid={!title.trim() || !text.trim()}/>
  </form>;
}

function SummaryRow({ row, busy, generate, children, jump, selected, parent }: Controls & { row: StorySummary; children?: ReactNode; selected?: boolean; parent?: string }) {
  const [open, setOpen] = useState(!!selected);
  const [action, setAction] = useState<'edit' | 'confirm'>();
  const [data, setData] = useState<{ row: StorySummary; text: string }>();
  const source = data?.row === row ? data.text : undefined;
  const [loading, setLoading] = useState(false);
  async function showSource() {
    if (source != null) { setData(undefined); return; }
    setLoading(true);
    try { setData({ row, text: await storySource(row.id) }); }
    catch (e) { setData({ row, text: e instanceof Error ? e.message : '无法读取原文' }); }
    finally { setLoading(false); }
  }
  const large = row.id.startsWith('L');
  return <article className="sm-record" data-kind={large ? 'large' : 'small'}>
    <button type="button" className="sm-row sm-title" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="sm-number">{row.id}</span>
      <span className="sm-name">
        <strong data-no-i18n>{row.title}</strong>
        <span className="sm-meta">{periods(row)}{row.world && ' · ' + row.world}
          {!!row.children?.length && ' · ' + row.children.length + ' 条小总结'}
          {parent && <span className="sm-parent">已归档 · {parent}</span>}
          {row.pinned && <em>核心记忆</em>}
          {row.stale && <em>待更新</em>}
        </span>
      </span>
      <Icon name="right" size={16}/>
    </button>
    {open && <div className="sm-detail sm-stack">
      {action === 'edit' ? <SummaryEdit row={row} finish={() => setAction(undefined)}/> : <>
        {row.stale && <p className="sm-warning">归档内有小总结已修改。请核对内容后编辑或重新生成大总结。</p>}
        <div className="sm-text" data-no-i18n>{row.text}</div>
        {!!row.characters.length && <div className="sm-meta">人物　<span data-no-i18n>{row.characters.join('、')}</span></div>}
        {!!row.items.length && <div className="sm-meta">物品　<span data-no-i18n>{row.items.join('、')}</span></div>}
        {!!row.threadIds.length && <div className="sm-meta">伏笔　{row.threadIds.map(id =>
          <button key={id} type="button" className="sm-ref" aria-label={'查看伏笔 ' + id} onClick={() => jump?.(id)}>{id}</button>)}</div>}
        {row.legacyFact && <div className="sm-meta">{[row.legacyFact.id, ...row.legacyFact.keywords].filter(Boolean).join(' · ')}</div>}
        {action === 'confirm' ? <div className="sm-confirm">
          <p>将调用 AI 重新生成 {row.id}，成功后替换当前内容。</p>
          <div className="sm-actions">
            <button type="button" className="sm-btn" onClick={() => setAction(undefined)}>取消</button>
            <button type="button" className="sm-btn sm-primary" disabled={busy}
              onClick={() => { setAction(undefined); setData(undefined); generate(row.id); }}>确认重新生成</button>
          </div>
        </div> : <div className="sm-actions">
          {!!row.rowIds.length && <button type="button" className="sm-btn" disabled={loading} aria-expanded={source != null}
            onClick={showSource}>{loading ? '读取中…' : source != null ? '收起' : large ? '查看小总结合集' : '查看原文'}</button>}
          <button type="button" className="sm-btn" disabled={busy || (row.stale && !row.pinned)}
            aria-pressed={!!row.pinned} onClick={() => pinStory(row.id, !row.pinned)}>
            {row.pinned ? '取消核心记忆' : '设为核心记忆'}
          </button>
          <button type="button" className="sm-btn" disabled={busy} onClick={() => setAction('edit')}>编辑</button>
          {(large ? row.children?.length : row.rowIds.length) ? <button type="button" className="sm-btn" disabled={busy}
            onClick={() => setAction('confirm')}>重新生成</button> : null}
        </div>}
      </>}
      {source != null && <div className="sm-source sm-text" data-no-i18n>{source || '暂无原文'}</div>}
      {children}
    </div>}
  </article>;
}

function Progress({ label, current, max, unit }: { label: string; current: number; max: number; unit: string }) {
  return <div className="sm-progress">
    <div className="sm-row"><span>{label}</span><small>{current} / {max} {unit}</small></div>
    <progress aria-label={label} value={Math.min(max, current)} max={max}/>
  </div>;
}

export default function StoryArchive({ memory, generate, busy, query, search, jump, itemsOnly }: Archive) {
  const cfg = useSettings(s => s.storyConfig);
  const [limit, setLimit] = useState(30);
  const [filter, setFilter] = useState('all');
  const small = useMemo(() => new Map(memory.small.map(s => [s.id, s])), [memory.small]);
  const parents = useMemo(() => new Map(memory.large.flatMap(row =>
    (row.children ?? []).map(id => [id, row.id] as const))), [memory.large]);
  const active = useMemo(() => unarchivedSmall(memory).reverse(), [memory]);
  const searching = !!query.trim();
  const rows = useMemo(() => {
    if (itemsOnly) {
      const list = searching ? matchingSummaries(memory, query).filter(s => small.has(s.id)) : [...memory.small].reverse();
      if (filter === 'active') return list.filter(s => !parents.has(s.id) && !s.legacy);
      if (filter === 'archived') return list.filter(s => parents.has(s.id));
      if (filter === 'legacy') return list.filter(s => s.legacy);
      return list;
    }
    return searching ? matchingSummaries(memory, query)
      : [...active, ...[...memory.large].reverse(), ...memory.small.filter(s => s.legacy).reverse()];
  }, [active, searching, query, memory, itemsOnly, filter, parents, small]);
  const controls = { generate, busy, jump };
  const target = query.trim().toUpperCase();
  const canGenerate = !!memory.pending.length || active.length >= cfg.largeEvery;
  return <>
    <section className="sm-card sm-overview">
      <div className="sm-row">
        {itemsOnly
          ? <h3>小总结 <b>{memory.small.length}</b><span>·</span>已归档 <b>{parents.size}</b></h3>
          : <h3>小总结 <b>{memory.small.length}</b><span>·</span>大总结 <b>{memory.large.length}</b></h3>}
        <button type="button" className="sm-btn sm-primary" disabled={!canGenerate || busy} onClick={() => generate()}>
          {busy ? '总结中…' : memory.error ? '补生成' : '立即总结'}
        </button>
      </div>
      {itemsOnly ? <>
        <p>按回合查看每条小总结，归入大总结后仍可单独编辑。</p>
        {memory.pending.length > 0 && <details className="sm-more sm-pending">
          <summary>待总结原文 · {memory.pending.length} 回合</summary>
          {[...memory.pending].reverse().map(row => <details key={row.rowId}>
            <summary>第 {row.turn} 回合 · {row.world}</summary>
            {row.input && <p data-no-i18n>{row.input}</p>}
            <div className="sm-text" data-no-i18n>{row.text}</div>
          </details>)}
        </details>}
      </> : <div className="sm-grid">
        <Progress label="待总结" current={memory.pending.length} max={cfg.smallEvery} unit="回合"/>
        <Progress label="待归档" current={active.length} max={cfg.largeEvery} unit="条"/>
      </div>}
      {!cfg.autoSummary && <p>自动总结已暂停，仍可手动整理最近的剧情。</p>}
      {memory.pending.length > 0 && active.length + 1 >= cfg.largeEvery &&
        <p>本次手动总结也会生成大总结，预计需要两次 AI 请求。</p>}
      {memory.error && <p className="sm-warning" role="alert">{memory.error}</p>}
    </section>
    <div className="sm-filters">
      <Search label={itemsOnly ? '搜索小总结、人物或物品' : '搜索编号、剧情、人物或物品'} hint={itemsOnly ? '搜索记忆小项' : undefined}
        query={query} search={v => { search(v); setLimit(30); }}/>
      {itemsOnly && <select aria-label="筛选记忆小项" className="sm-choice" value={filter}
        onChange={e => { setFilter(e.target.value); setLimit(30); }}>
        <option value="all">全部小项</option><option value="active">未归档</option>
        <option value="archived">已归档</option><option value="legacy">旧档记录</option>
      </select>}
    </div>
    {searching && <span role="status" className="sm-meta">匹配 {rows.length} 条总结</span>}
    {itemsOnly && (filter === 'all' || filter === 'legacy') && <>
      <Notes field="truths" query={query}/>
      <Notes field="archivedNotes" query={query}/>
    </>}
    {!searching && !rows.length && <div className="sm-empty">
      <Icon name="book" size={32}/>
      <strong>{filter !== 'all' ? '这个分类下还没有小总结' : itemsOnly ? '还没有小总结' : '还没有剧情总结'}</strong>
      {filter === 'all' && <p>{cfg.autoSummary ? '每完成 ' + cfg.smallEvery + ' 个回合生成一条小总结。' : '可手动总结已结算的回合。'}</p>}
    </div>}
    {rows.length > 0 && <div className="sm-list">
      {rows.slice(0, limit).map(row => <SummaryRow key={target === row.id ? row.id + "-match" : row.id}
        selected={target === row.id} row={row} parent={itemsOnly ? parents.get(row.id) : undefined} {...controls}>
        {!searching && !!row.children?.length && <div className="sm-nested">
          {row.children.map(id => {
            const child = small.get(id);
            return child && <SummaryRow key={id} row={child} {...controls}/>;
          })}
        </div>}
      </SummaryRow>)}
      {rows.length > limit && <button type="button" className="sm-btn sm-load" onClick={() => setLimit(limit + 30)}>
        继续查看（还剩 {rows.length - limit} 条）
      </button>}
    </div>}
    {!itemsOnly && <>
      <Notes field="truths" query={query}/>
      <Notes field="archivedNotes" query={query}/>
    </>}
  </>;
}
