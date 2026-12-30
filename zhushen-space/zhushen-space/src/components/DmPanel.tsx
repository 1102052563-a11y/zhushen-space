import './AtlasViews.css';
import { PanelMark } from './PanelChrome';
import './DmPanel.css';
import { DmContactPicker, DmInbox, type DmTab } from './DmContacts';
import { useSocialApiSettings } from './SocialApiSettings';
import GameGlyph from './GameGlyph';
import { useContext, useState, useRef, useEffect } from 'react';
import { GenerationNoticeTarget } from './GenerationDiagnostics';
import { useDm, type DmDeal, type DmDealKind, type DmThread, type DmMessage, type DmProposal } from '../store/dmStore';
import { useItems, gradeNameClass, gradeBadgeClass } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { useSettings } from '../store/settingsStore';
import { useStickers, stickerUrlOf } from '../store/stickerStore';
import { normCur } from '../systems/dmTrade';

/* 通讯面板与频道、好友、角色档案共用同一份私信和群聊记录。 */

export interface DmHandlers {
  onReply: (threadId: string, text: string, opts?: { kind?: 'sticker' }) => Promise<void>;
  onPropose: (threadId: string, kind: DmDealKind, payload: DmProposal) => Promise<void>;
  onHaggle: (threadId: string, dealId: string, text: string) => Promise<void>;
  onAccept: (threadId: string, dealId: string) => { ok: boolean; error?: string };
  onGenArchive: (threadId: string) => Promise<void>;
  onAddFriend?: (threadId: string) => Promise<void>;
  onOpenNpc?: (cId: string) => void;
  onGroupReply?: (threadId: string, text?: string, opts?: { kind?: 'sticker' }) => Promise<void>;   // 👥群聊：text=主角发言；undefined=潜水（成员自治聊天）
  onEavesdrop?: (aId: string, bId: string) => Promise<{ ok: boolean; msg: string; lines: { sender: string; text: string }[]; discovered: boolean }>;   // 🕳窃听两离场角色
}

/* 单笔交易卡片（give/get + 对方话术 + 成交/讨价还价/婉拒）*/
function DealCard({ deal, busy, onAccept, onHaggle, onReject }: {
  deal: DmDeal; busy: boolean;
  onAccept: () => void; onHaggle: (text: string) => void; onReject: () => void;
}) {
  const [haggle, setHaggle] = useState(false);
  const [text, setText] = useState('');
  const gives: string[] = [];
  const gets: string[] = [];
  if (deal.giveItem) gives.push(`${deal.giveItem.name}${(deal.giveItem.qty ?? 1) > 1 ? ` ×${deal.giveItem.qty}` : ''}`);
  if (deal.giveCurrency && deal.giveCurrency.amount > 0) gives.push(`${deal.giveCurrency.amount} ${normCur(deal.giveCurrency.type)}`);
  if (deal.getItem) gets.push(`${deal.getItem.name}${(deal.getItem.qty ?? 1) > 1 ? ` ×${deal.getItem.qty}` : ''}`);
  if (deal.getCurrency && deal.getCurrency.amount > 0) gets.push(`${deal.getCurrency.amount} ${normCur(deal.getCurrency.type)}`);
  const kindLabel = deal.kind === 'buy' ? '购买' : deal.kind === 'sell' ? '出售/给予' : deal.kind === 'request' ? '索取' : deal.kind === 'transfer' ? '💸转账' : '以物换物';
  const done = deal.status === 'done';
  const dead = deal.status === 'rejected' || deal.status === 'cancelled';

  return (
    <div className={`mt-1.5 rounded-lg border px-2.5 py-2 text-[12px] ${done ? 'border-emerald-600/40 bg-emerald-900/10' : dead ? 'border-edge/50 bg-void/40 opacity-70' : 'border-amber-500/30 bg-void/50'}`}>
      <div className="flex items-center gap-1.5 mb-1">
        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-amber-500/40 text-amber-300/80">🤝 {kindLabel}</span>
        {done && <span className="font-mono text-[10px] text-emerald-300">✓ 已成交</span>}
        {dead && <span className="font-mono text-[10px] text-dim/50">{deal.status === 'rejected' ? '对方未答应' : '已取消'}</span>}
      </div>
      <div className="grid grid-cols-2 gap-2 font-mono">
        <div>
          <div className="text-[10px] text-dim/45">你交出</div>
          <div className="text-rose-300/85">{gives.length ? gives.join(' + ') : '（无）'}</div>
        </div>
        <div>
          <div className="text-[10px] text-dim/45">你获得</div>
          <div className={gradeNameClass(deal.getItem?.gradeDesc) || 'text-emerald-300/85'}>{gets.length ? gets.join(' + ') : '（无）'}</div>
        </div>
      </div>
      {deal.getItem?.gradeDesc && <span className={`inline-block mt-1 font-mono text-[10px] ${gradeBadgeClass(deal.getItem.gradeDesc)}`}>{deal.getItem.gradeDesc}{deal.getItem.category ? `·${deal.getItem.category}` : ''}</span>}
      {deal.source === 'source' && !done && <div className="mt-1 text-[10px] font-mono text-amber-200/55">（对方称自己没有，可代为筹来转卖，故价偏高）</div>}
      {deal.note && <div className="mt-1 text-[12px] text-dim/70 italic leading-snug">「{deal.note}」</div>}

      {!done && !dead && (
        <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
          <button onClick={onAccept} disabled={busy}
            className="px-2 py-0.5 rounded border border-emerald-600/50 text-emerald-300 hover:bg-emerald-900/30 disabled:opacity-40 font-mono text-[11px] transition-colors">✓ 成交</button>
          {deal.kind !== 'transfer' && <button onClick={() => setHaggle((v) => !v)} disabled={busy}
            className="px-2 py-0.5 rounded border border-amber-600/40 text-amber-300/80 hover:bg-amber-900/20 disabled:opacity-40 font-mono text-[11px] transition-colors">讨价还价</button>}
          <button onClick={onReject} disabled={busy}
            className="px-2 py-0.5 rounded border border-edge text-dim/60 hover:text-blood font-mono text-[11px] transition-colors">取消</button>
        </div>
      )}
      {haggle && deal.kind !== 'transfer' && !done && !dead && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <input value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && text.trim() && !busy) { onHaggle(text.trim()); setText(''); setHaggle(false); } }}
            placeholder="如：太贵了，便宜点 / 我再加50魂币换那把刀"
            className="flex-1 bg-void border border-edge rounded px-2 py-1 text-[12px] text-slate-200 focus:outline-none focus:border-amber-500/50" />
          <button onClick={() => { if (text.trim() && !busy) { onHaggle(text.trim()); setText(''); setHaggle(false); } }} disabled={busy || !text.trim()}
            className="shrink-0 px-2 py-1 rounded border border-amber-600/50 text-amber-300 hover:bg-amber-900/30 disabled:opacity-40 font-mono text-[11px] transition-colors">{busy ? '…' : '发出'}</button>
        </div>
      )}
    </div>
  );
}

function MsgBubble({ m, npcName, busy, h, threadId }: { m: DmMessage; npcName: string; busy: boolean; h: DmHandlers; threadId: string }) {
  const dm = useDm.getState();
  const [peeked, setPeeked] = useState(false);   // 撤回消息：点开偷看原文
  const who = m.senderName || npcName;   // 👥群消息显示发言人；单聊显示对方名
  if (m.from === 'system') {
    return <div className="text-center text-[11px] font-mono text-dim/45 py-1">— {m.text} —</div>;
  }
  // 戳一戳：居中演出行
  if (m.kind === 'poke') {
    return <div className="text-center text-[11px] font-mono text-amber-200/60 py-1">👉 「{who}」戳了戳你</div>;
  }
  // 撤回：居中占位，点开偷看原文（再点收起）
  if (m.kind === 'recalled') {
    return (
      <div className="text-center py-1">
        <button onClick={() => setPeeked((v) => !v)} className="text-[11px] font-mono text-dim/45 hover:text-dim/70 transition-colors">
          「{who}」撤回了一条消息{m.orig ? (peeked ? '' : '（偷看）') : ''}
        </button>
        {peeked && m.orig && <div className="mt-0.5 text-[12px] text-dim/60 italic">“{m.orig}”</div>}
      </div>
    );
  }
  const mine = m.from === 'player';
  // 😊 表情包：按名解析 URL（库里删了就降级为 [表情] 名 文本）
  if (m.kind === 'sticker') {
    const url = stickerUrlOf(m.text);
    return (
      <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
        <div className={`max-w-[60%] ${mine ? 'items-end' : 'items-start'} flex flex-col`}>
          {!mine && <div className="text-[10px] font-mono text-dim/45 mb-0.5 px-1">{who}</div>}
          {url
            ? <img src={url} alt={m.text} title={m.text} className="max-h-28 max-w-full rounded-lg object-contain" />
            : <div className="text-[12px] font-mono text-dim/55 px-2 py-1 rounded border border-edge">[表情] {m.text}</div>}
        </div>
      </div>
    );
  }
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[82%] ${mine ? 'items-end' : 'items-start'} flex flex-col`}>
        {!mine && <div className="text-[10px] font-mono text-dim/45 mb-0.5 px-1">{who}</div>}
        {/* 状态头（本轮第一条 NPC 消息携带）：对方此刻的情绪/地点/现状 + 心声（玩家可见的戏剧反讽，不回喂 AI） */}
        {!mine && m.meta && (m.meta.emotion || m.meta.location || m.meta.state) && (
          <div className="text-[10px] font-mono text-dim/50 mb-0.5 px-1 leading-snug">
            {[m.meta.emotion, m.meta.location, m.meta.state].filter(Boolean).join(' · ')}
          </div>
        )}
        {!mine && m.meta?.thought && (
          <div className="text-[10px] font-mono text-violet-300/45 mb-0.5 px-1 leading-snug italic">💭 {m.meta.thought}</div>
        )}
        <div className={`dm-bubble rounded-2xl px-3 py-1.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words ${mine ? 'bg-god/15 border border-god/30 text-slate-100 rounded-br-sm' : 'bg-panel border border-edge text-slate-200 rounded-bl-sm'}`}>
          {m.quote && <div className="mb-1 pl-2 border-l-2 border-edge text-[11px] text-dim/55 leading-snug">{m.quote}</div>}
          {m.text}
        </div>
        {m.deal && (
          <DealCard
            deal={m.deal} busy={busy}
            onAccept={() => h.onAccept(threadId, m.deal!.id)}
            onHaggle={(t) => h.onHaggle(threadId, m.deal!.id, t)}
            onReject={() => dm.updateDeal(threadId, m.deal!.id, { status: 'cancelled' })}
          />
        )}
      </div>
    </div>
  );
}

/* 主动来讯和会话内的「影响正文」是两个独立方向。 */
function InlineCommToggle() {
  const on = useSettings((s) => s.inlineComm?.on ?? true);
  const set = useSettings((s) => s.setInlineComm);
  return (
    <button onClick={() => set({ on: !on })}
      title={on ? '主动来讯已开。推进剧情时，契约者可能找你交易、组队，熟人也会来聊天或吐槽。点击关闭。' : '点击开启主动来讯，接收交易、组队邀请和熟人闲聊。'}
      aria-label={on ? '主动来讯已开' : '主动来讯已关'}
      className="dm-comm" aria-pressed={on}>
      <span>主动</span>来讯{on ? '开' : '关'}
    </button>
  );
}

/* 🕳 窃听弹窗（借鉴Abstract外置手机 peek·选两名离场角色→监听其私下交谈；花乐园币·有被察觉风险）*/
function EavesdropModal({ onClose, onEavesdrop }: { onClose: () => void; onEavesdrop: NonNullable<DmHandlers['onEavesdrop']> }) {
  const npcs = useNpc((s) => s.npcs);
  const [aId, setAId] = useState('');
  const [bId, setBId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [lines, setLines] = useState<{ sender: string; text: string }[]>([]);
  const [discovered, setDiscovered] = useState(false);
  const candidates = Object.values(npcs)
    .filter((n) => !!(n.name || '').trim() && !n.onScene && !n.isDead && !n.archived)
    .sort((a, b) => (b.favor ?? 0) - (a.favor ?? 0));
  function run() {
    if (!aId || !bId || aId === bId || busy) return;
    setBusy(true); setMsg(''); setLines([]); setDiscovered(false);
    onEavesdrop(aId, bId).then((r) => { setMsg(r.ok ? '' : r.msg); setLines(r.lines); setDiscovered(r.discovered); }).finally(() => setBusy(false));
  }
  const sel = 'flex-1 bg-void border border-edge rounded px-2 py-1.5 text-[12px] text-slate-200 focus:outline-none focus:border-god/50';
  return (
    <div className="dm-aux atlas-view absolute inset-0 z-10 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-xl border border-edge bg-void shadow-xl p-4 space-y-2.5 max-h-[85%] overflow-y-auto">
        <div className="flex items-center">
          <span className="text-[14px] font-bold text-slate-100">🕳 窃听</span>
          <span className="ml-2 text-[10px] font-mono text-dim/45">监听两名离场角色的私下交谈 · 500 乐园币/次 · 有被察觉风险</span>
          <span className="flex-1" />
          <button onClick={onClose} aria-label="关闭" className="shrink-0 w-8 h-8 text-dim/50 hover:text-blood">✕</button>
        </div>
        <div className="flex gap-2">
          <select value={aId} onChange={(e) => setAId(e.target.value)} className={sel}>
            <option value="">选对象 A…</option>
            {candidates.map((n) => <option key={n.id} value={n.id}>{n.name}{n.npcTag ? `（${n.npcTag}）` : ''}</option>)}
          </select>
          <select value={bId} onChange={(e) => setBId(e.target.value)} className={sel}>
            <option value="">选对象 B…</option>
            {candidates.filter((n) => n.id !== aId).map((n) => <option key={n.id} value={n.id}>{n.name}{n.npcTag ? `（${n.npcTag}）` : ''}</option>)}
          </select>
        </div>
        {candidates.length < 2 && <div className="text-[12px] font-mono text-dim/40 text-center py-2">离场角色不足两人，暂时无法监听</div>}
        <button onClick={run} disabled={busy || !aId || !bId || aId === bId}
          className="w-full py-1.5 rounded border border-cyan-600/50 text-cyan-300 hover:bg-cyan-900/20 disabled:opacity-40 text-[13px] font-mono transition-colors">{busy ? '监听中…' : '🕳 开始监听（500 乐园币）'}</button>
        {msg && <div className="text-[12px] font-mono text-amber-300/70">{msg}</div>}
        {discovered && <div className="text-[12px] font-mono text-blood border border-blood/40 rounded px-2 py-1">⚠ 他们察觉到了监听——两人对你的好感下降，后续剧情可能提防或对质。</div>}
        {lines.length > 0 && (
          <div className="space-y-1.5 border-t border-edge pt-2">
            {lines.map((l, i) => (
              <div key={i} className="text-[13px] leading-relaxed">
                <span className="font-mono text-[11px] text-cyan-300/70">{l.sender}</span>
                <span className="text-slate-300">：{l.text}</span>
              </div>
            ))}
            <div className="text-[10px] font-mono text-dim/40 pt-1">（窃听所得已作为场外情报进入下回合正文须知）</div>
          </div>
        )}
      </div>
    </div>
  );
}

/* 😊 表情包库管理弹窗（借鉴Abstract外置手机按名点播·玩家自建素材：名称→图片URL）*/
function StickerManagerModal({ onClose }: { onClose: () => void }) {
  const items = useStickers((s) => s.items);
  const [nm, setNm] = useState('');
  const [url, setUrl] = useState('');
  const [err, setErr] = useState('');
  function add() {
    const r = useStickers.getState().addSticker(nm, url);
    if (!r.ok) { setErr(r.error || '添加失败'); return; }
    setNm(''); setUrl(''); setErr('');
  }
  return (
    <div className="dm-aux atlas-view absolute inset-0 z-10 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-xl border border-edge bg-void shadow-xl p-4 space-y-2.5">
        <div className="flex items-center">
          <span className="text-[14px] font-bold text-slate-100">😊 表情包库</span>
          <span className="ml-2 text-[10px] font-mono text-dim/45">AI 和你都能在私聊/群聊里发；名称会给 AI 点播，图片仅本地渲染</span>
          <span className="flex-1" />
          <button onClick={onClose} aria-label="关闭" className="shrink-0 w-8 h-8 text-dim/50 hover:text-blood">✕</button>
        </div>
        <div className="flex gap-1.5">
          <input value={nm} onChange={(e) => setNm(e.target.value)} placeholder="名称（如 猫猫点头）"
            className="w-32 bg-void border border-edge rounded px-2 py-1 text-[12px] text-slate-200 focus:outline-none focus:border-god/50" />
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="图片 URL（https:// 或 data:image/…）"
            className="flex-1 bg-void border border-edge rounded px-2 py-1 text-[12px] text-slate-200 focus:outline-none focus:border-god/50" />
          <button onClick={add} disabled={!nm.trim() || !url.trim()}
            className="shrink-0 px-2 py-1 rounded border border-god/50 text-god hover:bg-god/10 disabled:opacity-40 text-[12px] font-mono">＋</button>
        </div>
        {err && <div className="text-[11px] font-mono text-blood">{err}</div>}
        <div className="max-h-64 overflow-y-auto grid grid-cols-4 gap-2 pr-1">
          {items.length === 0 && <div className="col-span-4 text-[12px] font-mono text-dim/40 text-center py-6">空空如也——添加几个表情包（贴图 URL），NPC 聊天就会用起来</div>}
          {items.map((it) => (
            <div key={it.id} className="relative group border border-edge rounded-lg p-1.5 flex flex-col items-center gap-1">
              <img src={it.url} alt={it.name} className="h-14 w-14 object-contain" />
              <span className="text-[10px] font-mono text-dim/60 truncate w-full text-center">{it.name}</span>
              <button onClick={() => useStickers.getState().removeSticker(it.id)} title="删除"
                className="absolute top-0 right-0 text-[10px] w-6 h-6 leading-6 rounded-full bg-blood/80 text-white">✕</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

type DmPanelProps = {
  onClose: () => void;
  focusThreadId?: string;
  initialTab?: DmTab;
  onOpenChannel?: () => void;
  h: DmHandlers;
};

export default function DmPanel(props: DmPanelProps) {
  return <DmWorkspace key={`${props.initialTab}:${props.focusThreadId}`} {...props} />;
}

function DmWorkspace({ onClose, initialTab = 'dm', focusThreadId, h, onOpenChannel }: DmPanelProps) {
  const noticeTarget = useContext(GenerationNoticeTarget);
  const threads = useDm(s => s.threads);
  const order = useDm(s => s.order);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 720px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 720px)');
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  const focus = focusThreadId && threads[focusThreadId];
  const [tab, setTab] = useState<DmTab>(() => focus ? focus.kind ?? 'dm' : initialTab);
  const inbox: Record<DmTab, DmThread[]> = { dm: [], group: [] };
  const unread = { dm: 0, group: 0 };
  for (const id of order) {
    const t = threads[id];
    if (!t) continue;
    const kind = t.kind === 'group' ? 'group' : 'dm';
    inbox[kind].push(t);
    unread[kind] += t.unread ?? 0;
  }
  const list = inbox[tab];
  const [selected, setSelected] = useState<string | undefined>(() => focus ? focus.id : list[0]?.id);
  const [showList, setShowList] = useState(!focus);
  const [composing, setComposing] = useState(false);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [stickerModal, setStickerModal] = useState(false);
  const [eavesModal, setEavesModal] = useState(false);
  const groupApi = useSocialApiSettings('groupChat');
  const choosing = composing || !list.length;
  const th = choosing || (compact && showList) ? undefined : list.find(t => t.id === selected) ?? list[0];

  // 窄屏仅停留在列表时，不应把首条会话误标为已读。
  useEffect(() => {
    if (th?.unread) useDm.getState().clearUnread(th.id);
  }, [th?.id, th?.unread]);

  function switchTab(next: DmTab) {
    if (next !== tab) setSelected(inbox[next][0]?.id);
    setTab(next);
    setShowList(true);
    setComposing(false);
  }

  function select(id: string) {
    setSelected(id);
    setShowList(false);
    setComposing(false);
  }

  function remove(t: DmThread) {
    if (!confirm(`删除${tab === 'group' ? '群聊' : '私信'}「${t.targetName}」及全部聊天记录？`)) return;
    useDm.getState().removeThread(t.id);
    setSelected(list.find(other => other.id !== t.id)?.id);
    setDrafts(prev => ({ ...prev, [t.id]: '' }));
    setShowList(true);
  }

  function withBusy(tid: string, fn: () => Promise<void>) {
    const instance = threads[tid]?.instanceId || tid;
    setBusy(prev => ({ ...prev, [instance]: true }));
    fn().finally(() => setBusy(prev => ({ ...prev, [instance]: false })));
  }

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="Dm" role="dialog" aria-modal="true" aria-label="通讯" className="atlas-view atlas-dm w-full h-[88dvh] flex flex-col overflow-hidden">
        <header data-sheet-head="" className="flex items-center border-b">
          <PanelMark id="dm" />
          <h2 data-sheet-title="" className="flex-1">通讯</h2>
          <div className="dm-tools">
            {h.onEavesdrop && <button onClick={() => setEavesModal(true)} title="监听两名离场角色的私下交谈">窃听</button>}
            <button onClick={() => setStickerModal(true)} title="管理表情包">表情包</button>
            <InlineCommToggle />
          </div>
          <button data-sheet-close="" aria-label="关闭通讯" title="关闭" onClick={onClose}><GameGlyph name="close" /></button>
        </header>
        <nav className="dm-tabs" aria-label="通讯分类">
          {(['dm', 'group'] as const).map(kind => (
            <button key={kind} aria-pressed={tab === kind} onClick={() => switchTab(kind)}>
              <PanelMark id={kind === 'dm' ? 'dm' : 'friends'} compact />
              {kind === 'dm' ? '私信' : '群聊'}
              {unread[kind] > 0 ? <b className="dm-unread">{unread[kind]}</b> : <small>{inbox[kind].length}</small>}
            </button>
          ))}
          {tab === 'group' && <button type="button" className="dm-api-settings" aria-haspopup="dialog" onClick={groupApi.show}>API 设置</button>}
          {composing && list.length > 0
            ? <button className="dm-secondary" onClick={() => setComposing(false)}><GameGlyph name="back" />返回会话</button>
            : list.length > 0 && <button className="dm-primary" onClick={() => setComposing(true)}>
              <span aria-hidden="true">＋</span>{tab === 'group' ? '新建群聊' : '发起私信'}
            </button>}
        </nav>
        <div ref={noticeTarget} className="dm-notice" />
        <div className="dm-workspace">
          {choosing ? (
            <DmContactPicker key={tab} tab={tab} onCreated={select} onOpenChannel={onOpenChannel} />
          ) : (
            <>
              {(!compact || showList) &&
                <DmInbox key={tab} list={list} tab={tab} onSelect={select} selected={th?.id} />}
              {th && <Conversation key={th.id} th={th} h={h} withBusy={withBusy} isBusy={!!busy[th.instanceId || th.id]}
                chatText={drafts[th.id] ?? ''} setChatText={value => setDrafts(prev => ({ ...prev, [th.id]: value }))}
                onBack={compact ? () => setShowList(true) : undefined} onRemove={() => remove(th)}
                ensureGroupApi={groupApi.ensureConfigured} onManageStickers={() => setStickerModal(true)} />}
            </>
          )}
        </div>
      </div>
      {groupApi.dialog}
      {stickerModal && <StickerManagerModal onClose={() => setStickerModal(false)} />}
      {eavesModal && h.onEavesdrop && <EavesdropModal onClose={() => setEavesModal(false)} onEavesdrop={h.onEavesdrop} />}
    </div>
  );
}

const dealLabels = { buy: '购买', give: '给予/出售', request: '索取', barter: '换物', transfer: '转账' };
type ActionKind = keyof typeof dealLabels;

function Conversation({ th, h, isBusy, withBusy, chatText, setChatText, onBack, onRemove, onManageStickers, ensureGroupApi }: {
  th: DmThread; h: DmHandlers; isBusy: boolean;
  withBusy: (tid: string, fn: () => Promise<void>) => void;
  chatText: string; setChatText: (value: string) => void;
  onBack?: () => void; onRemove: () => void; onManageStickers: () => void;
  ensureGroupApi: () => boolean;
}) {
  const playerItems = useItems(s => s.items);
  const sellable = playerItems.filter(it => !it.equipped && !it.locked && !it.archived && it.quantity > 0);
  const targetFriend = useNpc(s => !!(th.targetId && s.npcs[th.targetId]?.isFriend));
  const [action, setAction] = useState<ActionKind | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  const [stickerPick, setStickerPick] = useState(false);
  const stickerItems = useStickers(s => s.items);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const log = scrollRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [th.messages.length]);
  const group = th.kind === 'group';
  const reply = group ? h.onGroupReply : h.onReply;
  const info = group ? (th.members ?? []).map(m => m.name).join('、') :
    [th.targetTag, th.targetTier, th.targetJob, th.targetStrength].filter(Boolean).join(' · ');

  // 表单字段
  const [fItemName, setFItemName] = useState('');
  const [fQty, setFQty] = useState('1');
  const [fItemId, setFItemId] = useState(sellable[0]?.id ?? '');
  const [fPrice, setFPrice] = useState('');
  const [fPlea, setFPlea] = useState('');
  const [fWant, setFWant] = useState('');
  const [fCurrency, setFCurrency] = useState('乐园币');   // 💸转账币种

  function chooseAction(kind: ActionKind) {
    setAction(prev => prev === kind ? null : kind);
    setStickerPick(false);
    setFItemName(''); setFPrice(''); setFPlea(''); setFWant(''); setFQty('1');
    setFItemId(sellable[0]?.id ?? '');
  }

  function sendChat() {
    if (isBusy || !reply) return;
    const t = chatText.trim(); if (!t || (group && !ensureGroupApi())) return;
    setChatText('');
    withBusy(th.id, () => reply(th.id, t));
  }
  function submitAction() {
    if (group || isBusy || !action) return;
    let payload: DmProposal | null = null;
    if (action === 'buy') { if (!fItemName.trim()) return; payload = { itemName: fItemName.trim(), qty: Math.max(1, Number(fQty) || 1) }; }
    else if (action === 'give') { const it = sellable.find((x) => x.id === fItemId); if (!it) return; payload = { itemId: it.id, qty: Math.max(1, Math.min(Number(fQty) || 1, it.quantity || 1)), askPrice: fPrice ? Math.max(0, Number(fPrice) || 0) : undefined }; }
    else if (action === 'request') { if (!fItemName.trim()) return; payload = { itemName: fItemName.trim(), plea: fPlea.trim() || undefined }; }
    else if (action === 'barter') { const it = sellable.find((x) => x.id === fItemId); if (!it || !fWant.trim()) return; payload = { itemId: it.id, qty: Math.max(1, Math.min(Number(fQty) || 1, it.quantity || 1)), wantName: fWant.trim() }; }
    else if (action === 'transfer') { const amt = Number(fPrice); if (!Number.isSafeInteger(amt) || amt < 1) return; payload = { amount: amt, currency: fCurrency, note: fPlea.trim() || undefined }; }
    if (!payload) return;
    const kind: DmDealKind = action === 'give' ? 'sell' : action;
    setAction(null); setFItemName(''); setFPrice(''); setFPlea(''); setFWant(''); setFQty('1');
    withBusy(th.id, () => h.onPropose(th.id, kind, payload));
  }

  const inputCls = 'w-full bg-void border border-edge rounded px-2 py-1 text-[12px] text-slate-200 focus:outline-none focus:border-god/50';

  return (
    <section className="dm-conversation" aria-label={th.targetName}>
      <div className="dm-thread-head">
        {onBack && <button onClick={onBack} aria-label="返回会话列表"><GameGlyph name="back" /></button>}
        <div className="dm-person-text">
          <strong title={th.targetName}>{th.targetName}</strong>
          {info && <small title={info}>{info}</small>}
        </div>
        {group ? (
          <button aria-expanded={showMembers} onClick={() => setShowMembers(v => !v)}>
            {(th.members?.length ?? 0) + 1} 人 <GameGlyph name="down" size={14} />
          </button>
        ) : (
          <>
            {th.archived && th.targetId && h.onOpenNpc &&
              <button onClick={() => h.onOpenNpc!(th.targetId!)}>查看档案</button>}
            {!th.archived && <button onClick={() => withBusy(th.id, () => h.onGenArchive(th.id))}
              disabled={isBusy} title="根据频道发言和已知信息生成离场 NPC 档案">生成档案</button>}
            {h.onAddFriend && (targetFriend ? <span className="dm-friend">已是好友</span> :
              <button onClick={() => withBusy(th.id, () => h.onAddFriend!(th.id))} disabled={isBusy}
                title="未建档的联系人会先生成档案">加好友</button>)}
          </>
        )}
        <button className="dm-delete" onClick={onRemove} title="删除会话"><GameGlyph name="trash" size={16} /></button>
      </div>
      <button type="button" className="dm-story-switch" role="switch" aria-checked={!!th.storyLinked}
        aria-label="影响正文" aria-describedby="dm-story-hint"
        onClick={() => useDm.getState().patchThread(th.id, { storyLinked: !th.storyLinked })}>
        影响正文
        <small id="dm-story-hint">{group ? '让群成员记得你们最近的对话' : '让对方记得你们最近的私信'}</small>
        <span aria-hidden="true" />
      </button>
      {group && showMembers && (
        <div className="dm-members overflow-y-auto">
          <span>我</span>
          {th.members?.map(m => m.id && h.onOpenNpc ?
            <button key={m.id} onClick={() => h.onOpenNpc!(m.id!)} title="查看档案">{m.name}</button> :
            <span key={m.name}>{m.name}</span>)}
        </div>
      )}
      <div ref={scrollRef} role="log" aria-label="聊天记录" className="dm-log flex-1 overflow-y-auto space-y-3">
        {!th.messages.length && !isBusy && (
          <div className="dm-first">
            <PanelMark id={group ? 'friends' : 'dm'} />
            {th.sourceContent && <p>对方在频道说过「{th.sourceContent}」</p>}
            <p>{group ? '发一条消息，或点「潜水」听听大家在聊什么。' :
              '发条消息打个招呼，也可以直接赠送物品或发起交易。'}</p>
          </div>
        )}
        {th.messages.map(m => <MsgBubble key={m.id} m={m} npcName={th.targetName} busy={isBusy} h={h} threadId={th.id} />)}
        {isBusy && <p className="dm-busy" role="status">{group ? '群成员' : th.targetName}正在回复…</p>}
      </div>
      {/* 动作表单 */}
      {action && (
        <div className="dm-action overflow-y-auto shrink-0 border-t border-edge bg-panel/70 px-4 py-2.5 space-y-2">
          <div className="flex items-center gap-2 text-[12px] font-mono text-god/80">
            <span>{dealLabels[action]} · {th.targetName}</span>
            <span className="flex-1" />
            <button onClick={() => setAction(null)} aria-label="关闭交易" className="text-dim/50 hover:text-blood">✕</button>
          </div>
          {(action === 'buy' || action === 'request') && (
            <div className="flex gap-2">
              <input value={fItemName} onChange={(e) => setFItemName(e.target.value)} placeholder="想要的物品名" className={`${inputCls} flex-1`} />
              <input aria-label="数量" inputMode="numeric" value={fQty} onChange={(e) => setFQty(e.target.value.replace(/[^\d]/g, ''))} className={`${inputCls} w-14 font-mono`} />
            </div>
          )}
          {action === 'request' && (
            <input value={fPlea} onChange={(e) => setFPlea(e.target.value)} placeholder="说点什么（可空）：如 我手头紧，行行好…" className={inputCls} />
          )}
          {(action === 'give' || action === 'barter') && (
            <div className="flex gap-2">
              {sellable.length === 0 ? <div className="text-[12px] font-mono text-dim/40 py-1">背包里没有可交易的未装备物品</div> : (
                <select value={fItemId} onChange={(e) => setFItemId(e.target.value)} className={`${inputCls} flex-1 font-mono`}>
                  {sellable.map((it) => <option key={it.id} value={it.id}>{it.name}{it.gradeDesc ? `（${it.gradeDesc}）` : ''}{it.quantity > 1 ? ` ×${it.quantity}` : ''}</option>)}
                </select>
              )}
              <input aria-label="数量" inputMode="numeric" value={fQty} onChange={(e) => setFQty(e.target.value.replace(/[^\d]/g, ''))} className={`${inputCls} w-14 font-mono`} />
            </div>
          )}
          {action === 'give' && (
            <input inputMode="numeric" value={fPrice} onChange={(e) => setFPrice(e.target.value.replace(/[^\d]/g, ''))} placeholder="期望售价（留空 = 无偿赠予，对方会道谢/回礼）" className={`${inputCls} font-mono`} />
          )}
          {action === 'barter' && (
            <input value={fWant} onChange={(e) => setFWant(e.target.value)} placeholder="想换 TA 的什么物品（名称）" className={inputCls} />
          )}
          {action === 'transfer' && (
            <>
              <div className="flex gap-2">
                <input inputMode="numeric" value={fPrice} onChange={(e) => setFPrice(e.target.value.replace(/[^\d]/g, ''))} placeholder="转账金额" className={`${inputCls} flex-1 font-mono`} />
                <select value={fCurrency} onChange={(e) => setFCurrency(e.target.value)} className={`${inputCls} w-28 font-mono`}>
                  <option value="乐园币">乐园币</option>
                  <option value="灵魂钱币">灵魂钱币</option>
                </select>
              </div>
              <input value={fPlea} onChange={(e) => setFPlea(e.target.value)} placeholder="附言（可空）：如 拿去买点好装备 / 上次的谢礼" className={inputCls} />
            </>
          )}
          <div className="flex justify-end">
            <button onClick={submitAction} disabled={isBusy || (
                action === 'transfer' ? !(Number.isSafeInteger(Number(fPrice)) && Number(fPrice) > 0) :
                action === 'give' || action === 'barter' ? !sellable.some(it => it.id === fItemId) || (action === 'barter' && !fWant.trim()) :
                !fItemName.trim())}
              className="px-3 py-1 rounded border border-god/50 text-god hover:bg-god/10 disabled:opacity-40 text-[12px] font-mono transition-colors">{isBusy ? '…' : '发起'}</button>
          </div>
        </div>
      )}

      <footer className="dm-compose">
        {!group && <div className="dm-deals">
          {(Object.keys(dealLabels) as ActionKind[]).map(kind => (
            <button key={kind} onClick={() => chooseAction(kind)} aria-pressed={action === kind}>{dealLabels[kind]}</button>
          ))}
        </div>}
        {/* 😊 发送表情包 picker（点选即发；无表情包时引导去添加） */}
        {stickerPick && (
          <div className="px-3 pt-2 flex gap-2 flex-wrap max-h-28 overflow-y-auto">
            {stickerItems.length === 0 && (
              <button onClick={() => { setStickerPick(false); onManageStickers(); }} className="text-[11px] font-mono text-dim/50 hover:text-god">添加表情包</button>
            )}
            {stickerItems.map((it) => (
              <button key={it.id} disabled={isBusy || !reply} title={it.name}
                onClick={() => {
                  if (!reply || (group && !ensureGroupApi())) return;
                  setStickerPick(false);
                  withBusy(th.id, () => reply(th.id, it.name, { kind: 'sticker' }));
                }}
                className="border border-edge rounded-lg p-1 hover:border-god/50 disabled:opacity-40 transition-colors">
                <img src={it.url} alt={it.name} className="h-12 w-12 object-contain" />
              </button>
            ))}
          </div>
        )}
        <div className="dm-send">
          <button onClick={() => { setStickerPick(v => !v); setAction(null); }}
            disabled={isBusy} aria-pressed={stickerPick} title="发表情包">
            <GameGlyph name="photo" size={19} />
          </button>
          <input value={chatText} onChange={e => setChatText(e.target.value)} disabled={isBusy} aria-label="输入消息"
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) sendChat(); }}
            placeholder={group ? `在「${th.targetName}」里说点什么…` : `私信 ${th.targetName}…`} />
          {group && h.onGroupReply && (
            <button onClick={() => { if (ensureGroupApi()) withBusy(th.id, () => h.onGroupReply!(th.id)); }} disabled={isBusy}
              title="不发言，让群成员继续聊天">潜水</button>
          )}
          <button className="dm-primary" onClick={sendChat} disabled={isBusy || !reply || !chatText.trim()}>
            <GameGlyph name="send" size={15} />发送
          </button>
        </div>
      </footer>
    </section>
  );
}
