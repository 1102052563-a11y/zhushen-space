import { attachReadingFeedback } from './components/readingFeedback';
import { trackVertexAccounts } from './systems/apiSlots';
import { useEffect, useState } from 'react';
import { GenerationDiagnostics, GenerationNoticeTarget } from './components/GenerationDiagnostics';
import App from './App';
import DomI18n from './i18n/DomI18n';
import type { RuntimeAction } from './components/LaunchMenu';
import { PausedQueueNotice } from './components/TaskShortcut';
import { isDesktop } from './platform';
import { attachInteractionFeedback } from './components/interactionFeedback';
// 直接进入物品详情时，侧栏与设置页可能尚未加载。
import './components/RealmInlay.css';
import './components/InteractionFeedback.css';
import './components/ReadingFeedback.css';
import './components/NarrativeRecords.css';
import './components/InterfaceDetails.css';
import './components/ControlFeedback.css';
import './components/PanelFeedback.css';
import './components/details/chronicle.css';
import './components/details/venue.css';
import './components/details/company.css';
import './components/details/crest.css';
import './components/details/manager.css';
import { attachDetailFeedback } from './components/details/detailFeedback';
import { attachPanelFeedback } from './components/panelFeedback';
import { attachInterfaceFeedback } from './components/interfaceFeedback';

export default function GameRuntime({ initialAction }: { initialAction?: RuntimeAction }) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  useEffect(attachInteractionFeedback, []);
  useEffect(attachReadingFeedback, []);
  useEffect(trackVertexAccounts, []);
  useEffect(attachInterfaceFeedback, []);
  useEffect(attachPanelFeedback, []);
  useEffect(attachDetailFeedback, []);
  return <>
    <GenerationNoticeTarget.Provider value={setTarget}>
      <App initialAction={initialAction} />
    </GenerationNoticeTarget.Provider>
    {isDesktop() && <PausedQueueNotice />}
    <GenerationDiagnostics target={target} />
    <DomI18n />
  </>;
}
