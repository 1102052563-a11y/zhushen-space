import { beforeEach, expect, it, vi } from 'vitest';
import { isNarrativeDraft } from './narrativeCheckpoint';

const sql = vi.hoisted(() => vi.fn());
vi.mock('../platform', () => ({ isDesktop: () => true }));
vi.mock('../platform/sqlite', () => ({ sqlite: sql }));

const ticket = { id: 'run', revision: 1, anchorId: 10000, floorId: 10001, turnCount: 5000, presetName: '', draftKey: 'preview-1' };
const draft = { id: ticket.floorId, role: 'assistant' as const, content: '草稿', narrativeDraft: ticket.draftKey };

beforeEach(() => {
  vi.resetModules();
  sql.mockReset().mockResolvedValueOnce({
    start: 9904, total: 10000, userCount: 5000, version: 'a',
    rows: Array.from({ length: 96 }, (_, i) => ({ id: 9905 + i, role: i % 2 ? 'user' : 'assistant', content: '对话' })),
  });
});

it.each(['finish', 'discard'] as const)('%s 消费失败保留末页版本，重试后忽略迟到草稿并用新版本写下一楼', async kind => {
  const db = await import('./chatDb');
  const page = (await db.openConversation(true)).page!;
  sql.mockResolvedValueOnce({ version: 'b' }).mockRejectedValueOnce(new Error('票据冲突'))
    .mockResolvedValueOnce({ version: 'c' }).mockResolvedValueOnce({ version: 'd' });
  await db.putTailChanged(page, [...page.rows, draft]);
  expect(sql).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'messagesPatchTail', expected: 'a' }));
  await expect(db.consumeCheckpoint(kind, ticket)).rejects.toThrow('票据冲突');
  expect(await db.liveChatVersion()).toBe('b');
  await db.consumeCheckpoint(kind, ticket);
  expect(sql).toHaveBeenLastCalledWith({ op: 'narrative', action: { kind, id: 'run', revision: 1 }, expected: 'b' });
  await db.putTailChanged(page, [...page.rows, { ...draft, content: '延迟预览' }]);
  expect(sql).toHaveBeenCalledTimes(4);
  const next = { ...draft, narrativeDraft: kind === 'finish' ? undefined : 'preview-2', content: '新内容' };
  await db.putTailChanged(page, [...page.rows, next]);
  expect(sql).toHaveBeenLastCalledWith(expect.objectContaining({
    op: 'messagesPatchTail', expected: 'c', put: [expect.objectContaining({ content: '新内容' })],
  }));
  await db.flushChatWrites();
  expect(await db.liveChatVersion()).toBe('d');
  expect(db.hasPendingChatWrites()).toBe(false);
});

it('只有助手楼、楼层和非空草稿标记都相符才允许替换', () => {
  expect(isNarrativeDraft(draft, ticket)).toBe(true);
  expect(isNarrativeDraft({ ...draft, role: 'user' }, ticket)).toBe(false);
  expect(isNarrativeDraft({ ...draft, id: 2 }, ticket)).toBe(false);
  expect(isNarrativeDraft({ ...draft, narrativeDraft: 'other' }, ticket)).toBe(false);
  expect(isNarrativeDraft({ ...draft, narrativeDraft: undefined }, { ...ticket, draftKey: '' })).toBe(false);
});
