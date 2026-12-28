import { afterEach, expect, it, vi } from 'vitest';
import { createPlayback } from './playback';
import { shots } from './shots';

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function setup(reduce = false, decode: (index: number) => Promise<void> = () => Promise.resolve()) {
  let id = 0, now = 1;
  const queue = new Map<number, FrameRequestCallback>();
  const requests: number[] = [];
  const image = { src: shots[0].src, style: {} } as HTMLImageElement;
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const motion = Object.assign(new EventTarget(), { matches: reduce });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', doc);
  vi.stubGlobal('matchMedia', () => motion);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    queue.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (index: number) => queue.delete(index));
  vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); disconnect = vi.fn(); });
  vi.stubGlobal('Image', class {
    src = '';
    decode() {
      const index = shots.findIndex(s => s.src === this.src);
      requests.push(index);
      return decode(index);
    }
  });
  const view = {
    image, progress: { style: {} } as HTMLElement, effects: { getContext: () => null } as unknown as HTMLCanvasElement,
    onPlay: vi.fn(), onShot: vi.fn(), onFault: vi.fn(),
  };
  const player = createPlayback(view);
  const step = async (duration: number) => {
    for (let i = 0; i <= duration; i += 50) {
      const callbacks = [...queue.values()];
      queue.clear();
      callbacks.forEach(cb => cb(now));
      now += 50;
    }
    await flush();
  };
  return { player, view, requests, queue, doc, step };
}

afterEach(() => vi.unstubAllGlobals());

it('封面只预解码下一幕，所有镜头播放完毕回到烙印', async () => {
  const { player, view, requests, step, queue } = setup();
  await flush();
  expect(shots.map(shot => shot.name)).toEqual(['契约烙印', '克苏鲁', '克苏鲁', '克苏鲁']);
  expect(shots.reduce((total, shot) => total + shot.duration, 0)).toBe(10000);
  expect(shots.every(shot => shot.src)).toBe(true);
  expect(new Set(shots.map(s => s.src)).size).toBe(shots.length);
  expect(requests).toEqual([0, 1]);
  for (const s of shots) await step(s.duration);
  expect(view.onShot.mock.calls.flat()).toEqual([...shots.slice(1).map((_, i) => i + 1), 0]);
  expect(view.image.src).toBe(shots[0].src);
  player.destroy();
  expect(queue.size).toBe(0);
});

it('减少动态效果时停在首幕，手动翻页可反向循环', async () => {
  const { player, view, requests, queue } = setup(true);
  await flush();
  expect(requests).toEqual([0]);
  expect(queue.size).toBe(0);
  player.move(-1);
  await flush();
  expect(view.onShot).toHaveBeenLastCalledWith(shots.length - 1);
  expect(view.image.style.transform).toBe('');
  player.destroy();
});

it('面板、后台与手动暂停互不覆盖，恢复后不追赶后台时间', async () => {
  const { player, view, step, doc, queue } = setup();
  await flush();
  await step(800);
  player.block(true);
  await step(9000);
  player.block(false);
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  await step(9000);
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  await step(250);
  expect(view.onShot).not.toHaveBeenCalled();
  player.toggle();
  player.block(true);
  player.block(false);
  expect(queue.size).toBe(0);
  expect(view.onPlay).toHaveBeenLastCalledWith(false);
  player.destroy();
});

it('慢图不会覆盖快速翻页选择的镜头', async () => {
  let release!: () => void;
  const pending = new Promise<void>(done => { release = done; });
  const { player, view } = setup(false, i => i === 1 ? pending : Promise.resolve());
  await flush();
  player.move(1);
  player.move(1);
  await flush();
  release();
  await flush();
  expect(view.onShot.mock.calls).toEqual([[2]]);
  player.destroy();
});

it('部分原画不可用时跳过缺图，联网后恢复原顺序', async () => {
  let offline = true;
  const { player, view, requests } = setup(true, i => offline && i > 1 ? Promise.reject() : Promise.resolve());
  await flush();
  for (let i = 0; i < 4; i++) {
    player.move(1);
    await flush();
  }
  expect(view.onShot.mock.calls.flat()).toEqual([1, 0, 1, 0]);
  expect(requests.filter(i => i === 2)).toHaveLength(1);
  offline = false;
  window.dispatchEvent(new Event('online'));
  player.move(-1);
  await flush();
  expect(view.onShot).toHaveBeenLastCalledWith(shots.length - 1);
  player.destroy();
});

it('全部失败时停止循环，点击重试可重新加载第一幕', async () => {
  let restored = false;
  const { player, view, requests, queue } = setup(false, i => restored && !i ? Promise.resolve() : Promise.reject());
  await flush();
  expect(view.onFault).toHaveBeenLastCalledWith(true);
  expect(requests).toHaveLength(shots.length);
  expect(queue.size).toBe(0);
  restored = true;
  player.toggle();
  await flush();
  expect(view.onShot).toHaveBeenLastCalledWith(0);
  expect(view.onFault).toHaveBeenLastCalledWith(false);
  player.destroy();
});
