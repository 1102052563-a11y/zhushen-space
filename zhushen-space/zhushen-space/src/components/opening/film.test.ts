import { afterEach, expect, it, vi } from 'vitest';
import type { SlotMeta } from '../../systems/saveManager';
import index from '../../assets/opening/j52/index.json';
import { windowAt, type ConnectFilm } from './filmStream';
import { bookmark, cuts, duration, mountFilm, nextCut, readMotion, storeMotion, type ViewMode } from './film';
import { mostRecent } from './latest';

vi.mock('../../systems/saveDb', () => ({ saveDb: {} }));
function setup(mode: ViewMode = 'film', blocked = false, bootstrap = false, desktop = false) {
  vi.useFakeTimers();
  const win = Object.assign(new EventTarget(), { setTimeout });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const video = Object.assign(new EventTarget(), {
    src: '', currentTime: 0, paused: true, muted: true, dataset: {} as Record<string, string>, readyState: 0,
    error: null as unknown, hasAttribute: () => !!video.src, removeAttribute: () => { video.src = ''; },
    load: vi.fn(),
    play: vi.fn(async () => { video.paused = false; }),
    pause: vi.fn(() => { video.paused = true; }),
  });
  const close = vi.fn();
  const sync = vi.fn();
  const connect: ConnectFilm = (_video, show) => {
    show('/movie.mp4');
    return { close, sync };
  };
  const view = {
    video: video as unknown as HTMLVideoElement,
    progress: { style: {} } as HTMLSpanElement, mode, blocked, connect,
    onPlay: vi.fn(), onMute: vi.fn(), onFault: vi.fn(), desktop, bootstrap,
  };
  const mount = () => mountFilm(view);
  const player = mount();
  const decode = () => {
    video.readyState = 4;
    for (const type of ['loadedmetadata', 'loadeddata', 'playing']) video.dispatchEvent(new Event(type));
  };
  return { view, player, win, doc, video, decode, mount, close, sync };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.assign(bookmark, { wanted: true, mode: undefined, time: 0, muted: true, focus: '' });
});

it('V5.2 按定稿顺序播放，20 个 J 全部占用独立的 18 帧，末段直接衔接开场', () => {
  expect(index.scenes.join(' ')).toBe('01 16 08 10 19 17 02 06 14 18 13 15 09 03 04 07 11 12 05 20');
  expect([index.fps, index.frames, index.sceneFrames, index.transitionFrames, index.switchOffset]).toEqual([24, 2760, 120, 18, 9]);
  expect(duration).toBe(115);
  expect(cuts).toHaveLength(20);
  cuts.forEach((at, i) => {
    expect(at).toBe(i * 138);
    for (const offset of [0, 60, 119, 120, 129, 137]) {
      expect(nextCut((at + offset) / 24, 1)).toBe(cuts[(i + 1) % cuts.length] / 24);
      expect(nextCut((at + offset) / 24, -1)).toBe(cuts[(i + cuts.length - 1) % cuts.length] / 24);
    }
  });
  expect(nextCut(114.9999, 1)).toBe(0);
  expect(nextCut(0, -1)).toBe(109.25);
  expect(nextCut(5.749999, 1)).toBe(11.5);
});

it('按实际关键帧预取，跨轮保留开头，暂停时不抢读全片', () => {
  const spans = index.fragments;
  expect(spans.length).toBe(20);
  expect(spans[0][0]).toBe(0);
  expect(Math.max(...spans.map(p => p[1]))).toBeLessThan(7 * 1024 ** 2);
  for (let i = 0; i < index.frames; i++) {
    const { current, keep, wanted } = windowAt(i / 24, true);
    if (!keep.has(0) || !wanted.has(current) || spans[current][0] > i || (spans[current + 1]?.[0] ?? 2760) <= i
      || [...keep].reduce((total, k) => total + spans[k][1], 0) > 25 * 1024 ** 2) throw Error(String(i));
  }
  expect([...windowAt(114.25, true).wanted]).toEqual([0, 19, 1]);
  expect([...windowAt(57.5, false).wanted]).toEqual([0, 10]);
  expect([...windowAt(0, false).wanted]).toEqual([0]);
  for (const [i, [frame]] of spans.entries()) {
    if (i) expect(windowAt((frame - 1) / 24, false).wanted.has(i)).toBe(true);
  }
});

it('网页过渡封面不因 pageshow、聚焦或久等重复下载，手动操作与桌面直启仍可用', () => {
  const { win, doc, player, video } = setup('film', false, true);
  win.dispatchEvent(new Event('pageshow'));
  win.dispatchEvent(new Event('focus'));
  doc.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(5000);
  expect(video.src).toBe('');
  player.move(1);
  expect(video.src).toBe('/movie.mp4');
  player.destroy();

  const native = setup('film', false, true, true);
  vi.advanceTimersByTime(250);
  expect(native.video.src).toBe('/movie.mp4');
  native.player.destroy();
});

it('减少动态和静态模式均不抢先读取影片，只有前者能手动播放', () => {
  for (const mode of ['reduced', 'static'] as const) {
    const { video, player } = setup(mode);
    vi.advanceTimersByTime(200);
    expect(video.src).toBe('');
    player.move(1);
    expect(video.src).toBe(mode === 'static' ? '' : '/movie.mp4');
    expect(video.paused).toBe(true);
    player.toggle();
    expect(video.paused).toBe(mode === 'static');
    player.destroy();
    expect(video.src).toBe('');
  }
});

it('失焦、后台和遮挡互不抢播，用户手动暂停优先，销毁解绑', () => {
  const { video, player, win, doc, decode, sync, close } = setup('film', true);
  vi.advanceTimersByTime(300);
  expect(video.src).toBe('');
  player.block(false);
  decode();
  expect(video.dataset.ready).toBe('true');
  expect(video.muted).toBe(true);
  player.mute();
  expect(video.muted).toBe(false);
  win.dispatchEvent(new Event('blur'));
  expect(sync).toHaveBeenLastCalledWith(false);
  doc.hidden = true;
  win.dispatchEvent(new Event('focus'));
  expect(video.paused).toBe(true);
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  expect(video.paused).toBe(false);
  player.block(true);
  expect(video.paused).toBe(true);
  player.block(false);
  player.toggle();
  win.dispatchEvent(new Event('focus'));
  expect(video.paused).toBe(true);
  player.destroy();
  win.dispatchEvent(new Event('focus'));
  expect(video.src).toBe('');
  expect(video.dataset.ready).toBeUndefined();
  expect(close).toHaveBeenCalledTimes(1);
});

it('解码失败撤下视频，手动重试恢复到原时间，换树不清除书签', () => {
  const { player, view, video, decode, mount } = setup();
  vi.advanceTimersByTime(200);
  decode();
  video.currentTime = 20.55;
  video.error = Error('decoder');
  video.dispatchEvent(new Event('error'));
  expect(video.src).toBe('');
  expect(view.onFault).toHaveBeenLastCalledWith(true);
  player.toggle();
  video.error = null;
  video.currentTime = 0;
  decode();
  expect(video.currentTime).toBe(20.55);
  player.destroy();
  const second = mount();
  vi.advanceTimersByTime(200);
  video.currentTime = 0;
  decode();
  expect(video.currentTime).toBe(20.55);
  second.destroy();
});

it('继续游戏排除回退点、滚动档和无效元数据，允许正式自动档', () => {
  const slot = (id: string, updatedAt: number) => ({ id, updatedAt }) as SlotMeta;
  const hidden = [slot('undo-point', 100), slot('undo-with-previous', 101), slot('autosnap_100000', 82), slot('', 95), slot('broken', NaN)];
  expect(mostRecent(hidden)).toBeUndefined();
  expect(mostRecent([...hidden, slot('slot_2', 8), slot('autosave', 20), slot('slot_1', 2)])?.id).toBe('autosave');
  expect(mostRecent([slot('slot_2', 21), slot('autosave', 20)])?.id).toBe('slot_2');
});

it('画面偏好容忍浏览器拒绝本地存储', () => {
  vi.stubGlobal('localStorage', { getItem: () => { throw Error(); }, setItem: () => { throw Error(); } });
  expect(readMotion()).toBe('system');
  expect(() => storeMotion('static')).not.toThrow();
});
