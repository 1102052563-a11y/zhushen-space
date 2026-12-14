import type { VecMemConfig } from '../store/settingsStore';
import { fetchWithProxy } from './apiChat';   // 直连失败(CORS/SSL/混合内容)自动回退服务端代理，与正文/收尾调用同款
import { loadAll, presentKeys, putRows, vectorGeneration } from './factVectorStore';
export { clearAllVectors, loadAll, pruneExcept, search, vecStatus } from './factVectorStore';

/* embedding 模型缺省：用户把模型框清空时（输入框只剩占位符 Pro/BAAI/bge-m3，但实际值是空串），
   回退到这个默认值，避免发出空 model 触发硅基流动 400 "Model field is required"。
   既用于 API 请求体，也用于"已嵌入"标记，保证一致（空串 与 实际用的模型 不再错位）。 */
export const DEFAULT_EMBED_MODEL = 'Pro/BAAI/bge-m3';
export const effectiveModel = (cfg: VecMemConfig): string => (cfg.model || '').trim() || DEFAULT_EMBED_MODEL;

/* 内容哈希（FNV-1a 32位 + 长度）→ 稳定键：同文本幂等，不同文本极少碰撞 */
export function hashKey(text: string): string {
  let h = 0x811c9dc5;
  const s = text || '';
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + '_' + s.length.toString(36);
}

/** 只有整批成功且与输入一一对应时才写入，防止服务商漏行后将向量移给下一条记忆。 */
export async function embedBatch(texts: string[], cfg: VecMemConfig, signal?: AbortSignal): Promise<Float32Array[]> {
  if (!cfg.apiBase || !cfg.apiKey) throw new Error('未配置 embedding 接口（设置→向量记忆）');
  if (texts.length === 0) return [];
  const res = await fetchWithProxy(cfg.apiBase.replace(/\/+$/, '') + '/embeddings', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ model: effectiveModel(cfg), input: texts, encoding_format: 'float' }),
  });
  if (!res.ok) throw new Error(`embedding 接口 ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`);
  const { data } = await res.json();
  if (!Array.isArray(data) || data.length !== texts.length) throw new Error('向量接口返回条数不匹配');
  if (data.some(row => row?.index != null)) {
    data.sort((a, b) => a?.index - b?.index);
    if (data.some((row, i) => row?.index !== i)) throw new Error('向量接口返回的序号不完整或重复');
  }
  const dim = data[0]?.embedding?.length;
  return data.map(row => {
    const v = row?.embedding;
    if (!Array.isArray(v) || !dim || dim > 16384 || v.length !== dim || !v.every(Number.isFinite)) {
      throw new Error('向量格式或维度异常，请检查嵌入模型');
    }
    let squared = 0;
    for (const x of v) squared += x * x;
    const norm = Math.sqrt(squared);
    if (!Number.isFinite(norm) || !norm) throw new Error('向量接口返回了无法归一化的向量');
    return Float32Array.from(v, x => x / norm);
  });
}

export async function embedOne(text: string, cfg: VecMemConfig, signal?: AbortSignal) {
  return (await embedBatch([(text || '').slice(0, 2000)], cfg, signal))[0];
}

export interface MemItem { key: string; text: string }

async function pendingItems(items: MemItem[], cfg: VecMemConfig, dim?: number) {
  const unique = new Map(items.map(item => [item.key, item]));
  const present = await presentKeys([...unique.keys()], effectiveModel(cfg), dim);
  return { total: unique.size, missing: [...unique.values()].filter(item => !present.has(item.key)) };
}

/** 纯本地检查，按当前存档及模型统计。查询时才知道接口实际维度。 */
export async function inspectVectors(items: MemItem[], cfg: VecMemConfig) {
  const { total, missing } = await pendingItems(items, cfg);
  return { total, present: total - missing.length, remaining: missing.length, model: effectiveModel(cfg) };
}

export async function ensureVectors(
  items: MemItem[], cfg: VecMemConfig,
  opts: { max?: number; batch?: number; dim?: number; signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
) {
  await loadAll();
  const epoch = vectorGeneration();
  const { missing, total } = await pendingItems(items, cfg, opts.dim);
  const todo = opts.max && opts.max > 0 ? missing.slice(0, opts.max) : missing;
  const batch = Math.min(64, Math.max(1, Math.trunc(opts.batch ?? 64)));
  const model = effectiveModel(cfg);
  let done = 0;
  let dim = opts.dim;
  while (done < todo.length) {
    opts.signal?.throwIfAborted();
    if (epoch !== vectorGeneration()) throw new Error('向量库已变更，已停止此次补建');
    const chunk = todo.slice(done, done + batch);
    const vecs = await embedBatch(chunk.map(c => c.text.slice(0, 2000)), cfg, opts.signal);
    opts.signal?.throwIfAborted();
    dim ??= vecs[0].length;
    if (dim !== vecs[0].length) throw new Error('记忆和查询的向量维度不一致，请检查嵌入模型');
    await putRows(chunk.map((item, i) => ({ k: item.key, model, vec: Array.from(vecs[i]) })), epoch);
    done += chunk.length;
    opts.onProgress?.(done, todo.length);
  }
  return { embedded: done, remaining: missing.length - done, total };
}

/* rerank 精排（可选·交叉编码器）：把余弦粗召回的候选按 (query, 文档) 相关性重排——比双编码器余弦更准。
   走 Cohere/Jina/SiliconFlow 兼容的 /rerank 端点：{model, query, documents, top_n} → {results:[{index, relevance_score}]}。
   candidates=粗召回命中（含正文 body）；返回精排后 {key, score}（按分降序·按 rerankThreshold 过滤·截到 topK）。
   接口未配/失败一律抛错，由调用方兜底回退余弦（绝不卡回合）。 */
export async function rerank(
  query: string,
  candidates: { key: string; body: string }[],
  cfg: VecMemConfig,
  signal?: AbortSignal,
): Promise<{ key: string; score: number }[]> {
  if (!cfg.rerankBase || !cfg.rerankKey) throw new Error('未配置 rerank 接口（设置→向量记忆→精排）');
  if (candidates.length === 0) return [];
  const topN = Math.max(1, cfg.topK ?? 6);
  const res = await fetchWithProxy(cfg.rerankBase.replace(/\/+$/, '') + '/rerank', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.rerankKey}` },
    body: JSON.stringify({
      model: (cfg.rerankModel || '').trim() || 'BAAI/bge-reranker-v2-m3',
      query: (query || '').slice(0, 4000),
      documents: candidates.map((c) => (c.body || '').slice(0, 2000)),
      top_n: topN,
      return_documents: false,
    }),
  });
  if (!res.ok) throw new Error(`rerank 接口 ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`);
  const j = await res.json();
  const results: any[] = j?.results ?? [];
  const thr = cfg.rerankThreshold ?? 0;
  return results
    .filter((r) => typeof r?.index === 'number' && candidates[r.index] && (r.relevance_score ?? 0) >= thr)
    .sort((a, b) => (b.relevance_score ?? 0) - (a.relevance_score ?? 0))
    .slice(0, topN)
    .map((r) => ({ key: candidates[r.index].key, score: r.relevance_score ?? 0 }));
}

/* 记忆池条目：把长期事实/大小总结/世界大事统一成"可向量化 + 可注入"的条目。
   text=用于 embed 的全文；body=注入正文的文本；key=内容哈希（幂等）。供召回与设置页回填共用。*/
export interface PoolEntry { key: string; text: string; body: string; kind: 'fact' | 'large' | 'small' | 'event' | 'chron' }
export function buildMemPool(src: {
  narrativeFacts?: { title: string; text: string; keywords: string[] }[];
  largeSummaries?: string[]; smallSummaries?: string[];
  worldEvents?: { time: string; location: string; desc: string }[];
  /** 纪要表行（借鉴 ACU 交火模式）：编年史作为召回语料——被大总结压实折叠的行也在内，
     "离开上下文但向量仍能按需捞回"。由调用方从 tableStore 取（factVec 保持无 store 依赖）。 */
  chronicleRows?: { time: string; location: string; text: string }[];
}, maxItems = 1000, factsOnly = false): PoolEntry[] {
  const out: PoolEntry[] = [];
  for (const f of src.narrativeFacts ?? []) {
    const text = `${f.title} ${f.text} ${(f.keywords ?? []).join(' ')}`.trim();
    out.push({ key: hashKey('fact|' + text), text, body: f.text, kind: 'fact' });
  }
  // factsOnly=true：只放长期事实，小结/大结/世界大事/纪要都不进池（召回与索引都只针对长期事实）
  if (!factsOnly) {
    for (const t of src.largeSummaries ?? []) out.push({ key: hashKey('large|' + t), text: t, body: t, kind: 'large' });
    for (const t of src.smallSummaries ?? []) out.push({ key: hashKey('small|' + t), text: t, body: t, kind: 'small' });
    for (const e of src.worldEvents ?? []) { const t = `${e.time}@${e.location} ${e.desc}`.trim(); out.push({ key: hashKey('event|' + t), text: t, body: t, kind: 'event' }); }
    for (const c of src.chronicleRows ?? []) {
      const t = `${c.time}@${c.location} ${c.text}`.trim();
      if (c.text) out.push({ key: hashKey('chron|' + t), text: t, body: t, kind: 'chron' });
    }
  }
  // 超上限时保留尾部（较近期）；默认上限远大于常见池大小，一般不触发
  return out.length > maxItems ? out.slice(out.length - maxItems) : out;
}
