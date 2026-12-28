import { CUT_MS, camera, drawEffects } from './effects';
import { shots, wrap } from './shots';

interface PlaybackView {
  image: HTMLImageElement;
  effects: HTMLCanvasElement;
  progress: HTMLElement;
  onShot: (index: number) => void;
  onPlay: (playing: boolean) => void;
  onFault: (failed: boolean) => void;
}

// 每次只为后一幕建立一份解码任务。切换方向时丢弃旧请求，不允许迟到的图抢走前台。
function prepare(index: number) {
  const image = new Image();
  image.decoding = 'async';
  image.src = shots[index].src;
  const ready = image.decode().then(() => image, () => null);
  return { index, ready };
}

export function createPlayback(view: PlaybackView) {
  const { image, effects, progress } = view;
  const ctx = effects.getContext('2d');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let playing = !motion.matches;
  let blocked = false, destroyed = false, ready = false;
  let initialLoad = true;
  let current = 0, target = 0, generation = 0;
  let elapsed = 0, last = 0, frame = 0;
  let active: HTMLImageElement | undefined;
  let memory: HTMLImageElement | undefined;
  let previous: HTMLImageElement | undefined;
  let next: ReturnType<typeof prepare> | undefined;
  const failed = new Set<number>();

  const visible = () => !destroyed && !blocked && !document.hidden;
  function fetchShot(index: number) {
    // 网络中断时，一轮内缺失的画面只尝试一次。恢复联网或手动重播时再试。
    if (failed.has(index)) return Promise.resolve(null);
    if (index !== next?.index) next = prepare(index);
    return next.ready;
  }

  function paint() {
    const shot = shots[current];
    const fraction = Math.min(1, elapsed / shot.duration);
    progress.style.transform = `scaleX(${fraction})`;
    if (motion.matches || !playing) {
      image.style.transform = '';
      ctx?.clearRect(0, 0, effects.width, effects.height);
      previous = undefined;
      return;
    }
    const impact = previous ? Math.max(0, 1 - elapsed / CUT_MS) : 0;
    if (!impact) previous = undefined;
    image.style.transform = `scale(${camera(current, fraction, impact)})`;
    if (ctx) drawEffects(ctx, shot, current, elapsed, impact, previous, memory);
  }

  function tick(now: number) {
    if (!visible() || !playing || !ready || target !== current) return;
    // 稳定画面限到约 30 fps，破帧区间跟随屏幕刷新率。
    if (!last || previous || now - last >= 31) {
      if (last) elapsed += Math.min(100, now - last);
      last = now;
      paint();
      if (elapsed >= shots[current].duration) {
        void change(1);
        return;
      }
    }
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    cancelAnimationFrame(frame);
    last = 0;
    if (!visible() || !ready) return;
    paint();
    if (playing && current === target) {
      void fetchShot(wrap(current + 1));
      frame = requestAnimationFrame(tick);
    }
  }

  async function change(direction: -1 | 1, restart = false) {
    const ticket = ++generation;
    cancelAnimationFrame(frame);
    target = restart ? 0 : wrap(target + direction);
    // 离线时可以只缓存了部分镜头。保持原画直至另一幕解码完成，最多查找一圈。
    for (let checked = 0; checked < shots.length && (!ready || target !== current); checked++) {
      const decoded = await fetchShot(target);
      if (destroyed || generation !== ticket) return;
      if (decoded) {
        previous = playing && !motion.matches ? active : undefined;
        active = decoded;
        current = target;
        if (current === 0) memory = decoded;
        next = undefined;
        ready = true;
        elapsed = 0;
        image.src = decoded.src;
        view.onShot(current);
        view.onFault(false);
        sync();
        return;
      }
      failed.add(target);
      target = wrap(target + direction);
    }
    target = current;
    next = undefined;
    if (elapsed >= shots[current].duration || !ready) {
      playing = false;
      view.onPlay(false);
      view.onFault(true);
      elapsed = 0;
    }
    sync();
  }

  function setPlaying(value: boolean) {
    playing = value;
    view.onPlay(value);
    // 暂停键须能截停尚未完成的自动切换。
    if (!playing) {
      generation++;
      target = current;
      elapsed = Math.min(elapsed, shots[current].duration - 1);
    } else {
      failed.clear();
      view.onFault(false);
      if (!ready) void change(1, true);
    }
    sync();
  }

  function resize() {
    const { clientWidth: w, clientHeight: h } = effects;
    const ratio = Math.min(window.devicePixelRatio || 1, 1440 / Math.max(w, h), 960 / Math.min(w, h));
    effects.width = Math.max(1, Math.round(w * ratio));
    effects.height = Math.max(1, Math.round(h * ratio));
    if (visible() && ready) paint();
  }

  function visibility() {
    if (!visible()) {
      generation++;
      target = current;
    } else if (!initialLoad && !ready && (playing || motion.matches)) {
      void change(1, true);
    }
    sync();
  }

  const retry = () => { failed.clear(); };
  window.addEventListener('online', retry);
  const observer = new ResizeObserver(resize);
  observer.observe(effects);
  const preference = () => setPlaying(!motion.matches);
  motion.addEventListener('change', preference);
  document.addEventListener('visibilitychange', visibility);
  view.onPlay(playing);
  void fetchShot(0).then(first => {
    initialLoad = false;
    if (destroyed || current !== 0 || ready) return;
    if (!first) {
      failed.add(0);
      if (!target && visible()) void change(1);
      return;
    }
    active = memory = first;
    ready = true;
    sync();
  });

  return {
    move: (direction: -1 | 1) => { if (visible()) void change(direction); },
    toggle: () => setPlaying(!playing),
    block(value: boolean) { blocked = value; visibility(); },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', visibility);
      motion.removeEventListener('change', preference);
      effects.width = effects.height = 0;
    },
  };
}
