import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { desktop, sql } = vi.hoisted(() => ({ desktop: vi.fn(), sql: vi.fn() }));
vi.mock('../platform', () => ({ isDesktop: desktop }));
vi.mock('../platform/sqlite', () => ({ sqlite: sql }));

beforeEach(() => {
  vi.resetModules(); // 每个用例都有独立的聊天缓存、连接和队列
  desktop.mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const first = { id: 1, role: 'user' as const, content: '出发' };
const second = { id: 2, role: 'assistant' as const, content: '抵达', think: '草稿', images: ['画面'] };
const oldWorld = { seq: 8, role: 'assistant' as const, content: '旧世界', world: '甲' };

describe('桌面 SQLite 存档与对话', () => {
  it('存档按操作分流，列表只请求元数据，批量新增一次提交', async () => {
    const { saveDb } = await import('./saveDb');
    const slot = { id: 'A', data: { messages: [first] } };
    sql.mockResolvedValueOnce('A').mockResolvedValueOnce(slot).mockResolvedValueOnce(null);
    expect(await saveDb.put(slot)).toBe('A');
    expect(await saveDb.get('A')).toEqual(slot);
    expect(await saveDb.get('B')).toBeNull();
    await saveDb.keys();
    await saveDb.allMeta();
    await saveDb.all();
    await saveDb.addMany([]);
    await saveDb.addMany([slot, { id: 'B' }]);
    await saveDb.del('A');
    expect(sql.mock.calls.map(([req]) => req)).toEqual([
      { op: 'slotPut', slot }, { op: 'slotGet', id: 'A' }, { op: 'slotGet', id: 'B' },
      { op: 'slotKeys' }, { op: 'slotMeta' }, { op: 'slotAll' },
      { op: 'slotAddMany', slots: [slot, { id: 'B' }] }, { op: 'slotDelete', id: 'A' },
    ]);
    sql.mockRejectedValueOnce(new Error('SQLite unavailable'));
    await expect(saveDb.allMeta()).rejects.toThrow('SQLite unavailable');
  });

  it('初次读取失败会上报，并阻止把空列表写回，重试后按完整消息做差量', async () => {
    const chat = await import('./chatDb');
    sql.mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce([first, second]);
    await expect(chat.loadAll()).rejects.toThrow('read failed');
    await expect(chat.putChanged([])).rejects.toThrow('暂停');
    expect(await chat.loadAll()).toEqual([first, second]);
    await chat.putChanged([first, second]);
    const edited = { ...second, images: ['新插图'] };
    await chat.putChanged([edited]);
    expect(sql).toHaveBeenCalledTimes(3);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatch', put: [edited], remove: [1] });
    sql.mockRejectedValueOnce(new Error('archive failed'));
    await expect(chat.loadArchive()).rejects.toThrow('archive failed');
  });

  it('桌面历史快照能识别嵌套原地修改、删除和数组缩短，一次只传变化的消息', async () => {
    const chat = await import('./chatDb');
    const image: { url: string; prompt?: string } = { url: '旧图', prompt: '说明' };
    const message = { ...second, images: [image, { url: '图二' }] };
    const other = { ...first, content: '长期保留'.repeat(10000) };
    sql.mockResolvedValueOnce([message, other]);
    await chat.loadAll();
    await chat.putChanged([message, { ...other }]);
    expect(sql).toHaveBeenCalledOnce();
    image.url = '新图';
    await chat.putChanged([message, other]);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatch', put: [message], remove: [] });
    delete image.prompt;
    await chat.putChanged([message, other]);
    expect(sql).toHaveBeenCalledTimes(3);
    expect(sql.mock.calls[1][0].put[0].images[0].prompt).toBe('说明');
    message.images.pop();
    await chat.putChanged([message]);
    expect(sql).toHaveBeenCalledTimes(4);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatch', put: [message], remove: [other.id] });
  });

  it('长对话重写末尾时不再序列化旧楼层中的大图和正文', async () => {
    const chat = await import('./chatDb');
    const big = 'data:image/png;base64,' + 'YWJj'.repeat(262144);
    const rows = Array.from({ length: 128 }, (_, i) => ({ ...second, id: i + 1, images: [{ url: big }] }));
    sql.mockResolvedValueOnce(rows);
    await chat.loadAll();
    const stringify = vi.spyOn(JSON, 'stringify');
    try {
      const latest = { ...first, id: 129 };
      await chat.putChanged([...rows, latest]);
      expect(stringify.mock.calls.some(([value]) => rows.includes(value as typeof rows[number]))).toBe(false);
      expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatch', put: [latest], remove: [] });
    } finally { stringify.mockRestore(); }
  });

  it('差量写失败不推进缓存，下一次请求或关闭前重试同一批写入', async () => {
    const chat = await import('./chatDb');
    sql.mockResolvedValueOnce([first]);
    await chat.loadAll();
    sql.mockRejectedValueOnce(new Error('disk full'));
    await expect(chat.putChanged([second])).rejects.toThrow('disk full');
    await chat.putChanged([second]);
    expect(sql.mock.calls[1]).toEqual(sql.mock.calls[2]);
    expect(sql.mock.calls[2][0]).toEqual({ op: 'messagesPatch', put: [second], remove: [1] });
    sql.mockRejectedValueOnce(new Error('busy')).mockRejectedValueOnce(new Error('still busy'));
    await expect(chat.putChanged([])).rejects.toThrow('busy');
    await expect(chat.flushChatWrites()).rejects.toThrow('still busy');
    await chat.flushChatWrites();
    await chat.flushChatWrites();
    expect(sql).toHaveBeenCalledTimes(6);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatch', put: [], remove: [2] });
  });

  it('相邻写操作按完成顺序计算差量，关闭等待队列排空', async () => {
    const chat = await import('./chatDb');
    let finish!: () => void;
    sql.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    let finishRemove!: () => void;
    sql.mockReturnValueOnce(new Promise<void>((resolve) => { finishRemove = resolve; }));
    const write = chat.putChanged([first]);
    const done = vi.fn();
    const flush = Promise.all([chat.flushChatWrites(), chat.flushChatWrites()]).then(done);
    const remove = chat.putChanged([]);
    await Promise.resolve();
    expect(sql).toHaveBeenCalledOnce();
    expect(done).not.toHaveBeenCalled();
    finish();
    await write;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(done).not.toHaveBeenCalled();
    finishRemove();
    await Promise.all([write, remove, flush]);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatch', put: [], remove: [1] });
    expect(done).toHaveBeenCalledOnce();
  });

  it('整表替换和跨表事务只有成功后才改变缓存，失败时可继续写旧局', async () => {
    const chat = await import('./chatDb');
    await chat.replaceAll([first]);
    expect(sql).toHaveBeenCalledWith({ op: 'messagesReplace', messages: [first] });
    const fail = vi.fn().mockRejectedValue(new Error('rollback'));
    await expect(chat.commitChatRestore([second], fail, true)).rejects.toThrow('rollback');
    await chat.putChanged([first]);
    expect(sql).toHaveBeenCalledOnce();
    await chat.commitChatRestore([second], async () => {});
    await chat.putChanged([second]);
    expect(sql).toHaveBeenCalledOnce();
    await chat.clearAll();
    expect(sql).toHaveBeenLastCalledWith({ op: 'messagesReplace', messages: [] });
  });

  it('读档先等待旧局在途写，提交后屏蔽旧页面的延迟写入', async () => {
    const chat = await import('./chatDb');
    let finish!: () => void;
    sql.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    const commit = vi.fn().mockResolvedValue(undefined);
    const pending = chat.putChanged([first]);
    const restore = chat.commitChatRestore([second], commit, true);
    const stale = chat.putChanged([first, second]);
    await Promise.resolve();
    expect(commit).not.toHaveBeenCalled();
    finish();
    await Promise.all([pending, restore, stale]);
    await chat.clearArchive();
    await chat.flushChatWrites();
    await expect(chat.commitChatRestore([], commit)).rejects.toThrow('等待重新载入');
    expect(commit).toHaveBeenCalledOnce();
    expect(sql).toHaveBeenCalledOnce();
  });

  it('归档剥除旧序号，过滤空消息并保留原始世界顺序', async () => {
    const chat = await import('./chatDb');
    const clean = { role: oldWorld.role, content: oldWorld.content, world: oldWorld.world };
    await chat.appendArchive([{ role: 'system', content: '系统' }, { ...first, content: ' ' }, oldWorld]);
    await chat.replaceArchive([oldWorld]);
    sql.mockResolvedValueOnce([oldWorld]);
    expect(await chat.loadArchive()).toEqual([oldWorld]);
    await chat.clearArchive();
    expect(sql.mock.calls.map(([req]) => req)).toEqual([
      { op: 'archiveAppend', entries: [clean] }, { op: 'archiveReplace', entries: [clean] },
      { op: 'archive' }, { op: 'archiveReplace', entries: [] },
    ]);
  });
});

// 只模拟这里用到的 IDB 生命周期。事务排队成功后再发 complete / abort。
function stubDb(hasArchive = true) {
  const operations = {
    get: vi.fn((id) => ({ result: { id } })),
    getAllKeys: vi.fn(() => ({ result: ['A', 'B'] })),
    put: vi.fn((value) => ({ result: value.id })),
    delete: vi.fn(() => ({ result: undefined })),
    clear: vi.fn(),
  };
  let failNext = false;
  const metadata = new Map<string, unknown>();
  function response(result: unknown) {
    const request = { result, onsuccess: () => {} };
    queueMicrotask(() => request.onsuccess());
    return request;
  }
  const db = {
    objectStoreNames: { contains: (name: string) => name !== 'archive' || hasArchive },
    transaction: vi.fn(() => {
      const fail = failNext;
      failNext = false;
      const staged = new Map(metadata);
      let aborted = fail;
      const tx = {
        error: new Error('transaction failed'), onabort: () => {}, oncomplete: () => {},
        abort: () => { aborted = true; },
        objectStore: (name: string): object => name === 'restore' ? {
          getKey: (key: string) => response(staged.has(key) ? key : undefined),
          get: (key: string) => response(staged.get(key)),
          put: (value: unknown, key: string) => staged.set(key, value),
        } : {
          ...operations, transaction: tx, count: () => response(2),
          getAll: () => response(name === 'archive' ? [oldWorld] : [first, second]),
        },
      };
      setTimeout(() => {
        if (aborted) return tx.onabort();
        for (const [key, value] of staged) metadata.set(key, value);
        tx.oncomplete();
      }, 0);
      return tx;
    }),
    close: vi.fn(),
  };
  const open = vi.fn(() => {
    const req = { result: db, onsuccess: () => {} };
    queueMicrotask(() => req.onsuccess());
    return req;
  });
  vi.stubGlobal('indexedDB', { open });
  return { db, open, operations, fail: () => { failNext = true; } };
}

describe('旧库迁移与网页兼容', () => {
  it('逐条迁移，调用方提前终止不会读取余下的大存档，连接正常关闭', async () => {
    const { legacySlots } = await import('./saveDb');
    const { db, open, operations } = stubDb();
    const iterator = legacySlots();
    expect((await iterator.next()).value).toEqual({ id: 'A' });
    await iterator.return(undefined);
    expect(open).toHaveBeenCalledWith('drpg-archive');
    expect(operations.get).toHaveBeenCalledOnce();
    expect(db.transaction).toHaveBeenCalledWith('slots', 'readonly');
    expect(db.close).toHaveBeenCalledOnce();
    expect(sql).not.toHaveBeenCalled();
  });

  it.each([true, false])('旧对话只读同一事务，支持 v1 无归档，归档存在=%s', async (hasArchive) => {
    const { legacyChat } = await import('./chatDb');
    const { db, open } = stubDb(hasArchive);
    expect(await legacyChat()).toEqual({ messages: [first, second], archive: hasArchive ? [oldWorld] : [] });
    expect(open).toHaveBeenCalledWith('drpg-chat');
    expect(db.transaction).toHaveBeenCalledWith(hasArchive ? ['messages', 'archive'] : ['messages'], 'readonly');
    expect(db.close).toHaveBeenCalledOnce();
    expect(sql).not.toHaveBeenCalled();
  });

  it('旧库读取错误不能视为迁移成功', async () => {
    const { legacySlots } = await import('./saveDb');
    const { legacyChat } = await import('./chatDb');
    const { db, fail } = stubDb();
    fail();
    await expect(legacySlots().next()).rejects.toThrow('transaction failed');
    fail();
    await expect(legacyChat()).rejects.toThrow('transaction failed');
    expect(db.close).toHaveBeenCalledTimes(2);
  });

  it('新设备没有旧库时中止建库，不写入空的 IndexedDB', async () => {
    const { legacyChat } = await import('./chatDb');
    const abort = vi.fn();
    vi.stubGlobal('indexedDB', { open() {
      const req = {
        transaction: { abort }, error: new DOMException('missing', 'AbortError'),
        onupgradeneeded: (_event: { oldVersion: number }) => {}, onerror: () => {},
      };
      queueMicrotask(() => { req.onupgradeneeded({ oldVersion: 0 }); req.onerror(); });
      return req;
    } });
    expect(await legacyChat()).toEqual({ messages: [], archive: [] });
    expect(abort).toHaveBeenCalledOnce();
  });

  it('网页继续使用 IDB，异步事务失败后不会丢失重试差量', async () => {
    desktop.mockReturnValue(false);
    const { saveDb } = await import('./saveDb');
    const chat = await import('./chatDb');
    const { fail, operations } = stubDb();
    expect(await saveDb.put({ id: 'X' })).toBe('X');
    expect(await saveDb.get('A')).toEqual({ id: 'A' });
    expect(await saveDb.keys()).toEqual(['A', 'B']);
    expect(await chat.loadAll()).toEqual([first, second]);
    fail();
    await expect(chat.putChanged([first])).rejects.toThrow('transaction failed');
    await chat.putChanged([first]);
    expect(operations.delete.mock.calls).toEqual([[2], [2]]);
    expect(sql).not.toHaveBeenCalled();
  });

  it('网页预览只序列化变化的末楼，合并后若事务失败仍能重试最后内容', async () => {
    desktop.mockReturnValue(false);
    const chat = await import('./chatDb');
    const { markStreamPreview } = await import('./streamPreview');
    const { fail, operations } = stubDb();
    const rows = await chat.loadForDisplay();
    const middle = markStreamPreview(rows, [rows[0], { ...rows[1], content: '中间' }]);
    const final = markStreamPreview(middle, [rows[0], { ...rows[1], content: '最新' }]);
    const stringify = vi.spyOn(JSON, 'stringify');
    try {
      fail();
      const firstWrite = chat.putChanged(middle);
      const lastWrite = chat.putChanged(final);
      expect(firstWrite).toBe(lastWrite);
      await expect(firstWrite).rejects.toThrow('transaction failed');
      expect(stringify.mock.calls.some(([row]) => row === rows[0])).toBe(false);
    } finally { stringify.mockRestore(); }
    await chat.flushChatWrites();
    expect(operations.put.mock.calls).toEqual([[final[1]], [final[1]]]);
    expect(operations.delete).not.toHaveBeenCalled();
    expect(sql).not.toHaveBeenCalled();
  });
});
