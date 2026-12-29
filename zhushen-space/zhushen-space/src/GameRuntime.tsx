import { useEffect, useState } from 'react';
import { GenerationDiagnostics, GenerationNoticeTarget } from './components/GenerationDiagnostics';
import App from './App';
import DomI18n from './i18n/DomI18n';
import type { RuntimeAction } from './components/LaunchMenu';
import { PausedQueueNotice } from './components/TaskShortcut';
import { isDesktop } from './platform';
import { attachInteractionFeedback } from './components/interactionFeedback';
import './components/InteractionFeedback.css';

export default function GameRuntime({ initialAction }: { initialAction?: RuntimeAction }) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  useEffect(attachInteractionFeedback, []);
  return <>
    <GenerationNoticeTarget.Provider value={setTarget}>
      <App initialAction={initialAction} />
    </GenerationNoticeTarget.Provider>
    {isDesktop() && <PausedQueueNotice />}
    <GenerationDiagnostics target={target} />
    <DomI18n />
  </>;
}
