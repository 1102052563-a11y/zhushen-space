/* 浏览器内建库：把玩家提供的文本/世界书 JSON → 切块 → 调 embedding → int8 量化 → 写 IndexedDB → 登记到 store。
   逻辑与 tools/build-novel-vectors.mjs 一致，但跑在浏览器里、用玩家自己的 embedding key，产出「玩家自建索引」。
   维度不写死：从第一批 embedding 返回长度推断（可用非 bge-m3 的其它模型）。 */
import { fetchWithProxy } from './apiChat';
import { receivedGeneration, httpFailureMessage, reportGenerationFailure } from './generationDiagnostics';
import { openDb, kvPut, chunksBulk, type ChunkRow } from './novelVecDb';
import { useNovelVec, type UserIndexMeta, type UserIndexKind } from '../store/novelVecStore';

export interface RawChunk { t: string; v: string; c: string }

/* ── 切块：纯文本（识别 第X卷/第X章，章内滑窗 ~chunkSize 字，带 overlap，尽量句末断）── */
const NUM = '\\d一二三四五六七八九十百千零两';
const VOL_RE = new RegExp(`^第[${NUM}]{1,8}卷`);
const CHAP_RE = new RegExp(`^第[${NUM}]{1,8}章`);

export function chunkPlainText(text: string, chunkSize = 700, overlap = 100): RawChunk[] {
  const lines = text.replace(/\r\n/g, '\n').replace(/　/g, '  ').split('\n');
  const out: RawChunk[] = [];
  let vol = '', chap = '', buf = '';
  const flush = () => {
    const t = buf.replace(/\n{2,}/g, '\n').trim(); buf = '';
    if (t.length < 20) return;
    let i = 0;
    while (i < t.length) {
      let end = Math.min(i + chunkSize, t.length);
      if (end < t.length) { // 向后最多 80 字找句末断点
        let j = end; while (j < t.length && j < end + 80 && !'。！？\n”』'.includes(t[j])) j++;
        if (j < t.length && j < end + 80) end = j + 1;
      }
      const piece = t.slice(i, end).trim();
      if (piece.length >= 20) out.push({ t: piece, v: vol, c: chap });
      if (end >= t.length) break;
      i = Math.max(i + 1, end - overlap);
    }
  };
  for (const ln of lines) {
    const s = ln.trim();
    if (VOL_RE.test(s)) { flush(); vol = s.slice(0, 40); continue; }
    if (CHAP_RE.test(s)) { flush(); chap = s.slice(0, 40); continue; }
    buf += ln + '\n';
    if (buf.length > chunkSize * 4) flush();
  }
  flush();
  return out;
}

/* ── 切块：世界书 JSON（每条 content 一块，过长再滑窗；comment 作标题、key 作来源标签）── */
export function chunkWorldBookJson(jsonText: string, chunkSize = 700, overlap = 100): RawChunk[] {
  const j = JSON.parse(jsonText);
  const entries: any[] = j?.entries ? (Array.isArray(j.entries) ? j.entries : Object.values(j.entries)) : (Array.isArray(j) ? j : []);
  const out: RawChunk[] = [];
  for (const e of entries) {
    if (e?.disable === true || e?.enabled === false) continue;
    const content = String(e?.content ?? '').replace(/\r\n/g, '\n').trim();
    if (content.length < 10) continue;
    const title = String(e?.comment ?? e?.name ?? '').replace(/^\[[^\]]*\]\s*/, '').trim() || '设定';
    const keys = Array.isArray(e?.key) ? e.key.filter(Boolean).join('/') : '';
    if (content.length <= chunkSize * 1.6) { out.push({ t: content, v: keys, c: title }); continue; }
    let i = 0;
    while (i < content.length) {
      let end = Math.min(i + chunkSize, content.length);
      if (end < content.length) { let jx = end; while (jx < content.length && jx < end + 80 && !'。！？\n；'.includes(content[jx])) jx++; if (jx < content.length && jx < end + 80) end = jx + 1; }
      out.push({ t: content.slice(i, end).trim(), v: keys, c: title });
      if (end >= content.length) break;
      i = Math.max(i + 1, end - overlap);
    }
  }
  return out;
}

export function chunkText(kind: UserIndexKind, text: string, chunkSize = 700, overlap = 100): RawChunk[] {
  return kind === 'worldbook' ? chunkWorldBookJson(text, chunkSize, overlap) : chunkPlainText(text, chunkSize, overlap);
}

/* ── embedding 批量（含重试/退避，走 fetchWithProxy 以便 CORS 时回退服务端代理）── */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function embeddingErrorText(text: string) {
  // 报错中可能混有整批原文、向量或 base64。保留错误字段及向量维数即可。
  if (!text) return '';
  if (/[\x00-\x08\x0e-\x1f]/.test(text)) return '〔已省略二进制数据〕';
  try {
    return JSON.stringify(JSON.parse(text), (k, v) => {
      if (k === 'input') return '〔已省略输入〕';
      if (k === 'embedding' || (Array.isArray(v) && v.length && v.every(x => typeof x === 'number'))) {
        return Array.isArray(v) ? '〔' + v.length + ' 维向量〕' : '〔已省略向量〕';
      }
      return v;
    });
  } catch {
    return text.replace(/("(?:input|embedding)"\s*:\s*)(?:\[[^\]]*(?:\]|$)|"[^"]*(?:"|$))/gi, '$1"〔已省略〕"');
  }
}

// 每次检索或建库独立汇总。只保存数字和本地校验原因，不保存模型自报信息、文本或向量。
class InvalidVector extends Error {}
export class VectorReview {
  start = Date.now();
  batches = 0;
  retries = 0;
  count = 0;
  dims = new Set<number>();
  failure?: { error: string; status?: number; stage: '接口' | '校验' | '写入' };
  finish(label: '向量检索' | '向量建库', result?: string) {
    if (!this.batches) return;
    const mediaReview = ['已请求 ' + this.batches + (label === '向量建库' ? ' 批' : ' 组') + '，重试 ' + this.retries + ' 次。'];
    if (this.count) mediaReview.push(this.count + ' 条向量通过维度、有限值和非零校验，维度为 ' + [...this.dims].join('、') + '。');
    if (result) mediaReview.push(result);
    const source = { label, mediaReview, ms: Date.now() - this.start };
    if (this.failure) reportGenerationFailure({ ...source, ...this.failure });
    else receivedGeneration(source);
  }
}

type EmbeddingOptions = {
  label: string;
  input: string | string[];
  apiBase: string;
  apiKey: string;
  model: string;
  signal?: AbortSignal;
  dimensions?: number[];
  stopped?: () => boolean;
  review?: VectorReview;
};

// 单条召回只请求一次，建库沿用原来的 8 次上限。每个并发批次只关联自己的重试。
export async function requestEmbeddings(opts: EmbeddingOptions): Promise<number[][]> {
  const { input, apiBase, apiKey, model, signal, dimensions } = opts;
  if (!apiBase.trim() || !apiKey.trim()) throw new Error('未配置 embedding 接口（Base / Key）');
  const url = apiBase.replace(/\/+$/, '') + '/embeddings';
  const batch = Array.isArray(input);
  const maxAttempts = batch ? 8 : 1;
  const review = opts.review ?? new VectorReview();
  const secrets = [apiKey, url];
  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (attempt === 1) review.batches++;
    else review.retries++;
    let status: number | undefined;
    let raw = '';
    let retry = attempt < maxAttempts;
    try {
      const res = await fetchWithProxy(url, {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
        body: JSON.stringify({ model, input, encoding_format: 'float' }),
      });
      status = res.status;
      if (/^(?:image\/|audio\/|video\/|application\/(?:octet-stream|zip))/i.test(res.headers.get('content-type') ?? '')) {
        await res.body?.cancel();
        throw new InvalidVector('HTTP ' + status + ' · 向量接口返回了二进制，预期为 JSON');
      }
      raw = await res.text();
      if (!res.ok) throw new Error(httpFailureMessage(status, embeddingErrorText(raw), secrets));
      let data;
      try { data = JSON.parse(raw)?.data; }
      catch { throw new InvalidVector('向量接口未返回完整 JSON'); }
      if (!Array.isArray(data)) throw new InvalidVector('embedding 返回缺 data');
      const vectors = (batch ? data.slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0)) : data.slice(0, 1))
        .map(row => row.embedding as number[]);
      // 已经取得结果的批次不因新增校验消耗额外请求。
      retry = false;
      const count = batch ? input.length : 1;
      if (vectors.length !== count) throw new InvalidVector('向量数量不符，应为 ' + count + '，收到 ' + vectors.length);
      const expected = dimensions?.length ? dimensions : [vectors[0]?.length];
      for (const [i, vector] of vectors.entries()) {
        if (!Array.isArray(vector) || !vector.length) throw new InvalidVector('第 ' + (i+1) + ' 条 embedding 为空或非数组');
        if (!expected.includes(vector.length)) throw new InvalidVector('向量维度不符，应为 ' + expected.join(' 或 ') + '，收到 ' + vector.length);
        const norm = vector.reduce((n, x) => Number.isFinite(x) ? n + x*x : NaN, 0);
        if (!Number.isFinite(norm) || !norm) throw new InvalidVector('第 ' + (i+1) + ' 条 embedding 含非数值、超限值或全为零');
      }
      review.count += vectors.length;
      if (vectors.length) review.dims.add(vectors[0].length);
      if (!opts.review && !signal?.aborted && !opts.stopped?.()) review.finish(batch ? '向量建库' : '向量检索');
      return vectors;
    } catch (error) {
      if (signal?.aborted || opts.stopped?.() || (error instanceof Error && error.name === 'AbortError')) throw error;
      if (!retry) {
        review.failure ??= { status, stage: !status || status >= 400 ? '接口' : '校验',
          error: error instanceof InvalidVector ? error.message : status && status >= 400 ? 'HTTP ' + status : '向量请求或响应解析失败。' };
        if (!opts.review) review.finish(batch ? '向量建库' : '向量检索');
        throw error;
      }
      await sleep(800 * 2 ** (attempt - 1));
    }
  }
}

export async function embedBatch(texts: string[], apiBase: string, apiKey: string, model: string, signal?: AbortSignal,
    dim?: number, batch = 1, review?: VectorReview): Promise<number[][]> {
  return requestEmbeddings({ label: '向量建库 · 第 ' + batch + ' 批', input: texts, apiBase, apiKey, model, signal, review,
    dimensions: dim ? [dim] : undefined });
}

/* 单位归一化 → ×127 → int8，写进 out 的 off 处 */
function quantizeInto(vec: number[], out: Int8Array, off: number, dim: number): void {
  let n = 0; for (let k = 0; k < dim; k++) n += vec[k] * vec[k]; n = Math.sqrt(n) || 1;
  for (let k = 0; k < dim; k++) { const q = Math.round((vec[k] / n) * 127); out[off + k] = q > 127 ? 127 : q < -127 ? -127 : q; }
}

export interface BuildParams {
  name: string;
  kind: UserIndexKind;
  text: string;                 // 原始文本 或 世界书 JSON 字符串
  chunkSize?: number;
  overlap?: number;
  apiBase: string;
  apiKey: string;
  model: string;
  batch?: number;
  concurrency?: number;
  note?: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

const newId = () => `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/* 建库主函数：切块 → 逐批 embed（首批用于探测维度）→ 量化 → 写 IDB → 登记 store，返回元数据 */
export async function buildUserIndex(p: BuildParams): Promise<UserIndexMeta> {
  const review = new VectorReview();
  try {
    const meta = await buildIndex(p, review);
    if (!p.signal?.aborted) review.finish('向量建库', '已提交 ' + meta.count + ' 个文本块和对应的 int8 向量，并登记索引。');
    return meta;
  } catch (error) {
    if (!p.signal?.aborted && !(error instanceof Error && error.name === 'AbortError')) {
      review.failure ??= { error: '向量索引未完成写入或登记。', stage: '写入' };
      review.finish('向量建库');
    }
    throw error;
  }
}

async function buildIndex(p: BuildParams, review: VectorReview): Promise<UserIndexMeta> {
  const chunkSize = p.chunkSize ?? 700;
  const overlap = p.overlap ?? 100;
  const BATCH = Math.max(1, Math.min(64, p.batch ?? 32));
  const CONC = Math.max(1, Math.min(6, p.concurrency ?? 3));
  const apiBase = p.apiBase.replace(/\/+$/, '');
  if (!apiBase || !p.apiKey) throw new Error('未配置 embedding 接口（Base / Key）');

  const chunks = chunkText(p.kind, p.text, chunkSize, overlap);
  const total = chunks.length;
  if (total === 0) throw new Error(p.kind === 'worldbook' ? '世界书里没解析出可用条目（检查 JSON 格式）' : '文本太短或为空，切不出块');

  // 首批探测维度
  if (p.signal?.aborted) throw new DOMException('aborted', 'AbortError');
  const firstEnd = Math.min(BATCH, total);
  const firstEmb = await embedBatch(chunks.slice(0, firstEnd).map((c) => c.t), apiBase, p.apiKey, p.model, p.signal, undefined, 1, review);
  const dim = firstEmb[0]?.length ?? 0;
  if (!dim) throw new Error('embedding 返回空向量');

  const vectors = new Int8Array(total * dim);
  for (let k = 0; k < firstEmb.length; k++) quantizeInto(firstEmb[k], vectors, k * dim, dim);
  let done = firstEnd;
  p.onProgress?.(done, total);

  // 其余批次并发
  const starts: number[] = [];
  for (let i = firstEnd; i < total; i += BATCH) starts.push(i);
  let next = 0;
  const worker = async () => {
    while (next < starts.length) {
      if (p.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      const s = starts[next++]; const e = Math.min(s + BATCH, total);
      const embs = await embedBatch(chunks.slice(s, e).map((c) => c.t), apiBase, p.apiKey, p.model, p.signal, dim, Math.floor(s / BATCH) + 1, review);
      for (let k = 0; k < embs.length; k++) quantizeInto(embs[k], vectors, (s + k) * dim, dim);
      done += embs.length;
      p.onProgress?.(Math.min(done, total), total);
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));

  // 写 IndexedDB（与内置源同一 schema）
  const id = newId();
  const builtAt = new Date().toISOString();
  const db = await openDb();
  const rows: ChunkRow[] = chunks.map((c, i) => ({ k: `${id}#${i}`, t: c.t, v: c.v, c: c.c }));
  await chunksBulk(db, rows);
  // 存 ArrayBuffer 副本（Int8Array.buffer 可能带 offset，用 slice 保干净）
  await kvPut(db, `vectors:${id}`, vectors.buffer.slice(0));
  const manifest = { source: p.name, model: p.model, dim, count: total, chunkSize, overlap, normalized: true, quant: 'int8', parts: 0, builtAt };
  await kvPut(db, `manifest:${id}`, manifest);

  const meta: UserIndexMeta = {
    id, name: p.name.trim() || '未命名向量库', kind: p.kind, model: p.model, apiBase,
    dim, count: total, chunkSize, overlap, sizeBytes: total * dim, builtAt,
    enabled: true, origin: 'local', note: p.note?.trim() || undefined,
  };
  useNovelVec.getState().addUserIndex(meta);
  return meta;
}
