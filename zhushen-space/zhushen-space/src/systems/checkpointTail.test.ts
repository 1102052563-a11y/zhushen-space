import { beforeEach, expect, it, vi } from 'vitest';
import { isAgentDraft } from './agent/agentCheckpoint';

const sql = vi.hoisted(() => vi.fn());
vi.mock('../platform', () => ({ isDesktop: () => true }));
vi.mock('../platform/sqlite', () => ({ sqlite: sql }));

const ticket = { id: 'run', revision: 1, floorId: 10001, draftKey: 'preview-1' };
const draft = { id: ticket.floorId, role: 'assistant' as const, content: '草稿', agentDraft: ticket.draftKey };

beforeEach(() => {
  vi.resetModules();
  sql.mockReset().mockResolvedValueOnce({
    start: 9904, total: 10000, userCount: 5000, version: 'a',
    rows: Array.from({ length: 96 }, (_, i) => ({ id: 9905 + i, role: i % 2 ? 'user' : 'assistant', content: '对话' })),
  });
});

it.each([
  ['agent', 'finish'], ['agent', 'discard'], ['narrative', 'finish'], ['narrative', 'discard'],
] as const)('%s %s 消费失败保留末页版本，重试后忽略迟到草稿并用新版本写下一楼', async (op, kind) => {
  const db = await import('./chatDb');
  const page = (await db.openConversation(true)).page!;
  sql.mockResolvedValueOnce({ version: 'b' }).mockRejectedValueOnce(new Error('票据冲突'))
    .mockResolvedValueOnce({ version: 'c' }).mockResolvedValueOnce({ version: 'd' });
  await db.putTailChanged(page, [...page.rows, draft]);
  expect(sql).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'messagesPatchTail', expected: 'a' }));
  await expect(db.consumeCheckpoint(op, kind, ticket)).rejects.toThrow('票据冲突');
  expect(await db.liveChatVersion()).toBe('b');
  await db.consumeCheckpoint(op, kind, ticket);
  expect(sql).toHaveBeenLastCalledWith({ op, action: { kind, id: 'run', revision: 1 }, expected: 'b' });
  await db.putTailChanged(page, [...page.rows, { ...draft, content: '延迟预览' }]);
  expect(sql).toHaveBeenCalledTimes(4);
  const next = { ...draft, agentDraft: kind === 'finish' ? undefined : 'preview-2', content: '新内容' };
  await db.putTailChanged(page, [...page.rows, next]);
  expect(sql).toHaveBeenLastCalledWith(expect.objectContaining({
    op: 'messagesPatchTail', expected: 'c', put: [expect.objectContaining({ content: '新内容' })],
  }));
  await db.flushChatWrites();
  expect(await db.liveChatVersion()).toBe('d');
  expect(db.hasPendingChatWrites()).toBe(false);
});

it('只有助手楼、楼层和非空草稿标记都相符才允许替换', () => {
  expect(isAgentDraft(draft, ticket)).toBe(true);
  expect(isAgentDraft({ ...draft, role: 'user' }, ticket)).toBe(false);
  expect(isAgentDraft({ ...draft, id: 2 }, ticket)).toBe(false);
  expect(isAgentDraft({ ...draft, agentDraft: 'other' }, ticket)).toBe(false);
  expect(isAgentDraft({ ...draft, agentDraft: undefined }, { ...ticket, draftKey: undefined })).toBe(false);
});
