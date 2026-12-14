/* Worker 与主线程共用同一份定长候选集算法。只传向量和本地索引名，不传查询原文、API 配置或文本块。 */
export interface NovelMatrix {
  name: string;
  dim: number;
  vectors: Int8Array;
}

export interface NovelCandidate { name: string; id: number; score: number }

export function searchMatrices(query: Float32Array, group: NovelMatrix[], topK: number, threshold: number): NovelCandidate[] {
  const hits: NovelCandidate[] = [];
  // 与原逻辑相同，每组先取 3 倍候选，合并后再做卷数过滤和字数限制。面板的 topK 上限为 20。
  const limit = Math.max(1, Math.floor(topK) || 1) * 3;
  const inv = 1 / 127;
  for (const { name, dim, vectors } of group) {
    if (!dim || query.length !== dim || vectors.length % dim !== 0) continue;
    for (let off = 0; off < vectors.length; off += dim) {
      let dot = 0;
      for (let k = 0; k < dim; k++) dot += query[k] * vectors[off + k];
      const score = dot * inv;
      if (!(score >= threshold) || (hits.length === limit && score <= hits[limit - 1].score)) continue;

      // 二分找最后一个同分项之后的位置。同分保持索引顺序和行序，无需为所有阈值命中的行分配对象。
      let lo = 0, hi = hits.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (hits[mid].score >= score) lo = mid + 1;
        else hi = mid;
      }
      hits.splice(lo, 0, { name, id: off / dim, score });
      if (hits.length > limit) hits.pop();
    }
  }
  return hits;
}

export type NovelWorkerRequest =
  | { kind: 'drop'; names: string[] }
  | { kind: 'search'; id: number; names: string[]; load: NovelMatrix[]; query: Float32Array; topK: number; threshold: number };
export type NovelWorkerResult = { id: number; hits: NovelCandidate[] };

export function createNovelWorkerHandler() {
  const indexes = new Map<string, NovelMatrix>();
  return (request: NovelWorkerRequest): NovelWorkerResult | undefined => {
    if (request.kind === 'drop') {
      for (const name of request.names) indexes.delete(name);
      return;
    }
    const { id, query, topK, threshold } = request;
    for (const index of request.load) indexes.set(index.name, index);
    const group = request.names.map(name => {
      const index = indexes.get(name);
      if (!index) throw new Error('工作线程丢失向量索引');
      return index;
    });
    return { id, hits: searchMatrices(query, group, topK, threshold) };
  };
}
