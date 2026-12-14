import { searchMatrices, type NovelCandidate, type NovelMatrix, type NovelWorkerRequest, type NovelWorkerResult } from './novelVecSearch';

type Pending = (hits: NovelCandidate[] | null) => void;

/** 一个页面共享一个线程。Worker 启动或运行失败后，本次页面会话持续使用相同算法在本地检索。 */
export class NovelVecEngine<T extends NovelMatrix> {
  engine: 'worker' | 'main' | 'idle' = 'idle';
  private worker?: Worker;
  private failed = false;
  private sequence = 0;
  private pending = new Map<number, Pending>();
  private active = new Set<T>();
  private restoring = new WeakMap<T, Promise<void>>();

  constructor(private readonly reload: (index: T) => Promise<Int8Array | null>) {}

  /** 同名重建也是不同的索引对象。释放消息排在后续查询前面，避免复用旧内容。 */
  retain(indexes: T[]) {
    const prev = this.active;
    this.active = new Set(indexes);
    if (!indexes.length) {
      this.stop(false);
      this.engine = 'idle';
      return;
    }
    if (!this.worker) return;
    const names = Array.from(prev).filter(idx => !this.active.has(idx)).map(idx => idx.name);
    if (names.length) {
      try { this.worker.postMessage({ kind: 'drop', names } satisfies NovelWorkerRequest); }
      catch { this.stop(true); }
    }
  }

  private stop(failed: boolean) {
    this.failed ||= failed;
    this.worker?.terminate();
    this.worker = undefined;
    for (const finish of this.pending.values()) finish(null);
  }

  private start(): Worker | undefined {
    if (this.failed || typeof Worker === 'undefined') return;
    if (this.worker) return this.worker;
    try {
      const worker = new Worker(new URL('./novelVec.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<NovelWorkerResult>) => {
        this.pending.get(data.id)?.(data.hits);
      };
      worker.onerror = worker.onmessageerror = () => {
        if (this.worker === worker) this.stop(true);
      };
      this.worker = worker;
      return worker;
    } catch { this.stop(true); }
  }

  private dispatch(worker: Worker, group: T[], query: Float32Array, topK: number, threshold: number, signal?: AbortSignal) {
    const id = ++this.sequence;
    // transfer 成功后主线程的 buffer 被分离，同一索引的后续查询只发名字。新矩阵有独立的完整 buffer。
    const load = group.filter(x => x.vectors.byteLength).map(({ name, dim, vectors }) => ({ name, dim, vectors }));
    const request: NovelWorkerRequest = { kind: 'search', id, names: group.map(x => x.name), load, query, topK, threshold };
    return new Promise<NovelCandidate[] | null>(resolve => {
      const timeout = setTimeout(() => this.stop(true), 30_000);
      const abort = () => finish([]);
      const finish: Pending = hits => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        this.pending.delete(id);
        resolve(hits);
      };
      this.pending.set(id, finish);
      signal?.addEventListener('abort', abort, { once: true });
      try { worker.postMessage(request, load.map(idx => idx.vectors.buffer)); }
      catch { this.stop(true); }
    });
  }

  private restore(idx: T) {
    if (idx.vectors.byteLength) return;
    let pending = this.restoring.get(idx);
    if (!pending) {
      pending = this.reload(idx).then(vectors => {
        if (vectors && this.active.has(idx)) idx.vectors = vectors;
      }).finally(() => this.restoring.delete(idx));
      this.restoring.set(idx, pending);
    }
    return pending;
  }

  async search(query: Float32Array, indexes: T[], topK: number, threshold: number, signal?: AbortSignal): Promise<NovelCandidate[]> {
    const group = indexes.filter(x => x.dim === query.length && this.active.has(x));
    if (!group.length || signal?.aborted) return [];
    const current = () => !signal?.aborted && group.every(index => this.active.has(index));
    const worker = this.start();
    if (worker) {
      this.engine = 'worker';
      const hits = await this.dispatch(worker, group, query, topK, threshold, signal);
      if (!current()) return [];
      if (hits !== null) return hits;
    }

    // Worker 崩溃可能发生在 buffer 已移交之后，重读矩阵即可，无需重新调用 embedding。
    this.engine = 'main';
    await Promise.all(group.map(index => this.restore(index)));
    return current() ? searchMatrices(query, group, topK, threshold) : [];
  }
}
