import { lazy, Suspense, useEffect } from 'react';
import { useSettings } from '../store/settingsStore';
import { setAudioSettings } from '../systems/audio';
import BgmPlayer from './BgmPlayer';
import { DesktopUpdateNotice } from './DesktopUpdatePanel';

const DomI18n = lazy(() => import('../i18n/DomI18n'));

// 这里的静态依赖应限于封面操作。选择菜单项时由 App 接管同一份设置和音频引擎。
export default function DesktopMenuTools({ onUpdate }: { onUpdate: () => void }) {
  const audio = useSettings(s => s.audio);
  const language = useSettings(s => s.language);
  useEffect(() => { setAudioSettings(audio); }, [audio]);
  return <>
    <BgmPlayer />
    <DesktopUpdateNotice onOpen={onUpdate} />
    {language !== 'zh-Hans' && <Suspense fallback={null}><DomI18n /></Suspense>}
  </>;
}
