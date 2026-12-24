import { expect, it } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { cacheBlock, cacheRowCost } from './historyCacheRows';

const message = (i: number, extra = {}): ChatMessage => ({
  id: i * 3 + 5, role: 'assistant', content: '旧消息', ...extra,
});

it('仅保留八楼以内的例外主键，不污染原始数据，也不超预算', () => {
  const picture = { images: [{ url: 'data:image/png;base64,AA==' }] };
  const rows = Array.from({ length: 128 }, (_, i) => message(i, i < 8 ? picture : {}));
  const cached = cacheBlock(rows, 100000)!;
  expect(cached.rows.slice(0, 8)).toEqual(rows.slice(0, 8).map(row => row.id));
  expect(JSON.stringify(cached.rows)).not.toContain('data:image');
  expect(rows[0].images).toBe(picture.images);
  expect(cacheBlock(rows, cached.units - 1)).toBeUndefined();
  expect(cacheBlock(rows, cached.units)?.units).toBe(cached.units);
  rows[8] = message(8, picture);
  expect(cacheBlock(rows, 100000)).toBeUndefined();
});

it('已拆分和外链配图只缓存轻量描述，计算检定依据和结果的占用', () => {
  const extra = { images: [{ anchor: '图', url: '' }, { url: '/map' }], __webImagesV1: 1 };
  const cost = cacheRowCost(message(1, extra));
  expect(Number.isFinite(cost)).toBe(true);
  const dice = [{ actorName: '主角', consequences: ['成功'], usedAI: false, rerolls: undefined }];
  expect(cacheRowCost(message(1, { ...extra, dice }))).toBeGreaterThan(cost);
  const pendingImages = [{ id: 'a', before: 0, prompt: '风景', anchor: '河面', nsfw: 'sfw' }];
  const rows = [message(1, { ...extra, dice, pendingImages })];
  expect(cacheRowCost(rows[0])).toBeGreaterThan(cacheRowCost(message(1, { ...extra, dice })));
  expect(cacheBlock(rows, 5000)?.rows).toBe(rows);
});

it.each([
  { dice: [{ action: '过河', chosen: -0 }] }, { images: [{ url: 'DATA:image/png;base64,AAAA' }] },
  { images: [{ url: '' }], __webImagesV1: 2 }, { dice: [{ consequences: [null] }] },
  { pendingImages: [{ prompt: 'DATA:image/png;base64,AAAA' }] },
  { dice: [{ nested: {} }] }, { dice: [new Date()] }, { dice: Array(2) }, { narrativeDraft: 'draft' },
])('不压缩图片数据或不支持的记录 %j', extra => {
  expect(cacheRowCost(message(1, extra))).toBe(Infinity);
});
