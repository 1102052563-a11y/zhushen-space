/** 可选、每次请求独立的引文收集器。只读协议字段，不解析模型写出的 URL。 */
export interface SourceNote {
  url: string;
  title?: string;
  segments?: string[];
}

function shortText(value: unknown, n: number) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0,n) : '';
}

export class WebCitations {
  private notes = new Map<string, SourceNote>();
  private add(value: unknown, title?: unknown): SourceNote | undefined {
    if (typeof value !== 'string' || value.length > 4096 || !/^https?:\/\//i.test(value)) return;
    try {
      const url = new URL(value);
      if (url.username || url.password || /^(?:localhost|127\.|\[::1\])/i.test(url.hostname)) return;
      if ([...url.searchParams.keys()].some(k => /^(?:api[-_]?key|access[-_]?token|key|token|authorization)$/i.test(k))) return;
      const old = this.notes.get(url.href);
      if (!old && this.notes.size >= 16) return;
      const note:SourceNote = old ?? { url: url.href };
      const label = shortText(title, 100);
      if (label) note.title = label;
      this.notes.set(url.href, note);
      return note;
    } catch { return; }
  }

  consume(data: any) {
    const candidate = data?.candidates?.[0];
    const grounding = candidate?.groundingMetadata ?? candidate?.grounding_metadata;
    const chunks = grounding?.groundingChunks ?? grounding?.grounding_chunks;
    if (Array.isArray(chunks)) {
      const entries = chunks.slice(0,128).map(c => this.add(c?.web?.uri, c?.web?.title));
      const supports = grounding?.groundingSupports ?? grounding?.grounding_supports;
      if (Array.isArray(supports)) for (const support of supports.slice(0,400)) {
        const indices = support?.groundingChunkIndices ?? support?.grounding_chunk_indices;
        const segment = shortText(support?.segment?.text, 160);
        if (!segment || !Array.isArray(indices)) continue;
        for (const index of indices.slice(0,32)) {
          const note = Number.isInteger(index) ? entries[index] : undefined;
          if (!note) continue;
          const spans = note.segments ??= [];
          if (spans.length < 10 && !spans.includes(segment)) spans.push(segment);
        }
      }
    }
    const choice = data?.choices?.[0];
    for (const list of [choice?.message?.annotations, choice?.delta?.annotations]) {
      if (Array.isArray(list)) for (const a of list) {
        if (a?.type === 'url_citation') {
          const citation = a.url_citation ?? a;
          this.add(citation.url, citation.title);
        }
      }
    }
    if (Array.isArray(data?.citations)) for (const c of data.citations) this.add(c?.url ?? c, c?.title);
    if (data?.delta?.citation?.type === 'web_search_result_location') this.add(data.delta.citation.url, data.delta.citation.title);
    if (Array.isArray(data?.content)) for (const block of data.content) {
      if (Array.isArray(block?.citations)) for (const c of block.citations) {
        if (c?.type === 'web_search_result_location') this.add(c.url, c.title);
      }
    }
  }

  result() {
    const sourceNotes = [...this.notes.values()].filter(note => note.title || note.segments?.length);
    return { sourceUrls: [...this.notes.keys()], ...(sourceNotes.length ? { sourceNotes } : {}) };
  }
}
