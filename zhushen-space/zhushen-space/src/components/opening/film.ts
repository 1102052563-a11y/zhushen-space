import { afterFirstPaint } from '../../platform/firstPaint';
import index from '../../assets/opening/j52/index.json';
import { connectFilm, duration, type ConnectFilm, type FilmSource } from './filmStream';

// The 18 transition frames belong to the preceding scene. The final one leads
// straight back to 01 without an extra hold. Navigation never targets a glitch.
export const cuts = index.scenes.map((_, i) => i * (index.sceneFrames + index.transitionFrames));
export { duration };
export type Motion = 'system' | 'film' | 'reduced' | 'static';
export type ViewMode = Exclude<Motion, 'system'>;
const preference = 'lunhui.opening.motion.v2';

export function readMotion(): Motion {
  try {
    const value = localStorage.getItem(preference);
    if (value === 'film' || value === 'reduced' || value === 'static') return value;
  } catch { /* storage disabled */ }
  return 'system';
}

export function storeMotion(value: Motion) {
  try { localStorage.setItem(preference, value); } catch { /* keep the in-memory choice */ }
}

export function nextCut(seconds: number, step: -1 | 1) {
  // Some engines round a 1/24-second seek down by a fraction of a millisecond.
  const frame = Math.floor(seconds * index.fps + 0.025);
  const next = cuts.findIndex(start => start > frame);
  const current = next === -1 ? cuts.length - 1 : Math.max(0, next - 1);
  return cuts[(current + cuts.length + step) % cuts.length] / index.fps;
}

// The light bootstrap and the hydrated game have separate React trees. Keep only
// this transient bookmark across remounts. Never put media or controls in saves.
export const bookmark = { time: 0, wanted: true, muted: true, focus: '', mode: undefined as ViewMode | undefined };

type Film = {
  video: HTMLVideoElement;
  progress: HTMLSpanElement;
  connect?: ConnectFilm;
  desktop: boolean;
  bootstrap?: boolean;
  mode: ViewMode;
  blocked: boolean;
  onPlay: (playing: boolean) => void;
  onMute: (muted: boolean) => void;
  onFault: (fault: boolean) => void;
};

export function mountFilm({ video, progress, connect = connectFilm, desktop, bootstrap, mode, blocked, onPlay, onMute, onFault }: Film) {
  const events = new AbortController();
  let source: FilmSource | undefined;
  let attached = false;
  let disposed = false;
  let failed = false;
  let request = 0;
  let blurred = false;
  let frame = 0;
  const mediaClock = typeof video.requestVideoFrameCallback === 'function';
  let watchdog = 0;
  let pending: number | undefined;
  let policyPause = false;
  // The web bootstrap is replaced by GameRuntime. Do not let an early pageshow,
  // focus or visibility event start an extra fetch from that short-lived tree.
  // The desktop bootstrap *is* the persistent menu and can play immediately.
  let deferred = !!bootstrap && !desktop;
  if (mode !== bookmark.mode) {
    bookmark.mode = mode;
    bookmark.wanted = mode === 'film';
    if (mode !== 'film') bookmark.time = 0;
  }

  video.loop = true;
  video.playsInline = true;
  video.muted = bookmark.muted;
  video.volume = .82;
  video.disableRemotePlayback = true;
  onMute(bookmark.muted);
  onPlay(bookmark.wanted);
  onFault(false);

  function available() {
    return !disposed && !blocked && !blurred && !document.hidden && mode !== 'static';
  }
  function position() {
    if (pending != null) return pending;
    return video.readyState > 0 && Number.isFinite(video.currentTime) ? video.currentTime : bookmark.time;
  }
  function update() {
    if (disposed) return;
    bookmark.time = Math.max(0, Math.min(duration - .001, position()));
    progress.style.transform = 'scaleX(' + (mode === 'static' ? 0 : bookmark.time / duration) + ')';
  }
  function tick() {
    frame = 0;
    if (!available() || video.paused) return;
    update();
    frame = mediaClock ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  }
  function stop() {
    ++request;
    if (attached) update();
    video.pause();
    if (frame && mediaClock) video.cancelVideoFrameCallback(frame);
    else cancelAnimationFrame(frame);
    frame = 0;
  }
  function release() {
    stop();
    attached = false;
    clearTimeout(watchdog);
    source?.close();
    source = undefined;
    delete video.dataset.ready;
    if (video.hasAttribute('src')) {
      video.removeAttribute('src');
      video.load();
    }
  }
  function fail() {
    if (disposed || failed) return;
    failed = true;
    release();
    onFault(true);
    onPlay(false);
  }
  function ready() {
    if (!attached || disposed || video.readyState < 2 || video.seeking) return;
    clearTimeout(watchdog);
    video.dataset.ready = 'true';
    update();
  }
  function start() {
    if (!attached || !available() || !bookmark.wanted || failed || policyPause) return;
    const id = ++request;
    void video.play().catch((error: DOMException) => {
      if (disposed || request !== id || !available() || !bookmark.wanted || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError') {
        if (!video.muted) {
          video.muted = bookmark.muted = true;
          onMute(true);
          start();
        } else {
          policyPause = true;
          onPlay(false);
        }
      } else fail();
    });
  }
  function show(url: string) {
    if (disposed || failed) return;
    attached = true;
    if (pending == null) pending = bookmark.time;
    video.src = url;
    video.preload = 'auto';
    video.load();
    start();
    watchdog = window.setTimeout(() => {
      if (!disposed && video.readyState < 2 && available()) fail();
    }, 45000);
  }
  function sync() {
    const active = available() && !failed && !policyPause;
    source?.sync(active);
    if (!active) { stop(); return; }
    if (deferred) return;
    if (attached) {
      if (bookmark.wanted) start();
      else stop();
    } else if (!source && (bookmark.wanted || pending != null || bookmark.time > 0)) {
      source = connect(video, show, fail);
    }
  }
  function toggle() {
    if (mode === 'static') return;
    deferred = false;
    if (failed || policyPause) {
      failed = policyPause = false;
      onFault(false);
      bookmark.wanted = true;
    } else bookmark.wanted = !bookmark.wanted;
    onPlay(bookmark.wanted);
    sync();
  }
  function move(step: -1 | 1) {
    if (!available() || failed) return;
    deferred = false;
    const at = nextCut(position(), step);
    pending = bookmark.time = at;
    if (attached && video.readyState >= 1) {
      video.currentTime = at;
      pending = undefined;
    }
    update();
    sync();
  }
  function mute() {
    video.muted = bookmark.muted = !video.muted;
    onMute(video.muted);
    if (!video.muted && bookmark.wanted && attached) start();
  }
  const listen = { signal: events.signal };
  video.addEventListener('loadedmetadata', () => {
    if (pending != null && pending > 0) video.currentTime = Math.min(pending, duration - .001);
    pending = undefined;
    update();
  }, listen);
  video.addEventListener('playing', () => {
    if (!available() || !bookmark.wanted) { stop(); return; }
    ready();
    onPlay(true);
    if (!frame) tick();
  }, listen);
  video.addEventListener('loadeddata', ready, listen);
  video.addEventListener('canplay', ready, listen);
  video.addEventListener('seeked', ready, listen);
  video.addEventListener('timeupdate', update, listen);
  video.addEventListener('error', () => { if (attached && video.error) fail(); }, listen);
  window.addEventListener('blur', () => { blurred = true; sync(); }, listen);
  window.addEventListener('focus', () => { blurred = false; sync(); }, listen);
  window.addEventListener('pagehide', () => { blurred = true; release(); }, listen);
  window.addEventListener('pageshow', () => { blurred = false; sync(); }, listen);
  document.addEventListener('visibilitychange', sync, listen);

  update();
  const cancelFirst = afterFirstPaint(sync);
  return {
    toggle, move, mute,
    block(value: boolean) {
      if (blocked === value) return;
      blocked = value;
      sync();
    },
    destroy() {
      cancelFirst();
      events.abort();
      release();
      disposed = true;
    },
  };
}
