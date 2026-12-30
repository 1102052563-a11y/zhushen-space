import './AtlasViews.css';
import { PanelMark } from './PanelChrome';
import { AtlasEmpty } from './AtlasViews';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { observeCodexTarget } from '../systems/codexFocus';
import { openSettingsPage } from '../systems/navBus';   // P4·空态深链：一键直达设置子页
import { useFaction, type FactionRecord } from '../store/factionStore';
import { useMp } from '../store/multiplayerStore';
import { supportsVariableMode, useVariableMode } from '../store/variableMode';
import { useNpc, type NpcRecord } from '../store/npcStore';
import NpcDetail from './NpcDetail';

/* 文本里出现的 NPC id（C1/G1…）若存在对应 NPC，渲染成可点击跳转 */
function LinkedText({ text, npcs, onOpenNpc }: { text: string; npcs: Record<string, NpcRecord>; onOpenNpc: (id: string) => void }) {
  const parts = text.split(/([CG]\d+)/);
  return <>{parts.map((p, i) => (/^[CG]\d+$/.test(p) && npcs[p])
    ? <button key={i} onClick={(e) => { e.stopPropagation(); onOpenNpc(p); }} className="text-god underline decoration-dotted underline-offset-2 hover:text-god/70">{p}{npcs[p].name && npcs[p].name !== p ? `(${npcs[p].name})` : ''}</button>
    : <span key={i}>{p}</span>)}</>;
}

const FocusedFaction = createContext('');

/* 势力看板：当前世界 / 非当前世界 两区，点击展开档案。 */
export default function FactionPanel({ onClose }: { onClose: () => void }) {
  const singlePlayer = useMp(s => supportsVariableMode(s.status));
  const mvu = useVariableMode(s => s.mode === 'mvu') && singlePlayer;
  const factions = useFaction((s) => s.factions);
  const setWorld = useFaction((s) => s.setWorld);
  const hardRemove = useFaction((s) => s.hardRemoveFaction);
  const npcs = useNpc((s) => s.npcs);
  const [npcDetailId, setNpcDetailId] = useState<string | null>(null);
  const [focus, setFocus] = useState('');
  useEffect(() => observeCodexTarget('faction', setFocus), []);
  const list = Object.values(factions);
  const cur = list.filter((f) => f.inCurrentWorld && !f.isDestroyed);
  const off = list.filter((f) => !f.inCurrentWorld && !f.isDestroyed);
  const dead = list.filter((f) => f.isDestroyed);

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={onClose}>
      <div data-sheet="Faction" className="atlas-view atlas-faction bg-void border border-edge rounded-2xl w-full max-w-2xl max-h-[88dvh] flex flex-col shadow-[0_0_60px_rgba(0,0,0,0.8)] overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <header data-sheet-head="" className="flex items-center justify-between p-4 border-b border-edge shrink-0">
          <div className="flex items-center gap-2">
            <PanelMark id="faction" />
            <h2 className="text-base font-bold text-slate-100">势力</h2>
            <span className="text-[13px] font-mono text-dim/50">共 {list.length}</span>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg font-mono">✕</button>
        </header>
        <FocusedFaction.Provider value={focus}>
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {list.length === 0 && <AtlasEmpty id="faction" title="暂无势力"
            action={!mvu && <button onClick={() => openSettingsPage('faction-manager')}>设置势力演化</button>}>
            {mvu ? 'MVU 会根据本轮剧情更新势力档案，无需另行启用势力演化。' : '启用势力演化后，剧情中出现的势力会自动建档。'}
          </AtlasEmpty>}
          <FactionGroup title="当前世界" tone="text-emerald-300" list={cur} onMove={(id) => setWorld(id, false)} moveLabel="移出本世界" onDelete={hardRemove} npcs={npcs} onOpenNpc={setNpcDetailId} />
          <FactionGroup title="非当前世界" tone="text-dim/70" list={off} onMove={(id) => setWorld(id, true)} moveLabel="拉入本世界" onDelete={hardRemove} npcs={npcs} onOpenNpc={setNpcDetailId} />
          {dead.length > 0 && <FactionGroup title="已覆灭" tone="text-blood/70" list={dead} onDelete={hardRemove} npcs={npcs} onOpenNpc={setNpcDetailId} />}
        </div>
        </FocusedFaction.Provider>
      </div>

      {npcDetailId && npcs[npcDetailId] && (
        <NpcDetail npc={npcs[npcDetailId]} list={Object.values(npcs)} onClose={() => setNpcDetailId(null)} onSelect={(id) => setNpcDetailId(id)} />
      )}
    </div>
  );
}

function FactionGroup({ title, tone, list, onMove, moveLabel, onDelete, npcs, onOpenNpc }: { title: string; tone: string; list: FactionRecord[]; onMove?: (id: string) => void; moveLabel?: string; onDelete: (id: string) => void; npcs: Record<string, NpcRecord>; onOpenNpc: (id: string) => void }) {
  if (list.length === 0) return null;
  return (
    <div className="atlas-faction-group space-y-2">
      <div className={`text-xs font-mono ${tone}`}>{title}（{list.length}）</div>
      {list.map((f) => <FactionCard key={f.id} f={f} onMove={onMove} moveLabel={moveLabel} onDelete={() => onDelete(f.id)} npcs={npcs} onOpenNpc={onOpenNpc} />)}
    </div>
  );
}

function favorCls(v: number) { return v >= 30 ? 'text-emerald-400' : v <= -30 ? 'text-rose-400' : 'text-amber-400'; }

function FactionCard({ f, onMove, moveLabel, onDelete, npcs, onOpenNpc }: { f: FactionRecord; onMove?: (id: string) => void; moveLabel?: string; onDelete: () => void; npcs: Record<string, NpcRecord>; onOpenNpc: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const focused = useContext(FocusedFaction) === f.id;
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) setOpen(true);
  }, [focused]);
  useEffect(() => {
    if (focused && open) card.current?.scrollIntoView?.({ block: 'start' });
  }, [focused, open]);
  return (
    <div ref={card} className="atlas-entry rounded-xl border border-edge bg-panel px-3 py-2 space-y-1">
      <button type="button" className="atlas-faction-button" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <PanelMark id="faction" compact />
        <span className="flex-1 text-sm font-semibold text-slate-100 truncate">{f.name}</span>
        {f.type && <span className="text-xs text-dim truncate max-w-[28%]">{f.type}</span>}
        <span className={`text-[12px] font-mono ${favorCls(f.favorToPlayer)}`}>态度 {f.favorToPlayer}</span>
        <svg aria-hidden="true" viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor"><path d="m4 6 5 5 5-5" /></svg>
      </button>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] font-mono text-dim/60">
        {f.scale && <span>规模:{f.scale}</span>}
        {f.powerLevel && <span>实力:{f.powerLevel}</span>}
        {f.status && <span className="text-amber-300/70">{f.status}</span>}
        {f.territory && <span>地盘:{f.territory}</span>}
      </div>
      {open && (
        <div className="atlas-faction-info pt-1.5 border-t border-edge/40 space-y-1 text-[13px] text-dim/80 leading-relaxed">
          {f.leader && <div><span className="text-dim/45">首领·</span><LinkedText text={f.leader} npcs={npcs} onOpenNpc={onOpenNpc} /></div>}
          {f.members && <div><span className="text-dim/45">核心成员·</span><LinkedText text={f.members} npcs={npcs} onOpenNpc={onOpenNpc} /></div>}
          {f.goal && <div><span className="text-dim/45">目标·</span>{f.goal}</div>}
          {f.resources && <div><span className="text-dim/45">资源·</span>{f.resources}</div>}
          {f.relations && <div><span className="text-dim/45">势力关系·</span>{f.relations}</div>}
          {f.assets && <div><span className="text-dim/45">产业·</span>{f.assets}</div>}
          {f.background && <div><span className="text-dim/45">背景·</span>{f.background}</div>}
          <div className="text-dim">{f.worldName && <span>{f.worldName} · </span>}编号 {f.id}</div>
          {(f.deeds?.length ?? 0) > 0 && (
            <div><span className="text-dim/45">大事记·</span>{f.deeds!.slice(-3).map((d) => d.description).join('；')}</div>
          )}
          <div className="atlas-entry-actions flex justify-end gap-3 pt-0.5">
            {onMove && <button onClick={() => onMove(f.id)} className="text-[12px] font-mono text-dim/50 hover:text-god transition-colors">{moveLabel}</button>}
            <button onClick={onDelete} className="text-[12px] font-mono text-blood/50 hover:text-blood transition-colors">删除</button>
          </div>
        </div>
      )}
    </div>
  );
}
