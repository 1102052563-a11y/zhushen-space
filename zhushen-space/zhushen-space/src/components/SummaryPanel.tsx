import { useEffect, useRef, useState } from 'react';
import { useMisc } from '../store/miscStore';
import { summarizeNow } from '../systems/storyMemory/actions';
import StoryArchive from './StoryArchive';
import StoryThreads from './StoryThreads';
import StoryMemorySettings from './StoryMemorySettings';
import Icon from './SettingsIcon';

const tabs = [['archive', '剧情档案', 'book'], ['items', '记忆小项', 'memory'], ['threads', '剧情伏笔', 'preset'], ['settings', '记忆设置', 'general']] as const;
type Tab = typeof tabs[number][0];

export default function SummaryPanel({ onClose, initialTab = 'archive' }: { onClose(): void; initialTab?: Tab }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const memory = useMisc(s => s.storyMemory);
  const extra = useMisc(s => s.storyThreads);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function generate(id?: string) {
    if (busy) return;
    setBusy(true);
    setNotice(id ? '正在重新生成 ' + id + '…' : '正在整理剧情…');
    try { setNotice(await summarizeNow(id)); }
    catch (e) { setNotice(e instanceof Error ? e.message : '总结失败，请稍后重试。'); }
    finally { setBusy(false); }
  }
  function change(next: Tab, id = '') {
    if (next === tab) return;
    setQuery(id);
    setTab(next);
    if (!busy) setNotice('');
  }
  const unresolved = memory.threads.filter(t => t.status !== 'done').length
    + extra.filter(t => !/已回收|已废弃/.test(t.state)).length;
  return <dialog className="sm-dialog sm-theme" aria-label="剧情记忆" ref={dialog}
    onCancel={e => { e.preventDefault(); onClose(); }}
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="sm-shell">
      <header className="sm-row sm-head">
        <h2><Icon name="book" size={23}/>剧情记忆</h2>
        <span className="sm-meta">第 {memory.turn} 回合</span>
        <button type="button" className="sm-close" onClick={onClose} aria-label="关闭剧情记忆"><Icon name="close" size={20}/></button>
      </header>
      <nav className="sm-tabs" aria-label="剧情记忆栏目">
        {tabs.map(([key, label, icon]) =>
          <button key={key} aria-pressed={tab === key} type="button" onClick={() => change(key)}>
            <Icon name={icon} size={16}/>{label}
            {key === 'threads' && unresolved > 0 && <span>{unresolved}</span>}
          </button>)}
      </nav>
      {notice && <div className="sm-message sm-row" role="status"><span>{notice}</span>
        {!busy && <button type="button" aria-label="收起提示" onClick={() => setNotice('')}><Icon name="close" size={15}/></button>}
      </div>}
      <div className="sm-body" key={tab}>
        {tab === 'settings' ? <StoryMemorySettings/> :
          <div className="sm-stack">
            {tab === 'threads'
              ? <StoryThreads threads={memory.threads} jump={id => change('items', id)} query={query} search={setQuery}/>
              : <StoryArchive memory={memory} itemsOnly={tab === 'items'} jump={id => change('threads', id)}
                  generate={generate} busy={busy} query={query} search={setQuery}/>}
          </div>}
      </div>
    </div>
  </dialog>;
}
