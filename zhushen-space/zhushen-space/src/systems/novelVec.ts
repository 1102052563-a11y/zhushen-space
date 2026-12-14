import { useNovelVec, type UserIndexMeta } from '../store/novelVecStore';
import { fetchWithProxy } from './apiChat';   // 查询 embed 直连失败(CORS/SSL)自动回退服务端代理
import { openDb, kvGet, kvPut, chunkGet, chunksBulk } from './novelVecDb';
import { NovelVecEngine } from './novelVecEngine';
import { registerIdleCache } from './idleCaches';
import type { NovelCandidate, NovelMatrix } from './novelVecSearch';
import { canonMaxVolume, cnVolToInt } from './canonRoute';   // 🛤 原著路线·剧透闸（≤本站卷才放行原著片段）

/* 向量资料库运行时（多索引 + 多模型）：
   - 内置源：懒加载 public/<source>/{manifest,vectors.bin,chunks.json.gz}，缓存进 IndexedDB。
   - 玩家自建源：从 IndexedDB(drpg-novelvec) 直接读回（建库时已写入），按 store.userIndexes 登记表懒加载。
   每回合把查询按【模型分组】各 embed 一次 → 在同模型(同维)索引里 cosine 检索 → 合并 topK → 注入正文世界书。
   向量为单位归一化后 int8 量化(×127)；查询向量也归一化，cosine = (q·int8)/127。 */

const SOURCES = ['novel-vectors', 'worldbook-vectors', 'wiki-vectors'];   // 内置候选索引目录，存在哪个加载哪个
const SRC_LABEL: Record<string, string> = { 'novel-vectors': '原著', 'worldbook-vectors': '世界书', 'wiki-vectors': '轮回WIKI' };
/* 供 UI 列出内置源做单独开关（目录名 + 显示名）；实际是否加载仍看 public/ 是否部署 */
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
const _missing = new Set<string>();  // 部署时没有的内置库不必每回合重试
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

/* ── 加载单个内置源（网络 → 首次缓存进 IDB）；没建/不存在 → null（跳过）── */
async function loadBuiltinOne(db: IDBDatabase, base: string, name: string): Promise<LoadedIndex | null> {
  const grab = async (file: string): Promise<Response | null> => {
    let r: Response;
    try { r = await fetch(`${base}${name}/${file}`, { cache: 'no-cache' }); } catch { return null; }
    return r.ok ? r : null;
  };
  const mres = await grab('manifest.json');
  if (!mres) return null;
  let manifest: any; try { manifest = await mres.json(); } catch { return null; }
  if (!manifest || !Number.isSafeInteger(manifest.count) || !Number.isSafeInteger(manifest.dim) || manifest.count <= 0 || manifest.dim <= 0) return null;

  const cachedMeta: any = await kvGet(db, `manifest:${name}`);
  const cachedVec = await kvGet<ArrayBuffer>(db, `vectors:${name}`);
  let vectors: Int8Array;
  if (cachedVec && cachedMeta?.builtAt === manifest.builtAt && cachedMeta?.count === manifest.count &&
      cachedMeta?.dim === manifest.dim && cachedMeta?.model === manifest.model && cachedVec.byteLength === manifest.count * manifest.dim) {
    vectors = new Int8Array(cachedVec);
  } else {
    const nparts = Number((manifest as any).parts) || 0;
    let vbuf: ArrayBuffer;
    if (nparts > 0) {
      const merged = new Uint8Array(manifest.count * manifest.dim);
      let off = 0;
      for (let i = 0; i < nparts; i++) {
        const r = await grab(`vectors.bin.${i}`); if (!r) throw new Error(`${name}/vectors.bin.${i} 缺失`);
        const b = new Uint8Array(await r.arrayBuffer());
        merged.set(b, off); off += b.byteLength;
      }
      if (off !== merged.byteLength) throw new Error(`${name} vectors 分卷大小不符`);
      vbuf = merged.buffer;
    } else {
      const vres = await grab('vectors.bin'); if (!vres) throw new Error(`${name}/vectors.bin 缺失`);
      vbuf = await vres.arrayBuffer();
    }
    if (vbuf.byteLength !== manifest.count * manifest.dim) throw new Error(`${name} vectors 大小不符，请重建该索引`);
    vectors = new Int8Array(vbuf);
    const cres = await grab('chunks.json.gz'); if (!cres) throw new Error(`${name}/chunks.json.gz 缺失`);
    const arr: any[] = await gunzipJson(await cres.arrayBuffer());
    if (!Array.isArray(arr) || arr.length !== manifest.count) throw new Error(`${name} 文本块数量不符`);
    await chunksBulk(db, arr.map((x, i) => ({ k: `${name}#${i}`, t: String(x.t ?? ''), v: String(x.v ?? ''), c: String(x.c ?? '') })));
    await kvPut(db, `vectors:${name}`, vbuf);
    await kvPut(db, `manifest:${name}`, manifest);
  }
  return { name, label: SRC_LABEL[name] ?? name, vectors, count: manifest.count, dim: manifest.dim, model: String(manifest.model ?? ''), apiBase: '', origin: 'builtin', builtAt: manifest.builtAt };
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
  const disabled = s.settings.builtinDisabled ?? [];
  if (!s.settings.enabled && previous.settings.enabled) publish([]);
  else publish(_indexes.filter(idx => idx.origin === 'builtin' ? !disabled.includes(idx.name)
    : s.userIndexes.some(meta => meta.enabled && matches(idx, meta))));
});

/* 同时到达的正文与 Agent 请求共用一次加载。仅在源启用后读取矩阵，未变更的索引沿用原对象。 */
async function reconcile(): Promise<boolean> {
  const base = import.meta.env.BASE_URL || '/';
  const db = await openDb();
  for (;;) {
    const generation = _generation;
    const { settings, userIndexes } = useNovelVec.getState();
    const disabled = settings.builtinDisabled ?? [];
    const byName = new Map(_indexes.map(idx => [idx.name, idx]));
    const loaded: LoadedIndex[] = [];
    const errors: string[] = [];
    for (const name of SOURCES) {
      if (disabled.includes(name) || _missing.has(name)) continue;
      try {
        const idx = byName.get(name) ?? await loadBuiltinOne(db, base, name);
        if (idx) loaded.push(idx);
        else _missing.add(name);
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
    _builtinError = errors.length ? `（部分内置源未加载：${errors.join('；')}）` : '';
    if (!loaded.length && !_builtinError && _missing.size === SOURCES.length) {
      _builtinError = '还没有任何向量库：内置未部署 public/novel-vectors/，也没有自建索引（下方「建库」可自建）';
    }
    return loaded.length > 0;
  }
}

export function loadNovelIndex(): Promise<boolean> {
  if (!_loading) {
    _loading = reconcile().catch(e => {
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
async function embedQueryWith(text: string, model: string, apiBase: string, signal?: AbortSignal): Promise<Float32Array | null> {
  const s = useNovelVec.getState().settings;
  const base = (apiBase || s.apiBase || '').replace(/\/+$/, '');
  const mdl = (model || s.model || '').trim() || 'Pro/BAAI/bge-m3';
  if (!s.apiKey || !base) throw new Error('未配置 embedding 接口（设置→向量资料库）');
  const res = await fetchWithProxy(`${base}/embeddings`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.apiKey}` },
    body: JSON.stringify({ model: mdl, input: text, encoding_format: 'float' }),
  });
  if (!res.ok) throw new Error(`embedding 接口 ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`);
  const j = await res.json();
  const v: number[] = j?.data?.[0]?.embedding;
  if (!Array.isArray(v) || !v.length || !v.every(Number.isFinite)) return null;
  let n = 0; for (const x of v) n += x * x; if (!Number.isFinite(n) || n === 0) return null;
  n = Math.sqrt(n);
  const out = new Float32Array(v.length); for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

/* 在同模型、同接口的索引上共用一次 embedding，再按原顺序合并候选。 */
export async function retrieveNovel(queryText: string, signal?: AbortSignal): Promise<NovelHit[]> {
  activeSearches++;
  try {
    return await searchNovel(queryText, signal);
  } finally {
    activeSearches--;
    if (trimPending && !activeSearches) trimNovelCache();
  }
}

async function searchNovel(queryText: string, signal?: AbortSignal): Promise<NovelHit[]> {
  const s = useNovelVec.getState().settings;
  const generation = _generation;
  const stopped = () => signal?.aborted || generation !== _generation || useNovelVec.getState().settings !== s;
  if (!s.enabled || stopped() || !(await loadNovelIndex()) || stopped()) return [];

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
    try { qv = await embedQueryWith(q, model, apiBase, signal); }
    catch (e) {
      if (stopped()) return [];
      console.warn(`[NovelVec] 组 ${model} 查询 embed 失败`, e);
      continue;
    }
    if (stopped()) return [];
    if (!qv) continue;
    merged.push(...await _engine.search(qv, indexes, topK, s.threshold ?? 0.35, signal));
  }
  if (stopped() || !merged.length) return [];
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
  return stopped() ? [] : out;
}
