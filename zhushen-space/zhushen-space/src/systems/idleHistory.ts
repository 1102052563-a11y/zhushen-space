import { cacheRowCost, type CachedRow } from './historyCacheRows';

type Batch = [number, CachedRow[]][];
type Part = { bases: number[]; bytes: ArrayBuffer };

// 仅接收已通过正文缓存预算的私有副本。JSON 会改变非有限数、稀疏数组和扩展对象，遇到它们整块回源。
// IndexedDB 保留「有键、值为 undefined」，用独立键表恢复，避免写档时丢失原有字段。
type Absent = [number, number, string] | [number, number, string, 'images' | 'dice', number];

async function compress(batch: Batch) {
  const absent: Absent[] = [];
  batch.forEach(([, rows], b) => rows.forEach((row, r) => {
    if (typeof row === 'number') return;
    for (const [key, value] of Object.entries(row)) if (value === undefined) absent.push([b, r, key]);
    for (const field of ['images', 'dice'] as const) {
      if (Array.isArray(row[field])) row[field].forEach((item, i) => {
        for (const [key, value] of Object.entries(item)) if (value === undefined) absent.push([b, r, key, field, i]);
      });
    }
  }));
  const stream = new Blob([JSON.stringify([batch, absent])]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function expand(bytes: ArrayBuffer): Promise<Batch> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const [batch, absent]: [Batch, Absent[]] = await new Response(stream).json();
  for (const [b, r, key, field, i] of absent) {
    const row = batch[b][1][r];
    if (typeof row === 'number') throw Error('压缩历史的字段记录异常。');
    const target = field === undefined || i === undefined ? row : row[field]?.[i];
    if (!target) throw Error('压缩历史的附件记录异常。');
    Object.defineProperty(target, key, { value: undefined, writable: true, enumerable: true, configurable: true });
  }
  return batch;
}

/** 仅在当前页面持有压缩副本。每批独立释放，压缩失败、超预算或被取消都可回到数据库。 */
export class IdleHistory {
  private parts: Part[] = [];
  private stored = new Set<number>();
  private bytes = 0;
  private full = false;
  private disposed = false;

  has(base: number) { return this.stored.has(base); }
  get canPack() { return !this.disposed && !this.full; }

  // 预读放不下的部分和 30 秒后过期的正文共用同一笔预算。异步压缩结束时再核对一次。
  async pack(source: ReadonlyMap<number, CachedRow[]>, budget: number) {
    let batch: Batch = [];
    const flush = async () => {
      const bytes = await compress(batch);
      if (!this.canPack) return false;
      if (this.bytes + bytes.byteLength > budget) {
        this.full = true;
        return false;
      }
      const bases = batch.map(([base]) => base);
      if (!bases.some(base => this.has(base))) {
        this.bytes += bytes.byteLength;
        for (const base of bases) this.stored.add(base);
        this.parts.push({ bases, bytes });
      }
      batch = [];
      return true;
    };
    for (const [base, rows] of source) {
      if (!this.canPack || (typeof document !== 'undefined' && document.hidden)) return;
      if (this.has(base)) continue;
      if (rows.some(row => !Number.isFinite(cacheRowCost(row)))) continue;
      batch.push([base, rows]);
      if (batch.length === 4 && !await flush()) return;
    }
    if (batch.length && !this.disposed) await flush();
  }

  async restore(wanted: (base: number) => boolean, accept: (base: number, rows: CachedRow[]) => void) {
    for (const part of this.parts) {
      if (this.disposed) return;
      if (!part.bases.some(wanted)) continue;
      const batch = await expand(part.bytes);
      if (this.disposed) return;
      for (const [base, rows] of batch) if (wanted(base)) accept(base, rows);
    }
  }

  dispose() {
    this.disposed = true;
    this.parts.length = 0;
    this.stored.clear();
    this.bytes = 0;
  }
}
