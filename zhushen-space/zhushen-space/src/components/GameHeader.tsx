import { RealmSwitch } from './RealmSwitch';
import { useParadiseSkin } from './ParadiseDesign';
import ParadiseSeal from './ParadiseSeal';
import { usePlayer } from '../store/playerStore';
import { memo, useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { isDesktop } from '../platform';
import { useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import type { PanelId } from '../systems/panelNavigation';
import { isHomeWorld } from '../systems/playerVitals';
import { isLightSky, parseWeather } from '../systems/weatherFx';
import { TaskShortcut } from './TaskShortcut';
import { compactClock, withoutWorldPrefix } from '../systems/displayClock';
import GameGlyph from './GameGlyph';
import './gameSurface.css';
import WeatherFx from './WeatherFx';

type Drawer = 'player' | 'menu' | null;
type Props = {
  mobileDrawer: Drawer;
  setMobileDrawer: Dispatch<SetStateAction<Drawer>>;
  openPanel(id: PanelId): void;
  closePanel(id: PanelId): void;
  openSettings(page?: string): void;
  setStarted(started: boolean): void;
  cosmosTicker: string;
};

export const GameHeader = memo(function GameHeader({
  mobileDrawer, setMobileDrawer, openPanel, closePanel, openSettings, setStarted, cosmosTicker,
}: Props) {
  const miscParadiseTime = useMisc((s) => s.paradiseTime);
  const miscWorldTime    = useMisc((s) => s.worldTime);
  const miscWorldName    = useMisc((s) => s.worldName);
  const miscWeather      = useMisc((s) => s.weather);
  const miscWeatherFxCss = useMisc((s) => s.weatherFxCss);
  const miscWeatherFxKey = useMisc((s) => s.weatherFxKey);
  const weatherFxOn      = useSettings((s) => s.weatherFx);
  const home = isHomeWorld(miscWorldName);
  const skin = useParadiseSkin();
  const homeName = usePlayer(s => s.profile.homeParadise);
  const worldName = miscWorldName || homeName || '轮回乐园';
  const paradise = miscParadiseTime.trim();
  const local = home && paradise ? '' : miscWorldTime.trim();
  const showLocal = local && local !== paradise;
  // 存档中的时间可能已经带有历法、世界名前缀，标题和标签已展示这部分。
  const paradiseValue = paradise.replace(/^轮回历[\s·：:]*/, '') || paradise;
  const localValue = withoutWorldPrefix(worldName, local);
  const title = [worldName, paradise && '轮回历 ' + paradiseValue, showLocal && '当地 ' + local, miscWeather]
    .filter(Boolean).join(' · ');
  const weatherActive = weatherFxOn && !!miscWeather && !home;
  const mast = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    // 双时间换行后，手机抽屉和世界选择浮层也要从顶栏的实际下沿开始。
    const header = mast.current;
    const shell = header?.parentElement;
    if (!header || !shell) return;
    const sync = () => shell.style.setProperty('--game-mast-height', header.offsetHeight + 'px');
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return (
    <header ref={mast} className={`game-mast shrink-0 min-h-14 flex items-center justify-between px-3 border-b border-edge bg-panel z-10 relative overflow-hidden ${(weatherActive && isLightSky(parseWeather(miscWeather).kind)) ? 'wfx-lt' : ''}`}>
      <WeatherFx weather={miscWeather} active={weatherActive} aiCss={miscWeatherFxKey === miscWeather ? miscWeatherFxCss : ''} />
      <div className="flex-1 flex items-center gap-2 text-xs font-mono min-w-0 relative z-10">
        <button
          onClick={() => setMobileDrawer((d) => (d === 'player' ? null : 'player'))}
          aria-label="角色面板" aria-controls="player-panel" aria-expanded={mobileDrawer === 'player'}
          className="lg:hidden w-8 h-8 flex items-center justify-center border border-edge rounded text-god hover:bg-god/10 transition-colors text-base"
        >
          <GameGlyph name={mobileDrawer === 'player' ? 'close' : 'user'} size={19} />
        </button>
        <button
          aria-label="返回主界面"
          onClick={() => { setMobileDrawer(null); closePanel('cmdk'); setStarted(false); }}
          className="px-2 py-0.5 border border-edge rounded text-dim hover:border-blood/40 hover:text-blood transition-colors"
        >
          <GameGlyph name="home" /><span className="max-lg:hidden">主界面</span>
        </button>
        {isDesktop() && <TaskShortcut compact onOpen={() => openSettings('model-tasks')} />}
      </div>
      <RealmSwitch title={title}>
        {skin ? <ParadiseSeal id={skin.id} className="realm-clock-seal" /> : <svg aria-hidden="true" viewBox="0 0 42 42" width="38" height="38" fill="none" stroke="currentColor">
          <circle cx="21" cy="21" r="15" strokeOpacity=".6"/>
          <path d="M3 21h36M21 3v36M9 9l24 24M9 33 33 9" strokeOpacity=".42"/>
          <path d="m21 2 4 15 13 4-13 4-4 15-4-15-13-4 13-4z" fill="rgb(var(--c-panel))" />
          <path d="m21 8 2.5 10.5L34 21l-10.5 2.5L21 34l-2.5-10.5L8 21l10.5-2.5z" fill="currentColor" stroke="none"/>
          <circle cx="21" cy="21" r="2.5" fill="rgb(var(--c-god))" stroke="rgb(var(--c-void))"/>
        </svg>}
        <span className="min-w-0">
          <span className="flex items-center justify-center gap-2">
            <span className="hdr-time truncate">{worldName}</span>
            {miscWeather && <span className="hdr-sub truncate max-sm:hidden">{miscWeather}</span>}
          </span>
          {(paradise || showLocal) && <span className="hdr-sub hdr-clocks">
            {paradise && <span><b>轮回历</b><span className="max-sm:hidden">{withoutWorldPrefix('轮回乐园', paradiseValue)}</span>
              <span className="sm:hidden truncate">{compactClock(paradiseValue)}</span></span>}
            {showLocal && <span><b>当地</b><span className="max-sm:hidden">{localValue}</span>
              <span className="sm:hidden truncate">{compactClock(localValue)}</span></span>}
          </span>}
        </span>
      </RealmSwitch>
      <div className="flex-1 flex items-center justify-end gap-2 min-w-0 relative z-10">
        {cosmosTicker && (
          <div className="hidden lg:flex flex-1 min-w-0 items-center mx-2 h-7 overflow-hidden px-2" title={cosmosTicker}>
            <div className="flex-1 min-w-0 overflow-hidden whitespace-nowrap">
              <span className="hdr-ticker we-marquee inline-block text-[12px] font-mono text-slate-300/90">{cosmosTicker}</span>
            </div>
          </div>
        )}
        <button
          onClick={() => openPanel('save')}
          className="mast-save items-center border border-god/40 text-god transition-colors hidden lg:inline-flex"
        >
          <GameGlyph name="save" /><span className="max-lg:hidden"> 存档</span>
        </button>
        <button
          onClick={() => setMobileDrawer(d => d === 'menu' ? null : 'menu')}
          aria-label="功能菜单" aria-controls="game-menu" aria-expanded={mobileDrawer === 'menu'}
          className="lg:hidden w-8 h-8 flex items-center justify-center border border-edge rounded text-god hover:bg-god/10 text-xl shrink-0"
        ><GameGlyph name={mobileDrawer === 'menu' ? 'close' : 'menu'} /></button>
        <button
          onClick={() => { setMobileDrawer(null); openPanel('cmdk'); }}
          title="命令面板 · 快速跳转面板（Ctrl/⌘ K）"
          aria-label="命令面板"
          className="flex items-center justify-center border border-edge rounded text-god hover:bg-god/10 transition-colors shrink-0"
        ><GameGlyph name="search" /><kbd className="max-lg:hidden">Ctrl K</kbd></button>
      </div>
    </header>
  );
});
