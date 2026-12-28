import { useState } from 'react';
import { useMisc } from '../store/miscStore';
import Icon from './SettingsIcon';

export type SearchProps = { query: string; search(text: string): void; jump?(id: string): void };

export function Search({ query, search, label, hint }: SearchProps & { label: string; hint?: string }) {
  return <label className="sm-search"><Icon name="search"/>
    <input type="search" value={query} onChange={e => search(e.target.value)} aria-label={label} placeholder={hint ?? label} title={label}/>
  </label>;
}

export function matches(query: string, data: unknown[]) {
  if (!query.trim()) return true;
  const line = data.join(' ').toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(word => line.includes(word));
}

export function SaveButtons({ cancel, invalid }: { cancel(): void; invalid: boolean }) {
  return <div className="sm-actions">
    <button type="button" className="sm-btn" onClick={cancel}>取消</button>
    <button type="submit" className="sm-btn sm-primary" disabled={invalid}>保存</button>
  </div>;
}

function Note({ field, text, index }: { field: 'truths' | 'archivedNotes'; text: string; index: number }) {
  const [draft, setDraft] = useState<string>();
  if (draft == null) return <div className="sm-note sm-row">
    <span data-no-i18n>{text}</span>
    <button type="button" className="sm-btn" onClick={() => setDraft(text)}>编辑</button>
  </div>;
  return <form className="sm-stack" onSubmit={e => {
    e.preventDefault();
    const state = useMisc.getState();
    if (state[field][index] !== text || !draft.trim()) return;
    const list = state[field].map((s, i) => index === i ? draft.trim() : s);
    if (field === 'truths') state.setTruths(list);
    else useMisc.setState({ archivedNotes: list });
    setDraft(undefined);
  }}>
    <textarea className="sm-editor" aria-label="记录内容" rows={3} value={draft} onChange={e => setDraft(e.target.value)}/>
    <SaveButtons cancel={() => setDraft(undefined)} invalid={!draft.trim()}/>
  </form>;
}

export function Notes({ query, field }: { query: string; field: 'truths' | 'archivedNotes' }) {
  const list = useMisc(s => s[field]);
  const label = field === 'truths' ? '已确认事实' : '旧档笔记';
  const selected = list.map((text, i) => ({ text, i })).filter(r => matches(query, [label, r.text]));
  return selected.length ? <details className="sm-more sm-card" open={query.trim() ? true : undefined}>
    <summary>{label} · {selected.length}</summary>
    <div className="sm-stack">
      {field === 'archivedNotes' && <p>旧档笔记只供查阅，不会自动发给 AI。</p>}
      {selected.map(({ text, i }) => <Note key={i + text} field={field} text={text} index={i}/>)}
    </div>
  </details> : null;
}
