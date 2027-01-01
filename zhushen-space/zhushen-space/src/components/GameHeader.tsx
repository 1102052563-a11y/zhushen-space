import { RealmSwitch } from './RealmSwitch';
import { HeaderScroll } from './HeaderScroll';
import { usePlayer } from '../store/playerStore';
import { memo, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useCosmos } from '../store/cosmosStore';
import { useCosmosRunning } from '../systems/cosmosActions';
import { isDesktop } from '../platform';
import { useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import type { PanelId } from '../systems/panelNavigation';
import { realmProfile } from '../systems/realmIdentity';
import { TaskShortcut } from './TaskShortcut';
import { compactClock, realmClock, withoutWorldPrefix } from '../systems/displayClock';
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
};

export const GameHeader = memo(function GameHeader({
  mobileDrawer, setMobileDrawer, openPanel, closePanel, openSettings, setStarted,
}: Props) {
  // 从存档直接读取。回退、重建或切换角色时不会残留上一份棋盘的消息。
  const running = useCosmosRunning();
  const latest = useCosmos(s => running ? s.news[0] : undefined);
  const [read, setRead] = useState('');
  function openNews() {
    if (latest) setRead(latest.id);
    setMobileDrawer(null);
    openPanel('cosmos');
  }
  const miscParadiseTime = useMisc((s) => s.paradiseTime);
  const miscWorldTime    = useMisc((s) => s.worldTime);
  const miscWorldName    = useMisc((s) => s.worldName);
  const miscWeather      = useMisc((s) => s.weather);
  const miscWeatherFxCss = useMisc((s) => s.weatherFxCss);
  const miscWeatherFxKey = useMisc((s) => s.weatherFxKey);
  const weatherFxOn      = useSettings((s) => s.weatherFx);
  const homeName = usePlayer(s => s.profile.homeParadise);
  const location = usePlayer(s => s.profile.location);
  const worldSource = usePlayer(s => s.profile.worldSource);
  const { hub: home, worldName } = realmProfile(homeName, miscWorldName, location);
  // 世界之源按任务世界累计，存档已是百分数，超过 100% 仍显示实际值。
  const source = !home && miscWorldName?.trim() ? `${Math.round((Number(worldSource) || 0) * 10) / 10}%` : '';
  const paradise = realmClock(miscParadiseTime, homeName);
  const local = home ? (paradise ? '' : realmClock(miscWorldTime, homeName)) : miscWorldTime.trim();
  const showLocal = local && local !== paradise;
  // 存档中的时间可能已经带有历法、世界名前缀，标题和标签已展示这部分。
  const paradiseValue = paradise.replace(/^轮回历[\s·：:]*/, '') || paradise;
  const clocks = [
    { label: '轮回历', value: paradiseValue },
    { label: '当地', value: showLocal ? withoutWorldPrefix(worldName, local) : '' },
  ].filter(clock => clock.value).map(clock => ({ ...clock, brief: compactClock(clock.value) }));
  const title = [worldName, source && '世界之源 ' + source, paradise && '轮回历 ' + paradiseValue, showLocal && '当地 ' + local, miscWeather]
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
    <>
    <header ref={mast} className="game-mast world-mast shrink-0 flex items-center justify-between z-10 relative overflow-hidden">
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
        <span className="min-w-0">
          <span className="hdr-world flex flex-wrap items-center justify-center gap-x-2">
            <span className="hdr-time">{worldName}</span>
            {source && <span className="hdr-source whitespace-nowrap text-xs tabular-nums">
              <span className="hdr-sub">世界之源</span> <b>{source}</b>
            </span>}
            {miscWeather && <HeaderScroll className="hdr-weather" key={miscWeather}>{miscWeather}</HeaderScroll>}
          </span>
          {clocks.length > 0 && <HeaderScroll className="hdr-clocks" key={JSON.stringify([worldName, paradise, local])}>
            {/* 手机先显示两地时分，横滑后仍能阅读完整历法。 */}
            {clocks.some(c => c.brief !== c.value) && <span className="hdr-pair hdr-brief" aria-hidden="true">
              {clocks.map(c => <span key={c.label}><b>{c.label}</b><span>{c.brief}</span></span>)}
            </span>}
            <span className="hdr-pair">
              {clocks.map(c => <span key={c.label}><b>{c.label}</b><span>{c.value}</span></span>)}
            </span>
          </HeaderScroll>}
        </span>
      </RealmSwitch>
      <div className="flex-1 flex items-center justify-end gap-2 min-w-0 relative z-10">
        {latest && (
          <button className="hidden lg:flex flex-1 min-w-0 items-center overflow-hidden text-xs" title={latest.digest}
            aria-label="查看宇宙快讯" onClick={openNews}>
            <span className="shrink-0 text-god">快讯</span>
            <span className="min-w-0 overflow-hidden whitespace-nowrap">
              <span className="hdr-ticker we-marquee inline-block">{latest.digest}</span>
            </span>
          </button>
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
    {latest && latest.id !== read && (
      <button onClick={openNews} aria-label="查看宇宙快讯"
        className="lg:hidden flex shrink-0 items-center gap-2 px-3 py-2 text-xs text-left bg-panel border-b border-edge">
        <span className="text-god shrink-0">宇宙快讯</span>
        <span className="truncate flex-1">{latest.digest}</span>
        <span aria-hidden="true" className="text-god">›</span>
      </button>
    )}
    </>
  );
});
