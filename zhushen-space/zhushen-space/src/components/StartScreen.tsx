import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { webUpdates, webVersion } from '../platform/webUpdates';
import { mobileUpdates } from '../platform/mobileUpdates';
import DiscordAnnounceBar from './DiscordAnnounceBar';
import wordmark from '../assets/opening/opening-wordmark.webp';
import { isDesktop } from '../platform';
import poster from '../assets/opening/opening-01-poster.webp';
import { bookmark, mountFilm, readMotion, storeMotion } from './opening/film';
import { extendEdges } from './opening/edges';
import './opening/StartScreen.css';

interface StartScreenProps {
  onUpdates?: () => void;
  paused?: boolean;
  bootstrap?: boolean;
  onStart: () => void;
  onContinue: () => void;
  canContinue: boolean;
  onLoad: () => void;
  onSettings: () => void;
  onReturn?: () => void;
  tools?: ReactNode;
}

function VersionLink({ open }: { open: () => void }) {
  const mobile = import.meta.env.MODE === 'mobile';
  const updates = mobile ? mobileUpdates : webUpdates;
  const { available, installed, contentRevision } = useSyncExternalStore<{ available?: { version: string }; installed: boolean; contentRevision?: number }>(
    updates.subscribe, updates.snapshot, updates.snapshot);
  return <button type="button" onClick={open} className="op-version">
    {webVersion && <span>v{webVersion}</span>}
    <span aria-live="polite" className={available || contentRevision ? 'op-update' : ''}>
      {available ? (mobile ? '发现新版' : '即将自动更新') : contentRevision ? '有内容更新' : installed ? '版本与更新' : '安装与更新'}
    </span>
    <Icon name="next" />
  </button>;
}

const paths = {
  sword: 'M3 2l4.8 1.3L18 14l-3 3L4.3 6.8ZM14 18l5-5m-2.5 2.5 5 5m-1.2 1.2 2.2-2.2M10.1 14.1 7 17.2 4.2 14l3-3M13.8 7.4l3.8-4.1L22 2l-1.3 4.6-3.9 4M9 18l-5-5m2.5 2.5-5 5m1.2 1.2L.5 19.5',
  book: 'M3 4.7Q8 3 12 6q4-3 9-1.3V19q-4.5-1.7-9 1-4.5-2.7-9-1ZM12 6v14M6 8.5l3 .5M6 12l3 .5m6-3.5 3-.5m-3 4 3-.5',
  gear: 'M9.6 2h4.8l.7 2.9 2.1 1.2 2.8-.8 2.2 4.1-2.1 2.1v2L22 16l-2.5 3.6-2.8-.9-1.8 1-.6 2.3H9.7l-.8-2.6-2-1-2.7.7-2.3-4 2.2-2.2v-2L2 8.8l2.5-3.9 2.7.9 1.9-1.1ZM15.6 12a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 0 1 7.2 0Z',
  back: 'M4 11h10a6 6 0 1 1 0 12M10 4l-7 7 7 7',
  prev: 'm15.5 5-7 7 7 7',
  next: 'm8.5 5 7 7-7 7',
  volume: 'M3 9h4l5-4v14l-5-4H3ZM15.5 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12',
  silent: 'M3 9h4l5-4v14l-5-4H3ZM16 9l6 6m0-6-6 6',
  display: 'M2 4h20v13H2ZM9 21h6m-3-4v4m-5-13v5m5-5v5m5-5v5m-11-2h2m3-2h2m3 3h2',
  pause: 'M8 5v14m8-14v14',
  play: 'M6.5 4.5v15l12-7.5Z',
  view: 'M2 8V3h5m10 0h5v5m0 8v5h-5M7 21H2v-5M4 12s3.5-4.5 8-4.5 8 4.5 8 4.5-3.5 4.5-8 4.5S4 12 4 12ZM13.5 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
};

function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor"
    strokeWidth={name === 'pause' ? 3.6 : name === 'sword' ? 1.7 : 1.65} fill={name === 'play' ? 'currentColor' : 'none'}
    strokeLinecap={name === 'pause' ? 'butt' : 'round'} strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}

function Choice({ action, label, icon, disabled }: {
  action: () => void; label: string; icon: keyof typeof paths; disabled?: boolean;
}) {
  return <button type="button" onClick={() => { bookmark.focus = icon; action(); }}
    className="op-choice" data-command={icon} disabled={disabled}
    title={disabled ? '暂无可继续的存档' : undefined} aria-label={label}>
    <Icon name={icon}/><span>{label}</span><i aria-hidden="true"/>
  </button>;
}

const modes = [
  ['system', '跟随系统', '遵循设备的减少动态偏好'],
  ['film', '动态影片', '20 幕 · 115 秒 · 无声循环'],
  ['reduced', '减少动态', '停在海报，可手动播放或切换镜头'],
  ['static', '静态背景', '只显示海报，关闭影片解码'],
] as const;

const mediaQuery = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : undefined;
function watchMotion(update: () => void) {
  mediaQuery?.addEventListener('change', update);
  return () => mediaQuery?.removeEventListener('change', update);
}

export default function StartScreen({ onStart, onContinue, canContinue, onLoad, onSettings, onReturn, paused, bootstrap, onUpdates, tools }: StartScreenProps) {
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const edges = useRef<HTMLCanvasElement>(null);
  const still = useRef<HTMLImageElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const viewer = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDialogElement>(null);
  const playback = useRef<ReturnType<typeof mountFilm>>();
  const [motion, setMotion] = useState(readMotion);
  const reduced = useSyncExternalStore(watchMotion, () => !!mediaQuery?.matches, () => false);
  const mode = motion === 'system' ? (reduced ? 'reduced' : 'film') : motion;
  const [playing, setPlaying] = useState(mode === 'film' && bookmark.wanted);
  const [muted, setMuted] = useState(bookmark.muted);
  const [artOnly, setArtOnly] = useState(false);
  const [options, setOptions] = useState(false);
  const [fault, setFault] = useState(false);
  const swipe = useRef<{ x: number; y: number }>();
  const dragged = useRef(false);
  const exitViewer = useCallback(() => {
    setArtOnly(false);
    requestAnimationFrame(() => viewer.current?.focus({ preventScroll: true }));
  }, []);

  const blocked = useRef(!!paused || options);
  useEffect(() => { blocked.current = !!paused || options; }, [paused, options]);
  // Blocking keeps the existing decoder and time. Only a mode change remounts it.
  useEffect(() => {
    const player = mountFilm({
      video: video.current!, progress: progress.current!, desktop: isDesktop(),
      mode, bootstrap, blocked: blocked.current, onPlay: setPlaying, onMute: setMuted, onFault: setFault,
    });
    playback.current = player;
    return () => { player.destroy(); playback.current = undefined; };
  }, [mode, bootstrap]);
  useLayoutEffect(() => extendEdges(edges.current!, still.current!, video.current!), []);
  useEffect(() => {
    if (root.current) root.current.inert = !!paused;
    playback.current?.block(!!paused || options);
    if (paused && panel.current?.open) panel.current.close();
    if (paused || options || !bookmark.focus) return;
    const frame = requestAnimationFrame(() => {
      const target = root.current?.querySelector<HTMLButtonElement>('button[data-command="' + bookmark.focus + '"]:enabled')
        ?? root.current?.querySelector<HTMLButtonElement>('.op-choice:enabled');
      target?.focus({ preventScroll: true });
      bookmark.focus = '';
    });
    return () => cancelAnimationFrame(frame);
  }, [paused, options, canContinue]);

  useEffect(() => {
    if (paused || options) return;
    // 快速横甩可能触发浏览器的惯性滚动，吞掉紧随其后的第一次点击。
    // 只接管画面上的单指横移，按钮、双指缩放和垂直手势仍按浏览器默认方式处理。
    const surface = root.current!;
    function onMove(event: TouchEvent) {
      if (!swipe.current || event.touches.length !== 1 || !event.cancelable) return;
      const { clientX, clientY } = event.touches[0];
      if (Math.abs(clientX - swipe.current.x) > Math.abs(clientY - swipe.current.y) * 1.6) event.preventDefault();
    }
    surface.addEventListener('touchmove', onMove, { passive: false });
    return () => surface.removeEventListener('touchmove', onMove);
  }, [paused, options]);

  useEffect(() => {
    if (paused || options) return;
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      const target = event.target;
      if (target !== document.body && !(target instanceof Node && root.current?.contains(target))) return;
      const key = event.key;
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        playback.current?.move(key === 'ArrowLeft' ? -1 : 1);
      } else if (key === ' ' && (target === document.body || artOnly)) {
        if (!event.repeat) playback.current?.toggle();
      } else if (key === 'Escape' && artOnly) {
        exitViewer();
      } else if (!artOnly && (key === 'ArrowDown' || key === 'ArrowUp')) {
        const items = Array.from(root.current!.querySelectorAll<HTMLButtonElement>('.op-choice:enabled'));
        const position = items.findIndex(item => item === target);
        const next = key === 'ArrowDown' ? position + 1 : (position < 0 ? -1 : position - 1);
        items[(next + items.length) % items.length].focus();
      } else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [artOnly, exitViewer, paused, options]);

  const soundLabel = muted ? '开启影片声音' : '静音';
  const playLabel = fault ? '重试影片' : playing ? '暂停播放' : '继续播放';
  return <div ref={root} className="zs-launch" data-art={artOnly || undefined}
    data-motion={mode} data-dim={paused || options || undefined}
    onPointerDown={event => {
      dragged.current = false;
      swipe.current = event.isPrimary && event.pointerType === 'touch' && !options && !paused &&
        (artOnly || !(event.target as Element).closest('button, a')) ? { x: event.clientX, y: event.clientY } : undefined;
    }}
    onPointerCancel={() => { swipe.current = undefined; }}
    onPointerUp={event => {
      const start = swipe.current;
      swipe.current = undefined;
      if (!start) return;
      const dx = event.clientX - start.x;
      if (Math.abs(dx) > Math.max(42, Math.abs(event.clientY - start.y) * 1.6)) {
        dragged.current = true;
        playback.current?.move(dx < 0 ? 1 : -1);
      }
    }}
    style={{ '--op-light': '#ff806e', '--op-ink': '#a5212d' } as CSSProperties}>
    <canvas className="op-edges" ref={edges} width={192} height={108} hidden aria-hidden="true" />
    <div className="op-stage">
      <img ref={still} className="op-scene" src={poster} alt="湿石台上，黑衣青年面向天空中的烙印，右手边放着三截断刀。" draggable={false}/>
      <video className="op-movie" ref={video} preload="none" playsInline muted loop disablePictureInPicture
        aria-hidden="true" tabIndex={-1}/>
    </div>
    <div className="op-shade" />
    <div className="op-interface">
      <main className="op-identity">
        <h1>
          <img src={wordmark} alt="轮回乐园" draggable={false} width={1440} height={480}/>
          <span lang="en" aria-hidden="true">Samsara Paradise</span>
        </h1>
        <nav className="op-actions" aria-label="主菜单">
          {onReturn && <Choice icon="back" action={onReturn} label="返回当前对话" />}
          <Choice icon="sword" action={onStart} label="开始游戏" />
          <Choice icon="play" action={onContinue} disabled={!canContinue} label="继续游戏" />
          <Choice icon="book" action={onLoad} label="读取存档" />
          <Choice icon="gear" action={onSettings} label="系统设置" />
        </nav>
      </main>
      <div className="op-tools">{tools}<DiscordAnnounceBar /></div>
      {onUpdates ? <VersionLink open={onUpdates} /> : webVersion && <span className="op-version">v{webVersion}</span>}
      <div className="op-film" role="group" aria-label="开场画面">
        <div className="op-controls">
          {mode !== 'static' && <>
            <button type="button" aria-label="上一幕" disabled={fault} title="上一幕 (←)" onClick={() => playback.current?.move(-1)}><Icon name="prev"/></button>
            <button type="button" aria-label={playLabel} title={playLabel} onClick={() => playback.current?.toggle()}><Icon name={playing ? 'pause' : 'play'}/></button>
            <button type="button" aria-label="下一幕" disabled={fault} title="下一幕 (→)" onClick={() => playback.current?.move(1)}><Icon name="next"/></button>
            <button type="button" aria-label={soundLabel} disabled={fault} title={soundLabel + '（本片无音轨，游戏音乐独立控制）'} onClick={() => playback.current?.mute()}>
              <Icon name={muted ? 'silent' : 'volume'}/>
            </button>
          </>}
          <button type="button" aria-label="画面设置" title="画面设置" aria-haspopup="dialog" aria-expanded={options}
            onClick={() => {
              setOptions(true);
              panel.current?.showModal();
              panel.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
            }}><Icon name="display"/></button>
          <button ref={viewer} type="button" aria-label="隐藏菜单" title="隐藏菜单" onClick={() => setArtOnly(true)}><Icon name="view"/></button>
        </div>
        <div className="op-progress" aria-hidden="true"><span ref={progress}/></div>
        {fault && <span className="op-fault" role="status">已显示静态画面，点击播放重试</span>}
      </div>
      <dialog className="op-options" ref={panel} aria-labelledby="op-picture-title" onClose={() => setOptions(false)}
        onClick={event => { if (event.target === panel.current) panel.current?.close(); }}>
        <section>
          <header>
            <h2 id="op-picture-title">画面设置</h2>
            <button type="button" aria-label="关闭画面设置" onClick={() => panel.current?.close()}>×</button>
          </header>
          {modes.map(([value, name, detail]) =>
            <button key={value} type="button" aria-pressed={motion === value} onClick={() => {
              setMotion(value);
              storeMotion(value);
              panel.current?.close();
            }}>{name}<small>{detail}</small></button>)}
        </section>
      </dialog>
    </div>
    {artOnly && <button type="button" className="op-restore" aria-label="显示菜单" autoFocus
      onClick={event => { if (!event.detail || !dragged.current) exitViewer(); }}>
      <span>点击返回菜单</span>
    </button>}
  </div>;
}
