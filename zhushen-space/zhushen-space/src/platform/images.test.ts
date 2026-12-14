import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isDesktop } from './index';
import { prepareImages, suspendImageWrites } from './images';
import { sqlite, type SqlRequest } from './sqlite';
import { clearImagesWhere, getAllImg, imageDbStats, pruneImagesExcept, putImg } from '../systems/imageDb';

vi.mock('./index', () => ({ isDesktop: vi.fn(() => true) }));
vi.mock('./sqlite', () => ({ sqlite: vi.fn(), reportStorageFailure: vi.fn() }));

const request = vi.mocked(sqlite);
beforeEach(() => {
  request.mockReset();
  vi.mocked(isDesktop).mockReturnValue(true);
  suspendImageWrites(false);
});
afterEach(() => vi.unstubAllGlobals());

describe('图片迁移', () => {
  it('网页不调用 SQLite，迁移完成后不再打开旧库', async () => {
    const open = vi.fn();
    vi.stubGlobal('indexedDB', { open });
    vi.mocked(isDesktop).mockReturnValue(false);
    await prepareImages();
    expect(request).not.toHaveBeenCalled();
    vi.mocked(isDesktop).mockReturnValue(true);
    request.mockResolvedValueOnce(true);
    await prepareImages();
    expect(open).not.toHaveBeenCalled();
  });

  it('单项读取旧库，失败不提交，重试保留原始键和值', async () => {
    const old = new Map([['player', 'data:image/png;base64,YWJj'], ['shop-sign:id', '["https://img.example"]']]);
    const db = {
      transaction(store: string, mode: string) {
        expect(store).toBe('img');
        expect(mode).toBe('readonly');
        const tx = {
          objectStore: () => ({
            getAllKeys: () => ({ result: [...old.keys()] }),
            get: (key: string) => ({ result: old.get(key) }),
          }),
          oncomplete: () => {},
        };
        queueMicrotask(() => tx.oncomplete());
        return tx;
      },
    };
    vi.stubGlobal('indexedDB', { open() {
      const req = { result: db, onsuccess: () => {} };
      queueMicrotask(() => req.onsuccess());
      return req;
    } });
    request.mockResolvedValueOnce(false).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('磁盘已满'));
    await expect(prepareImages()).rejects.toThrow('磁盘已满');
    expect(request).toHaveBeenCalledTimes(3);
    request.mockClear();
    await prepareImages();
    expect(request.mock.calls.map(([req]) => req)).toEqual([
      { op: 'images', action: 'ready' },
      { op: 'images', action: 'begin' },
      ...[...old].map(payload => ({ op: 'images', action: 'stage', payload })),
      { op: 'images', action: 'finish', payload: 2 },
    ]);
    expect(old.size).toBe(2);
  });
});

describe('桌面图库', () => {
  const meta = [['player', 12], ['npc:C1', 15], ['shop-sign:shop', 24]];
  it('统计、清理使用元数据，不下载图片正文', async () => {
    request.mockImplementation(async (req: SqlRequest) => req.op === 'images' && req.action === 'meta' ? meta : undefined);
    const live = new Set(['player', 'shop-sign:shop']);
    expect(await imageDbStats(live)).toMatchObject({ count: 3, orphan: 1, estBytes: 51, estOrphanBytes: 15 });
    expect(await pruneImagesExcept(live)).toEqual({ removed: 1, kept: 2, freed: 0 });
    await clearImagesWhere(key => key === 'player');
    expect(request).toHaveBeenLastCalledWith({ op: 'images', action: 'edit', payload: { put: [], remove: ['player'] } });
    expect(request).toHaveBeenCalledTimes(5);
  });

  it('同一时刻多次回填共用查询，读档期间禁止旧进度回写', async () => {
    request.mockResolvedValueOnce([['player', 3]]).mockResolvedValueOnce('abc');
    expect(await Promise.all([getAllImg(), getAllImg()])).toEqual([{ player: 'abc' }, { player: 'abc' }]);
    suspendImageWrites(true);
    await putImg('player', 'old');
    expect(request).toHaveBeenCalledTimes(2);
    suspendImageWrites(false);
    await putImg('player', 'new');
    expect(request).toHaveBeenLastCalledWith({ op: 'images', action: 'edit', payload: { put: [['player', 'new']], remove: [] } });
  });
});
