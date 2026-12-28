import { expect, it, vi } from 'vitest';
import { IdleHistory } from './idleHistory';
import type { ChatMessage } from './chatMessage';

function rows(id: number, extra: object = {}): ChatMessage[] {
  return [{ id, role: 'user', content: '风 🌙\n过门廊', raw: undefined, inputImages: ['图片一', '图片二'], ...extra }];
}

it('按需恢复可序列化的私有副本，包括空值、非连续主键和可选字段', async () => {
  const cache = new IdleHistory();
  const original = rows(7, { note: null, seen: false, count: 0 });
  await cache.pack(new Map([[128, rows(2)], [256, original]]), 1024);
  const accept = vi.fn();
  await cache.restore(base => base === 256, accept);
  expect(accept).toHaveBeenCalledTimes(1);
  expect(accept.mock.calls[0]).toStrictEqual([256, original]);
  expect(accept.mock.calls[0][1][0]).not.toBe(original[0]);
});

it('压缩可保留稀疏图楼号、已拆图的位置及检定卡的可选字段', async () => {
  const cache = new IdleHistory();
  const original = [19, ...rows(54, {
    __webImagesV1: 2,
    images: [{ url: '', prompt: '雨', anchor: '渡口', tick: undefined }, { url: '/map.webp' }],
    inputImages: [''],
    dice: [{ chosen: 12, success: true, calcNote: undefined, consequences: ['逃离', '潜行'] }],
  })];
  await cache.pack(new Map([[0, original]]), 1024);
  const accept = vi.fn();
  await cache.restore(() => true, accept);
  expect(accept.mock.calls).toStrictEqual([[0, original]]);
});

it('包含内联图、错误占位、草稿、稀疏数组和非 JSON 字段的块重新从数据库取', async () => {
  const cache = new IdleHistory();
  const extra = [{ images: [{ url: '' }] }, { __webImagesV1: 1 }, { narrativeDraft: 'abc' },
    { inputImages: ['data:image/png;base64,AA=='] }, { note: ['ok', 1] },
    { note: NaN }, { note: -0 }, { note: 2n }, { note: { other: 2 } }, { note: Array(2) }];
  const source = new Map(extra.map((ext, i) => [128 * i, rows(i + 1, ext)]));
  source.set(1280, rows(20));
  const accept = vi.fn();
  await cache.pack(source, 1024);
  await cache.restore(() => true, accept);
  expect(accept.mock.calls).toStrictEqual([[1280, rows(20)]]);
});

it('超过压缩预算不保留，未命中时由调用者正常读库', async () => {
  const cache = new IdleHistory();
  await cache.pack(new Map([[0, rows(1)]]), 1);
  const accept = vi.fn();
  await cache.restore(() => true, accept);
  expect(accept).not.toHaveBeenCalled();
});

it('多轮预读与并发压缩共用上限，重叠的批次不重复计入', async () => {
  const cache = new IdleHistory();
  const put = (base: number) => cache.pack(new Map([[base, rows(base + 1)]]), 1024);
  await Promise.all([put(0), put(0)]);
  for (let i = 0; i < 20; i++) await put(0);
  expect(cache.canPack).toBe(true);
  await Promise.all(Array.from({ length: 20 }, (_, i) => put((i + 1) * 128)));
  expect(cache.canPack).toBe(false);
  const bases: number[] = [];
  await cache.restore(() => true, base => bases.push(base));
  expect(bases[0]).toBe(0);
  expect(new Set(bases).size).toBe(bases.length);
  expect(bases.length).toBeGreaterThan(1);
  expect(bases.length).toBeLessThan(21);
  cache.dispose();
  expect(cache.has(0)).toBe(false);
});

it.each(['pack', 'restore'])('在 %s 过程中切档，禁止将异步结果交给新进度', async stage => {
  const cache = new IdleHistory();
  const accept = vi.fn();
  const packing = cache.pack(new Map([[0, rows(7)]]), 1024);
  if (stage === 'pack') cache.dispose();
  await packing;
  const reading = cache.restore(() => true, accept);
  cache.dispose();
  await reading;
  await cache.restore(() => true, accept);
  expect(accept).not.toHaveBeenCalled();
});
