import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { captureBackground, onCancelBackground } from '../systems/backgroundTasks';
import {
  NPC_DIARY_CAP, npcDiaryBook, generateNpcDiary, tokenizeDiary, type NpcDiaryBook, type NpcDiaryEntry,
} from '../systems/npcDiary';
import GameGlyph from './GameGlyph';
import { NpcFace, NpcGlyph } from './NpcVisuals';
import { useSocialApiSettings } from './SocialApiSettings';
import './NpcDiaryPanel.css';

type Props = {
  onClose(): void;
  initialSelectedId?: string;
  onOpenNpc?(id: string): void;
  onOpenRoster?(): void;
};
function collectBooks(npcs: Record<string, NpcRecord>): NpcDiaryBook[] {
  return Object.values(npcs)
    .map(npcDiaryBook)
    .filter(book => book !== null)
    .sort((a, b) => Number(!!b.entries.length) - Number(!!a.entries.length)
      || (b.entries[0]?.at ?? 0) - (a.entries[0]?.at ?? 0)
      || b.npc.favor - a.npc.favor || b.npc.updatedAt - a.npc.updatedAt);
}

// 日记入口可以随时切换，生成中的同一角色只发一次请求。切换进度时清掉旧任务的提示。
type Job = { pending: boolean; error?: string };
const useDiaryJobs = create<Record<string, Job>>(() => ({}));
onCancelBackground(() => useDiaryJobs.setState({}, true));
async function writeDiary(id: string) {
  if (useDiaryJobs.getState()[id]?.pending) return;
  const active = captureBackground();
  if (!active()) return;
  useDiaryJobs.setState({ [id]: { pending: true } });
  try {
    const result = await generateNpcDiary(id);
    if (active()) useDiaryJobs.setState({ [id]: { pending: false, error: result.ok ? '' : result.msg } });
  } catch {
    if (active()) useDiaryJobs.setState({ [id]: { pending: false, error: '日记生成失败，请稍后重试。' } });
  }
}

function Ink({ text }: { text: string }) {
  const [visible, reveal] = useState(false);
  const label = visible ? '重新涂黑' : '辨认涂黑的字';
  return <button className="diary-ink" aria-pressed={visible} title={label}
    aria-label={visible ? text + '，' + label : label} onClick={() => reveal(!visible)}>
    {visible ? text : '█'.repeat(Array.from(text).length)}
  </button>;
}

function DiaryPage({ entry }: { entry: NpcDiaryEntry }) {
  const segments = tokenizeDiary(entry.content);
  return <article className="diary-paper">
    <header>
      <h4>{String(entry.date || '某日')}</h4>
      {entry.weather && <span>{String(entry.weather)}</span>}
    </header>
    <div className="diary-text">
      {segments.map((part, i) => {
        if (part.type === 'strike') return <s key={i}>{part.text}</s>;
        if (part.type === 'mark') return <mark key={i}>{part.text}</mark>;
        if (part.type === 'censored') return <Ink key={i} text={part.text} />;
        return part.text;
      })}
    </div>
    {entry.collection && <aside><GameGlyph name="pin" size={15}/><b>纪念品</b>{String(entry.collection)}</aside>}
    {segments.some(s => s.type === 'censored') && <p className="diary-hint">点按涂黑的字可查看原文。</p>}
  </article>;
}

function Reader({ book: { npc, entries, writable }, onOpenNpc, ensureApi }: {
  book: NpcDiaryBook; onOpenNpc: Props['onOpenNpc']; ensureApi: () => boolean;
}) {
  const [page, setPage] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const job = useDiaryJobs(s => s[npc.id]);
  const entry = entries[page] ?? entries[0];
  const full = entries.length >= NPC_DIARY_CAP;
  const name = npc.name || npc.id;
  return <section className="diary-reader" aria-label={name + '的日记'}>
    <div className="diary-owner">
      <NpcFace npc={npc} />
      <div>
        <h3 title={name}>{name}</h3>
        <span>{[npc.npcTag, npc.isDead ? '已故' : npc.archived ? '已归档' : npc.onScene ? '在场' : '离场', '好感 ' + (npc.favor ?? 0)].filter(Boolean).join(' · ')}</span>
      </div>
      {onOpenNpc && <button className="nr-action" onClick={() => onOpenNpc(npc.id)}><NpcGlyph name="npc"/>查看档案</button>}
    </div>
    {entries.length > 1 && <nav className="diary-pages" aria-label="切换日记">
      {entries.map((item, i) => <button key={i} aria-pressed={entry === item}
        title={String(item.date || '某日')} onClick={() => { setPage(i); setConfirm(false); }}>
        {i === 0 ? '最新' : '前 ' + i + ' 篇'}<span>{String(item.date || '某日')}</span>
      </button>)}
    </nav>}
    <div className="diary-scroll" key={page}>
      {entry ? <DiaryPage entry={entry}/> :
        <div className="diary-blank">
          <GameGlyph name="book" size={38}/>
          <h4>{job?.pending ? '正在写下第一篇日记…' : '还没有日记'}</h4>
          <p>生成日记后，可以从{npc.name}的视角读到最近的经历和心情。</p>
        </div>}
    </div>
    {writable && job?.error && <p role="alert" className="diary-error">{job.error}</p>}
    {writable ? <footer className="diary-foot">
      {confirm && <button className="nr-action" onClick={() => setConfirm(false)}>取消</button>}
      <span role="status">{confirm
        ? '生成成功后将替换最早的一篇。'
        : '日记不进入正文，每人保留最近 ' + NPC_DIARY_CAP + ' 篇。'}</span>
      <button className="nr-action diary-write" disabled={job?.pending} onClick={() => {
        if (!ensureApi()) return;
        if (full && !confirm) { setConfirm(true); return; }
        setConfirm(false);
        void writeDiary(npc.id);
      }}><NpcGlyph name="edit"/>{job?.pending ? '正在生成…' : confirm ? '确认生成' : '生成日记'}</button>
    </footer> : <footer className="diary-foot"><span>仅可查阅已有日记。</span></footer>}
  </section>;
}

export default function NpcDiaryPanel({ onClose, initialSelectedId, onOpenNpc, onOpenRoster }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const api = useSocialApiSettings('npcDiary');
  const records = useNpc(s => s.npcs);
  const books = useMemo(() => collectBooks(records), [records]);
  const [selected, select] = useState(initialSelectedId ?? books[0]?.npc.id);
  const [choosing, choose] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('全部');
  const jobs = useDiaryJobs();
  const current = books.find(b => b.npc.id === selected) ?? books[0];
  const needle = query.trim().toLowerCase();
  const filtered = books.filter(({ npc, entries }) =>
    (filter === '全部' || entries.length > 0)
    && (npc.name + ' ' + npc.id).toLowerCase().includes(needle));

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog className="nd-float diary-dialog" ref={dialog} aria-label="NPC 日记"
    onCancel={e => { e.preventDefault(); onClose(); }}
    onClick={e => { if (e.target === e.currentTarget) onClose(); }} onKeyDown={e => e.stopPropagation()}>
    <div className="nr-frame diary-frame" data-choosing={choosing}>
      <header className="nr-header">
        <span className="nr-medallion"><GameGlyph name="book" size={23}/></span>
        <h2>NPC 日记</h2>
        {current && <>
          <span className="diary-summary">{books.filter(b => b.entries.length).length} / {books.length} 人有日记</span>
          <button className="nr-action diary-choose" aria-expanded={choosing} onClick={() => choose(!choosing)}>
            <NpcGlyph name={choosing ? 'left' : 'npc'}/>{choosing ? '返回日记' : '切换人物'}
          </button>
        </>}
        <button type="button" className="nr-action" aria-haspopup="dialog" onClick={api.show}>API 设置</button>
        <button className="nr-close" aria-label="关闭日记" onClick={onClose}><GameGlyph name="close" size={19}/></button>
      </header>
      {current ? <div className="diary-layout">
        <section className="diary-people" aria-label="日记人物">
          <div className="nr-query">
            <GameGlyph name="search" />
            <input aria-label="查找人物" placeholder="搜索姓名或编号" value={query} onChange={e => setQuery(e.target.value)} />
            {query && <button aria-label="清除搜索" onClick={() => setQuery('')}><GameGlyph name="close"/></button>}
          </div>
          <div className="nr-tags" role="group" aria-label="筛选人物">
            {['全部', '有日记'].map(f => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}
          </div>
          <div className="diary-list">
            {filtered.map(({ npc, entries }) => <button key={npc.id} className="diary-person"
              aria-pressed={current.npc.id === npc.id} onClick={() => { select(npc.id); choose(false); }}>
              <NpcFace npc={npc}/>
              <span className="nr-copy">
                <strong title={npc.name || npc.id}>{npc.name || npc.id}</strong>
                <span className="nr-meta">{npc.id} · 好感 {npc.favor ?? 0}</span>
              </span>
              <span className="diary-count">{jobs[npc.id]?.pending ? '生成中' : entries.length ? entries.length + ' 篇' : '可生成'}</span>
            </button>)}
            {!filtered.length && <div className="diary-blank">
              <p>{needle ? '没有匹配的人物' : '还没有生成过日记'}</p>
              <button className="nr-action" onClick={() => { setQuery(''); setFilter('全部'); }}>显示全部人物</button>
            </div>}
          </div>
        </section>
        <Reader key={current.npc.id + ':' + current.entries[0]?.at} book={current} onOpenNpc={onOpenNpc} ensureApi={api.ensureConfigured} />
      </div> : <div className="diary-blank">
        <GameGlyph name="book" size={40}/>
        <h4>还没有可以查看的人物</h4>
        <p>在剧情中结识 NPC 并建立档案后，就能在这里查看日记。</p>
        <button className="nr-action" onClick={onOpenRoster ?? onClose}>{onOpenRoster ? '查看 NPC 档案' : '返回剧情'}</button>
      </div>}
    </div>
    {api.dialog}
  </dialog>;
}
