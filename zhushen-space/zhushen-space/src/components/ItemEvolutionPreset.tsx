import { useRef, useState, type ChangeEvent } from 'react';
import { extractItemPresetFromJson, useItems, type ItemPresetEntry } from '../store/itemStore';
import GameGlyph from './GameGlyph';

const pageSize = 10;
const estimate = (count: number) => Math.round(count / 3.5).toLocaleString();

function RuleRow({ entry }: { entry: ItemPresetEntry }) {
  const toggle = useItems(s => s.togglePresetEntry);
  const update = useItems(s => s.updatePresetEntry);
  const [mode, setMode] = useState<'closed' | 'read' | 'edit'>('closed');
  const [draft, setDraft] = useState(entry);
  const close = () => setMode('closed');

  return <div className="ie-row">
    <div className="ie-rule">
      <button type="button" className="ie-switch" role="switch" aria-checked={entry.enabled}
        aria-label={'启用规则 ' + entry.name} onClick={() => toggle(entry.identifier)}><i /></button>
      <button className="ie-rule-title" aria-expanded={mode !== 'closed'}
        onClick={() => { if (mode !== 'edit') setMode(mode === 'read' ? 'closed' : 'read'); }}>
        <span>{entry.name}</span>
        <small>{entry.source?.replace('prompts.', '') || entry.role} · 约 {estimate(entry.content.length)} 词符</small>
      </button>
      {mode !== 'edit' && <button className="ie-link" aria-expanded={mode === 'read'}
        onClick={() => setMode(mode === 'read' ? 'closed' : 'read')}>{mode === 'read' ? '收起' : '查看'}</button>}
      <button className="ie-btn" onClick={() => {
        if (mode === 'edit') return close();
        setDraft(entry);
        setMode('edit');
      }}>{mode === 'edit' ? '取消' : '编辑'}</button>
    </div>
    {mode === 'read' && <pre className="ie-rule-preview">{entry.content}</pre>}
    {mode === 'edit' && <div className="ie-rule-editor">
      <label>规则名称<input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
      <label>消息角色<select value={draft.role} onChange={e => setDraft({ ...draft, role: e.target.value })}>
        {['system', 'user', 'assistant'].map(role => <option key={role}>{role}</option>)}
      </select></label>
      <label>规则内容<textarea rows={8} value={draft.content}
        onChange={e => setDraft({ ...draft, content: e.target.value })} /></label>
      <div className="ie-actions">
        <small>{draft.content.length} 字符 · 约 {estimate(draft.content.length)} 词符</small>
        <button className="ie-btn ie-push" onClick={close}>取消</button>
        <button className="ie-btn ie-accent" onClick={() => {
          update(entry.identifier, { name: draft.name.trim() || entry.name, content: draft.content, role: draft.role });
          close();
        }}>保存</button>
      </div>
    </div>}
  </div>;
}

function Rules({ entries }: { entries: ItemPresetEntry[] }) {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [only, setOnly] = useState(false);
  const query = search.trim().toLowerCase();
  const matched = entries.filter(e => (!only || e.enabled) &&
    (!query || e.name.toLowerCase().includes(query) || e.content.toLowerCase().includes(query)));
  const total = Math.max(1, Math.ceil(matched.length / pageSize));
  const current = Math.min(page, total - 1);
  const visible = matched.slice(current * pageSize, (current + 1) * pageSize);
  const list = useRef<HTMLDivElement>(null);
  function go(next: number) {
    setPage(next);
    list.current?.scrollIntoView({ block: 'start' });
  }
  return <div className="ie-rules" ref={list}>
    <div className="ie-tools">
      <label className="ie-search"><GameGlyph name="search" />
        <input type="search" aria-label="搜索预设规则" placeholder="搜索规则名称或内容" value={search}
          onChange={e => { setSearch(e.target.value); setPage(0); }} />
      </label>
      <button className="ie-btn" aria-pressed={only} onClick={() => { setOnly(!only); setPage(0); }}>仅看已启用</button>
    </div>
    {visible.length ? visible.map(entry => <RuleRow key={entry.identifier} entry={entry} />) :
      <div className="ie-empty"><small>没有匹配的规则</small>
        <button className="ie-btn" onClick={() => { setSearch(''); setOnly(false); }}>清除筛选</button></div>}
    <footer className="ie-actions">
      <small>{only || query ? '匹配 ' : '共 '}{matched.length} 条</small>
      {total > 1 && <>
        <button className="ie-btn ie-push" disabled={!current} onClick={() => go(current - 1)}>上一页</button>
        <span>{current + 1} / {total}</span>
        <button className="ie-btn" disabled={current >= total - 1} onClick={() => go(current + 1)}>下一页</button>
      </>}
    </footer>
  </div>;
}

function exportPreset() {
  const { entries, presetName, presetVersion } = useItems.getState().settings;
  const json = JSON.stringify({
    name: presetName || '物品管理预设', version: presetVersion,
    entrySharedRules: entries.map(({ identifier: id, name, content, enabled, role }) => ({ id, name, content, enabled, role })),
  }, null, 2);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  link.download = (presetName || 'item-preset') + '.json';
  link.click();
  URL.revokeObjectURL(link.href);
}

export default function ItemEvolutionPreset() {
  const { entries = [], presetName, presetVersion } = useItems(s => s.settings);
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState<'disabled' | 'clear'>();
  const [details, setDetails] = useState(false);
  const [diagnostic, setDiagnostic] = useState(false);
  const [revision, setRevision] = useState(0);
  const enabled = entries.filter(entry => entry.enabled);
  const disabled = entries.length - enabled.length;
  const size = enabled.reduce((n, e) => n + e.content.length, 0);
  const custom = !!entries.length;

  async function readFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setConfirm(undefined);
    try {
      const result = extractItemPresetFromJson(await file.text());
      if (!result) return setMessage('未识别到有效条目，请检查 JSON 文件格式。');
      useItems.getState().setPresetEntries(result.entries, result.name, result.version);
      setRevision(v => v + 1);
      setDetails(false);
      setDiagnostic(false);
      setMessage('已导入「' + result.name + '」，共 ' + result.entries.length + ' 条。');
    } catch {
      setMessage('文件读取失败，请重新选择 JSON 文件。');
    }
  }

  function remove() {
    if (confirm === 'clear') {
      useItems.getState().clearPreset();
      setDetails(false);
      setDiagnostic(false);
      setMessage('已清除自定义预设，恢复内置规则。');
    } else {
      const count = useItems.getState().deleteDisabledEntries();
      setMessage('已删除 ' + count + ' 条未启用规则。');
    }
    setConfirm(undefined);
  }

  return <section className="ie-panel ie-preset">
    <header className="ie-heading">
      <h3><GameGlyph name="book" />演化预设</h3>
      <div className="ie-actions">
        <button className="ie-btn ie-accent" title="导入预设 JSON" onClick={() => input.current?.click()}>导入预设</button>
        <input hidden ref={input} type="file" accept=".json" onChange={readFile} />
        {custom && <button className="ie-btn" onClick={exportPreset} title="导出预设 JSON">导出</button>}
        <button className="ie-btn" aria-expanded={details}
          onClick={() => { setDetails(!details); setConfirm(undefined); }}>管理<GameGlyph name="down" size={14} /></button>
      </div>
    </header>
    <div className="ie-file">
      <GameGlyph name={enabled.length ? 'book' : 'shield'} size={22} />
      <div>
        <strong>{presetName || (custom ? '自定义预设' : '内置规则')}{presetVersion != null && <small> v{presetVersion}</small>}</strong>
        <small>{enabled.length ?
          <>启用 {enabled.length} / {entries.length} 条 · 约 {estimate(size)} 词符{size > 8000 && ' · 内容较长'}</> :
          custom ? '全部规则已停用，当前使用内置规则。' : '无需导入即可使用。导入 JSON 后可逐条查看和编辑。'}</small>
      </div>
      {custom && <div className="ie-meter" aria-hidden="true"><i style={{ width: (enabled.length * 100 / entries.length) + '%' }} /></div>}
    </div>
    {details && <div className="ie-manage">
      <div className="ie-actions">
        {custom && <button className="ie-btn" title="启用物品相关条目并停用其余条目"
          onClick={() => {
            const kept = useItems.getState().smartFilterEntries();
            setMessage('已启用 ' + kept + ' 条物品相关规则，其余已停用。');
            setConfirm(undefined);
          }}>智能筛选</button>}
        <button className="ie-btn" aria-expanded={diagnostic} onClick={() => setDiagnostic(!diagnostic)}>诊断</button>
        {!!disabled && <button className="ie-btn ie-delete" onClick={() => setConfirm('disabled')}>删除未启用 ({disabled})</button>}
        {(presetName || custom) && <button className="ie-btn ie-delete" onClick={() => setConfirm('clear')}>清除预设</button>}
      </div>
      {confirm && <div className="ie-actions">
        <span>{confirm === 'disabled' ? '删除 ' + disabled + ' 条未启用规则？' : '清除整个预设并恢复内置规则？'}</span>
        <button className="ie-btn ie-push" onClick={() => setConfirm(undefined)}>取消</button>
        <button className="ie-btn ie-remove" onClick={remove}>确认删除</button>
      </div>}
      {diagnostic && <div className="ie-diagnostics">
        <p>{presetName || '内置规则'} · 共 {entries.length} 条 · 已启用 {enabled.length} 条</p>
        {entries.map(entry => <p key={entry.identifier}>{entry.enabled ? '启用' : '停用'} · {entry.name} · {entry.identifier}</p>)}
      </div>}
    </div>}
    {message && <div className="ie-actions ie-message" role="status">
      <span>{message}</span>
      <button className="ie-link ie-push" onClick={() => setMessage('')} aria-label="关闭提示"><GameGlyph name="close" /></button>
    </div>}
    {custom && <Rules key={revision} entries={entries} />}
  </section>;
}
