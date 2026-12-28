import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commitChatRestore, flushChatWrites, loadForDisplay, putChanged, replaceAll, type StoredMsg } from './chatDb';
import { markStreamPreview } from './streamPreview';
import * as archives from './saveDb';
import { prioritizeHistoryPreparation } from './webHistoryPreparation';
import { readWebArchiveSpan, readWebSpan, readWebWindow, webEditMessage, webHistoryState, webPatchMessages, webReplaceMessages } from './webMessageWindow';

type Range = (id: number) => boolean;

const storage = vi.hoisted(() => ({
  rows: new Map<number, StoredMsg>(),
  metadata: new Map<string, unknown>(),
  batches: vi.fn(),
  skips: vi.fn(),
  puts: vi.fn(),
  deletes: vi.fn(),
  fail: false,
}));
vi.mock('../platform', () => ({ isDesktop: () => false }));
vi.mock('./webChatStorage', async importOriginal => ({
  ...await importOriginal<typeof import('./webChatStorage')>(),
  db: async () => ({
    transaction: () => {
      // 与 IDB 一样，put 时复制内容，事务成功时才替换已落盘的值。
      const staged = new Map(storage.rows);
      const meta = new Map(storage.metadata);
      function request(result: unknown) {
        const req = { result, onsuccess: () => {} };
        queueMicrotask(() => req.onsuccess());
        return req;
      }
      const sorted = (range?: Range) => [...staged.keys()].sort((a, b) => a - b).filter(id => !range || range(id));
      const tx = {
        staged, meta, aborted: false,
        abort() { this.aborted = true; },
        objectStore: (name: string): object => name === 'restore' ? {
          getKey: (key: string) => request(meta.has(key) ? key : undefined),
          get: (key: string) => request(structuredClone(meta.get(key))),
          put: (value: unknown, key: string) => meta.set(key, structuredClone(value)),
        } : {
          transaction: tx,
          count: (range?: Range) => request(range ? sorted(range).length : staged.size),
          getKey: (id: number) => request(staged.has(id) ? id : undefined),
          get: (id: number) => request(structuredClone(staged.get(id))),
          openKeyCursor: (range: Range | null, order: string) => {
            const keys = sorted(range ?? undefined);
            if (order === 'prev') keys.reverse();
            let index = 0;
            const cursor = {
              get key() { return keys[index]; },
              advance(skip: number) {
                storage.skips(skip);
                index += skip;
                queueMicrotask(() => req.onsuccess());
              },
            };
            const req = request(cursor);
            return req;
          },
          getAll: (range?: Range, count?: number) => {
            const rows = sorted(range).slice(0, count).map(key => staged.get(key));
            storage.batches(rows.length);
            return request(structuredClone(rows));
          },
          clear: () => staged.clear(),
          put: (m: StoredMsg) => { storage.puts(m.id); staged.set(m.id, structuredClone(m)); },
          delete: (id: number) => { storage.deletes(id); staged.delete(id); },
        },
      };
      return tx;
    },
  }),
  txDone: async (tx: { staged: typeof storage.rows; meta: typeof storage.metadata; aborted: boolean }) => {
    await new Promise(resolve => setTimeout(resolve, 0));
    if (storage.fail || tx.aborted) throw new Error('写入失败');
    storage.rows = tx.staged;
    storage.metadata = tx.meta;
  },
}));

function history() {
  return [
    { id: 1, role: 'user' as const, content: '检查装备', inputImages: ['最初的装备图'] },
    { id: 2, role: 'assistant' as const, content: '河谷', images: [{ url: '原图', anchor: '河谷' }], dndChoices: ['出发', '等候'] },
  ];
}

beforeEach(async () => {
  vi.stubGlobal('IDBKeyRange', {
    lowerBound: (key: number, open: boolean) => (id: number) => open ? id > key : id >= key,
    upperBound: (key: number, open: boolean) => (id: number) => open ? id < key : id <= key,
  });
  storage.fail = false;
  storage.metadata.clear();
  await replaceAll([]);
  storage.puts.mockClear();
  storage.deletes.mockClear();
  storage.batches.mockClear();
  storage.skips.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('网页对话增量校对', () => {
  it('从库中读入长对话后追加一楼，不逐条重新序列化历史或重复写入', async () => {
    const long = '旧正文'.repeat(200);
    for (let id = 1; id <= 1000; id++) {
      const row = { id, role: 'assistant' as const, content: long + id, dndChoices: ['向东', '向西'] };
      storage.rows.set(id, row);
    }
    const rows = await loadForDisplay();
    const spy = vi.spyOn(JSON, 'stringify');
    let serializations: number;
    try {
      await putChanged([...rows, { id: 1001, role: 'user', content: '继续' }]);
      serializations = spy.mock.calls.filter(([row]) => row?.role && row?.id <= 1000).length;
    } finally {
      spy.mockRestore();
    }
    expect(serializations).toBe(0);
    expect(storage.puts.mock.calls).toEqual([[1001]]);
    expect(storage.rows.size).toBe(1001);
    expect(storage.deletes).not.toHaveBeenCalled();
  });

  it('识别同一引用下的配图、候选行动和普通字段变更，深拷贝但等值时不重写', async () => {
    const rows = history();
    await replaceAll(rows);
    storage.puts.mockClear();
    await putChanged(structuredClone(rows));
    expect(storage.puts).not.toHaveBeenCalled();
    rows[1].images![0].url = '更新的图';
    rows[1].dndChoices!.pop();
    await putChanged(rows);
    expect(storage.puts.mock.calls).toEqual([[2]]);
    expect(storage.rows.get(2)).toEqual(rows[1]);
    rows[0].content = '改走山路';
    await putChanged([rows[0]]);
    expect(storage.rows.get(1)).toEqual(rows[0]);
    expect(storage.deletes.mock.calls).toEqual([[2]]);
  });

  it('预览仅写末楼，刷盘时仍能补写前面楼层的嵌套修改', async () => {
    const rows = history();
    await replaceAll(rows);
    storage.puts.mockClear();
    const preview = markStreamPreview(rows, [rows[0], { ...rows[1], content: '新的正文' }]);
    await putChanged(preview);
    expect(storage.puts.mock.calls).toEqual([[2]]);
    rows[0].inputImages![0] = '补上的装备图';
    await flushChatWrites();
    expect(storage.puts.mock.calls).toEqual([[2], [1]]);
    expect(storage.rows.get(1)).toEqual(rows[0]);
  });

  it('失败事务不会推进比较基线，重试同时补齐未写入的更新、删除和后续修改', async () => {
    const rows = history();
    await replaceAll(rows);
    storage.puts.mockClear();
    rows[1].images![0].anchor = '雪山';
    storage.fail = true;
    await expect(putChanged([rows[1]])).rejects.toThrow('写入失败');
    expect([...storage.rows.values()]).toEqual(history());
    rows[1].dndChoices!.push('扎营');
    storage.fail = false;
    await flushChatWrites();
    expect(storage.puts.mock.calls).toEqual([[2], [2]]);
    expect(storage.deletes.mock.calls).toEqual([[1], [1]]);
    expect([...storage.rows.values()]).toEqual([rows[1]]);
  });

  it('换档失败保留原基线，特殊类型字段仍能识别原地变化', async () => {
    const row = { ...history()[1], extra: { date: new Date(1000) } };
    await replaceAll([row]);
    storage.puts.mockClear();
    await expect(commitChatRestore([], async () => { throw new Error('换档失败'); })).rejects.toThrow('换档失败');
    await putChanged([row]);
    expect(storage.puts).not.toHaveBeenCalled();
    row.extra.date.setTime(2000);
    await putChanged([row]);
    expect(storage.puts.mock.calls).toEqual([[2]]);
    expect(storage.rows.get(2)).toEqual(row);
  });
});

describe('网页版对话分页与历史前缀', () => {
  const history = (n = 320): StoredMsg[] => Array.from({ length: n }, (_, i) => ({
    id: 3 + i * 2, role: i % 2 ? 'assistant' : 'user', content: i === 21 || i === 293 ? 'WEST' : '楼' + i,
  }));

  it('旧库初次打开一万楼只取末页，精确读取指定范围，稳定处理不连续主键', async () => {
    const all = history(10000);
    storage.metadata.clear();
    storage.rows = new Map(all.map(row => [row.id, row]));
    const tail = await readWebWindow({ countUsers: false }, 96);
    expect(tail).toMatchObject({ start: 9904, total: 10000, rows: all.slice(-96) });
    expect(storage.batches.mock.calls).toEqual([[96]]);
    const expected = tail.version;
    expect(await readWebSpan(expected, 500, 20)).toEqual(all.slice(500, 520));
    await expect(readWebSpan(expected, 9999, 2)).rejects.toThrow('范围');
    expect((await readWebWindow({ expected, end: 19 }, 96)).rows).toEqual(all.slice(0, 19));
    expect((await readWebWindow({ expected, start: 7400 }, 64)).rows).toEqual(all.slice(7400, 7464));
    expect(await readWebWindow({ expected, id: all[277].id }, 2)).toMatchObject({
      match: 277, start: 277, rows: all.slice(277, 279),
    });
    expect(await readWebWindow({ expected, id: 202 }, 2)).toMatchObject({ match: null, rows: [] });
    expect((await readWebWindow({ expected, start: 10002 }, 96)).rows).toEqual([]);
    await expect(readWebWindow({ id: 5, start: 0 }, 96)).rejects.toThrow('参数');
  });

  it('预读过期后仅在再次聚焦时补读未归档的块，连续批次沿用上一批主键', async () => {
    const rows = history(1664);
    await webReplaceMessages(rows);
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', { hidden: false });
    const covered = vi.spyOn(archives, 'coveredHistory').mockResolvedValue(0);
    vi.useFakeTimers();
    try {
      const tail = readWebWindow({ countUsers: false }, 96);
      await vi.advanceTimersByTimeAsync(10);
      const { version } = await tail;
      expect(storage.batches.mock.calls).toEqual([[96]]);
      storage.batches.mockClear();
      storage.skips.mockClear();
      await vi.advanceTimersByTimeAsync(2000);
      expect(storage.batches.mock.calls).toEqual([[512], [512], [512]]);
      expect(storage.skips).not.toHaveBeenCalled();
      storage.batches.mockClear();
      await vi.advanceTimersByTimeAsync(60000);
      expect(storage.batches).not.toHaveBeenCalled();
      covered.mockResolvedValue(512);
      prioritizeHistoryPreparation();
      prioritizeHistoryPreparation();
      await vi.advanceTimersByTimeAsync(200);
      expect(storage.batches.mock.calls).toEqual([[512], [512]]);
      expect(covered).toHaveBeenCalledTimes(2);
      storage.batches.mockClear();
      const saved = readWebArchiveSpan(version, 512, rows.length - 512);
      await vi.advanceTimersByTimeAsync(10);
      expect(await saved).toEqual(rows.slice(512));
      await vi.advanceTimersByTimeAsync(60000);
      prioritizeHistoryPreparation();
      await vi.advanceTimersByTimeAsync(200);
      expect(storage.batches.mock.calls).toEqual([[128]]);
      expect(covered).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      covered.mockRestore();
    }
  });

  it('到期补读跳过不能缓存的块和后台页面，切换进度后旧预读立即失效', async () => {
    const rows = history(768);
    // 九张分散在不同楼层的旧图超过按楼补读预算，仍走整块回源。
    for (let i = 260; i < 269; i++) Object.assign(rows[i], { inputImages: ['data:image/png;base64,AA=='] });
    await webReplaceMessages(rows);
    vi.stubGlobal('window', {});
    const tab = { hidden: false };
    vi.stubGlobal('document', tab);
    const covered = vi.spyOn(archives, 'coveredHistory').mockResolvedValue(0);
    vi.useFakeTimers();
    try {
      const page = readWebWindow({ countUsers: false }, 96);
      await vi.advanceTimersByTimeAsync(10);
      await page;
      prioritizeHistoryPreparation();
      await vi.advanceTimersByTimeAsync(32000);
      expect(storage.batches.mock.calls).toEqual([[96], [512], [128]]);
      storage.batches.mockClear();
      tab.hidden = true;
      prioritizeHistoryPreparation();
      await vi.advanceTimersByTimeAsync(100);
      expect(storage.batches).not.toHaveBeenCalled();
      tab.hidden = false;
      prioritizeHistoryPreparation();
      await vi.advanceTimersByTimeAsync(32000);
      expect(storage.batches.mock.calls).toEqual([[256], [256]]);
      storage.batches.mockClear();
      const replaced = webReplaceMessages(history(800));
      await vi.advanceTimersByTimeAsync(10);
      await replaced;
      prioritizeHistoryPreparation();
      await vi.advanceTimersByTimeAsync(200);
      expect(storage.batches).not.toHaveBeenCalled();
      expect(covered).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      covered.mockRestore();
    }
  });

  it('稀疏旧图仅补读主键，跨块搜索不漏图所在楼，改字时不复用失效块', async () => {
    const rows = history(1024);
    for (const i of [127, 128, 255, 383, 384]) {
      rows[i].content = '山川与海' + i;
      Object.assign(rows[i], { inputImages: ['data:image/png;base64,AA=='] });
    }
    await webReplaceMessages(rows);
    const { version } = await readWebWindow({}, 96);
    expect((await readWebWindow({ expected: version, query: '山川与海255' }, 1)).match).toBe(255);
    const edit = await webEditMessage(version, rows[163].id, '改字');
    rows[163].content = '改字';
    storage.batches.mockClear();
    expect(await readWebArchiveSpan(edit.version, 0, rows.length)).toStrictEqual(rows);
    expect(storage.batches.mock.calls).toEqual([[128], [128]]);
  });

  it('待补图片楼层消失，拒绝把别的主键写到原位置', async () => {
    const rows = history(512);
    Object.assign(rows[72], { inputImages: ['data:image/png;base64,AQ=='] });
    await webReplaceMessages(rows);
    const { version } = await readWebWindow({}, 96);
    storage.rows.delete(rows[72].id);
    storage.rows.set(rows[72].id + 1, { ...rows[72], id: rows[72].id + 1 });
    await expect(readWebArchiveSpan(version, 0, rows.length)).rejects.toThrow('旧楼内容缺失');
  });

  it('搜索只看正文，排除当前位置后按指定方向循环；兼容未记录回合数的旧局', async () => {
    const rows = history();
    rows[0].think = 'west 隐藏';
    await webReplaceMessages(rows);
    const { version: expected, userCount } = await readWebWindow({}, 48);
    expect(userCount).toBe(160);
    expect(storage.batches.mock.calls.reduce((n, [size]) => n + size, 0)).toBe(rows.length);
    const find = (from?: number, backward = false, query = ' west ') =>
      readWebWindow({ expected, query, from, backward }, 10).then(page => page.match);
    expect(await find()).toBe(21);
    expect(await find(21)).toBe(293);
    expect(await find(293)).toBe(21);
    expect(await find(21, true)).toBe(293);
    expect(await find(293, true)).toBe(21);
    expect(await find(17, true, '隐藏')).toBeNull();
    expect(await find(17, true, ' ')).toBeNull();
    expect(storage.batches.mock.calls.every(([size]) => size <= 128)).toBe(true);
  });

  it('旧手机双向搜索从相邻批次继续，主键不连续也不反复从头扫描', async () => {
    const rows = history(2300);
    rows[170].content = rows[2123].content = '营地';
    await webReplaceMessages(rows);
    const { version: expected } = await readWebWindow({ countUsers: false }, 96);
    for (const backward of [false, true]) {
      storage.skips.mockClear();
      const result = await readWebWindow({ query: '不在记录中', backward, expected }, 96);
      expect(result.match).toBeNull();
      expect(storage.skips.mock.calls.every(([size]) => size <= 128)).toBe(true);
      const from = backward ? 2000 : 215;
      const found = await readWebWindow({ query: '营地', from, backward, expected }, 96);
      expect(found.match).toBe(backward ? 170 : 2123);
    }
  });

  it('预读过的块按局部起止点双向搜索，命中后只取显示页，不交出缓存原文', async () => {
    const rows = history(1024);
    rows[151].content = rows[167].content = rows[196].content = '河岸 WEST';
    await webReplaceMessages(rows);
    const { version: expected } = await readWebWindow({}, 96);
    storage.batches.mockClear();
    const find = (from: number, backward: boolean) =>
      readWebWindow({ expected, from, backward, query: '河岸 west' }, 3);
    const next = await find(151, false);
    expect(next.match).toBe(167);
    next.rows[0].content = '界面上的临时改动';
    expect((await find(196, true)).match).toBe(167);
    expect((await find(167, true)).match).toBe(151);
    expect((await find(167, false)).match).toBe(196);
    expect(storage.batches.mock.calls).toEqual([[3], [3], [3], [3]]);
    expect((await readWebArchiveSpan(expected, 0, rows.length))[167]).toEqual(rows[167]);
  });

  it('再次搜索跳过不可能命中的块，首次建档复用旧楼且重新读取可变尾部', async () => {
    const rows = history(1024);
    rows[12].content = '青石码头';
    await webReplaceMessages(rows);
    const { version: expected } = await readWebWindow({ countUsers: false }, 96);
    const locate = (query: string) => readWebWindow({ expected, backward: true, query }, 1);
    expect((await locate('不存在的词')).match).toBeNull();
    storage.batches.mockClear();
    expect((await locate('码头')).match).toBe(12);
    expect(storage.batches.mock.calls.reduce((n, [size]) => n + size, 0)).toBeLessThan(400);
    rows[1012] = { ...rows[1012], content: '同源尾部已改变' };
    const current = await webPatchMessages([rows[1012]], [], expected);
    await expect(readWebArchiveSpan(expected, 0, rows.length)).rejects.toThrow('版本');
    storage.batches.mockClear();
    expect(await readWebArchiveSpan(current, 0, rows.length)).toEqual(rows);
    expect(storage.batches.mock.calls).toEqual([[128]]);
    const changed = await webEditMessage(current, rows[12].id, '完全不同的正文');
    expect((await readWebWindow({ expected: changed.version, query: '完全不同' }, 1)).match).toBe(12);
    expect((await readWebWindow({ expected: changed.version, query: '码头' }, 1)).match).toBeNull();
    expect((await readWebArchiveSpan(changed.version, 0, rows.length))[12].content).toBe('完全不同的正文');
  });

  it('改字不移动主键，首次封存仅补读失效块和可变尾部，旧搜索词不会再命中', async () => {
    const rows = history(1024);
    rows[167].content = '待校正的旧站名';
    await webReplaceMessages(rows);
    const { version } = await readWebWindow({ countUsers: false }, 96);
    await readWebWindow({ expected: version, query: '没有的词' }, 1);
    const edit = await webEditMessage(version, rows[167].id, '新站名');
    storage.batches.mockClear();
    const saved = await readWebArchiveSpan(edit.version, 0, rows.length);
    expect(storage.batches.mock.calls).toEqual([[128], [128]]);
    expect(saved[167].content).toBe('新站名');
    expect((await readWebWindow({ expected: edit.version, query: '旧站名' }, 1)).match).toBeNull();
    expect((await readWebWindow({ expected: edit.version, query: '新站名' }, 1)).match).toBe(167);
  });

  it('仅修改指定楼层的正文，去除 raw 且保留插图；旧版页不能覆盖新内容', async () => {
    const all = history();
    const index = all.length - 2;
    const row = { ...all[index], raw: 'old', images: ['illustration'] };
    all[index] = row;
    await webReplaceMessages(all);
    const { version: old } = await readWebWindow({ countUsers: false }, 96);
    const first = await webHistoryState(old);
    const oldInput = await webEditMessage(old, all[0].id, '旧行动');
    expect(oldInput.isLastUser).toBe(false);
    const latest = await webEditMessage(oldInput.version, row.id, '新行动');
    expect(latest.isLastUser).toBe(true);
    expect(await readWebSpan(latest.version, index, 1)).toEqual([{
      id: row.id, content: '新行动', role: 'user', images: ['illustration'],
    }]);
    expect((await webHistoryState(latest.version)).origin).not.toBe(first.origin);
    await expect(webEditMessage(old, row.id, '过期')).rejects.toThrow('版本');
    await expect(webPatchMessages([all[0]], [], old)).rejects.toThrow('版本');
    await expect(readWebWindow({ expected: old }, 96)).rejects.toThrow('版本');
  });

  it('仅复用旧总数末 128 楼以外的前缀，按真实改动判断，缩短或重建对话必换根', async () => {
    const rows = history();
    await webReplaceMessages(rows);
    const { version: v1 } = await readWebWindow({ countUsers: false }, 96);
    const first = await webHistoryState(v1);
    const update = (i: number) => ({ ...rows[i], content: '修改楼' + i });
    const anchor = rows[0].id;
    const v2 = await webPatchMessages([update(192)], [], v1, anchor);
    expect(v2).not.toBe(v1);
    expect(await webHistoryState(v2)).toEqual(first);
    const v3 = await webPatchMessages([update(191)], [], v2, anchor);
    const second = await webHistoryState(v3);
    expect(second.origin).not.toBe(first.origin);
    const v4 = await webPatchMessages([update(310)], [], v3);
    expect(await webHistoryState(v4)).toEqual(second);
    const v5 = await webPatchMessages([], [rows[319].id], v4, anchor);
    const third = await webHistoryState(v5);
    expect(third.total).toBe(319);
    expect(third.origin).not.toBe(second.origin);
    const v6 = await webPatchMessages([rows[319]], []);
    const fourth = await webHistoryState(v6);
    expect(fourth.origin).not.toBe(third.origin);
    await webReplaceMessages(rows);
    const { version: v7 } = await readWebWindow({ countUsers: false }, 96);
    expect((await webHistoryState(v7)).origin).not.toBe(fourth.origin);
  });

  it('尾页不得越过或移除锚点，写入失败、切档未完成均不推进版本', async () => {
    const rows = history();
    await webReplaceMessages(rows);
    const { version, rows: tail } = await readWebWindow({ countUsers: false }, 96);
    const anchor = tail[0].id;
    await expect(webPatchMessages([rows[0]], [], version, anchor)).rejects.toThrow('尾页');
    await expect(webPatchMessages([], [anchor], version, anchor)).rejects.toThrow('尾页');
    await expect(webPatchMessages([], [], version, anchor - 1)).rejects.toThrow('尾页');
    storage.fail = true;
    await expect(webPatchMessages([{ ...tail[0], content: '失败' }], [], version, anchor)).rejects.toThrow('写入失败');
    storage.fail = false;
    storage.metadata.set('pending', { states: {} });
    await expect(webPatchMessages([tail[0]], [], version, anchor)).rejects.toThrow('读档');
    storage.metadata.delete('pending');
    expect(await readWebSpan(version, 224, 1)).toEqual([tail[0]]);
  });
});
