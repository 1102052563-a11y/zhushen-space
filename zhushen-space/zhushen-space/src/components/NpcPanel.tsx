import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { clearRosterRows, removableRows } from '../systems/rosterActions';
import { useNpc, hasRealNpcName, type NpcRecord } from '../store/npcStore';
import { isPetLike } from '../systems/petEvolution';   // 宠物/召唤物分流：默认档案排除宠物，petMode 只看宠物
import { isDmableTag } from '../store/dmStore';
import { normalizeTier } from '../systems/derivedStats';
import { TierBadge } from './resonance/RankBadge';
import { listSnapshots, removeSnapshot, clearLibrary, REASON_LABEL, type NpcSnapshot } from '../systems/npcLibrary';   // NPC 图书馆：只进不出的档案库（删除仅供玩家显式清理）
import { restoreSnapshot, aiSyncSnapshot } from '../systems/npcRestore';                 // 找回：A 确定性还原 / B AI 提取同步
import NpcDetail from './NpcDetail';
const NpcDiaryPanel = lazy(() => import('./NpcDiaryPanel'));
const RelationGraphModal = lazy(() => import('./RelationGraph'));   // 🕸 全局关系图谱（懒加载·不进主 chunk）

import GameGlyph from './GameGlyph';
import { NpcFace, NpcFavor, NpcGlyph } from './NpcVisuals';
import { NpcName } from './NpcName';
function NpcCard({ npc, onOpen, onDm, onToggleFriend, onManualUpdate, onRestore, onArchive, updating }: { npc: NpcRecord; onOpen: () => void; onDm?: (r: NpcRecord) => void; onToggleFriend?: (id: string, on: boolean) => void; onManualUpdate?: (id: string) => void; onRestore?: (id: string) => void; onArchive?: (id: string) => void; updating?: boolean }) {
  const itemCount = npc.items?.length ?? 0;
  const canDm = !!onDm && !npc.isDead && isDmableTag(npc.npcTag);
  const canFriend = !!onToggleFriend && !npc.isDead && isDmableTag(npc.npcTag);

  const realm = (npc.realm || '').split('|').join(' · ');
  const tier = normalizeTier(npc.realm);
  const role = npc.profession || npc.personality;
  const tag = npc.isDead ? '已死亡' : npc.archived ? '已归档' : !npc.onScene ? '已离场' : '';
  return <article className="nr-card">
    <button className="nr-profile" onClick={onOpen}>
      <NpcFace npc={npc} />
      <span className="nr-copy">
        <span className="nr-title">
          <strong><NpcName npc={npc}/></strong>
          {npc.npcTag && <small>{npc.npcTag}</small>}
          {npc.partyMember && <small>队友</small>}
          {tag && <small data-dead={npc.isDead}>{tag}</small>}
        </span>
        <span className="nr-meta">
          {[npc.id, npc.gender, npc.profession].filter(Boolean).join(' · ')}
        </span>
        {(realm || role) && <span className="nr-meta" title={realm || role}>
          {tier && realm.startsWith(tier)
            ? <><TierBadge tier={tier} />{realm.slice(tier.length)}</>
            : realm || role}
        </span>}
        <NpcFavor value={npc.favor} />
      </span>
      <NpcGlyph name="right" />
      {npc.review && <span className="nr-review"><NpcGlyph name="quote" size={16}/><span>{npc.review}</span></span>}
    </button>
    <div className="nr-card-tools">
      {itemCount > 0 && <span title="持有物品"><GameGlyph name="bag" size={15}/>{itemCount}</span>}
      {canDm && <button onClick={() => onDm!(npc)} title={'私信 ' + (npc.name || npc.id)}><GameGlyph name="chat" size={15}/>私信</button>}
      {canFriend && <button onClick={() => onToggleFriend!(npc.id, !npc.isFriend)} title={npc.isFriend ? '移出好友栏' : '加为好友（每回合参与演化）'}
        aria-pressed={!!npc.isFriend}><NpcGlyph name="star" size={15}/>{npc.isFriend ? '已好友' : '好友'}</button>}
      {!npc.onScene && onRestore && <button onClick={() => onRestore(npc.id)} title="重新上场并解除归档"><NpcGlyph name="restore" size={15}/>上场</button>}
      {!npc.archived && onArchive && <button onClick={() => onArchive(npc.id)} title="封存档案，暂停演化和召回，可随时重新上场"><NpcGlyph name="store" size={15}/>归档</button>}
      {onManualUpdate && !npc.isDead && <button onClick={() => onManualUpdate(npc.id)} disabled={updating}
        title="按最近一次正文，用 AI 单独更新该角色的档案、属性和技能"><GameGlyph name="redo" size={15}/>{updating ? '更新中' : 'AI 更新'}</button>}
    </div>
  </article>;
}

/* ════════════════════════════════════════════
   NPC 图书馆（只进不出的档案库）
   任何被删除/被合并掉的真实 NPC，消失前都在这里留了全量快照。此处可「找回」。
   ⚠ 模块级组件，绝不内联进主弹窗——内联会导致每次父组件重渲染就整个重挂（输入法/焦点全断）。
════════════════════════════════════════════ */
function LibrarySection({ query, onRestored }: { query: string; onRestored: (id: string) => void }) {
  const [snaps, setSnaps] = useState<NpcSnapshot[] | null>(null);
  const [busy, setBusy] = useState<string>('');
  const [msg, setMsg] = useState<string>('');
  const [confirmClear, setConfirmClear] = useState(false);

  const reload = () => { void listSnapshots().then(setSnaps).catch(() => setSnaps([])); };
  useEffect(reload, []);

  // 删除都是玩家显式清理（removeSnapshot / clearLibrary 本就只供玩家）：落 IndexedDB 后刷新列表。
  const delOne = async (key: string) => { setBusy('del:' + key); await removeSnapshot(key); setBusy(''); setMsg(''); reload(); };
  const delByName = async (name: string, keys: string[]) => {
    setBusy('name:' + name);
    for (const k of keys) await removeSnapshot(k);
    setBusy(''); setMsg(`已删除「${name}」的 ${keys.length} 份快照`); reload();
  };
  const doClear = async () => { setBusy('__clear__'); await clearLibrary(); setBusy(''); setConfirmClear(false); setMsg('图书馆已清空'); reload(); };

  if (snaps === null) {
    return <div className="flex items-center justify-center h-40 text-dim/40 text-sm font-mono"><span className="animate-spin mr-2">◌</span> 读取图书馆…</div>;
  }
  if (snaps.length === 0) {
    return (
      <div className="nr-empty"><GameGlyph name="book" size={40}/><strong>暂无快照</strong>
        <p>有姓名的 NPC 在删除或合并前会保留完整快照，可在这里找回。</p>
      </div>
    );
  }

  // 同名份数（供「删同名」批量清理：一次清掉反复入库的重复角色/战斗敌人）
  const nameCounts = new Map<string, number>();
  for (const s of snaps) nameCounts.set(s.name, (nameCounts.get(s.name) ?? 0) + 1);
  const needle = query.toLowerCase().trim();
  const matched = snaps.filter(s => (s.name + ' ' + s.npcId).toLowerCase().includes(needle));
  return (
    <div className="nr-library space-y-2">
      {/* 头部：总数 + 一键清空（不可恢复·二次确认） */}
      <div className="flex items-center gap-2 px-1 flex-wrap">
        <span className="text-[12px] font-mono text-dim/50 flex-1 min-w-[8rem]">
          共 {snaps.length} 份快照{nameCounts.size < snaps.length ? `（${nameCounts.size} 个不同角色）` : ''}
        </span>
        {!confirmClear ? (
          <button onClick={() => { setConfirmClear(true); setMsg(''); }} disabled={!!busy}
            className="px-2 py-1 rounded text-[12px] font-mono border border-blood/40 text-blood/80 hover:bg-blood/10 disabled:opacity-40 transition-colors">清空全部</button>
        ) : (
          <>
            <span className="text-[12px] font-mono text-blood/80">清空后不可恢复，确定？</span>
            <button onClick={() => void doClear()} disabled={!!busy}
              className="px-2 py-1 rounded text-[12px] font-mono border border-blood text-blood bg-blood/10 hover:bg-blood/20 disabled:opacity-40 transition-colors">{busy === '__clear__' ? '◌ 清空中' : '确认清空'}</button>
            <button onClick={() => setConfirmClear(false)} disabled={!!busy}
              className="px-2 py-1 rounded text-[12px] font-mono border border-edge text-dim hover:text-slate-200 transition-colors">取消</button>
          </>
        )}
      </div>
      {msg && <div className="rounded-lg border border-god/30 bg-god/5 px-3 py-2 text-[12px] font-mono text-god/80">{msg}</div>}
      {!matched.length && <div className="nr-empty"><strong>没有匹配的快照</strong></div>}
      {matched.map((s) => {
        const dup = nameCounts.get(s.name) ?? 1;
        return (
        <div key={s.key} className="rounded-lg border border-edge bg-panel/60 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-100 flex-1 truncate">{s.name}</span>
            <span className="text-[11px] font-mono text-dim/40">{s.npcId}</span>
            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-void/60 text-amber-300/70">{REASON_LABEL[s.reason]}</span>
          </div>
          <div className="text-[11px] font-mono text-dim/40 mt-0.5">
            {new Date(s.archivedAt).toLocaleString()}
            {s.record?.realm ? ` · ${s.record.realm}` : ''}
            {s.record?.deedLog?.length ? ` · 经历 ${s.record.deedLog.length}` : ''}
            {typeof s.record?.favor === 'number' ? ` · 好感 ${s.record.favor}` : ''}
          </div>
          <div className="flex gap-1.5 mt-2 flex-wrap">
            <button
              disabled={!!busy}
              onClick={() => {
                setBusy(s.key);
                const r = restoreSnapshot(s);
                setMsg(r.msg);
                setBusy('');
                if (r.ok) onRestored(r.id);
              }}
              title="确定性还原：档案 / 技能 / 天赋 / 记忆 / 头像原样写回；若已有同名档案会自动合并（丰满的那份当留存者）"
              className="px-2 py-1 rounded text-[12px] font-mono border border-god/40 text-god hover:bg-god/10 disabled:opacity-40 transition-colors"
            >找回</button>
            <button
              disabled={!!busy}
              onClick={async () => {
                const cur = useNpc.getState().npcs[s.npcId];
                if (!cur) { setMsg('当前没有同 ID 的档案可同步 —— 请先点「找回」'); return; }
                setBusy(s.key);
                setMsg('AI 同步中…');
                const r = await aiSyncSnapshot(s, s.npcId);
                setMsg(r.msg);
                setBusy('');
              }}
              title="AI 提取同步：把这份旧快照里的历史/关系/感情线，融进当前那份同 ID 的档案（适合「当前是 AI 新建空壳」的情况）"
              className="px-2 py-1 rounded text-[12px] font-mono border border-edge text-dim hover:text-slate-200 disabled:opacity-40 transition-colors"
            >{busy === s.key ? '◌ 处理中' : 'AI 同步'}</button>
            <div className="flex-1" />
            {dup > 1 && (
              <button
                disabled={!!busy}
                onClick={() => void delByName(s.name, (snaps ?? []).filter((x) => x.name === s.name).map((x) => x.key))}
                title={`删除全部「${s.name}」的 ${dup} 份快照（清理反复入库的重复角色 / 战斗敌人）`}
                className="px-2 py-1 rounded text-[12px] font-mono border border-blood/30 text-blood/70 hover:bg-blood/10 disabled:opacity-40 transition-colors"
              >{busy === 'name:' + s.name ? '◌ 删除中' : `删同名 ×${dup}`}</button>
            )}
            <button
              disabled={!!busy}
              onClick={() => void delOne(s.key)}
              title="从图书馆删除这一份快照（只删这条·不影响当前存档里的同名角色）"
              className="px-2 py-1 rounded text-[12px] font-mono border border-blood/30 text-blood/70 hover:bg-blood/10 disabled:opacity-40 transition-colors"
            >{busy === 'del:' + s.key ? '◌' : '删除'}</button>
          </div>
        </div>
        );
      })}
    </div>
  );
}

/* ════════════════════════════════════════════
   主弹窗
════════════════════════════════════════════ */
export default function NpcPanel({ onClose, onDm, onManualUpdate, manualUpdatingId, onObserve, observingId, observations, onCultivate, petMode, initialSelectedId }: { onClose: () => void; onDm?: (r: NpcRecord) => void; onManualUpdate?: (id: string) => void; manualUpdatingId?: string | null; onObserve?: (id: string) => void; observingId?: string | null; observations?: Record<string, { text: string; turn: number }>; onCultivate?: (r: NpcRecord) => void; petMode?: boolean; initialSelectedId?: string }) {
  const npcs      = useNpc((s) => s.npcs);
  const setFriend = useNpc((s) => s.setFriend);
  const upsertNpc = useNpc((s) => s.upsertNpc);
  const restoreNpc = (id: string) => upsertNpc(id, { onScene: true, archived: false });   // 重新上场（离场/归档皆拉回在场，解除归档；非删除）
  const archiveNpc = (id: string) => upsertNpc(id, { onScene: false, archived: true });   // 归档：玩家主动封存（独立第三态），不再参与自治/演化/召回，随时可拉回，非删除

  // 死亡角色不出现在档案列表（仍保留在 store 里，仅不展示）。
  // 只认 isDead 标记（与在场浮窗/其余各处一致）——不再在展示层重跑 looksDead，
  // 否则丧尸/不死生物这类「状态里本就含死字但其实是活跃敌人」的 NPC 会被误判死亡、整条从档案消失。
  const isDeadNpc = (r: NpcRecord) => !!r.isDead;
  const [showDead, setShowDead] = useState(false);   // 默认隐藏已死亡；用户报"NPC消失"多半是角色在剧情里死了→本被过滤掉，开这个能看回来（档案仍在，未删）
  // 无名编号空壳(C11/C22…)不进档案列表——它们要么会被自动清理，要么待补名后才以真名出现。
  // （仍想手动处理可去「设置→变量管理→NPC演化」的管理面板，那里不过滤。）
  // petMode=宠物/召唤物专属花名册；否则 NPC 档案排除宠物/召唤物（它们有独立的 🐾 面板·严格区分）。
  const records  = Object.values(npcs).filter((r) => (showDead || !isDeadNpc(r)) && hasRealNpcName(r) && (petMode ? isPetLike(r) : !isPetLike(r))).sort((a, b) => b.updatedAt - a.updatedAt);
  // 已死亡的真实 NPC 份数（供「☠ 已死亡」开关：>0 才显示开关；默认隐藏它们，避免丧尸/复活误判刷屏）
  const deadCount = Object.values(npcs).filter((r) => isDeadNpc(r) && hasRealNpcName(r) && (petMode ? isPetLike(r) : !isPetLike(r))).length;
  // 三态互斥（不变量 archived⟹!onScene）：在场 / 离场（AI 剧情自动收起·仍被追踪）/ 归档（玩家主动封存·不参与 AI 处理）
  const onScene  = records.filter((r) => r.onScene && !r.archived);
  const offScene = records.filter((r) => !r.onScene && !r.archived);
  const archived = records.filter((r) => r.archived);

  const [tab, setTab]           = useState<'on' | 'off' | 'arc' | 'lib'>('on');
  const [search, setSearch]     = useState('');
  const [tagFilter, setTagFilter] = useState<string>('');   // 标签筛选（空=全部）
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const [pendingClear, setPendingClear] = useState<NpcRecord[]>([]);
  const [clearError, setClearError] = useState('');
  const [graphOpen, setGraphOpen] = useState(false);   // 🕸 关系图谱弹窗
  const [diaryOpen, setDiaryOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null);   // 从正文点击人名时直接落到该角色详情

  const selected = selectedId ? npcs[selectedId] : null;

  const TAGS = petMode ? ['宠物', '召唤物'] : ['契约者', '土著', '随从'];

  const displayed = (tab === 'on' ? onScene : tab === 'off' ? offScene : archived).filter((r) => {
    if (tagFilter && r.npcTag !== tagFilter) return false;
    if (!search) return true;
    const q = search.trim().toLowerCase();
    return (
      (r.name || '').toLowerCase().includes(q) ||
      r.id.toLowerCase().includes(q) ||
      (r.realm || '').toLowerCase().includes(q) ||
      (r.personality || '').toLowerCase().includes(q)
    );
  });

  const pages = [
    { id: 'on', label: '在场', count: onScene.length },
    { id: 'off', label: '离场', count: offScene.length },
    { id: 'arc', label: '归档', count: archived.length },
    { id: 'lib', label: '图书馆' },
  ] as const;
  const title = petMode ? '宠物 / 召唤物' : 'NPC 档案';
  const [libraryQuery, setLibraryQuery] = useState('');
  const isLibrary = tab === 'lib';
  const query = isLibrary ? libraryQuery : search;
  const updateQuery = isLibrary ? setLibraryQuery : setSearch;
  const canClear = (tab === 'on' || tab === 'off') && removableRows(displayed, !!petMode).length > 0;
  const empty = search.trim() || tagFilter
    ? '没有匹配的档案' : tab === 'arc' ? '暂无归档' : tab === 'off' ? '暂无离场记录' : petMode ? '暂无在场伙伴' : '当前无在场 NPC';
  const hint = tab === 'arc' ? '已归档角色暂停演化与召回，可随时重新上场。'
    : tab === 'off' ? '离场后仍会参与演化，归档后暂停。'
    : petMode ? '在场的宠物与召唤物' : '当前场景中的人物';
  return (
    <div className="npc-roster fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="nr-frame" role="dialog" aria-modal="true" aria-label={title}>
        <header className="nr-header">
          <span className="nr-medallion"><NpcGlyph name={petMode ? 'pet' : 'npc'} size={23}/></span>
          <h2>{title}</h2>
          {!petMode && <button className="nr-action" onClick={() => setDiaryOpen(true)} title="选择人物，查看或生成日记">
            <GameGlyph name="book"/>日记
          </button>}
          {records.length > 0 && <button className="nr-action" onClick={() => setGraphOpen(true)} title="查看所有角色的人际关系">
            <NpcGlyph name="graph"/>图谱
          </button>}
          <button onClick={onClose} className="nr-close" title="关闭" aria-label={'关闭' + title}><GameGlyph name="close" size={19}/></button>
        </header>

        <dialog ref={confirmDialog} aria-label="确认清空本页" onClose={() => setPendingClear([])}
          className="m-auto p-4 w-[min(92vw,24rem)] max-h-[86dvh] overflow-y-auto border border-edge rounded-xl text-slate-100 bg-panel backdrop:bg-black/70">
          <h2 className="font-bold">清空此页的 {pendingClear.length} 份{petMode ? '宠物或召唤物' : 'NPC'}档案？</h2>
          <p className="my-2 text-xs text-dim">只删除以下档案和相关技能、记忆。其他名册、已归档和已封存的档案保留。</p>
          <ul className="max-h-[28dvh] overflow-y-auto text-sm">
            {pendingClear.map(row => <li key={row.id}>{row.name} · {row.id}</li>)}
          </ul>
          {clearError && <p role="alert" className="mt-2 text-sm text-blood">{clearError}</p>}
          <div className="mt-3 flex justify-end gap-3">
            <button className="px-3 py-2 border border-edge rounded" onClick={() => confirmDialog.current?.close()}>取消</button>
            <button className="px-3 py-2 border border-blood/50 rounded text-blood" disabled={!!clearError} onClick={() => {
              try {
                if (!clearRosterRows(pendingClear, !!petMode)) return setClearError('档案已变化，请关闭窗口后重新确认。');
                confirmDialog.current?.close();
              } catch { setClearError('未能完成清空，请检查档案后重试。'); }
            }}>确认删除</button>
          </div>
        </dialog>
        <nav className="nr-pages" aria-label={title + '分类'}>
          {pages.map(page => <button key={page.id} aria-pressed={tab === page.id}
            onClick={() => setTab(page.id)}>
            {page.label}
            {'count' in page && <span>{page.count}</span>}
          </button>)}
        </nav>
        <div className="nr-filters">
          <label className="nr-query"><GameGlyph name="search"/>
            <input value={query} onChange={e => updateQuery(e.target.value)}
              aria-label={isLibrary ? '查找快照' : '查找档案'} placeholder={isLibrary ? '搜索快照姓名或 ID…' : '搜索姓名/ID/阶位…'} />
            {query && <button type="button" onClick={() => updateQuery('')} aria-label="清除搜索"><GameGlyph name="close"/></button>}
          </label>
          {!isLibrary && <>
            <div className="nr-tags" role="group" aria-label="角色标签">
              {['', ...TAGS].map(tg => <button key={tg} aria-pressed={tagFilter === tg}
                onClick={() => setTagFilter(tagFilter === tg ? '' : tg)}>{tg || '全部'}</button>)}
            </div>
            {deadCount > 0 && <button className="nr-dead" onClick={() => setShowDead(v => !v)} aria-pressed={showDead}
              title="在各分区中同时显示已死亡的角色">已死亡 {deadCount}</button>}
          </>}
        </div>
        <div key={tab} className="nr-body">
          {isLibrary ? (
            <LibrarySection query={libraryQuery} onRestored={id => { setTab(useNpc.getState().npcs[id]?.onScene ? 'on' : 'off'); setSelectedId(id); }} />
          ) : displayed.length === 0 ? (
            <div className="nr-empty">
              <NpcGlyph name={tab === 'arc' ? 'store' : petMode ? 'pet' : 'npc'} size={40}/>
              <strong>{empty}</strong>
              {search.trim() || tagFilter ? <button className="nr-action" onClick={() => { setSearch(''); setTagFilter(''); }}>重置筛选</button>
                : <p>{tab === 'arc' ? '在角色卡片下方选择「归档」即可封存。' : records.length > 0 ? '可切换分区，查看其他档案。'
                  : petMode ? '获得宠物或召唤物后，可以在这里查看并培养。' : '启用 NPC 演化后，遇见的角色会在这里建立档案。'}</p>}
            </div>
          ) : (
            <div className="nr-grid">
              {displayed.map(npc => <NpcCard key={npc.id} npc={npc} onOpen={() => setSelectedId(npc.id)}
                onDm={onDm} onToggleFriend={setFriend} onManualUpdate={onManualUpdate} onRestore={restoreNpc}
                onArchive={archiveNpc} updating={manualUpdatingId === npc.id} />)}
            </div>
          )}
        </div>
        {!isLibrary && <footer className="nr-foot">
          <span role="status">{displayed.length} 份档案</span>
          <span className="nr-foot-hint">{hint}</span>
          {canClear && <button onClick={() => {
            setPendingClear(removableRows(displayed, !!petMode));
            setClearError('');
            confirmDialog.current?.showModal();
          }}><GameGlyph name="trash" size={15}/>清空本页</button>}
        </footer>}
      </div>

      {/* 🕸 全局关系图谱：点节点直接落到该角色档案 */}
      {graphOpen && (
        <Suspense fallback={null}>
          <RelationGraphModal
            onClose={() => setGraphOpen(false)}
            onSelect={(id) => { if (npcs[id]) { setGraphOpen(false); setSelectedId(id); } }}
          />
        </Suspense>
      )}

      {diaryOpen && <Suspense fallback={null}>
        <NpcDiaryPanel onClose={() => setDiaryOpen(false)} onOpenRoster={() => setDiaryOpen(false)}
          onOpenNpc={id => { setDiaryOpen(false); setSelectedId(id); }} />
      </Suspense>}

      {/* 单个 NPC 完整档案 */}
      {selected && (
        <NpcDetail
          npc={selected}
          list={records}
          onClose={() => setSelectedId(null)}
          onSelect={(id) => setSelectedId(id)}
          onManualUpdate={onManualUpdate}
          updating={manualUpdatingId === selected.id}
          onObserve={onObserve}
          observing={observingId === selected.id}
          observation={observations?.[selected.id] ?? null}
          onCultivate={onCultivate}
        />
      )}
    </div>
  );
}
