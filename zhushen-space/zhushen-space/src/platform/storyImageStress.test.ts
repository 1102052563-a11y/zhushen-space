import { afterEach, expect, it, vi } from 'vitest';
import { useImageViewer } from '../store/imageViewerStore';
import { isStoryImagePlaceholder, materializeStoryImages, storyImageView } from './storyImages';

const read = vi.hoisted(() => vi.fn());
vi.mock('./sqlite', () => ({ sqlite: read }));

// 自制 128 × 128 像素的 32 位 BMP，走真实的 base64 → Blob → 对象 URL 路径。
const bytes = 54 + 128 * 128 * 4;
function bitmap() {
  const header = new DataView(new ArrayBuffer(54));
  header.setUint16(0, 0x424d);
  header.setUint32(2, bytes, true);
  header.setUint32(10, 54, true);
  header.setUint32(14, 40, true);
  header.setUint32(18, 128, true);
  header.setUint32(22, 128, true);
  header.setUint16(26, 1, true);
  header.setUint16(28, 32, true);
  return 'data:image/bmp;base64,' + btoa(String.fromCharCode(...new Uint8Array(header.buffer)) + '\x30\x80\xb0\xff'.repeat(128 * 128));
}
const bmp = bitmap();
const token = (name: string) => 'lunhui-img:v1:' + name;
const image = (url: string) => ({ url, anchor: '', prompt: '', nsfw: '', ts: 1 });
const noop = () => {};

// 只保留尚未释放的地址和大小。避免用 spy 累计持有所有已释放的 Blob。
function trackUrls() {
  const live = new Map<string, number>();
  const stats = { created: 0, revoked: 0, blobs: 0, peak: 0, peakBytes: 0, live };
  vi.stubGlobal('Blob', class extends Blob {
    constructor(parts: BlobPart[], options?: BlobPropertyBag) {
      super(parts, options);
      stats.blobs++;
    }
  });
  let total = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL(blob: Blob) {
      const url = super.createObjectURL(blob);
      live.set(url, blob.size);
      total += blob.size;
      stats.created++;
      stats.peak = Math.max(stats.peak, live.size);
      stats.peakBytes = Math.max(stats.peakBytes, total);
      return url;
    }
    static revokeObjectURL(url: string) {
      if (!live.has(url)) throw new Error('重复释放对象 URL');
      super.revokeObjectURL(url);
      total -= live.get(url)!;
      live.delete(url);
      stats.revoked++;
    }
  });
  return stats;
}

afterEach(async () => {
  useImageViewer.getState().close();
  await Promise.resolve();
  vi.unstubAllGlobals();
  read.mockReset();
});

it('连续换图 100 次只读每轮变化的一张，卸载后所有地址失效', async () => {
  const stats = trackUrls();
  const fixed = Array.from({ length: 7 }, (_, i) => token('fixed' + i));
  read.mockResolvedValue(bmp);
  let stop = noop;
  const stableUrls = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const row = storyImageView({ images: [...fixed, token('new' + i)].map(image) });
    // 同一轮 React 提交先清理原订阅，再订阅替换后的楼层。
    stop();
    await new Promise<void>(ready => {
      stop = row.subscribe(() => {
        const images = row.getSnapshot().images!;
        if (images.some(im => isStoryImagePlaceholder(im.url))) return;
        stableUrls.add(images[0].url);
        ready();
      });
    });
    expect(stats.live.size).toBe(8);
  }
  stop();
  await Promise.resolve();
  console.info('100 次连续换图', { reads: read.mock.calls.length, ...stats });
  expect(stats.live.size).toBe(0);
  expect(stableUrls.size).toBe(1);
  expect(read).toHaveBeenCalledTimes(107);
  expect(stats).toMatchObject({ created: 107, revoked: 107, peak: 8, peakBytes: 8 * bytes });
});

it('64 页共 1024 楼，灯箱与各页复用共享图，切页后只保留灯箱用图', async () => {
  const stats = trackUrls();
  const shared = token('viewer');
  let active = 0;
  let peakReads = 0;
  let requested = 0;
  read.mockImplementation(async ({ op, tokens }) => {
    peakReads = Math.max(peakReads, ++active);
    await Promise.resolve();
    active--;
    requested += tokens?.length ?? 1;
    return op === 'storyImages' ? tokens.map(() => ({ url: bmp })) : bmp;
  });
  const viewerUrls = new Set<string>();
  for (let page = 0; page < 64; page++) {
    const stops: (() => void)[] = [];
    await Promise.all(Array.from({ length: 16 }, (_, i) => new Promise<void>(ready => {
      const unique = token(page + '-' + i);
      const row = storyImageView({ images: [image(shared), image(unique)], inputImages: [unique] });
      stops.push(row.subscribe(() => {
        const { images, inputImages } = row.getSnapshot();
        if (images!.some(im => isStoryImagePlaceholder(im.url))) return;
        viewerUrls.add(images![0].url);
        if (images![1].url === inputImages![0]) ready();
      }));
    })));
    if (!page) useImageViewer.getState().open([...viewerUrls][0]);
    for (const stop of stops) stop();
    await Promise.resolve();
    expect([...stats.live.keys()]).toEqual([useImageViewer.getState().src]);
  }
  useImageViewer.getState().close();
  await Promise.resolve();
  console.info('64 页共 1024 楼', { ipc: read.mock.calls.length, requested, peakReads, ...stats });
  expect(stats.live.size).toBe(0);
  expect(peakReads).toBe(1);
  expect(viewerUrls.size).toBe(1);
  expect(requested).toBe(1025);
  expect(read).toHaveBeenCalledTimes(1 + 64 * 2); // 首次读灯箱图后，每页 16 图分两批读
  expect(stats).toMatchObject({ blobs: 1025, created: 1025, revoked: 1025, peak: 17, peakBytes: 17 * bytes });
});

it('同一回调重复订阅，按订阅独立撤销，重复调用旧清理函数也不会提前释放或泄漏', async () => {
  const stats = trackUrls();
  read.mockResolvedValue(bmp);
  const row = storyImageView({ images: [image(token('repeat'))] });
  const first = row.subscribe(noop);
  await Promise.resolve();
  await Promise.resolve();
  const second = row.subscribe(noop);
  first();
  first();
  const url = row.getSnapshot().images![0].url;
  second();
  await Promise.resolve();
  expect(url).toMatch(/^blob:/);
  expect(stats.live.size).toBe(0);
  expect(stats).toMatchObject({ created: 1, revoked: 1 });
});

it('在途失败时撤销 1024 楼，导出与仍在屏幕的楼层共享失败和重试，迟到的成功响应不建 Blob', async () => {
  const stats = trackUrls();
  let reject!: (error: Error) => void;
  let resolve!: (value: string) => void;
  read.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }))
    .mockResolvedValueOnce(bmp)
    .mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const shared = token('failure');
  const source = { inputImages: [shared] };
  const row = storyImageView(source);
  const stop = row.subscribe(noop);
  const exported = materializeStoryImages([source]);
  const stale = vi.fn();
  for (let i = 0; i < 1024; i++) {
    const away = storyImageView({ inputImages: [i % 2 ? shared : token('skip' + i), token('next' + i)] });
    away.subscribe(stale)();
  }
  reject(new Error('磁盘读图失败'));
  await expect(exported).rejects.toThrow('磁盘读图失败');
  expect(row.getSnapshot().error).toBeTruthy();
  expect(read).toHaveBeenCalledOnce();
  row.retry();
  expect((await materializeStoryImages([source]))[0].inputImages).toEqual([bmp]);
  expect(row.getSnapshot().error).toBeNull();
  const src = row.getSnapshot().inputImages![0];
  useImageViewer.getState().open(src);
  stop();
  const next = storyImageView({ inputImages: [token('late')] });
  const detach = next.subscribe(stale);
  await Promise.resolve();
  detach();
  useImageViewer.getState().open('https://example.org/new');
  resolve(bmp);
  await Promise.resolve();
  expect(stale).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(3);
  expect(stats.live.size).toBe(0);
  expect(stats).toMatchObject({ created: 1, revoked: 1 });
});
