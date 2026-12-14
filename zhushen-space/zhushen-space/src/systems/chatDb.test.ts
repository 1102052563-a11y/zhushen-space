import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushChatWrites, loadArchive, putChanged, replaceAll, type StoredMsg } from './chatDb';
import { markStreamPreview, streamPrefixToken } from './streamPreview';

const sql = vi.hoisted(() => vi.fn());
vi.mock('../platform', () => ({ isDesktop: () => true }));
vi.mock('../platform/sqlite', () => ({ sqlite: sql }));
afterEach(() => { sql.mockReset(); });

function preview(rows: StoredMsg[], content: string, mark = true): StoredMsg[] {
  const next = rows.slice();
  const last = rows.length - 1;
  next[last] = { ...rows[last], content };
  return mark ? markStreamPreview(rows, next) : next;
}

function history() {
  return [
    { id: 1, role: 'user' as const, content: '行动', images: [{ url: '图' }] },
    { id: 2, role: 'assistant' as const, content: '开头' },
  ];
}

describe('末楼流式写入', () => {
  it('时间线只共享同一末楼的前缀标记，其他变更重新计算', () => {
    const rows = history();
    const next = preview(rows, '新正文');
    const token = streamPrefixToken(rows);
    expect(streamPrefixToken(next)).toBe(token);
    expect(streamPrefixToken(preview(next, '再次预览'))).toBe(token);
    expect(streamPrefixToken(markStreamPreview(rows, [{ ...rows[0], content: '改' }, rows[1]]))).not.toBe(token);
    expect(streamPrefixToken(markStreamPreview(rows, [rows[0], { ...rows[1], id: 3 }]))).not.toBe(token);
    expect(streamPrefixToken(markStreamPreview(rows, rows.slice(1)))).not.toBe(token);
    expect(streamPrefixToken(preview(rows, '定稿', false))).not.toBe(token);
  });

  it('连续预览不读取旧楼层，刷盘重新核对嵌套原地修改', async () => {
    const read = vi.fn(() => '行动');
    const first = { ...history()[0], get content() { return read(); } };
    let rows: StoredMsg[] = [first, history()[1]];
    await replaceAll(rows);
    sql.mockClear();
    read.mockClear();
    for (let i = 0; i < 12; i++) {
      rows = preview(rows, String(i));
      await putChanged(rows);
    }
    expect(read).not.toHaveBeenCalled();
    expect(sql).toHaveBeenCalledTimes(12);
    expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatch', put: [rows[1]], remove: [] });
    first.images![0].url = '新图';
    await flushChatWrites();
    expect(read).toHaveBeenCalled();
    expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatch', put: [first], remove: [] });
    await flushChatWrites();
    expect(sql).toHaveBeenCalledTimes(13);
  });

  it('写入阻塞时保留在途帧和最新一帧，所有调用等待对应提交', async () => {
    let rows: StoredMsg[] = history();
    await replaceAll(rows);
    sql.mockClear();
    let finish!: () => void;
    sql.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    rows = preview(rows, '在途');
    const started = putChanged(rows);
    await Promise.resolve();
    const writes = [];
    for (let i = 1; i <= 100; i++) {
      rows = preview(rows, String(i));
      writes.push(putChanged(rows));
    }
    expect(new Set(writes).size).toBe(1);
    expect(sql).toHaveBeenCalledOnce();
    const flush = flushChatWrites();
    finish();
    await Promise.all([started, flush, ...writes]);
    expect(sql.mock.calls.map(([req]) => req.put[0].content)).toEqual(['在途', '100']);
  });

  it('普通写入、读取和刷新构成合并边界，批量跳帧后重新校对', async () => {
    let rows: StoredMsg[] = history();
    await replaceAll(rows);
    sql.mockClear();
    const a = putChanged(rows = preview(rows, '1'));
    const read = loadArchive();
    const b = putChanged(rows = preview(rows, '2'));
    const flush = flushChatWrites();
    const c = putChanged(rows = preview(rows, '3'));
    const full = putChanged(rows = [{ ...rows[0], content: '编辑' }, rows[1]]);
    rows = preview(rows, '4');
    const d = putChanged(rows = preview(rows, '5'));
    await Promise.all([a, read, b, flush, c, full, d]);
    expect(sql.mock.calls.map(([req]) => req.put?.[0].content ?? req.op))
      .toEqual(['1', 'archive', '2', '3', '编辑', '5']);
  });

  it('失败的合并预览均上报，刷新重试最新帧及之前楼层', async () => {
    const rows = history();
    await replaceAll(rows);
    sql.mockClear();
    sql.mockRejectedValueOnce(new Error('disk full'));
    const a = preview(rows, '1');
    const b = preview(a, '2');
    const results = await Promise.allSettled([putChanged(a), putChanged(b)]);
    expect(results.map(r => r.status)).toEqual(['rejected', 'rejected']);
    rows[0].images![0].url = '补图';
    await flushChatWrites();
    expect(sql).toHaveBeenCalledTimes(2);
    expect(sql.mock.calls[1][0].put).toEqual(b);
  });

  it('带有内嵌图片的末楼不合并，各自保留图片回执和对应内容', async () => {
    const png = 'data:image/png;base64,YWJj';
    const rows = [history()[0], { ...history()[1], images: [{ url: png }] }];
    await replaceAll(rows);
    sql.mockClear();
    const token = 'lunhui-img:v1:' + 'a'.repeat(32);
    sql.mockResolvedValue([[2, 'images', 0, token]]);
    const first = vi.fn(), second = vi.fn();
    const a = preview(rows, '1');
    const b = preview(a, '2');
    await Promise.all([putChanged(a, first), putChanged(b, second)]);
    expect(sql).toHaveBeenCalledTimes(2);
    for (const notify of [first, second]) expect(notify).toHaveBeenCalledWith(new Map([[png, token]]));
    expect(rows[1].images![0].url).toEqual(png);
  });

  it('读档之后队列不合并旧帧，也不再刷新旧界面', async () => {
    vi.resetModules();
    const chat = await import('./chatDb');
    const { markStreamPreview: mark } = await import('./streamPreview');
    const rows = history();
    await chat.replaceAll(rows);
    sql.mockClear();
    const before = mark<StoredMsg>(rows, preview(rows, '1', false));
    const a = chat.putChanged(before);
    const restore = chat.commitChatRestore([], async () => {}, true);
    const b = chat.putChanged(mark(before, preview(before, '2', false)));
    await Promise.all([a, restore, b, chat.flushChatWrites()]);
    expect(sql).toHaveBeenCalledOnce();
    expect(sql.mock.calls[0][0].put[0].content).toBe('1');
  });
});

// PowerShell: $env:VITE_CHAT_WRITE_BENCH='1'; npx vitest run src/systems/chatDb.test.ts
// 计入数组复制、比较、队列和最后一次完整刷盘检查，使用模拟 SQLite 排除磁盘与 IPC 延迟。
if (import.meta.env.VITE_CHAT_WRITE_BENCH === '1') {
  describe('长对话写入基准', () => {
    it('比较同一万楼的完整校对和末楼预览', async () => {
      const history = Array.from({ length: 10000 }, (_, i) => ({
        id: i + 1, role: 'assistant' as const, content: '正文'.repeat(512) + i,
        ...(i % 5 === 0 ? { images: [{ url: 'lunhui-img:v1:' + 'A'.repeat(32), prompt: String(i) }] } : {}),
      }));
      async function sample(mark: boolean, frames: number) {
        let rows: StoredMsg[] = history;
        await replaceAll(rows);
        sql.mockClear();
        const start = performance.now();
        for (let i = 1; i <= frames; i++) {
          rows = preview(rows, '新'.repeat(i * 10), mark);
          await putChanged(rows);
        }
        await flushChatWrites();
        const elapsed = performance.now() - start;
        expect(sql).toHaveBeenCalledTimes(frames);
        expect(sql).toHaveBeenLastCalledWith({ op: 'messagesPatch', put: [rows.at(-1)], remove: [] });
        return elapsed;
      }
      const full = [], stream = [];
      await sample(false, 4);
      await sample(true, 4);
      for (let i = 0; i < 3; i++) {
        full.push(await sample(false, 60));
        stream.push(await sample(true, 60));
      }
      console.log('10000 rows × 60 previews, ms', { full, stream });
    }, 30000);
  });
}
