import { lazy, type Dispatch, type SetStateAction } from 'react';
import { useNpc, type NpcRecord } from '../../store/npcStore';
import type { useNpcActions } from '../../systems/useNpcActions';
import type { usePetCultivation } from '../../systems/petCultivation';
import type { createSocialActions } from '../../systems/socialActions';
import type { PanelControls } from '../../systems/useGamePanels';
import { archiveInactive } from '../../systems/rosterActions';
import PartyPromoteDialog from '../PartyPromoteDialog';

const NpcPanel = lazy(() => import('../NpcPanel'));
const NpcDiaryPanel = lazy(() => import('../NpcDiaryPanel'));
const PetCultivateModal = lazy(() => import('../PetCultivateModal'));
const NpcDetail = lazy(() => import('../NpcDetail'));
const FriendsPanel = lazy(() => import('../FriendsPanel'));
const PartyPanel = lazy(() => import('../PartyPanel'));

type Message = ReturnType<typeof createSocialActions>['openDmFor'];
type Candidate = { id: string; name: string };

function messageNpc(open: Message, r: NpcRecord) {
  open({
    targetId: r.id, targetName: r.name || r.id, targetTier: (r.realm || '').split(/[·|]/)[0] || undefined,
    targetJob: r.profession, targetPersona: r.personality, targetStrength: r.bioStrength, targetTag: r.npcTag,
  });
}

type Props = {
  nav: PanelControls;
  actions: ReturnType<typeof useNpcActions>;
  pets: ReturnType<typeof usePetCultivation>;
  focus?: string;
  clearFocus(): void;
  openDmFor: Message;
  cleanupNpcs: Candidate[];
  setCleanupNpcs: Dispatch<SetStateAction<Candidate[]>>;
};

export function RosterPanels({
  nav: { panels, closePanel }, actions, pets, focus, clearFocus, openDmFor, cleanupNpcs, setCleanupNpcs,
}: Props) {
  const { npcManualToast } = actions;
  const roster = {
    onManualUpdate: actions.triggerNpcUpdateManually, manualUpdatingId: actions.npcManualUpdatingId,
    onObserve: actions.observeNpc, observingId: actions.npcObservingId, observations: actions.npcObservations,
    onCultivate: pets.openCultivateFor,
  };
  const closeNpc = () => { closePanel('npc'); clearFocus(); };
  return (
    <>
      {panels.npc && <NpcPanel key={focus ?? 'npc-panel'} initialSelectedId={focus} {...roster}
        onClose={closeNpc} onDm={r => { closeNpc(); messageNpc(openDmFor, r); }} />}
      {panels.petRoster && <NpcPanel petMode {...roster}
        onClose={() => closePanel('petRoster')}
        onDm={r => { closePanel('petRoster'); messageNpc(openDmFor, r); }} />}
      {pets.panel && <PetCultivateModal open {...pets.panel} onGenerate={pets.runPetCultivation}
        onAccept={pets.acceptPetCultivation} onClose={pets.closeCultivate} />}

      {/* ── NPC 手动更新浮层提示（z 高于 NPC 面板/详情，确保盖在最上层可见）── */}
      {npcManualToast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] pointer-events-none">
          <div className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border shadow-[0_4px_24px_rgba(0,0,0,0.55)] font-mono text-sm backdrop-blur-sm ${
            npcManualToast.kind === 'ok' ? 'border-god/50 text-god bg-god/15'
            : npcManualToast.kind === 'err' ? 'border-blood/50 text-blood bg-blood/15'
            : 'border-violet-500/50 text-violet-200 bg-violet-900/30'
          }`}>
            <span>{npcManualToast.kind === 'info' ? <span className="animate-spin inline-block">◌</span> : npcManualToast.kind === 'ok' ? '✓' : '⚠'}</span>
            <span>{npcManualToast.text}</span>
          </div>
        </div>
      )}

      {/* ── NPC 定期清理提示框（策略B 调度提醒）── */}
      {cleanupNpcs.length > 0 && (
        <div data-sheet-veil="" className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setCleanupNpcs([]); }}>
          <div data-sheet="PeoplePanels" className="w-full max-w-md bg-void border border-edge rounded-2xl overflow-hidden flex flex-col max-h-[80dvh] shadow-[0_0_60px_rgba(0,0,0,0.8)]">
            <header data-sheet-head="" className="shrink-0 flex items-center gap-3 px-5 py-3 border-b border-edge bg-panel">
              <span className="text-amber-400 text-lg">🧹</span>
              <div className="flex-1">
                <div data-sheet-title="" className="text-sm font-bold text-slate-100">NPC 清理提醒</div>
                <div className="text-[10px] font-mono text-dim/60">以下 {cleanupNpcs.length} 个 NPC 长期未出场，可归档以精简档案库</div>
              </div>
              <button data-sheet-close="" title="关闭" onClick={() => setCleanupNpcs([])} className="text-dim/50 hover:text-blood text-lg transition-colors">✕</button>
            </header>
            <div className="flex-1 overflow-y-auto p-4 space-y-1.5">
              {cleanupNpcs.map((n) => (
                <div key={n.id} className="flex items-center gap-2 px-3 py-2 rounded-lg border border-edge bg-panel/60">
                  <span className="text-[10px] font-mono text-dim/50 shrink-0">{n.id}</span>
                  <span className="flex-1 text-sm text-slate-200 truncate">{n.name}</span>
                  <button
                    onClick={() => { archiveInactive([n]); setCleanupNpcs(p => p.filter(x => x.id !== n.id)); }}
                    className="text-[10px] font-mono px-2 py-1 rounded border border-amber-700/40 text-amber-400/80 hover:bg-amber-900/20 transition-colors shrink-0"
                  >归档</button>
                </div>
              ))}
            </div>
            <div className="shrink-0 flex gap-2 px-4 py-3 border-t border-edge bg-panel">
              <button
                onClick={() => { archiveInactive(cleanupNpcs); setCleanupNpcs([]); }}
                className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-amber-600/50 text-amber-300 hover:bg-amber-900/20 transition-colors"
              >全部归档 ({cleanupNpcs.length})</button>
              <button
                onClick={() => setCleanupNpcs([])}
                className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-edge text-dim hover:text-slate-200 transition-colors"
              >保留全部</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

type ContactsProps = {
  nav: PanelControls;
  turn: number;
  openDetail(id: string): void;
  openDmFor: Message;
  promoteCandidates: string[];
  partyBlocked?: string;
  clearCandidates(): void;
};

export function ContactPanels({
  nav: { panels, closePanel, openPanel }, turn, openDetail, openDmFor, promoteCandidates, clearCandidates, partyBlocked,
}: ContactsProps) {
  const handlers = (id: 'friends' | 'party') => ({
    onClose: () => closePanel(id),
    onOpenNpc: (cid: string) => { closePanel(id); openDetail(cid); },
    onDm: (cid: string) => {
      const npc = useNpc.getState().npcs[cid];
      if (!npc) return;
      closePanel(id);
      messageNpc(openDmFor, npc);
    },
  });
  return (
    <>
      {panels.npcDiary && <NpcDiaryPanel onClose={() => closePanel('npcDiary')}
        onOpenRoster={() => { closePanel('npcDiary'); openPanel('npc'); }}
        onOpenNpc={id => { closePanel('npcDiary'); openDetail(id); }} />}
      {panels.friends && <FriendsPanel turn={turn} {...handlers('friends')} />}
      {panels.party && <PartyPanel {...handlers('party')} blocked={partyBlocked} />}
      {promoteCandidates.length > 0 && <PartyPromoteDialog ids={promoteCandidates} onClose={clearCandidates} />}
    </>
  );
}

export function SceneNpcPanel({ id, select }: { id: string; select(id: string | null): void }) {
  const npcs = useNpc(s => s.npcs);
  if (!npcs[id]) return null;
  return <NpcDetail npc={npcs[id]} list={Object.values(npcs)} onClose={() => select(null)} onSelect={select} />;
}
