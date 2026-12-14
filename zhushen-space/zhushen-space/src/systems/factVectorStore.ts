import { isDesktop } from '../platform';
import { sqlite } from '../platform/sqlite';
import { readVectorPages, writeVectorRows, type VecRow } from './factVectorIdb';

interface Stats { count: number; migrated: boolean }
type Hit = { key: string; score: number };
export type FactVectorAction =
  | { kind: 'status' | 'migrated' | 'clear' }
  | { kind: 'put'; rows: VecRow[]; legacy?: boolean }
  | { kind: 'present'; keys: string[]; model: string; dim?: number }
  | { kind: 'prune'; keys: string[] }
  | { kind: 'search'; keys: string[]; model: string; query: number[]; topK: number; threshold: number };

function native<T = Stats>(action: FactVectorAction) {
  return sqlite<T>({ op: 'factVectors', action });
}

type Cache = Map<string, { vec: Float32Array; model: string }>;
let web: Cache | undefined;
let loading: Promise<void> | undefined;
let indexed = -1;
let skipped = 0;
let generation = 0;
export const vecStatus = () => ({ indexed, skipped });
export const vectorGeneration = () => generation;

function validRow(row: VecRow) {
  const validName = (v: string, max: number) => typeof v === 'string' && !!v.trim() &&
    !/[\p{Cc}]/u.test(v) && new TextEncoder().encode(v).length <= max;
  return row && validName(row.k, 256) && validName(row.model, 1024) && Array.isArray(row.vec) &&
    row.vec.length > 0 && row.vec.length <= 16384 && row.vec.every(v => Number.isFinite(v) && Number.isFinite(Math.fround(v))) &&
    row.vec.some(v => Math.fround(v) !== 0);
}

async function prepareIndex() {
  const desktop = isDesktop();
  const stats = desktop ? await native({ kind: 'status' }) : undefined;
  if (stats?.migrated) { indexed = stats.count; return; }
  const cache: Cache = new Map();
  let invalid = 0;
  await readVectorPages(async rows => {
    const valid = rows.filter(validRow);
    invalid += rows.length - valid.length;
    if (desktop) {
      // 同一批可以安全重放。所有页成功后才写入迁移标志，原 IndexedDB 留作升级前的副本。
      if (valid.length) await native({ kind: 'put', rows: valid, legacy: true });
    } else {
      for (const r of valid) cache.set(r.k, { vec: Float32Array.from(r.vec), model: r.model });
    }
  });
  if (desktop) indexed = (await native({ kind: 'migrated' })).count;
  else { web = cache; indexed = cache.size; }
  skipped = invalid;
}

export function loadAll() {
  if (indexed >= 0) return Promise.resolve();
  return loading ??= prepareIndex().finally(() => { loading = undefined; });
}

export async function presentKeys(keys: string[], model: string, dim?: number): Promise<Set<string>> {
  await loadAll();
  if (!web) return new Set(await native<string[]>({ kind: 'present', keys, model, dim }));
  return new Set(keys.filter(k => {
    const item = web!.get(k);
    return item?.model === model && (dim === undefined || item.vec.length === dim);
  }));
}

export async function putRows(rows: VecRow[], epoch: number) {
  // 清空时作废已发出但尚未写回的 embedding 批次。
  if (epoch !== generation) throw new Error('向量库已变更，已停止此次补建');
  if (!web) {
    indexed = (await native({ kind: 'put', rows })).count;
  } else {
    await writeVectorRows({ put: rows });
    for (const row of rows) web.set(row.k, { model: row.model, vec: Float32Array.from(row.vec) });
    indexed = web.size;
  }
}

// 只传当前分支允许的键。模型和维数都必须相符，不把两个不同长度的向量截短后打分。
export async function search(query: Float32Array, keys: string[], topK: number, threshold: number, model: string): Promise<Hit[]> {
  await loadAll();
  const distinct = [...new Set(keys)];
  if (!distinct.length || !query.length) return [];
  const limit = Math.max(1, Math.trunc(topK));
  if (!web) return native<Hit[]>({ kind: 'search', model, keys: distinct, query: Array.from(query), topK: limit, threshold });
  const hits: Hit[] = [];
  for (const key of distinct) {
    const c = web.get(key);
    if (!c || c.model !== model || c.vec.length !== query.length) continue;
    let score = 0;
    for (let i = 0; i < query.length; i++) score += c.vec[i] * query[i];
    if (score >= threshold) hits.push({ key, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function pruneExcept(keep: Set<string>) {
  await loadAll();
  generation++;
  if (!web) {
    const stats = await native<Stats & { removed: number }>({ kind: 'prune', keys: Array.from(keep) });
    indexed = stats.count;
    return stats.removed;
  }
  const remove = [...web.keys()].filter(key => !keep.has(key));
  if (remove.length) await writeVectorRows({ remove });
  for (const key of remove) web.delete(key);
  indexed = web.size;
  return remove.length;
}

export async function clearAllVectors() {
  await loadAll();
  generation++;
  await writeVectorRows({ clear: true });
  if (!web) await native({ kind: 'clear' });
  web?.clear();
  indexed = 0;
  skipped = 0;
}
