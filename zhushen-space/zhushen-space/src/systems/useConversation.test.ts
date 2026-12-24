import { beforeEach, expect, it, vi } from 'vitest';
import { commitChatRestore, liveChatVersion, openConversation, putTailChanged } from './chatDb';
import type { ChatMessage } from './chatMessage';
import type { MessageWindow } from './messageWindow';
import { commitPagedEdit } from './useConversation';

const sql = vi.hoisted(() => vi.fn());
vi.mock('../platform', () => ({ isDesktop: () => true }));
vi.mock('../platform/sqlite', () => ({ sqlite: sql }));
vi.mock('../platform/storyImages', () => ({ replaceSavedImages: vi.fn() }));

let page: MessageWindow;
let rows: ChatMessage[];
const current = (expected: MessageWindow, visible: ChatMessage[]) => expected === page && visible === rows;
const install = (next: MessageWindow) => { page = next; rows = next.rows; };

beforeEach(async () => {
  await commitChatRestore([], async () => {});
  sql.mockReset().mockResolvedValueOnce({
    start: 9904, total: 10000, version: 'a', userCount: 5000,
    rows: Array.from({ length: 96 }, (_, i) => ({
      id: 9905 + i, role: i % 2 ? 'assistant' : 'user', content: '雾港记录' + i, raw: '旧原文',
    })),
  });
  install((await openConversation(true)).page!);
});

function writeTail() {
  rows = rows.slice();
  rows[95] = { ...rows[95], images: [{ url: '港口.png', anchor: '', prompt: '白帆', nsfw: 'sfw', ts: 1 }] };
  sql.mockResolvedValueOnce({ version: 'b' })
    .mockResolvedValueOnce({ ...page, rows: rows.slice(), version: 'b' });
  return putTailChanged(page, rows);
}

it('漫画写回尚未完成时立即保存第 4 楼，只核对一页并使用新版本单楼提交', async () => {
  const pending = writeTail();
  sql.mockResolvedValueOnce({ version: 'c', isLastUser: false });
  const result = await commitPagedEdit(page, rows, 4, '靠岸', current, install);
  await pending;
  expect(result).toBe(false);
  expect(page.focusId).toBe(4);
  expect(rows[95].images?.[0].prompt).toBe('白帆');
  expect(await liveChatVersion(rows)).toBe('c');
  expect(sql.mock.calls.map(([req]) => req)).toEqual([
    { op: 'messageWindow', limit: 96 },
    { op: 'messagesPatchTail', expected: 'a', firstId: 9905, put: [rows[95]], remove: [] },
    { op: 'messageWindow', limit: 96, expected: 'b' },
    { op: 'messageEdit', id: 4, content: '靠岸', expected: 'b' },
  ]);
});

it('单楼保存失败后保留已成功收拢的末页，重试时不用再读取末页', async () => {
  await writeTail();
  sql.mockRejectedValueOnce(new Error('保存失败')).mockResolvedValueOnce({ version: 'c', isLastUser: true });
  await expect(commitPagedEdit(page, rows, 9999, '登船', current, install)).rejects.toThrow('保存失败');
  expect(page.version).toBe('b');
  expect(rows).toBe(page.rows);
  expect(await commitPagedEdit(page, rows, 9999, '登船', current, install)).toBe(true);
  expect(rows[94].content).toBe('登船');
  expect(rows[94]).not.toHaveProperty('raw');
  expect(sql.mock.calls.slice(-2).map(([req]) => req)).toEqual(Array(2).fill({
    op: 'messageEdit', id: 9999, content: '登船', expected: 'b',
  }));
});

it('同楼配图与文本并发修改时保留配图并移除旧原文', async () => {
  await writeTail();
  sql.mockResolvedValueOnce({ version: 'c', isLastUser: false });
  await commitPagedEdit(page, rows, 10000, '新剧情', current, install);
  expect(rows[95]).toMatchObject({ content: '新剧情', images: [{ prompt: '白帆' }] });
  expect(rows[95]).not.toHaveProperty('raw');
});

it('末页收拢时对话已切换，禁止继续提交旧楼', async () => {
  await writeTail();
  const stale = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  await expect(commitPagedEdit(page, rows, 4, '旧修改', stale, install)).rejects.toThrow('末页仍在更新');
  expect(page.version).toBe('a');
  expect(sql.mock.calls.some(([request]) => request.op === 'messageEdit')).toBe(false);
});
