import { BUILTIN_VECTOR_NAMES as SOURCES, useNovelVec, type UserIndexMeta } from '../store/novelVecStore';
import { requestEmbeddings, VectorReview } from './novelVecBuild';
import { openDb, kvGet, chunkGet } from './novelVecDb';
import { NovelVecEngine } from './novelVecEngine';
import { registerIdleCache } from './idleCaches';
import { resourceUrl } from '../platform/resourceUrl';
import type { NovelCandidate, NovelMatrix } from './novelVecSearch';
import { canonMaxVolume, cnVolToInt } from './canonRoute';   // 🛤 原著路线·剧透闸（≤本站卷才放行原著片段）

/* 向量资料库运行时（多索引 + 多模型）：
   - 内置源：按选定来源缓存到 IndexedDB，检索时从本地读取。
   - 玩家自建源：从 IndexedDB(drpg-novelvec) 直接读回（建库时已写入），按 store.userIndexes 登记表懒加载。
   每回合把查询按【模型分组】各 embed 一次 → 在同模型(同维)索引里 cosine 检索 → 合并 topK → 注入正文世界书。
   向量为单位归一化后 int8 量化(×127)；查询向量也归一化，cosine = (q·int8)/127。 */

const SRC_LABEL: Record<string, string> = { 'novel-vectors': '原著', 'worldbook-vectors': '世界书', 'wiki-vectors': '轮回WIKI' };
/* 供 UI 列出可独立缓存、启用的来源。 */
export const BUILTIN_SOURCES: { name: string; label: string }[] = SOURCES.map((n) => ({ name: n, label: SRC_LABEL[n] ?? n }));

interface LoadedIndex extends NovelMatrix {
  label: string;         // 显示名
  count: number;
  model: string;         // 建库模型（检索按模型分组）
  apiBase: string;       // 建库接口（''=用 settings.apiBase）
  origin: 'builtin' | 'user';
  builtAt: string;
}
export interface NovelHit { text: string; vol: string; chap: string; score: number; source: string }

let _loading: Promise<boolean> | undefined;
let _builtinError = '';
let _indexes: LoadedIndex[] = [];
let _generation = 0;
const _engine = new NovelVecEngine<LoadedIndex>(async idx => {
  const db = await openDb();
  const buf = await kvGet<ArrayBuffer>(db, `vectors:${idx.name}`);
  return buf?.byteLength === idx.count * idx.dim ? new Int8Array(buf) : null;
});

function publish(indexes: LoadedIndex[]) {
  _indexes = indexes;
  _engine.retain(indexes);
}

// 查询会跨多次 await 持有矩阵（包括等待模型时）。等最后一次检索结束再释放共享 Worker。
// 设置页单独发起的手动装载留到下一次空闲再回收，以免刚装载成功就报告空库。
let activeSearches = 0;
let trimPending = false;
function trimNovelCache() {
  trimPending = activeSearches > 0;
  if (!trimPending && !_loading && _indexes.length) publish([]);
}
registerIdleCache(trimNovelCache);

export function novelVecStatus() {
  return {
    ready: _indexes.length > 0,
    count: _indexes.reduce((n, x) => n + x.count, 0),
    dim: _indexes[0]?.dim ?? 0,
    error: _builtinError,
    loading: !!_loading,
    engine: _engine.engine,
    sources: _indexes.map((x) => ({ name: x.label, count: x.count, origin: x.origin, model: x.model })),
  };
}

async function gunzipJson(buf: ArrayBuffer): Promise<any> {
  const bytes = new Uint8Array(buf);
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!isGzip) return JSON.parse(new TextDecoder().decode(buf));
  if (typeof (globalThis as any).DecompressionStream === 'function') {
    const ds = new (globalThis as any).DecompressionStream('gzip');
    const stream = new Blob([buf]).stream().pipeThrough(ds);
    return JSON.parse(await new Response(stream).text());
  }
  throw new Error('当前浏览器不支持 DecompressionStream（请用较新版 Chrome/Edge）');
}

interface BuiltinManifest {
  count: number;
  dim: number;
  model: string;
  builtAt: string;
  parts?: number;
}

function validManifest(m: BuiltinManifest | undefined): m is BuiltinManifest {
  return !!m && Number.isSafeInteger(m.count) && m.count > 0 && m.count <= 250_000 &&
    Number.isSafeInteger(m.dim) && m.dim > 0 && m.count * m.dim <= 128 * 1024 ** 2 &&
    typeof m.model === 'string' && typeof m.builtAt === 'string' &&
    (m.parts === undefined || (Number.isSafeInteger(m.parts) && m.parts >= 0 && m.parts <= 64));
}

const chunkRange = (name: string) => IDBKeyRange.bound(`${name}#`, `${name}#\uffff`);

// 打开设置只检查本地登记与键，不读取整份矩阵或触发网络请求。
export async function builtinCacheCounts(): Promise<Record<string, number>> {
  const db = await openDb();
  const result: Record<string, number> = {};
  for (const name of SOURCES) {
    const meta = await kvGet<BuiltinManifest>(db, `manifest:${name}`);
    if (!validManifest(meta)) continue;
    const tx = db.transaction(['kv', 'chunks'], 'readonly');
    const key = tx.objectStore('kv').getKey(`vectors:${name}`);
    const count = tx.objectStore('chunks').count(chunkRange(name));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    if (key.result && count.result >= meta.count) result[name] = meta.count;
  }
  return result;
}

async function completeChunks(db: IDBDatabase, name: string, count: number): Promise<boolean> {
  // 旧版更新后可能残留超出范围的旧键，逐条确认有效编号，不能只比较总数。
  if (typeof IDBKeyRange === 'undefined') {
    for (let i = 0; i < count; i++) if (!await chunkGet(db, `${name}#${i}`)) return false;
    return true;
  }
  const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
    const req = db.transaction('chunks').objectStore('chunks').getAllKeys(chunkRange(name));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const found = new Set(keys);
  for (let i = 0; i < count; i++) if (!found.has(`${name}#${i}`)) return false;
  return true;
}

function builtinIndex(name: string, manifest: BuiltinManifest, buf: ArrayBuffer): LoadedIndex {
  return { name, label: SRC_LABEL[name], vectors: new Int8Array(buf), count: manifest.count,
    dim: manifest.dim, model: manifest.model, apiBase: '', origin: 'builtin', builtAt: manifest.builtAt };
}

async function readBuiltin(db: IDBDatabase, name: string, expected?: BuiltinManifest): Promise<LoadedIndex | null> {
  const meta = await kvGet<BuiltinManifest>(db, `manifest:${name}`);
  if (!validManifest(meta) || (expected && (meta.builtAt !== expected.builtAt || meta.count !== expected.count ||
      meta.dim !== expected.dim || meta.model !== expected.model))) return null;
  const buf = await kvGet<ArrayBuffer>(db, `vectors:${name}`);
  if (!buf || buf.byteLength !== meta.count * meta.dim || !await completeChunks(db, name, meta.count)) return null;
  return builtinIndex(name, meta, buf);
}

// 清单、向量和正文必须一起提交。失败或空间不足时回滚整个事务，保留原有离线库。
function saveBuiltin(db: IDBDatabase, name: string, manifest: BuiltinManifest, vectors: ArrayBuffer,
    rows: { t: string; v?: string; c?: string }[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['kv', 'chunks'], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new Error('缓存写入失败，请检查设备剩余空间'));
    try {
      const chunks = tx.objectStore('chunks');
      chunks.delete(chunkRange(name));
      rows.forEach((row, i) => chunks.put({ k: `${name}#${i}`, t: row.t, v: String(row.v ?? ''), c: String(row.c ?? '') }));
      const kv = tx.objectStore('kv');
      kv.put(vectors, `vectors:${name}`);
      kv.put(manifest, `manifest:${name}`);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

async function downloadBuiltin(db: IDBDatabase, name: string): Promise<LoadedIndex> {
  const base = import.meta.env.BASE_URL || '/';
  const grab = async (file: string) => {
    const r = await fetch(resourceUrl(`${base}${name}/${file}`), {
      cache: 'no-cache', credentials: 'omit', signal: AbortSignal.timeout(file === 'manifest.json' ? 10_000 : 120_000),
    });
    if (!r.ok || r.headers.get('content-type')?.includes('text/html')) throw new Error(`无法读取 ${file}（${r.status}）`);
    return r;
  };
  const manifest: BuiltinManifest = await (await grab('manifest.json')).json();
  if (!validManifest(manifest)) throw new Error('向量库清单格式无效');
  const cached = await readBuiltin(db, name, manifest);
  if (cached) return cached;
  const parts = manifest.parts || 0;
  const vectors = new Uint8Array(manifest.count * manifest.dim);
  let off = 0;
  for (let i = 0; i < (parts || 1); i++) {
    const r = await grab(parts ? `vectors.bin.${i}` : 'vectors.bin');
    const b = new Uint8Array(await r.arrayBuffer());
    if (!b.length || off + b.length > vectors.length) throw new Error('向量分卷大小不符');
    vectors.set(b, off);
    off += b.length;
  }
  if (off !== vectors.length) throw new Error('向量数据不完整');
  const rows = await gunzipJson(await (await grab('chunks.json.gz')).arrayBuffer());
  if (!Array.isArray(rows) || rows.length !== manifest.count || rows.some(row => typeof row?.t !== 'string')) {
    throw new Error('文本块不完整');
  }
  await saveBuiltin(db, name, manifest, vectors.buffer, rows);
  return builtinIndex(name, manifest, vectors.buffer);
}

const downloads = new Map<string, Promise<LoadedIndex>>();
function ensureBuiltin(db: IDBDatabase, name: string) {
  let job = downloads.get(name);
  if (!job) {
    job = downloadBuiltin(db, name).finally(() => { downloads.delete(name); });
    downloads.set(name, job);
  }
  return job;
}

/** 只缓存点选的库，不改总开关、其他库或玩家的自建索引。 */
export async function cacheBuiltinSource(name: string): Promise<number> {
  if (!SOURCES.includes(name)) throw new Error('未知的内置向量库');
  const idx = await ensureBuiltin(await openDb(), name);
  // 缓存尚未启用的来源时，不打断正在使用其他库的检索。
  if (_indexes.some(x => x.name === name)) {
    ++_generation;
    publish(_indexes.map(x => x.name === name ? idx : x));
  }
  if (!useNovelVec.getState().settings.builtinDisabled?.includes(name)) _builtinError = '';
  return idx.count;
}

/* ── 加载单个玩家自建源（纯 IDB，建库时已写入）── */
async function loadUserOne(db: IDBDatabase, meta: UserIndexMeta): Promise<LoadedIndex | null> {
  const vec = await kvGet<ArrayBuffer>(db, `vectors:${meta.id}`);
  if (!Number.isSafeInteger(meta.count) || !Number.isSafeInteger(meta.dim) || meta.dim <= 0 || meta.count <= 0) return null;
  if (!vec || vec.byteLength !== meta.count * meta.dim) return null;   // 血本没了/损坏 → 跳过
  return { name: meta.id, label: meta.name, vectors: new Int8Array(vec), count: meta.count, dim: meta.dim, model: meta.model, apiBase: meta.apiBase, origin: 'user', builtAt: meta.builtAt };
}

function matches(idx: LoadedIndex, meta: UserIndexMeta) {
  return idx.origin === 'user' && idx.name === meta.id && idx.builtAt === meta.builtAt &&
    idx.dim === meta.dim && idx.count === meta.count && idx.model === meta.model &&
    idx.apiBase === meta.apiBase && idx.label === meta.name;
}

// 按启用状态、版本与模型释放失效的索引。正在等待旧配置响应的检索也会丢弃结果。
useNovelVec.subscribe((s, previous) => {
  if (s.settings.enabled === previous.settings.enabled && s.settings.builtinDisabled === previous.settings.builtinDisabled &&
      s.userIndexes === previous.userIndexes) return;
  ++_generation;
  _builtinError = '';
  const disabled = s.settings.builtinDisabled ?? [];
  if (!s.settings.enabled && previous.settings.enabled) publish([]);
  else publish(_indexes.filter(idx => idx.origin === 'builtin' ? !disabled.includes(idx.name)
    : s.userIndexes.some(meta => meta.enabled && matches(idx, meta))));
});

/* 同时到达的检索请求共用一次加载。仅在源启用后读取矩阵，未变更的索引沿用原对象。 */
async function reconcile(search: boolean): Promise<boolean> {
  const db = await openDb();
  for (;;) {
    const generation = _generation;
    const { settings, userIndexes } = useNovelVec.getState();
    const disabled = settings.builtinDisabled ?? [];
    const byName = new Map(_indexes.map(idx => [idx.name, idx]));
    const loaded: LoadedIndex[] = [];
    const errors: string[] = [];
    for (const name of SOURCES) {
      if (disabled.includes(name)) continue;
      if (generation !== _generation) break;
      try {
        let idx = byName.get(name);
        // 旧版已开启检索的用户保留自动读取。设置页检查、本地导入和新档检索都只读缓存。
        if (!idx && search && !settings.builtinOnDemand && settings.enabled && globalThis.navigator?.onLine !== false) {
          try { idx = await ensureBuiltin(db, name); }
          catch { /* 联网失败时保留完整的旧版缓存，下次可重试 */ }
        }
        idx ??= (await readBuiltin(db, name)) ?? undefined;
        if (idx) loaded.push(idx);
        else errors.push(`${SRC_LABEL[name]} 未缓存或不完整，请单独下载`);
      } catch (e) { errors.push(`${SRC_LABEL[name] ?? name}：${e instanceof Error ? e.message : '加载失败'}`); }
    }
    for (const meta of userIndexes) {
      if (!meta.enabled || SOURCES.includes(meta.id) || loaded.some(idx => idx.name === meta.id)) continue;
      const cached = byName.get(meta.id);
      const idx = cached && matches(cached, meta) ? cached : await loadUserOne(db, meta);
      if (idx) loaded.push(idx);
    }
    if (generation !== _generation) {
      if (!useNovelVec.getState().settings.enabled) return false;
      continue;
    }
    publish(loaded);
    _builtinError = errors.join('。') || (loaded.length ? '' : '请勾选已缓存的内置库或启用自建库');
    return loaded.length > 0;
  }
}

export function loadNovelIndex(search = false): Promise<boolean> {
  if (!_loading) {
    _loading = reconcile(search).catch(e => {
      _builtinError = e instanceof Error ? e.message : '加载失败';
      return false;
    }).finally(() => { _loading = undefined; });
  }
  return _loading;
}

export function invalidateUserIndex(id?: string): void {
  ++_generation;
  publish(_indexes.filter(idx => idx.origin === 'builtin' || (id && idx.name !== id)));
}

export async function refreshNovelIndex(): Promise<ReturnType<typeof novelVecStatus>> {
  await loadNovelIndex();
  return novelVecStatus();
}

/* 用指定模型/接口把查询 embed 并归一化（settings.apiKey；apiBase 缺省用 settings.apiBase） */
async function embedQueryWith(text: string, model: string, apiBase: string, dimensions: number[],
    stopped: () => boolean, review: VectorReview, signal?: AbortSignal): Promise<Float32Array | null> {
  const { apiKey } = useNovelVec.getState().settings;
  if (!apiKey || !apiBase) return null;
  const [v] = await requestEmbeddings({ label: '向量检索', input: text, apiBase, apiKey, model, signal, dimensions, stopped, review });
  const norm = Math.sqrt(v.reduce((sum,x) => sum + x*x, 0));
  return Float32Array.from(v, x => x / norm);
}

/* 在同模型、同接口的索引上共用一次 embedding，再按原顺序合并候选。 */
export async function retrieveNovel(queryText: string, signal?: AbortSignal): Promise<NovelHit[]> {
  activeSearches++;
  const review = new VectorReview();
  try {
    return await searchNovel(queryText, review, signal);
  } catch (error) {
    if (!signal?.aborted && !(error instanceof Error && error.name === 'AbortError')) {
      review.failure ??= { error: '本地向量检索或原文读取失败。', stage: '校验' };
      review.finish('向量检索');
    }
    throw error;
  } finally {
    activeSearches--;
    if (trimPending && !activeSearches) trimNovelCache();
  }
}

async function searchNovel(queryText: string, review: VectorReview, signal?: AbortSignal): Promise<NovelHit[]> {
  const s = useNovelVec.getState().settings;
  const generation = _generation;
  const stopped = () => signal?.aborted || generation !== _generation || useNovelVec.getState().settings !== s;
  if (!s.enabled || stopped() || !(await loadNovelIndex(true)) || stopped()) return [];

  const groups = new Map<string, { model: string; apiBase: string; indexes: LoadedIndex[] }>();
  const labels = new Map<string, string>();
  for (const idx of _indexes) {
    const model = (idx.model || s.model || '').trim() || 'Pro/BAAI/bge-m3';
    const apiBase = (idx.apiBase || s.apiBase || '').trim().replace(/\/+$/, '');
    const key = JSON.stringify([model, apiBase]);
    const group = groups.get(key);
    if (group) group.indexes.push(idx);
    else groups.set(key, { model, apiBase, indexes: [idx] });
    labels.set(idx.name, idx.label);
  }
  const q = (queryText || '').slice(0, 1500);
  const merged: NovelCandidate[] = [];
  const topK = Math.max(1, s.topK ?? 5);
  for (const { model, apiBase, indexes } of groups.values()) {
    if (stopped()) return [];
    let qv: Float32Array | null;
    try { qv = await embedQueryWith(q, model, apiBase, [...new Set(indexes.map(i => i.dim))], stopped, review, signal); }
    catch {
      if (stopped()) return [];
      continue;
    }
    if (stopped()) return [];
    if (!qv) continue;
    merged.push(...await _engine.search(qv, indexes, topK, s.threshold ?? 0.35, signal));
  }
  if (stopped()) return [];
  if (!merged.length) {
    review.finish('向量检索', review.count ? '通过向量校验的分组未检出候选。' : undefined);
    return [];
  }
  merged.sort((a, b) => b.score - a.score);

  // 🛤 原著路线·剧透闸：身处某站世界时，原著小说源片段只放行 ≤ 本站卷（未来卷=剧透，直接拦）。
  //   无卷标片段（前言等）与其他源（世界书/wiki/自建）不受限；候选池本就 3×topK，滤后仍够填满。
  const volCap = canonMaxVolume();

  const db = await openDb();
  const out: NovelHit[] = [];
  let chars = 0; const cap = s.maxChars ?? 2500;
  for (const h of merged) {
    if (stopped()) return [];
    if (out.length >= topK) break;
    const row = await chunkGet(db, `${h.name}#${h.id}`);
    if (!row) continue;
    if (volCap != null && h.name === 'novel-vectors' && row.v) {
      const vn = cnVolToInt(row.v);
      if (vn != null && vn > volCap) continue;
    }
    if (chars && chars + row.t.length > cap) break;
    chars += row.t.length;
    out.push({ text: row.t, vol: row.v, chap: row.c, score: h.score, source: labels.get(h.name) ?? h.name });
  }
  if (stopped()) return [];
  review.finish('向量检索', '检出 ' + merged.length + ' 条候选，按卷数、条数和字数限制保留 ' + out.length + ' 条。');
  return out;
}
