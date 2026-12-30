import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNovelVec } from '../store/novelVecStore';
import { builtinCacheCounts, cacheBuiltinSource, loadNovelIndex, novelVecStatus, retrieveNovel } from './novelVec';
import { openDb, kvGet } from './novelVecDb';

vi.mock('./novelVecDb', () => ({ openDb: vi.fn(), kvGet: vi.fn(), chunkGet: vi.fn() }));
vi.mock('./canonRoute', () => ({ canonMaxVolume: () => null }));
vi.mock('./novelVecBuild', async importOriginal => ({
  ...await importOriginal<typeof import('./novelVecBuild')>(),
  requestEmbeddings: vi.fn(),
}));

const initial = useNovelVec.getInitialState();
const meta = { builtAt: 'v1', count: 2, dim: 2, model: 'local', parts: 2 };
const source = 'worldbook-vectors';
const kv = new Map<string, unknown>();
const rows = new Map<string, { k: string; t: string }>();
let failCommit = false;

// 每次事务先写副本。模拟空间不足时触发 abort，不让半份索引进入可读状态。
function transaction(_stores: string[], mode: string) {
  const nextRows = new Map(rows);
  const nextKv = new Map(kv);
  const keys = (prefix: string) => [...rows.keys()].filter(k => k.startsWith(prefix));
  const tx = {
    onabort: () => {}, oncomplete: () => {},
    objectStore: (name: string) => name === 'kv' ? {
      getKey: (k: string) => ({ result: kv.has(k) ? k : undefined }),
      put: (v: unknown, k: string) => nextKv.set(k, v),
    } : {
      getAllKeys: (prefix: string) => {
        const req = { result: keys(prefix), onsuccess: () => {} };
        queueMicrotask(() => req.onsuccess());
        return req;
      },
      count: (prefix: string) => ({ result: keys(prefix).length }),
      delete: (prefix: string) => keys(prefix).forEach(k => nextRows.delete(k)),
      put: (row: { k: string; t: string }) => nextRows.set(row.k, row),
    },
  };
  queueMicrotask(() => {
    if (mode === 'readwrite') {
      if (failCommit) return tx.onabort();
      rows.clear();
      nextRows.forEach((v, k) => rows.set(k, v));
      nextKv.forEach((v, k) => kv.set(k, v));
    }
    tx.oncomplete();
  });
  return tx;
}

function serve(path: string) {
  if (path.endsWith('manifest.json')) return Response.json(meta);
  if (path.endsWith('vectors.bin.0')) return new Response(new Uint8Array([1, 2]));
  if (path.endsWith('vectors.bin.1')) return new Response(new Uint8Array([3, 4]));
  if (path.endsWith('chunks.json.gz')) return Response.json([{ t: '第一段' }, { t: '第二段' }]);
  throw new Error('意外 URL ' + path);
}

const request = vi.fn(async (path: string) => serve(path));

beforeEach(() => {
  kv.clear();
  rows.clear();
  failCommit = false;
  vi.stubGlobal('IDBKeyRange', { bound: (start: string) => start });
  vi.stubGlobal('fetch', request.mockReset().mockImplementation(async path => serve(path)));
  vi.mocked(openDb).mockResolvedValue({ transaction } as unknown as IDBDatabase);
  vi.mocked(kvGet).mockImplementation(async (_db, key) => kv.get(key));
  useNovelVec.setState(initial);
});
afterEach(() => {
  useNovelVec.getState().setSettings({ enabled: false });
  vi.unstubAllGlobals();
});

describe('内置向量库按需获取', () => {
  it('新档、旧版默认关闭档只检查缓存，已有开启档与自建库保留', async () => {
    const merge = useNovelVec.persist.getOptions().merge!;
    const previous = { ...initial.settings, builtinOnDemand: undefined, builtinDisabled: [], enabled: false };
    expect(merge({ settings: previous }, initial).settings).toEqual(initial.settings);
    const active = { settings: { ...previous, enabled: true }, userIndexes: [{ id: 'u_book' }] };
    expect(merge(active, initial)).toMatchObject(active);
    expect(Object.keys(await builtinCacheCounts())).toHaveLength(0);
    initial.setSettings({ enabled: true });
    expect(await retrieveNovel('测试')).toEqual([]);
    expect(request).not.toHaveBeenCalled();
    await expect(cacheBuiltinSource('../wiki')).rejects.toThrow('未知');
    expect(request).not.toHaveBeenCalled();
  });

  it('单库下载并发去重，复用旧键，独立选择，在断网时可以装载', async () => {
    kv.set('vectors:u_book', '自建库');
    await Promise.all([cacheBuiltinSource(source), cacheBuiltinSource(source)]);
    expect(request.mock.calls.map(([url]) => url)).toEqual(
      ['manifest.json', 'vectors.bin.0', 'vectors.bin.1', 'chunks.json.gz'].map(file => '/' + source + '/' + file));
    expect(kv.get('vectors:u_book')).toBe('自建库');
    expect(await builtinCacheCounts()).toEqual({ [source]: 2 });
    expect(await loadNovelIndex()).toBe(false);
    request.mockClear().mockRejectedValue(new Error('offline'));
    initial.setSettings({ enabled: true });
    initial.setBuiltinEnabled(source, true);
    expect(await loadNovelIndex()).toBe(true);
    expect(novelVecStatus().sources).toEqual([expect.objectContaining({ name: '世界书', count: 2 })]);
    initial.setBuiltinEnabled(source, false);
    expect(novelVecStatus().ready).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('旧版已开启用户网络失败后读取旧缓存，缺失正文不得误报就绪，后续可以补齐', async () => {
    await cacheBuiltinSource(source);
    initial.setSettings({ enabled: true, builtinOnDemand: undefined });
    initial.setBuiltinEnabled(source, true);
    request.mockRejectedValueOnce(Error('offline'));
    expect(await loadNovelIndex(true)).toBe(true);
    initial.setBuiltinEnabled(source, false);
    rows.delete(source + '#1');
    rows.set(source + '#9', { k: source + '#9', t: '旧的多余行' });
    initial.setBuiltinEnabled(source, true);
    expect(await loadNovelIndex()).toBe(false);
    await cacheBuiltinSource(source);
    expect(await loadNovelIndex()).toBe(true);
    expect(rows.has(source + '#9')).toBe(false);
  });

  it('无效清单、写入失败都能重试，更新出错不覆盖旧库', async () => {
    request.mockResolvedValueOnce(new Response('<html>应用首页</html>', { headers: { 'Content-Type': 'text/html' } }));
    await expect(cacheBuiltinSource(source)).rejects.toThrow('manifest');
    expect(request).toHaveBeenCalledTimes(1);
    expect(await cacheBuiltinSource(source)).toBe(2);
    failCommit = true;
    request.mockResolvedValueOnce(Response.json({ ...meta, builtAt: 'v2' }));
    await expect(cacheBuiltinSource(source)).rejects.toThrow('缓存写入失败');
    expect(kv.get('manifest:' + source)).toEqual(meta);
    failCommit = false;
    request.mockResolvedValueOnce(Response.json({ ...meta, builtAt: 'v2' }));
    expect(await cacheBuiltinSource(source)).toBe(2);
    expect(kv.get('manifest:' + source)).toMatchObject({ builtAt: 'v2' });
  });
});
