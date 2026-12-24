import { afterEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { BLOCK, blockMask, historyIndex, mayContain, resetHistoryIndex, restoreIdleBlocks } from './webHistoryIndex';

function block(text: string): ChatMessage[] {
  return Array.from({ length: BLOCK }, (_, i) => ({ id: 3 * i + 5, role: 'assistant', content: text }));
}
afterEach(() => {
  resetHistoryIndex();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function enablePacking() {
  vi.stubGlobal('window', { CompressionStream, DecompressionStream });
  vi.stubGlobal('document', { hidden: false });
}

it('只解压未封存的完整块，图片按原主键另读，不占用常驻缓存', async () => {
  enablePacking();
  const index = historyIndex('large');
  index.remember(BLOCK, block('常驻'));
  const mixed = block('旧楼');
  mixed[4].inputImages = ['data:image/png;base64,AA=='];
  await index.packOverflow(0, [...block('已存档'), ...block('常驻'), ...mixed, ...block('后文'), ...block('残缺').slice(1)], BLOCK);
  expect(index.hasPrepared(0)).toBe(false);
  expect(index.hasPrepared(4 * BLOCK)).toBe(false);
  expect(index.hasPrepared(2 * BLOCK)).toBe(true);
  expect(index.hasRows(2 * BLOCK)).toBe(false);
  const result = await restoreIdleBlocks('large', 0, 3 * BLOCK);
  expect([...result!.keys()]).toEqual([2 * BLOCK]);
  expect(result!.get(2 * BLOCK)![4]).toEqual(mixed[4].id);
  expect(result!.get(2 * BLOCK)![5]).toStrictEqual(mixed[5]);
  expect([...index.take().keys()]).toEqual([BLOCK]);
  expect(await restoreIdleBlocks('large', 0, 4 * BLOCK)).toBeUndefined();
});

it('页面隐藏、整块过大或解压失败时按缺块处理，换档不接收旧结果', async () => {
  enablePacking();
  const index = historyIndex('before');
  vi.stubGlobal('document', { hidden: true });
  await index.packOverflow(0, block('隐藏'), 0);
  expect(index.hasPrepared(0)).toBe(false);
  enablePacking();
  await index.packOverflow(0, block('长'.repeat(3000)), 0);
  expect(index.hasPrepared(0)).toBe(false);
  await index.packOverflow(0, block('压缩'), 0);
  expect(index.hasPrepared(0)).toBe(true);
  const decoder = DecompressionStream;
  vi.stubGlobal('DecompressionStream', undefined);
  expect(await index.archiveBlocks(0, BLOCK)).toBeUndefined();
  expect(index.hasPrepared(0)).toBe(false);
  vi.stubGlobal('DecompressionStream', decoder);
  await index.packOverflow(0, block('旧楼'), 0);
  const reading = restoreIdleBlocks('before', 0, BLOCK);
  historyIndex('after');
  expect(await reading).toBeUndefined();
  expect(await restoreIdleBlocks('after', 0, BLOCK)).toBeUndefined();
});

it('任意可命中的单字、相邻字及 Unicode 子串都不会被索引跳过', () => {
  const text = '飞渡 河岸\nAaΣς雪🏔️ 山谷。⛺中文 É 𠮷';
  const mask = blockMask(block(text));
  const normalized = text.toLowerCase();
  for (let i = 0; i < normalized.length; i++) {
    for (let n = i + 1; n <= normalized.length; n++) {
      expect(mayContain(mask, normalized.slice(i, n))).toBe(true);
    }
  }
});

it('不索引思考、提示词原文或摘要，索引缺失时始终回到逐字匹配', () => {
  const rows = block('abc').map(row => ({ ...row, raw: '隐身', think: '保密', smallSummary: '摘录' }));
  const mask = blockMask(rows);
  for (const term of ['隐身', '保密', '摘录', 'ac', 'xyz']) expect(mayContain(mask, term)).toBe(false);
  expect(mayContain(undefined, 'xyz')).toBe(true);
  expect(mayContain(new Uint8Array(1), 'abc')).toBe(true);
});

it('只缓存对齐的完整历史块，保留顺序，交给存档后不再持有正文', () => {
  const index = historyIndex('old');
  const rows = block('在场');
  index.observe(1, rows, true);
  index.observe(0, rows.slice(1), true);
  expect(index.masks.size).toBe(0);
  index.observe(BLOCK, rows, true);
  index.observe(0, block('前文'), false);
  expect(index.masks.size).toBe(2);
  expect(index.hasRows(0)).toBe(false);
  expect(index.take().get(BLOCK)).toBe(rows);
  expect(index.hasRows(BLOCK)).toBe(false);
  index.observe(BLOCK, rows, true);
  expect(index.hasRows(BLOCK)).toBe(false);
});

it('超过临时预算、含图片与复杂扩展字段的记录仍可搜索，不滞留临时内容', () => {
  const index = historyIndex('large');
  index.observe(0, block('超'.repeat(52000)), true);
  index.observe(BLOCK, block('图').map(row => ({ ...row, inputImages: ['data:image/png;base64,AA=='] })), true);
  index.observe(BLOCK * 2, block('扩展').map(row => ({ ...row, extra: { v: 1 } })), true);
  expect(index.masks.size).toBe(3);
  expect(index.take().size).toBe(0);
});

it('换档清理旧正文，过期释放临时正文但允许再预读，存档消费后停止', () => {
  vi.useFakeTimers();
  const before = historyIndex('old');
  before.observe(0, block('旧楼'), true);
  const next = historyIndex('new');
  expect(before.hasRows(0)).toBe(false);
  expect(next.masks.size).toBe(0);
  next.observe(0, block('新楼'), true);
  vi.advanceTimersByTime(30000);
  expect(next.hasRows(0)).toBe(false);
  expect(next.masks.size).toBe(1);
  expect(next.consumed).toBe(false);
  expect(next.takeExpired()).toEqual(new Set([0]));
  expect(next.takeExpired()).toBeUndefined();
  next.observe(0, block('新楼'), true);
  vi.advanceTimersByTime(30000);
  expect(next.hasRows(0)).toBe(false);
  next.take();
  expect(next.takeExpired()).toBeUndefined();
  expect(next.consumed).toBe(true);
  next.observe(0, block('新楼'), true);
  expect(next.hasRows(0)).toBe(false);
});
