import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NovelVecEngine } from './novelVecEngine';
import { createNovelWorkerHandler, searchMatrices, type NovelMatrix, type NovelWorkerRequest, type NovelWorkerResult } from './novelVecSearch';

const make = (name: string, vectors = [127, 0, 0, 127]): NovelMatrix => ({ name, vectors: Int8Array.from(vectors), dim: 2 });
const q = Float32Array.of(1, 0);
const requests: NovelWorkerRequest[] = [];
const terminate = vi.fn();

class WorkerStub {
  onmessage!: (e: { data: NovelWorkerResult }) => void;
  onerror!: () => void;
  handle = createNovelWorkerHandler();
  terminate = terminate;
  postMessage(message: NovelWorkerRequest, transfer: Transferable[] = []) {
    const copy = structuredClone(message, { transfer });
    requests.push(copy);
    queueMicrotask(() => {
      const result = this.handle(copy);
      if (result) this.onmessage({ data: result });
    });
  }
}

describe('向量资料库 · 精确检索与工作线程', () => {
  beforeEach(() => { requests.length = 0; terminate.mockClear(); vi.stubGlobal('Worker', WorkerStub); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('有限候选与全量稳定排序完全一致，同分保留最先出现的行，忽略异维矩阵', () => {
    const group = ['甲', '乙'].map((name, i) => make(name, Array.from({ length: 1300 }, (_, j) => ((j * 17 + i) % 255) - 127)));
    const query = Float32Array.of(0.6, 0.8);
    const expected = group.flatMap(({ name, vectors }) => Array.from({ length: vectors.length / 2 }, (_, id) => ({
      name, id, score: (query[0] * vectors[id * 2] + query[1] * vectors[id * 2 + 1]) * (1 / 127),
    }))).filter(x => x.score >= 0.2).sort((a, b) => b.score - a.score).slice(0, 15);
    expect(searchMatrices(query, [...group, { ...make('维度不符'), dim: 4 }], 5, 0.2)).toEqual(expected);
    expect(searchMatrices(q, [make('甲', [127, 0, 127, 0]), make('乙', [127, 0, 127, 0])], 1, 1))
      .toEqual([{ name: '甲', id: 0, score: 1 }, { name: '甲', id: 1, score: 1 }, { name: '乙', id: 0, score: 1 }]);
  });

  it('并发查询只移交一次矩阵，结果按请求编号匹配，同名替换时先释放旧内容', async () => {
    const engine = new NovelVecEngine<NovelMatrix>(vi.fn());
    const idx = make('甲');
    engine.retain([idx]);
    expect(engine.engine).toBe('idle');
    const [a, b] = await Promise.all([engine.search(q, [idx], 1, 0.5), engine.search(Float32Array.of(0, 1), [idx], 1, 0.5)]);
    expect(idx.vectors.byteLength).toBe(0);
    expect(a[0].id).toBe(0);
    expect(b[0].id).toBe(1);
    expect(requests.map(r => r.kind === 'search' && r.load.length)).toEqual([1, 0]);
    expect(engine.engine).toBe('worker');

    const next = make('甲', [0, 127, 127, 0]);
    engine.retain([next]);
    expect(requests[2]).toEqual({ kind: 'drop', names: ['甲'] });
    expect((await engine.search(q, [next], 1, 0.5))[0].id).toBe(1);
    expect(await engine.search(q, [idx], 1, 0.5)).toEqual([]);
    engine.retain([]);
    expect(terminate).toHaveBeenCalledOnce();
    expect(engine.engine).toBe('idle');
  });

  it('Worker 禁用时不移交矩阵，原算法直接检索', async () => {
    vi.stubGlobal('Worker', class { constructor() { throw Error('blocked'); } });
    const reload = vi.fn();
    const engine = new NovelVecEngine<NovelMatrix>(reload);
    const idx = make('甲');
    engine.retain([idx]);
    expect(await engine.search(q, [idx], 1, 0.5)).toEqual([{ name: '甲', id: 0, score: 1 }]);
    expect(engine.engine).toBe('main');
    expect(reload).not.toHaveBeenCalled();
  });

  it('转移后线程崩溃时，共享一次重读并切至主线程', async () => {
    vi.stubGlobal('Worker', class extends WorkerStub {
      postMessage(message: NovelWorkerRequest, transfer: Transferable[]) {
        structuredClone(message, { transfer });
        queueMicrotask(() => this.onerror());
      }
    });
    const reload = vi.fn(async () => make('甲').vectors);
    const engine = new NovelVecEngine<NovelMatrix>(reload);
    const idx = make('甲');
    engine.retain([idx]);
    const run = () => engine.search(q, [idx], 1, 0.5);
    for (const results of await Promise.all([run(), run()])) expect(results[0].score).toBe(1);
    expect((await run())[0].score).toBe(1);
    expect(reload).toHaveBeenCalledOnce();
    expect(terminate).toHaveBeenCalledOnce();
    expect(engine.engine).toBe('main');
  });

  it('取消查询不会销毁其他任务共享的索引，索引失效时不回填旧结果', async () => {
    const engine = new NovelVecEngine<NovelMatrix>(vi.fn());
    const idx = make('甲');
    engine.retain([idx]);
    const ac = new AbortController();
    const cancelled = engine.search(q, [idx], 1, 0.5, ac.signal);
    ac.abort();
    expect(await cancelled).toEqual([]);
    expect((await engine.search(q, [idx], 1, 0.5))[0].id).toBe(0);
    expect(terminate).not.toHaveBeenCalled();
    const stale = engine.search(q, [idx], 1, 0.5);
    engine.retain([]);
    expect(await stale).toEqual([]);
  });
});
