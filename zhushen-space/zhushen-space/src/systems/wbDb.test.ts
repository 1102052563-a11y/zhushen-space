import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseLibraryItem, uniqueLibraryName } from '../platform/library';

const mocks = vi.hoisted(() => ({
  desktop: vi.fn(), sql: vi.fn(), report: vi.fn(), open: vi.fn(), settings: vi.fn(),
}));
vi.mock('../platform', () => ({ isDesktop: mocks.desktop }));
vi.mock('../platform/sqlite', () => ({ sqlite: mocks.sql, reportStorageFailure: mocks.report }));
vi.mock('../platform/gameStorage', () => ({ gameStorage: { getItem: mocks.settings } }));
vi.mock('./saveDb', () => ({ openLegacyDb: mocks.open }));

const world = { id: 'w', name: '世界', entries: [{ key: ['城市'], content: '设定' }], enabled: true };
const preset = { id: 'p', name: '预设', entries: [{ identifier: 'main', role: 'system', content: '提示' }], regexScripts: [] };
const baseline = { worldBooks: [world], textWorldBooks: [], textPresets: [preset] };
const updated = { ...baseline, worldBooks: [{ ...world, name: '已修改' }] };
const files = { worldBooks: { w: 'item-test.json' }, textWorldBooks: {}, textPresets: { p: 'item-prompt.json' } };
const loaded = { data: baseline, files, path: 'library', issues: [] };

function oldDb(value: unknown) {
  const close = vi.fn();
  const transaction = vi.fn(() => {
    const tx = { objectStore: () => ({ get: () => ({ result: value }) }), oncomplete: () => {} };
    queueMicrotask(() => tx.oncomplete());
    return tx;
  });
  mocks.open.mockResolvedValue({ close, transaction });
  return { close, transaction };
}

beforeEach(() => {
  vi.resetModules();
  mocks.desktop.mockReturnValue(true);
  mocks.sql.mockImplementation(async ({ action }) => {
    if (action === 'ready') return true;
    if (action === 'load') return { ...loaded };
    if (action === 'save') return files;
    throw new Error('unexpected request');
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('桌面独立资料库', () => {
  it('只读旧 IDB，跳过内置资料，对旧时间戳重复 id 做稳定去重', async () => {
    const { prepareLibrary, loadWb } = await import('./wbDb');
    const { close, transaction } = oldDb({
      ...baseline, worldBooks: [world, { ...world, name: '另一份' }, { ...world, builtin: true }],
    });
    mocks.sql.mockResolvedValueOnce(false).mockResolvedValueOnce(files);
    await prepareLibrary();
    expect(mocks.open).toHaveBeenCalledWith('drpg-wb');
    expect(transaction).toHaveBeenCalledWith('kv', 'readonly');
    expect(close).toHaveBeenCalledOnce();
    expect(mocks.settings).not.toHaveBeenCalled();
    expect(mocks.sql).toHaveBeenNthCalledWith(2, {
      op: 'library', action: 'initialize', payload: {
        ...baseline, worldBooks: [world, { ...world, id: 'w-2', name: '另一份' }],
      },
    });
    expect(await loadWb()).toEqual(baseline);
  });

  it('旧 IDB 为空时迁移早期设置副本，已迁移设备直接读取原生资料库', async () => {
    const { prepareLibrary } = await import('./wbDb');
    mocks.open.mockResolvedValue(null);
    mocks.settings.mockReturnValue(JSON.stringify({ state: { ...baseline, api: { apiKey: 'private' } } }));
    mocks.sql.mockResolvedValueOnce(false).mockResolvedValueOnce(files);
    await prepareLibrary();
    expect(mocks.sql).toHaveBeenNthCalledWith(2, { op: 'library', action: 'initialize', payload: baseline });
    await prepareLibrary();
    expect(mocks.settings).toHaveBeenCalledWith('drpg-settings');
    expect(mocks.open).toHaveBeenCalledOnce();
    expect(mocks.sql.mock.calls.map(([r]) => r.action)).toEqual(['ready', 'initialize', 'load', 'ready', 'load']);
  });

  it('旧库读取失败不写入空库，也不标记迁移完成', async () => {
    const { prepareLibrary, loadWb } = await import('./wbDb');
    mocks.sql.mockResolvedValueOnce(false);
    mocks.open.mockRejectedValue(new Error('无法读取旧库'));
    await expect(prepareLibrary()).rejects.toThrow('无法读取旧库');
    await expect(loadWb()).rejects.toThrow('尚未载入');
    expect(mocks.sql).toHaveBeenCalledOnce();
  });

  it('关闭或备份前立即提交防抖中的最后一份，等待写入期间发生的新编辑', async () => {
    vi.useFakeTimers();
    const { prepareLibrary, loadWb, scheduleWb, flushLibrary } = await import('./wbDb');
    await prepareLibrary();
    let finish!: () => void;
    mocks.sql.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    scheduleWb(baseline);
    scheduleWb(updated);
    const done = vi.fn();
    const first = flushLibrary().then(done);
    expect(mocks.sql.mock.calls[2][0].payload).toEqual(updated);
    expect(done).not.toHaveBeenCalled();
    scheduleWb(baseline);
    finish();
    await first;
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.sql).toHaveBeenCalledTimes(4);
    expect(mocks.sql.mock.calls[3][0].payload).toEqual(baseline);
    expect(await loadWb()).toEqual(baseline);
  });

  it('冲突时保留未保存内容以便重试，用户明确重新载入后取消过时的写入', async () => {
    vi.useFakeTimers();
    const { prepareLibrary, scheduleWb, flushLibrary, reloadLibrary, libraryInfo } = await import('./wbDb');
    await prepareLibrary();
    mocks.sql.mockRejectedValueOnce(new Error('外部修改'));
    scheduleWb(updated);
    await vi.advanceTimersByTimeAsync(900);
    expect(mocks.report).toHaveBeenCalledOnce();
    mocks.sql.mockRejectedValueOnce(new Error('仍有冲突'));
    await expect(flushLibrary()).rejects.toThrow('仍有冲突');
    expect(mocks.sql.mock.calls[3][0].payload).toEqual(updated);
    const external = { ...baseline, worldBooks: [{ ...world, name: '外部修改' }] };
    mocks.sql.mockResolvedValueOnce({ ...loaded, data: external, issues: ['另一份文件损坏'] });
    expect(await reloadLibrary()).toEqual(external);
    expect(libraryInfo().issues).toEqual(['另一份文件损坏']);
    await flushLibrary();
    expect(mocks.sql).toHaveBeenCalledTimes(5);
  });

  it('重新载入与备份并发时，备份等待读取完成，不把旧内容排在外部版本之后写回', async () => {
    const { prepareLibrary, scheduleWb, flushLibrary, reloadLibrary, loadWb } = await import('./wbDb');
    await prepareLibrary();
    let finish!: () => void;
    mocks.sql.mockReturnValueOnce(new Promise((resolve) => {
      finish = () => resolve({ ...loaded, data: updated });
    }));
    scheduleWb(baseline);
    const reload = reloadLibrary();
    const done = vi.fn();
    const backup = flushLibrary().then(done);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    finish();
    await Promise.all([reload, backup]);
    expect(await loadWb()).toEqual(updated);
    expect(mocks.sql.mock.calls.map(([r]) => r.action)).toEqual(['ready', 'load', 'load']);
    scheduleWb(baseline);
    mocks.sql.mockRejectedValueOnce(new Error('读盘失败'));
    await expect(reloadLibrary()).rejects.toThrow('读盘失败');
    await flushLibrary();
    expect(mocks.sql.mock.calls.at(-1)?.[0]).toEqual({ op: 'library', action: 'save', payload: baseline });
  });

  it('导入副本重建 id 和名称，编辑保持原 id，提示词与关键词无损', () => {
    const clone = parseLibraryItem('textWorldBooks', JSON.stringify({ ...world, builtin: true, builtinKey: 'default', apiKey: 'secret' }));
    expect(clone.id).not.toBe(world.id);
    expect(clone.builtin).toBe(false);
    expect(clone.builtinKey).toBeUndefined();
    expect(clone.apiKey).toBe('');
    expect(clone.entries).toEqual(world.entries);
    expect(uniqueLibraryName(world.name, [world, { name: '世界（2）' }])).toBe('世界（3）');
    const edited = parseLibraryItem('textPresets', JSON.stringify(preset), preset.id);
    expect(edited).toMatchObject(preset);
    expect(() => parseLibraryItem('textPresets', JSON.stringify(world))).toThrow('分类');
    expect(() => parseLibraryItem('worldBooks', JSON.stringify(world), 'other')).toThrow('id');
  });

  function webDb(initial?: unknown) {
    mocks.desktop.mockReturnValue(false);
    const state = { stored: initial, abort: false, close: vi.fn() };
    vi.stubGlobal('indexedDB', { open() {
      const db = {
        close: state.close,
        transaction() {
          let update: unknown;
          let create = false;
          const tx = {
            oncomplete() {}, onabort() {},
            objectStore: () => ({
              add(value: unknown) { create = true; update = value; return { result: 'books' }; },
              put(value: unknown) { update = value; return { result: 'books' }; },
              get: () => ({ result: state.stored }),
            }),
          };
          queueMicrotask(() => {
            if (state.abort || (create && state.stored !== undefined)) return tx.onabort();
            if (update) state.stored = update;
            tx.oncomplete();
          });
          return tx;
        },
      };
      const req = { result: db, onsuccess() {} };
      queueMicrotask(() => req.onsuccess());
      return req;
    } });
    return state;
  }

  it('网页区分空库、旧格式与损坏记录，迁移不能覆盖其他标签刚写入的资料', async () => {
    const state = webDb();
    const { loadWb, migrateWebLibrary } = await import('./wbDb');
    expect(await loadWb()).toBeNull();
    state.stored = { worldBooks: [world] };
    await expect(migrateWebLibrary(updated)).rejects.toThrow('已取消');
    expect(await loadWb()).toEqual({ ...baseline, textPresets: [] });
    for (const invalid of [null, {}, { textPresets: '损坏' }, { worldBooks: [null] }]) {
      state.stored = invalid;
      await expect(loadWb()).rejects.toThrow('格式不正确');
    }
  });

  it('网页事务中止后保留待写数据，重试只提交最新编辑', async () => {
    const state = webDb(baseline);
    const { loadWb, scheduleWb, flushLibrary, hasPendingLibraryWrites } = await import('./wbDb');
    state.abort = true;
    await expect(loadWb()).rejects.toThrow('已取消');
    scheduleWb(updated);
    await expect(flushLibrary()).rejects.toThrow('已取消');
    expect(hasPendingLibraryWrites()).toBe(true);
    expect(state.stored).toEqual(baseline);
    state.abort = false;
    const latest = { ...updated, textPresets: [] };
    scheduleWb(latest);
    await flushLibrary();
    expect(state.stored).toEqual(latest);
    expect(hasPendingLibraryWrites()).toBe(false);
    expect(state.close).toHaveBeenCalledTimes(3);
  });

  it('网页版继续读写 IndexedDB，不触发原生操作', async () => {
    const state = webDb(baseline);
    const { prepareLibrary, loadWb, saveWb, flushLibrary } = await import('./wbDb');
    await prepareLibrary();
    expect(await loadWb()).toEqual(baseline);
    await saveWb(updated);
    await flushLibrary();
    expect(await loadWb()).toEqual(updated);
    expect(state.close).toHaveBeenCalledTimes(3);
    expect(mocks.sql).not.toHaveBeenCalled();
  });
});
