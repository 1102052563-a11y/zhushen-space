import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VecMemConfig } from '../store/settingsStore';
import type { FactVectorAction } from './factVectorStore';
import type { VecRow } from './factVectorIdb';

const host = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(), fetchWithProxy: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => host);
vi.mock('./apiChat', () => ({ fetchWithProxy: host.fetchWithProxy }));
const cfg = { model: 'embed-a', apiKey: 'never-store', apiBase: 'https://example.invalid/v1' } as VecMemConfig;
const item = (key: string) => ({ key, text: '记忆原文' + key });
const row = (k: string, vec = [1, 0], model = cfg.model): VecRow => ({ k, vec, model });
const response = (data: unknown[]) => new Response(JSON.stringify({ data }));

// 替代旧 IndexedDB 的事务边界，分页、缓存、序列化和 Tauri 消息排队均使用真实实现。
function legacy(seed: VecRow[]) {
  const rows = new Map(seed.map(r => [r.k, r]));
  const pages: number[] = [];
  const close = vi.fn();
  const db = {
    close,
    transaction: () => {
      const tx = {
        oncomplete: () => {}, onabort: () => {}, abort() { tx.onabort(); },
        objectStore: () => ({
          getAll: (after: string | undefined, limit: number) => {
            expect(limit).toBe(64);
            const result = [...rows.keys()].sort().filter(k => !after || k > after).slice(0, limit).map(k => rows.get(k));
            pages.push(result.length);
            return { result };
          },
          put: (r: VecRow) => rows.set(r.k, r), delete: (k: string) => rows.delete(k), clear: () => rows.clear(),
        }),
      };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    },
  };
  vi.stubGlobal('IDBKeyRange', { lowerBound: (k: string, open: boolean) => { expect(open).toBe(true); return k; } });
  const open = vi.fn(() => {
    const request = { result: db, onsuccess: () => {} };
    queueMicrotask(() => request.onsuccess());
    return request;
  });
  vi.stubGlobal('indexedDB', { open });
  return { pages, rows, close, open };
}

function desktop(reply: (a: FactVectorAction) => unknown) {
  host.isTauri.mockReturnValue(true);
  const sent: FactVectorAction[] = [];
  host.invoke.mockImplementation(async (command: string, payload: Uint8Array) => {
    expect(command).toBe('storage_request');
    const request = JSON.parse(new TextDecoder().decode(payload));
    expect(request.op).toBe('factVectors');
    sent.push(request.action);
    return new TextEncoder().encode(JSON.stringify(reply(request.action))).buffer;
  });
  return sent;
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('window', {});
  host.isTauri.mockReset().mockReturnValue(false);
  host.fetchWithProxy.mockReset();
  host.invoke.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe('桌面记忆向量', () => {
  it('首次访问共享单次迁移，按 64 条分页，跳过坏向量并保留旧库', async () => {
    const old = legacy([...Array.from({ length: 130 }, (_, i) => row(String(i))), row('bad', [0, 0])]);
    const sent = desktop(a => ({ migrated: a.kind === 'migrated', count: a.kind === 'migrated' ? 130 : 0 }));
    const api = await import('./factVec');
    await Promise.all([api.loadAll(), api.loadAll()]);
    expect(sent.map(a => a.kind)).toEqual(['status', 'put', 'put', 'put', 'migrated']);
    expect(sent.filter(a => a.kind === 'put').map(a => a.legacy && a.rows.length)).toEqual([64, 64, 2]);
    expect(old.pages).toEqual([64, 64, 3]);
    expect(old.close).toHaveBeenCalledOnce();
    expect(old.rows.size).toBe(131);
    expect(api.vecStatus()).toEqual({ indexed: 130, skipped: 1 });
    expect(host.fetchWithProxy).not.toHaveBeenCalled();
  });

  it('旧库导入中断时不写完成标志，重试会从头安全重放', async () => {
    const old = legacy([row('a')]);
    let failed = false;
    const sent = desktop(a => {
      if (a.kind === 'put' && !failed) { failed = true; throw new Error('存储空间不足'); }
      return { count: a.kind === 'migrated' ? 1 : 0, migrated: false };
    });
    const api = await import('./factVec');
    await expect(api.loadAll()).rejects.toThrow('存储空间不足');
    expect(api.vecStatus().indexed).toBe(-1);
    await api.loadAll();
    expect(sent.map(a => a.kind)).toEqual(['status', 'put', 'status', 'put', 'migrated']);
    expect(old.close).toHaveBeenCalledTimes(2);
    expect(api.vecStatus().indexed).toBe(1);
  });

  it('迁移完成只传当前池键、模型和数值向量，离线检查不请求模型，查询限定维度', async () => {
    const old = legacy([row('a')]);
    const sent = desktop(a => {
      if (a.kind === 'present') return ['a'];
      if (a.kind === 'search') return [{ key: 'b', score: 0.8 }];
      return { count: a.kind === 'put' ? 3 : 2, migrated: true };
    });
    const api = await import('./factVec');
    const pool = [item('a'), item('b'), item('b')];
    expect(await api.inspectVectors(pool, cfg)).toEqual({ total: 2, present: 1, remaining: 1, model: cfg.model });
    expect(host.fetchWithProxy).not.toHaveBeenCalled();
    host.fetchWithProxy.mockResolvedValueOnce(response([{ index: 0, embedding: [3, 4] }]));
    expect(await api.ensureVectors(pool, cfg, { dim: 2 })).toEqual({ total: 2, embedded: 1, remaining: 0 });
    expect(JSON.parse(host.fetchWithProxy.mock.calls[0][1].body).input).toEqual(['记忆原文b']);
    expect(await api.search(new Float32Array([0, 1]), ['a', 'b', 'b'], 1, 0.6, cfg.model)).toEqual([{ key: 'b', score: 0.8 }]);
    expect(sent[2]).toEqual({ kind: 'present', model: cfg.model, keys: ['a', 'b'], dim: 2 });
    expect(sent[4]).toEqual({ kind: 'search', model: cfg.model, keys: ['a', 'b'], query: [0, 1], topK: 1, threshold: 0.6 });
    expect(JSON.stringify(sent)).not.toMatch(/记忆原文|never-store|example\.invalid/);
    expect(old.open).not.toHaveBeenCalled();
    expect(api.vecStatus().indexed).toBe(3);
  });
});

describe('向量兼容和补建', () => {
  it('网页只召回本档同模型同维度的条目，同分保持输入顺序，去重后再截断', async () => {
    legacy([row('other'), row('b'), row('a'), row('long', [1, 0, 0]), row('old', [1, 0], 'old'), row('low', [0, 1])]);
    const api = await import('./factVec');
    const hits = await api.search(new Float32Array([1, 0]), ['long', 'b', 'old', 'low', 'b', 'a'], 3, 0.5, cfg.model);
    expect(hits).toEqual([{ key: 'b', score: 1 }, { key: 'a', score: 1 }]);
    expect(host.invoke).not.toHaveBeenCalled();
    expect(await api.pruneExcept(new Set(['a', 'b']))).toBe(4);
    expect(api.vecStatus().indexed).toBe(2);
  });

  it('同名异维时增量重算，按服务端序号复原乱序输入，保留本次限额', async () => {
    const old = legacy([row('a', [1, 0, 0])]);
    const api = await import('./factVec');
    host.fetchWithProxy.mockResolvedValueOnce(response([{ index: 1, embedding: [0, 12] }, { index: 0, embedding: [3, 0] }]));
    expect(await api.ensureVectors(['a', 'b', 'c'].map(item), cfg, { dim: 2, max: 2 }))
      .toEqual({ total: 3, embedded: 2, remaining: 1 });
    expect(old.rows.get('a')).toEqual(row('a'));
    expect(old.rows.get('b')).toEqual(row('b', [0, 1]));
  });

  it.each([
    [{ index: 0, embedding: [1] }],
    [{ index: 0, embedding: [1] }, { index: 0, embedding: [2] }],
    [{ embedding: [1] }, { embedding: [1, 2] }],
    [{ embedding: [0] }, { embedding: [2] }],
    [{ embedding: [1] }, { embedding: ['2'] }],
  ])('畸形批次不写入 %j', async (...data) => {
    const old = legacy([]);
    const api = await import('./factVec');
    host.fetchWithProxy.mockResolvedValueOnce(response(data));
    await expect(api.ensureVectors(['a', 'b'].map(item), cfg)).rejects.toThrow();
    expect(old.rows.size).toBe(0);
    expect(api.vecStatus().indexed).toBe(0);
  });

  it('停止批量补建保留已经保存的批次，不再发下一批', async () => {
    const old = legacy([]);
    const api = await import('./factVec');
    host.fetchWithProxy.mockResolvedValueOnce(response([{ embedding: [1] }]));
    const ac = new AbortController();
    await expect(api.ensureVectors(['a', 'b'].map(item), cfg, { signal: ac.signal, batch: 1, onProgress: () => ac.abort() }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(old.rows.size).toBe(1);
    expect(host.fetchWithProxy).toHaveBeenCalledOnce();
  });

  it('清空后拒绝旧请求的迟到响应', async () => {
    const old = legacy([row('a')]);
    const api = await import('./factVec');
    host.fetchWithProxy.mockImplementationOnce(async () => {
      await api.clearAllVectors();
      return response([{ embedding: [1] }]);
    });
    await expect(api.ensureVectors([item('b')], cfg)).rejects.toThrow('已变更');
    expect(old.rows.size).toBe(0);
    expect(api.vecStatus().indexed).toBe(0);
  });
});
