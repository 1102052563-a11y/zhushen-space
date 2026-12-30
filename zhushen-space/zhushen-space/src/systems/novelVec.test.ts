import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNovelVec, type UserIndexMeta } from '../store/novelVecStore';
import { fetchWithProxy } from './apiChat';
import { generationLog } from './generationDiagnostics';
import { loadNovelIndex, novelVecStatus, retrieveNovel } from './novelVec';
import { kvGet } from './novelVecDb';
import { trimIdleCaches } from './idleCaches';
import { createNovelWorkerHandler, type NovelWorkerRequest, type NovelWorkerResult } from './novelVecSearch';

vi.mock('./apiChat', () => ({ fetchWithProxy: vi.fn() }));
vi.mock('./canonRoute', () => ({ canonMaxVolume: () => 1, cnVolToInt: (vol: string) => Number(vol) }));
vi.mock('./novelVecDb', () => ({
  openDb: async () => ({}),
  kvGet: vi.fn(),
  chunkGet: async (_db: unknown, key: string) => ({ t: key, v: key === 'novel-vectors#0' ? '2' : '1', c: '一' }),
}));

const meta = (id: string, patch: Partial<UserIndexMeta> = {}): UserIndexMeta => ({
  name: id, id, model: 'same', apiBase: 'https://model.test/v1', dim: 2, count: 1,
  builtAt: 'v1', enabled: true, kind: 'text', sizeBytes: 2, chunkSize: 300, overlap: 0, origin: 'local', ...patch,
});
const sources = ['novel-vectors', 'worldbook-vectors', 'wiki-vectors'];
const manifest = { count: 2, dim: 2, model: 'same', builtAt: 'v1' };
const response = () => Response.json({ data: [{ embedding: [1, 0] }] });

describe('向量资料库召回', () => {
  beforeEach(() => {
    generationLog.clear();
    vi.stubGlobal('Worker', undefined);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(manifest)));
    vi.mocked(fetchWithProxy).mockReset().mockImplementation(async () => response());
    vi.mocked(kvGet).mockReset().mockImplementation(async (_db, key) => {
      if (key.startsWith('manifest:')) return manifest;
      return key === 'vectors:novel-vectors' ? Int8Array.from([127, 0, 126, 0]).buffer : Int8Array.from([125, 0]).buffer;
    });
    useNovelVec.setState({
      settings: {
        enabled: true, apiBase: 'https://model.test/v1/', apiKey: 'fixture', model: 'same',
        topK: 5, maxChars: 100, threshold: 0.3, builtinDisabled: sources,
      },
      userIndexes: [],
    });
  });
  afterEach(() => {
    useNovelVec.getState().setSettings({ enabled: false });
    vi.unstubAllGlobals();
  });

  it('仅加载启用源，重用同端点同模型的查询，保留卷数拦截与累计字数限制', async () => {
    const s = useNovelVec.getState();
    s.setBuiltinEnabled('novel-vectors', true);
    s.addUserIndex(meta('a'));
    s.addUserIndex(meta('b', { apiBase: 'https://other.test' }));
    s.addUserIndex(meta('c', { model: 'other' }));
    s.addUserIndex(meta('off', { enabled: false }));
    const hits = await retrieveNovel('测试');
    expect(hits.map(h => h.text)).toEqual(['novel-vectors#1', 'a#0', 'b#0', 'c#0']);
    expect(hits[0].source).toBe('原著');
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetchWithProxy).toHaveBeenCalledTimes(3);
    expect(generationLog.snapshot()).toMatchObject([{ label: '向量检索', problem: '', reply: '', media: true }]);
    expect(generationLog.snapshot()[0].review?.join('')).toMatch(/已请求 3 组.*3 条向量.*保留 4 条/);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/fixture|model\.test|测试|vectors#/);
    expect(kvGet).not.toHaveBeenCalledWith(expect.anything(), 'vectors:off');
    expect(novelVecStatus()).toMatchObject({ engine: 'main', count: 5, ready: true });
    s.setSettings({ maxChars: hits[0].text.length + 3 });
    expect((await retrieveNovel('再查')).map(h => h.text)).toEqual(['novel-vectors#1', 'a#0']);
    expect(kvGet).toHaveBeenCalledTimes(5); // 1 份内置 manifest、4 份矩阵
  });

  it('部分模型返回异常时，统一记录失败和其它组实际保留的结果', async () => {
    const s = useNovelVec.getState();
    s.addUserIndex(meta('a'));
    s.addUserIndex(meta('b', { model: 'other' }));
    vi.mocked(fetchWithProxy).mockResolvedValueOnce(Response.json({ error: '私密查询 https://private.example' }, { status: 403 }));
    expect(await retrieveNovel('私密查询')).toHaveLength(1);
    expect(generationLog.snapshot()).toMatchObject([{ label: '向量检索', status: 403, media: true }]);
    expect(generationLog.snapshot()[0].review?.join('')).toMatch(/已请求 2 组.*1 条向量.*保留 1 条/);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/私密查询|private\.example/);
  });

  it('并发装载只读一次，更新同名索引后重新读取，禁用源立即清空', async () => {
    const s = useNovelVec.getState();
    s.addUserIndex(meta('a'));
    await Promise.all([loadNovelIndex(), loadNovelIndex()]);
    expect(await retrieveNovel('测试')).toHaveLength(1);
    expect(kvGet).toHaveBeenCalledOnce();
    vi.mocked(kvGet).mockResolvedValueOnce(Int8Array.from([0, 127]).buffer);
    s.updateUserIndex('a', { builtAt: 'v2' });
    expect(await retrieveNovel('测试')).toEqual([]);
    expect(kvGet).toHaveBeenCalledTimes(2);
    s.setUserIndexEnabled('a', false);
    expect(novelVecStatus()).toMatchObject({ count: 0, ready: false, engine: 'idle' });
    expect(await retrieveNovel('无源')).toEqual([]);
    expect(fetchWithProxy).toHaveBeenCalledTimes(2);
  });

  it('后台回收等待共享检索结束，之后重新从本地载入矩阵和启动 Worker', async () => {
    const terminate = vi.fn();
    const transfers: number[] = [];
    vi.stubGlobal('Worker', class {
      terminate = terminate;
      handle = createNovelWorkerHandler();
      onmessage!: (event: { data: NovelWorkerResult }) => void;
      postMessage(request: NovelWorkerRequest, transfer: Transferable[] = []) {
        const copy = structuredClone(request, { transfer });
        transfers.push(transfer.length);
        const result = this.handle(copy);
        if (result) queueMicrotask(() => this.onmessage({ data: result }));
      }
    });
    useNovelVec.getState().addUserIndex(meta('a'));
    let deliver!: (response: Response) => void;
    vi.mocked(fetchWithProxy).mockImplementationOnce(() => new Promise(resolve => { deliver = resolve; }));
    const slow = retrieveNovel('一');
    const fast = retrieveNovel('二');
    trimIdleCaches();
    const hits = await fast;
    expect(hits.map(h => h.text)).toEqual(['a#0']);
    trimIdleCaches();
    expect(terminate).not.toHaveBeenCalled();
    deliver(response());
    expect(await slow).toEqual(hits);
    expect(terminate).toHaveBeenCalledOnce();
    expect(novelVecStatus()).toMatchObject({ ready: false, engine: 'idle' });
    expect(await retrieveNovel('三')).toEqual(hits);
    expect(transfers).toEqual([1, 0, 1]);
    expect(kvGet).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
    trimIdleCaches();
    trimIdleCaches();
    expect(terminate).toHaveBeenCalledTimes(2);
  });

  it('准备期间取消会传递 signal，阻止后续模型调用和过期结果', async () => {
    const s = useNovelVec.getState();
    s.addUserIndex(meta('a'));
    s.addUserIndex(meta('b', { model: 'other' }));
    const ac = new AbortController();
    vi.mocked(fetchWithProxy).mockImplementationOnce(async () => { ac.abort(); return response(); });
    expect(await retrieveNovel('测试', ac.signal)).toEqual([]);
    expect(fetchWithProxy).toHaveBeenCalledWith('https://model.test/v1/embeddings', expect.objectContaining({ signal: ac.signal }));
    expect(await retrieveNovel('已取消', ac.signal)).toEqual([]);
    expect(fetchWithProxy).toHaveBeenCalledOnce();
    vi.mocked(fetchWithProxy).mockImplementationOnce(async () => { s.removeUserIndex('a'); return response(); });
    expect(await retrieveNovel('换源')).toEqual([]);
    expect(fetchWithProxy).toHaveBeenCalledTimes(2);
    expect(generationLog.snapshot()).toEqual([]);
  });
});
