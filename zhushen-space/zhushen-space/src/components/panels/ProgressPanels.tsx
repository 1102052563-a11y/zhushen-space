import { PanelMark } from '../PanelChrome';
import { lazy, Suspense } from 'react';
import { syncPlayerVitalsMax } from '../../systems/playerVitals';
import type { PanelControls } from '../../systems/useGamePanels';
import CodexHover from '../CodexHover';
import ImageViewer from '../ImageViewer';
import HoloViewer from '../HoloViewer';
import ImageBusyToast from '../ImageBusyToast';
import GlobalToasts from '../GlobalToasts';
import GrowthNotice from '../GrowthNotice';
import CustomCssStyle from '../CustomCssStyle';
import PanelLoading from '../PanelLoading';

const SummaryPanel = lazy(() => import('../SummaryPanel'));
const AuditPanel = lazy(() => import('../AuditPanel'));
const TitlePanel = lazy(() => import('../TitlePanel'));
const AchievementPanel = lazy(() => import('../AchievementPanel'));
const SubProfessionPanel = lazy(() => import('../SubProfessionPanel'));
const SkillTreePanel = lazy(() => import('../SkillTreePanel'));
const LoadoutPanel = lazy(() => import('../LoadoutPanel'));
const FactionPanel = lazy(() => import('../FactionPanel'));
const TerritoryPanel = lazy(() => import('../TerritoryPanel'));
const AdventureTeamPanel = lazy(() => import('../AdventureTeamPanel'));
const CosmosPanel = lazy(() => import('../CosmosPanel'));
const WorldCodexPanel = lazy(() => import('../WorldCodexPanel'));
const WikiPanel = lazy(() => import('../WikiPanel'));
const CodexDetail = lazy(() => import('../CodexDetail'));
const TurnInsightPanel = lazy(() => import('../TurnInsightPanel'));
const CharacterPanel = lazy(() => import('../CharacterPanel'));
const EquipmentPanel = lazy(() => import('../EquipmentPanel'));

export function MemoryPanels({ nav: { panels, closePanel } }: { nav: PanelControls }) {
  const tab = panels.storyThreads ? 'threads' : panels.memoryItems ? 'items' : 'archive';
  return (
    <>
      {(panels.summary || panels.memoryItems || panels.storyThreads) &&
        <SummaryPanel key={tab} initialTab={tab} onClose={() => {
          closePanel('summary'); closePanel('memoryItems'); closePanel('storyThreads');
        }} />}
      {panels.audit && <AuditPanel onClose={() => closePanel('audit')} />}
    </>
  );
}

type Props = {
  nav: PanelControls;
  openNpcDetail(id: string): void;
  openCodexDoc(key: string): void;
  codexDocEk: string | null;
  closeCodexDoc(): void;
};

export function ProgressPanels({
  nav: { panels, closePanel, openPanel }, openNpcDetail, openCodexDoc, codexDocEk, closeCodexDoc,
}: Props) {
  return (
    <>
      {/* ── 技能/天赋面板 ── */}
      {panels.title && <TitlePanel onClose={() => closePanel('title')} />}
      {panels.achieve && <AchievementPanel onClose={() => closePanel('achieve')} />}
      {panels.subProf && <SubProfessionPanel onClose={() => closePanel('subProf')} />}
      {panels.skillTree && <SkillTreePanel onClose={() => { closePanel('skillTree'); try { syncPlayerVitalsMax(); } catch { /* */ } }} />}
      {panels.loadout && <LoadoutPanel onClose={() => closePanel('loadout')} />}
      {panels.faction && <FactionPanel onClose={() => closePanel('faction')} />}
      {panels.territory && <TerritoryPanel onClose={() => closePanel('territory')} />}
      {panels.team && <AdventureTeamPanel onClose={() => closePanel('team')} />}
      {panels.cosmos && <CosmosPanel onClose={() => closePanel('cosmos')} />}
      {panels.worldCodex && <WorldCodexPanel onClose={() => closePanel('worldCodex')}
        navigate={(panel, id) => {
          closePanel('worldCodex');
          if (panel === 'npc' && id) openNpcDetail(id);
          else openPanel(panel);
        }} />}
      {panels.wiki && <WikiPanel onClose={() => closePanel('wiki')} />}
      <ImageViewer />
      <HoloViewer />
      <CodexHover onOpenNpc={openNpcDetail} onOpenDoc={openCodexDoc} />
      <CustomCssStyle />
      {codexDocEk && (
        <Suspense fallback={<PanelLoading />}>
          <CodexDetail ek={codexDocEk} onClose={closeCodexDoc} />
        </Suspense>
      )}
      <ImageBusyToast />
      <GlobalToasts />
      <GrowthNotice />
    </>
  );
}

export function CharacterPanels({ nav: { panels, closePanel } }: { nav: PanelControls }) {
  return (
    <>
      {panels.insight && <TurnInsightPanel onClose={() => closePanel('insight')} />}
      {panels.char && (
        <CharacterPanel onClose={() => closePanel('char')} />
      )}

      {/* ── 装备面板弹窗 ── */}
      {panels.equip && (
        <div data-sheet-veil=""
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) closePanel('equip'); }}
        >
          <div data-sheet="ProgressPanels" data-escape-layer="" role="dialog" aria-label="装备栏" aria-modal="true" className="w-full max-w-3xl h-[88dvh] flex flex-col rounded-2xl border border-edge bg-void shadow-[0_0_60px_rgba(0,0,0,0.8)] overflow-hidden">
            {/* 标题栏 */}
            <header data-sheet-head="" className="shrink-0 flex items-center gap-3 px-5 py-3 border-b border-edge bg-panel">
              <PanelMark id="equip" />
              <div>
                <div data-sheet-title="" className="text-sm font-bold text-slate-100">装备栏</div>
                <div className="text-[10px] font-mono text-dim/60">选择部位以查看或更换装备</div>
              </div>
              <div className="flex-1"/>
              <button data-sheet-close=""
                aria-label="关闭装备栏" onClick={() => closePanel('equip')}
                className="text-dim hover:text-blood text-lg font-mono transition-colors"
              >✕</button>
            </header>
            {/* 装备面板内容 */}
            <EquipmentPanel onDetailOpen={() => {}} />
          </div>
        </div>
      )}
    </>
  );
}
