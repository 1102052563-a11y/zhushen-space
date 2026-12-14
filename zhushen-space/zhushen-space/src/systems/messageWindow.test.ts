import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assertCompleteChat, readMessageWindow, type MessageWindow } from './messageWindow';
import { commitChatRestore, expandConversation, flushChatWrites, loadForDisplay, openConversation,
  putChanged, releaseConversation, type StoredMsg } from './chatDb';

const sql = vi.hoisted(() => vi.fn());
vi.mock('../platform', () => ({ isDesktop: () => true }));
vi.mock('../platform/sqlite', () => ({ sqlite: sql }));

const rows: StoredMsg[] = Array.from({ length: 10000 }, (_, i) => ({
  role: i % 2 ? 'assistant' : 'user', content: '记录 ' + i, id: 5 + i * 2,
}));
const tail = (size = 96): MessageWindow => ({
  start: rows.length - size, total: rows.length, version: 'a', userCount: 5000, rows: rows.slice(-size),
});

beforeEach(async () => {
  await commitChatRestore([], async () => {});
  sql.mockReset();
});

describe('按需读取对话', () => {
  it('一万楼启动只取末页，后台完整读取不能把分页数组变成可写状态', async () => {
    sql.mockResolvedValueOnce(tail()).mockResolvedValueOnce(rows);
    const initial = await openConversation(true);
    expect(initial.messages).toHaveLength(96);
    expect(initial.page?.userCount).toBe(5000);
    expect(sql).toHaveBeenCalledExactlyOnceWith({ op: 'messageWindow', limit: 96 });
    await loadForDisplay();
    await expect(putChanged(initial.messages as StoredMsg[])).rejects.toThrow('部分对话');
    await expect(putChanged([])).rejects.toThrow('分页阅读');
    await flushChatWrites();
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it('完整切换再编辑只写目标楼，回到分页后拒绝任何旧页写入', async () => {
    sql.mockResolvedValueOnce(tail()).mockResolvedValueOnce(rows).mockResolvedValueOnce(tail(1));
    const { page } = await openConversation(true);
    const all = await expandConversation(page!);
    await expect(putChanged(page!.rows as StoredMsg[])).rejects.toThrow('部分对话');
    const edited = all.slice() as StoredMsg[];
    edited[122] = { ...edited[122], content: '第123楼已编辑' };
    await putChanged(edited);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatch', put: [edited[122]], remove: [] });
    const apply = vi.fn();
    sql.mockResolvedValueOnce({ ...tail(), version: 'b' });
    await releaseConversation(edited, () => true, apply);
    expect(apply).toHaveBeenCalledOnce();
    expect(sql).toHaveBeenLastCalledWith({ op: 'messageWindow', limit: 96, countUsers: false });
    await expect(expandConversation(page!)).rejects.toThrow('切换');
    await expect(putChanged(edited)).rejects.toThrow('分页阅读');
  });

  it('展开期间版本变化或缺失一楼拒绝切换，保留显示状态供重试', async () => {
    sql.mockResolvedValueOnce(tail()).mockResolvedValueOnce(rows)
      .mockResolvedValueOnce({ ...tail(1), version: 'b' })
      .mockResolvedValueOnce(rows.slice(1)).mockResolvedValueOnce(tail(1))
      .mockResolvedValueOnce(rows).mockResolvedValueOnce(tail(1));
    const { page } = await openConversation(true);
    await expect(expandConversation(page!)).rejects.toThrow('版本');
    await expect(expandConversation(page!)).rejects.toThrow('完整');
    await expect(putChanged([])).rejects.toThrow('分页阅读');
    expect(await expandConversation(page!)).toEqual(rows);
    await putChanged(rows);
    expect(sql.mock.calls.every(([req]) => req.op !== 'messagesPatch')).toBe(true);
  });

  it('回收期间回到游戏或出现编辑时不应用迟到的页', async () => {
    await commitChatRestore(rows, async () => {});
    let idle = true;
    const apply = vi.fn();
    sql.mockImplementationOnce(() => { idle = false; return tail(); });
    await releaseConversation(rows, () => idle, apply);
    expect(apply).not.toHaveBeenCalled();
    await putChanged(rows);
    expect(sql).toHaveBeenCalledOnce();
    await releaseConversation(rows.slice(), () => true, apply);
    expect(sql).toHaveBeenCalledOnce();
  });

  it('后台读取不干扰关闭前的完整校对，失败时保留待重试写入', async () => {
    await commitChatRestore(rows, async () => {});
    const edited = rows.slice();
    edited[0] = { ...rows[0], content: '修改' };
    sql.mockRejectedValueOnce(new Error('busy')).mockRejectedValueOnce(new Error('disk'));
    await expect(putChanged(edited)).rejects.toThrow('busy');
    const apply = vi.fn();
    await expect(releaseConversation(edited, () => true, apply)).rejects.toThrow('disk');
    expect(apply).not.toHaveBeenCalled();
    await flushChatWrites();
    expect(sql.mock.calls.filter(([req]) => req.op === 'messagesPatch')).toHaveLength(3);
  });

  it('小存档、空档及断点恢复直接进入可写状态', async () => {
    sql.mockResolvedValueOnce({ ...tail(1), total: 1, start: 0, userCount: 0 });
    const small = await openConversation(true);
    expect(small.page).toBeUndefined();
    await putChanged(small.messages as StoredMsg[]);
    sql.mockResolvedValueOnce({ ...tail(), total: 0, start: 0, rows: [], userCount: 0 });
    expect((await openConversation(true)).messages).toEqual([]);
    sql.mockResolvedValueOnce(rows);
    expect((await openConversation(false)).messages).toEqual(rows);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messages', deferImages: true });
  });

  it('重复展开和回收一百次不写回，不允许旧版本快照接管新存档', async () => {
    sql.mockImplementation(req => req.op === 'messages' ? rows.slice() : tail(req.limit));
    const first = await openConversation(true);
    let current = first.page!;
    for (let i = 0; i < 100; i++) {
      const active = current;
      const all = await expandConversation(active);
      await releaseConversation(all, () => true, next => { current = next; });
      expect(current).not.toBe(active);
      expect(current.rows).toHaveLength(96);
    }
    expect(sql).toHaveBeenCalledTimes(301);
    expect(sql.mock.calls.every(([req]) => ['messages', 'messageWindow'].includes(req.op))).toBe(true);
    await commitChatRestore([rows[0]], async () => {});
    await expect(expandConversation(current)).rejects.toThrow('切换');
    await putChanged([rows[0]]);
    expect(sql).toHaveBeenCalledTimes(301);
  });

  it('受单页文本预算影响时，即使不到 96 楼也可回收', async () => {
    const two = rows.slice(-2);
    const page = { ...tail(1), start: 1, total: 2, userCount: 1 };
    sql.mockResolvedValueOnce(page).mockResolvedValueOnce(two).mockResolvedValueOnce(page).mockResolvedValueOnce(page);
    const first = await openConversation(true);
    const all = await expandConversation(first.page!);
    const apply = vi.fn();
    await releaseConversation(all, () => true, apply);
    expect(apply).toHaveBeenCalledExactlyOnceWith(page);
  });

  it('未命中搜索时返回空页，验证主键、长度、起点和页尾边界', async () => {
    sql.mockResolvedValueOnce({ ...tail(), start: 0, rows: [], match: null });
    const missing = await readMessageWindow({ expected: 'a', query: '不存在' });
    expect(missing.match).toBeNull();
    expect(() => assertCompleteChat(missing.rows)).toThrow('部分对话');
    await expect(readMessageWindow({ limit: 129 })).rejects.toThrow('大小');
    sql.mockResolvedValueOnce(tail()).mockResolvedValueOnce(tail())
      .mockResolvedValueOnce({ ...tail(), rows: rows.slice(-96).reverse() });
    await expect(readMessageWindow({ start: 1 })).rejects.toThrow('不连续');
    await expect(readMessageWindow({ end: 9999 })).rejects.toThrow('不连续');
    await expect(readMessageWindow()).rejects.toThrow('内容');
  });
});
