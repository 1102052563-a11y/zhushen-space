import { GenerationDiagnostics } from './components/GenerationDiagnostics';
import App from './App';
import DomI18n from './i18n/DomI18n';
import type { RuntimeAction } from './components/LaunchMenu';
import { PausedQueueNotice } from './components/TaskShortcut';
import { isDesktop } from './platform';

export default function GameRuntime({ initialAction }: { initialAction?: RuntimeAction }) {
  return <>
    <App initialAction={initialAction} />
    {isDesktop() && <PausedQueueNotice />}
    <GenerationDiagnostics />
    <DomI18n />
  </>;
}
