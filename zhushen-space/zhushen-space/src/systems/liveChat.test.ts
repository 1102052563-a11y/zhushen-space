import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  branchParent, commitChatRestore, currentChatRows, editMessage, expandConversation, flushChatWrites, liveChatVersion,
  openConversation, putChanged, putTailChanged, settleTail, type StoredMsg,
} from './chatDb';
import { assertCompleteChat, canSendFromTail, type MessageWindow } from './messageWindow';
import { markStreamPreview } from './streamPreview';
import type { ChatMessage } from './chatMessage';

const sql = vi.hoisted(() => vi.fn());
vi.mock('../platform', () => ({ isDesktop: () => true }));
vi.mock('../platform/sqlite', () => ({ sqlite: sql }));

const rows: StoredMsg[] = Array.from({ length: 10000 }, (_, i) => ({
  role: i % 2 ? 'assistant' : 'user', content: '记录 ' + i, id: 5 + i * 2,
}));
const user: ChatMessage = { id: 30001, role: 'user', content: '前进' };
const answer: ChatMessage = { id: 30002, role: 'assistant', content: '到达城门。' };
let page: MessageWindow;
beforeEach(async () => {
  await commitChatRestore([], async () => {});
  sql.mockReset().mockResolvedValueOnce({
    start: 9904, total: 10000, version: 'a', userCount: 5000, rows: rows.slice(-96),
  });
  page = (await openConversation(true)).page!;
});

describe('分页对话写入', () => {
  it('单楼撑满一页时，跨页定位最近玩家输入的上一楼作为分支父节点', async () => {
    sql.mockResolvedValueOnce({ ...page, start: 9999, rows: rows.slice(-1) })
      .mockResolvedValueOnce({ ...page, start: 9998, rows: rows.slice(-2, -1) })
      .mockResolvedValueOnce({ ...page, start: 9997, rows: rows.slice(-3, -2) });
    const latest = await openConversation(true);
    expect(await branchParent(latest.messages)).toBe(rows[9997].id);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messageWindow', end: 9998, limit: 1, expected: 'a' });
  });

  it('一万楼普通发送只写新增和变化的楼层，流式预览合并后只读回最新一页', async () => {
    const input = [...page.rows, user];
    sql.mockResolvedValueOnce({ version: 'b' }).mockResolvedValueOnce({ version: 'c' })
      .mockResolvedValueOnce({ version: 'd' });
    await putTailChanged(page, input);
    const draft = [...input, { ...answer, content: '到' }];
    await putTailChanged(page, draft);
    const next = markStreamPreview(draft, [...input, { ...answer, content: '到达' }]);
    const final = markStreamPreview(next, [...input, answer]);
    await Promise.all([putTailChanged(page, next), putTailChanged(page, final)]);
    expect(await liveChatVersion(final)).toBe('d');
    expect(await currentChatRows()).toBe(final);
    const latest = { start: 9906, total: 10002, version: 'd', rows: final.slice(-96) };
    sql.mockResolvedValueOnce(latest);
    const accept = vi.fn();
    await settleTail(page, final, () => true, accept);
    expect(accept).toHaveBeenCalledExactlyOnceWith(latest);
    expect(sql.mock.calls.map(([req]) => req)).toEqual([
      { op: 'messageWindow', limit: 96 },
      ...[user, draft.at(-1), answer].map((m, i) => ({
        op: 'messagesPatchTail', expected: 'abc'[i], firstId: page.rows[0].id, put: [m], remove: [],
      })),
      { op: 'messageWindow', limit: 96, expected: 'd' },
    ]);
    await expect(liveChatVersion(page.rows)).rejects.toThrow('变化');
    await expect(putTailChanged(page, input)).rejects.toThrow('切换');
    expect(() => assertCompleteChat(final)).toThrow('部分对话');
    expect(await liveChatVersion(latest.rows)).toBe('d');
  });

  it('取消本轮只撤下新输入，旧的分页数组即使展开后也不能覆盖整局', async () => {
    const input = [...page.rows, user];
    sql.mockResolvedValueOnce({ version: 'b' }).mockResolvedValueOnce({ version: 'c' })
      .mockResolvedValueOnce(rows).mockResolvedValueOnce({ ...page, version: 'c', start: 9999, rows: rows.slice(-1) });
    await putTailChanged(page, input);
    await putTailChanged(page, [...page.rows]);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatchTail', expected: 'b',
      firstId: page.rows[0].id, put: [], remove: [user.id] });
    expect(await expandConversation(page)).toHaveLength(10000);
    await expect(liveChatVersion(input)).rejects.toThrow('部分对话');
    await expect(putChanged(input as StoredMsg[])).rejects.toThrow('部分对话');
    expect(await liveChatVersion(rows)).toBeUndefined();
  });

  it('单楼编辑旧记录后定位该楼，编辑尾部移除 raw，过期请求和冲突均不覆盖基线', async () => {
    page.rows[94] = { ...page.rows[94], raw: '旧原文' };
    sql.mockResolvedValueOnce({ version: 'b', isLastUser: false })
      .mockResolvedValueOnce({ version: 'c', isLastUser: true }).mockRejectedValueOnce(new Error('冲突'));
    const target = rows[122].id;
    const old = await editMessage(page, target, '新正文');
    expect(old.page.focusId).toBe(target);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messageEdit', expected: 'a', id: target, content: '新正文' });
    await expect(editMessage(page, target, '旧界面')).rejects.toThrow('变化');
    const latest = await editMessage(old.page, page.rows[94].id, '新行动');
    expect(latest.isLastUser).toBe(true);
    expect(latest.page.rows[94]).toEqual({ ...rows.at(-2), content: '新行动' });
    await expect(editMessage(latest.page, target, '冲突')).rejects.toThrow('冲突');
    expect(await liveChatVersion(latest.page.rows)).toBe('c');
    expect(sql).toHaveBeenCalledTimes(4);
  });

  it('失败后按原版本重试，拒绝删除锚点、倒序、异步迟到的重新分页', async () => {
    const input = [...page.rows, user];
    await expect(putTailChanged(page, input.slice(1))).rejects.toThrow('顺序');
    await expect(putTailChanged(page, [...input, user])).rejects.toThrow('顺序');
    sql.mockRejectedValueOnce(new Error('disk')).mockResolvedValueOnce({ version: 'b' });
    await expect(putTailChanged(page, input)).rejects.toThrow('disk');
    await flushChatWrites();
    expect(sql.mock.calls[2]).toEqual(sql.mock.calls[1]);
    const apply = vi.fn();
    let idle = true;
    sql.mockImplementationOnce(() => {
      idle = false;
      return { start: 9905, total: 10001, version: 'b', rows: input.slice(-96) };
    });
    await settleTail(page, input, () => idle, apply);
    expect(apply).not.toHaveBeenCalled();
    expect(await liveChatVersion(input)).toBe('b');
  });

  it('图片回执只应用于新增附件，原图和更早的楼层不回传', async () => {
    const url = 'data:image/png;base64,aW1n';
    const token = 'lunhui-img:v1:' + 'q'.repeat(32);
    const attachment = { ...user, inputImages: [url] };
    const compact = vi.fn();
    sql.mockResolvedValueOnce({ version: 'b', receipts: [[user.id, 'inputImages', 0, token]] });
    await putTailChanged(page, [...page.rows, attachment], compact);
    expect(compact).toHaveBeenCalledExactlyOnceWith(new Map([[url, token]]));
    expect(attachment.inputImages).toEqual([url]);
    await putTailChanged(page, [...page.rows, { ...user, inputImages: [token] }]);
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it('上下文、系统楼层、演化读数和未完成草稿均参与判断', () => {
    expect(canSendFromTail(page.rows, 3, [48])).toBe(true);
    expect(canSendFromTail(page.rows, 0, [])).toBe(false);
    expect(canSendFromTail(page.rows, 97, [])).toBe(false);
    expect(canSendFromTail(page.rows, 3, [49])).toBe(false);
    expect(canSendFromTail([...page.rows.slice(1), { ...user, role: 'system' }], 96, [])).toBe(false);
    expect(canSendFromTail([...page.rows, { ...answer, agentDraft: 'draft' }], 3, [])).toBe(false);
  });
});
