import { useState } from 'react';
import { useComposer } from '../store/composerStore';
import { useLocks, isLockedKey, lkNpcField } from '../store/lockStore';
import { useNpc, type NpcRecord } from '../store/npcStore';
import {
  canUsePrivateArchive, readPrivateArchive, mergePrivateArchive, PRIVATE_ARCHIVE_FIELDS, PRIVATE_ARCHIVE_GROUPS,
  privateDrafts, isArchiveMeter, isArchiveUnknown, archiveField,
} from '../systems/privateArchive';
import GameGlyph from './GameGlyph';
import { PrivateFieldValue } from './PrivateFieldValue';
import './LitePrivateArchive.css';

type Edit = { field: string; original: string; text: string };
const actions = ['肆意打量', '贴耳轻撩', '揽腰亲昵', '私密温存'];
const textOf = (value: unknown) => String(value ?? '').trim();
const filters = ['全部', '已记录', '未知'] as const;
type Filter = typeof filters[number];

// 输入旧字段名也能定位统一档案中的对应条目。输入搜索词时跨组检索。
export function archiveMatches(data: Record<string, string | number>, query: string, filter: Filter, editing?: string) {
  const text = query.trim().toLowerCase();
  const alias = text ? archiveField(query.trim()) : undefined;
  return PRIVATE_ARCHIVE_GROUPS.map(([title, fields]) => {
    const filled = fields.filter(field => !isArchiveUnknown(data[field])).length;
    const matches = fields.filter(field => {
      // 其他入口刚好更新了所选值时，保留编辑器供用户核对或取消。
      if (field === editing) return true;
      const known = !isArchiveUnknown(data[field]);
      if (filter !== '全部' && (filter === '已记录') !== known) return false;
      return !text || field === alias || title.includes(text) || field.toLowerCase().includes(text)
        || (known && textOf(data[field]).toLowerCase().includes(text));
    });
    return { title, fields, filled, matches };
  });
}

// 月牙、花瓣与枝叶共用描边，缩小后仍保留轮廓。
function RoseSeal() {
  return <svg className="lpa-seal" aria-hidden="true" viewBox="0 0 92 92" fill="none" stroke="currentColor"
    strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="46" cy="46" r="42" strokeOpacity=".3" strokeDasharray="1 4" />
    <path d="M56 10a37 37 0 1 0 25 47A33 33 0 0 1 56 10Z" fill="#f8c87e" fillOpacity=".1" />
    <path d="M38 65c10 1 20-6 24-15m-13 13q5 8 19 3-9-7-19-3Zm-5-2q-10 0-14-9 12 0 14 9Z" />
    <g transform="rotate(-22 40 43)" stroke="#f7cbac" fill="#972b4e">
      <path d="M25 38Q25 26 39 30q14-5 17 8 6 12-8 18-17 7-25-6-4-6 2-12Z" />
      <path d="M26 38q12-8 22 4l-9 8q-1-10-13-12Zm12-6q15 1 12 9M23 40q19 5 22 16M55 38Q41 42 38 53" />
      <path d="M34 37q6-4 10 2l-5 2-5-4Z" fill="#57152e" />
    </g>
    <path d="m66 15 1.5 6 5.5 2-5.5 1.5L66 31l-1.5-6.5L59 23l5.5-2ZM74 34l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" fill="currentColor" stroke="none" />
  </svg>;
}

function metric(text: string) {
  const lv = text.match(/(?:Lv\.?\s*(\d+|MAX)|^MAX$)/i);
  const amount = text.match(/(\d+(?:\.\d+)?)\s*[%％]/) ?? text.match(/^(\d+(?:\.\d+)?)\b/);
  if (!lv && !amount) return null;
  const n = lv ? (/MAX/i.test(lv[0]) ? 100 : Number(lv[1]) * 22) : Number(amount?.[1]);
  return Math.min(100, Math.max(0, Math.round(n)));
}

function Reading({ field, value }: { field: string; value: string }) {
  if (isArchiveUnknown(value)) return <span className="lpa-unknown">未知</span>;
  if (field === '私密记录') {
    const lines = value.split(/\r?\n+/).map(s => s.trim()).filter(Boolean);
    return <ol className="lpa-log">{lines.map((line, i) => <li key={i}>{line.replace(/^[•·✦*-]+\s*/, '')}</li>)}</ol>;
  }
  const pct = isArchiveMeter(field) ? metric(value) : null;
  if (pct !== null) {
    return <div className="lpa-meter">
      <progress aria-label={field} value={pct} max={100} />
      <span>{pct}%</span>
      {!/^\d+(?:\.\d+)?\s*[%％]?$/.test(value) && <small>{value}</small>}
    </div>;
  }
  if (['敏感部位', '性癖', '偏好体位', '性魅力标签', '开发玩法', '解锁服装', '性爱姿势'].includes(field)) {
    const tags = value.split(/[、，,/；;|]+/).map(s => s.trim()).filter(Boolean);
    if (tags.length) return <div className="lpa-tags">{tags.map((s, i) => <span key={i}>{s}</span>)}</div>;
  }
  return <PrivateFieldValue value={value} tone="lpa-text" />;
}

// 提交时重读本人最新档案。保留编辑期间其它字段收到的更新，避免覆盖同一项的新记录。
export function saveArchiveField(id: string, edit: Edit) {
  const store = useNpc.getState();
  const npc = store.npcs[id];
  if (!npc || !canUsePrivateArchive(npc)) throw Error('当前角色无法编辑私密档案。');
  if (isLockedKey(lkNpcField(id, 'privateArchive'))) throw Error('请先解锁私密档案。');
  if (textOf(readPrivateArchive(npc)[edit.field]) !== edit.original) throw Error('该项已更新，请取消后重新编辑。');
  const value = edit.text.trim();
  if (!value) throw Error('内容不能为空。');
  const privateArchive = mergePrivateArchive(npc, { [edit.field]: value }, { manual: true });
  store.upsertNpc(id, { privateArchive }, { manual: true });
}

export function appendPrivateDraft(id: string, index: number) {
  const npc = useNpc.getState().npcs[id];
  if (!npc || !canUsePrivateArchive(npc)) return false;
  const draft = privateDrafts(npc.name.split('|')[0].trim() || npc.id)[index];
  if (!draft) return false;
  useComposer.getState().appendOnce(draft);
  return true;
}

export default function LitePrivateArchive({ npc }: { npc: NpcRecord }) {
  const lock = lkNpcField(npc.id, 'privateArchive');
  const locked = useLocks(s => s.isLocked(lock));
  const [edit, setEdit] = useState<Edit>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('全部');
  if (!canUsePrivateArchive(npc)) return null;
  const data = readPrivateArchive(npc);
  const groups = archiveMatches(data, query, filter, edit?.field);
  const searching = !!query.trim();
  const active = groups.find(g => edit && g.fields.includes(edit.field)) ??
    groups.find(g => g.title === selected && g.matches.length) ??
    groups.find(g => g.matches.length && g.filled) ?? groups.find(g => g.matches.length);
  const total = groups.reduce((sum, g) => sum + g.filled, 0);
  const name = npc.name.split('|')[0].trim() || npc.id;
  const drafts = privateDrafts(name);
  function select(title: string) {
    setSelected(title); setQuery(''); setNotice('');
  }
  function save() {
    if (!edit) return;
    try {
      saveArchiveField(npc.id, edit);
      setNotice('已保存「' + edit.field + '」。');
      setEdit(undefined);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法保存，请检查输入内容。');
    }
  }
  return <section className="lpa" aria-label="私密档案">
    <header className="lpa-head">
      <RoseSeal />
      <div className="lpa-heading">
        <h3>私密档案</h3>
        <p><span>{name}</span>已记录 {total} / {PRIVATE_ARCHIVE_FIELDS.length}</p>
      </div>
      <i aria-hidden="true" className="lpa-petals" />
      <button type="button" aria-pressed={locked} aria-label={locked ? '解锁私密档案' : '锁定私密档案'}
        disabled={!!edit && !locked} onClick={() => {
          const current = useNpc.getState().npcs[npc.id];
          if (current && canUsePrivateArchive(current)) useLocks.getState().toggle(lock, readPrivateArchive(current));
        }}><GameGlyph name="pin" size={14} />{locked ? '已锁定' : '锁定'}</button>
    </header>
    <div className="lpa-tools">
      <label><GameGlyph name="search" size={16} />
        <input type="search" placeholder="搜索全部条目与内容" aria-label="搜索私密档案" autoComplete="off" disabled={!!edit}
          value={query} onChange={e => { setQuery(e.target.value); setNotice(''); }} />
      </label>
      <div role="group" aria-label="筛选私密档案">{filters.map(f =>
        <button type="button" key={f} aria-pressed={filter === f} disabled={!!edit}
          onClick={() => { setFilter(f); setNotice(''); }}>{f}</button>)}</div>
    </div>
    <div className="lpa-body">
      <nav className="lpa-nav" aria-label="私密档案分组">
        {groups.map(({ title, fields, filled, matches }) =>
          <button key={title} type="button" aria-pressed={!searching && active?.title === title}
            disabled={!!edit || !matches.length} onClick={() => select(title)}>
            {title}<span>{searching ? matches.length : filled + '/' + fields.length}</span>
          </button>)}
      </nav>
      <div className="lpa-content">
        {!searching && active && <select aria-label="私密档案分组" value={active.title} disabled={!!edit}
          onChange={e => select(e.target.value)}>
          {groups.map(g => <option key={g.title} value={g.title} disabled={!g.matches.length}>
            {g.title}　{g.filled} / {g.fields.length}
          </option>)}
        </select>}
        {!active && <p className="lpa-empty">没有符合条件的条目。<button type="button" onClick={() => {
          setFilter('全部'); setQuery('');
        }}>查看全部</button></p>}
        {groups.map(group => {
          if ((!searching && group !== active) || !group.matches.length) return null;
          return <section key={group.title} className="lpa-group" aria-label={group.title}>
            <h4>{group.title}<small>{searching ? group.matches.length + ' 项' : group.filled + ' / ' + group.fields.length}</small></h4>
            <dl>
              {group.matches.map(field => {
                const value = textOf(data[field]);
                const editing = edit?.field === field;
                const wide = editing || field === '私密记录' || field === '私密心声' || value.length > 36;
                return <div key={field} className={wide ? 'lpa-wide' : undefined}>
                  <dt>{field}
                    {!locked && !edit && <button type="button" aria-label={'编辑' + field} title={'编辑' + field} onClick={() => {
                      setEdit({ field, original: value, text: isArchiveUnknown(value) ? '' : value }); setError(''); setNotice('');
                    }}>
                      <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
                        <path d="m3 13 10-10a2.8 2.8 0 0 1 4 4L7 17l-5 1 1-5ZM11 5l4 4M3 13l4 4" />
                      </svg>
                    </button>}
                  </dt>
                  <dd>{editing ? <div className="lpa-edit">
                    <textarea autoFocus rows={field === '私密记录' ? 6 : 3} aria-label={field} value={edit.text}
                      placeholder={isArchiveMeter(field) ? '填写 0 到 100 的数值' : '填写记录'}
                      onChange={e => { setEdit({ ...edit, text: e.target.value }); setError(''); }} />
                    {error && <p role="alert">{error}</p>}
                    <button type="button" disabled={locked || !edit.text.trim() || edit.text.trim() === edit.original} onClick={save}>保存</button>
                    <button type="button" onClick={() => setEdit(undefined)}>取消</button>
                  </div> : <Reading field={field} value={value} />}</dd>
                </div>;
              })}
            </dl>
          </section>;
        })}
      </div>
    </div>
    <div className="lpa-actions">
      <p><GameGlyph name="chat" size={15} />互动草稿<span>仅填入主输入框</span></p>
      {actions.map((label, i) => <button type="button" key={label} title={drafts[i]} onClick={() => {
        setNotice(appendPrivateDraft(npc.id, i) ? '「' + label + '」已加入草稿，尚未发送。' : '当前角色不可用。');
      }}>{label}</button>)}
    </div>
    {notice && <p className="lpa-notice" role="status">{notice}</p>}
  </section>;
}
