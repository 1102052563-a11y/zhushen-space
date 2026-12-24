import { lazy, type ComponentProps } from 'react';
import { useSettings } from '../../store/settingsStore';
import { chaosUpload } from '../../systems/chaosWorld';
import { genShopItems, genSellQuotes } from '../../systems/marketActions';
import type { useWorldManagement } from '../../systems/worldManagement';
import type { PanelControls } from '../../systems/useGamePanels';
import PanelBoundary from '../PanelBoundary';

const WorkshopPanel = lazy(() => import('../WorkshopPanel'));
const WorldDetailLibPanel = lazy(() => import('../WorldDetailLibPanel'));
const SystemShop = lazy(() => import('../SystemShop'));
const MiscPanel = lazy(() => import('../MiscPanel'));
const BioCyclePanel = lazy(() => import('../BioCyclePanel'));
const TrainingPanel = lazy(() => import('../TrainingPanel'));
const WorldRecordPanel = lazy(() => import('../WorldRecordPanel'));
const ChaosWorldPanel = lazy(() => import('../ChaosWorldPanel'));
const ChaosUploadModal = lazy(() => import('../ChaosUploadModal'));
const WorldbookMergePanel = lazy(() => import('../WorldbookMergePanel'));

type Props = {
  nav: PanelControls;
  world: ReturnType<typeof useWorldManagement>;
  manualGenTask: ComponentProps<typeof MiscPanel>['onGenerate'];
};

export function WorldPanels({
  nav: { panels, closePanel }, world, manualGenTask,
}: Props) {
  const {
    runWorldSummaryPhase, summaryBusyId, regenWorldviewForRecord, worldviewBusyId,
    closeChaos, generateChaosWorld, chaosCardBusy, chaosPending, setChaosPending,
  } = world;
  const hasConflicts = useSettings(s => s.worldbookConflicts.length > 0);
  return (
    <>
      {panels.workshop && <WorkshopPanel onClose={() => closePanel('workshop')} />}
      {panels.worldLib && <WorldDetailLibPanel onClose={() => closePanel('worldLib')} />}
      {panels.shop && <SystemShop onGenShop={genShopItems} onQuoteSell={genSellQuotes} onClose={() => closePanel('shop')} />}
      {panels.misc && (
        <MiscPanel onClose={() => closePanel('misc')} onGenerate={manualGenTask} />
      )}
      {panels.bioCycle && <BioCyclePanel onClose={() => closePanel('bioCycle')} />}
      {panels.training && <TrainingPanel onClose={() => closePanel('training')} />}

      {panels.worldRecord && (
        <WorldRecordPanel onClose={() => closePanel('worldRecord')} onGenSummary={runWorldSummaryPhase} summaryBusyId={summaryBusyId} onRegenWorldview={regenWorldviewForRecord} worldviewBusyId={worldviewBusyId} />
      )}
      {panels.chaosWorld && (
        <ChaosWorldPanel onClose={closeChaos} onGenerate={(ws, p) => generateChaosWorld(ws, p)} generating={chaosCardBusy} />
      )}
      {chaosPending && (
        <ChaosUploadModal draft={chaosPending} onUpload={async (d) => { await chaosUpload(d); }} onClose={() => setChaosPending(null)} />
      )}

      {hasConflicts && (
        <PanelBoundary label="世界书合并"><WorldbookMergePanel /></PanelBoundary>
      )}
    </>
  );
}
