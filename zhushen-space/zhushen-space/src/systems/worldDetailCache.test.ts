import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trimIdleCaches } from './idleCaches';
import { buildWorldDetailInjection, getBaseWorldDetail, getWorldDetail, invalidateWorldDetail } from './worldDetail';

vi.mock('../store/miscStore', () => ({ useMisc: { getState: () => ({ worldName: '海岛 0·港口' }) } }));
vi.mock('../store/settingsStore', () => ({ useSettings: { getState: () => ({}) } }));
vi.mock('../store/worldEditStore', () => ({
  useWorldEdit: { getState: () => ({ edits: { 海岛2: { plot: '玩家在本机修订' } } }) },
}));
vi.mock('./playerVitals', () => ({ isHomeWorld: () => false }));
vi.mock('./worldDetailShare', () => ({ wdApiBase: () => '' }));

const worlds = Object.fromEntries(Array.from({ length: 10 }, (_, s) => ['海岛' + s, { s, l: '内置' }]));
const shard = (id: number) => Response.json({ ['海岛' + id]: { p: '剧情' + id } });
const read = (id: number) => getBaseWorldDetail('海岛' + id);
const download = vi.fn(async (id: number) => shard(id));

describe('世界详情缓存', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/manifest.json')) return Response.json({ worlds });
      if (url.endsWith('/overrides')) return Response.json({ worlds: {} });
      const id = url.match(/\/s(\d+)\.json$/)?.[1];
      if (!id) throw new Error(url);
      return download(Number(id));
    });
  });
  afterEach(() => {
    trimIdleCaches();
    invalidateWorldDetail();
    download.mockClear();
    vi.unstubAllGlobals();
  });

  it('保留最近用过的八个分片，最早的淘汰后可重读', async () => {
    for (let i = 0; i < 8; i++) expect((await read(i))?.plot).toBe('剧情' + i);
    await read(0);
    await read(8);
    await read(0);
    await read(1);
    expect(download.mock.calls.flat()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 1]);
  });

  it('回收后仍可立即按当前世界别名注入剧情，其他世界可按需重建，本地修订保持优先', async () => {
    const first = await getWorldDetail('海岛 0·港口');
    const other = await getWorldDetail('海岛1');
    expect((await getWorldDetail('海岛2'))?.plot).toBe('玩家在本机修订');
    trimIdleCaches();
    expect(buildWorldDetailInjection({ mode: 'full' })[0].content).toContain('剧情0');
    expect(await getWorldDetail('海岛0')).toBe(first);
    expect(await getWorldDetail('海岛1')).toEqual(other);
    expect((await getWorldDetail('海岛2'))?.plot).toBe('玩家在本机修订');
    expect(download.mock.calls.flat()).toEqual([0, 1, 1]);
  });

  it('回收不中止共用请求，旧分片完成后不重新常驻，下载失败允许重试', async () => {
    let deliver!: (response: Response) => void;
    download.mockImplementationOnce(() => new Promise(resolve => { deliver = resolve; }));
    const first = read(9);
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce());
    trimIdleCaches();
    const second = read(9);
    await read(0);
    deliver(shard(9));
    expect(await Promise.all([first, second])).toEqual([
      { name: '海岛9', plot: '剧情9' },
      { name: '海岛9', plot: '剧情9' },
    ]);
    download.mockRejectedValueOnce(new Error('文件暂时不可用'));
    expect(await read(9)).toBeUndefined();
    expect((await read(9))?.plot).toBe('剧情9');
    expect(download.mock.calls.flat()).toEqual([9, 0, 9, 9]);
  });
});
