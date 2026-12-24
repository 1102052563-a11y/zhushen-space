import { extractStreamDelta, type ApiProtocol } from './apiUrl';
import { collapseRunaway } from './collapseRunaway';
import { readStreamLines } from './streamLines';

import { normApiUsage, type ApiUsage } from './apiDebugLog';
import type { NarrativeTimer } from './narrativeTiming';

const PREVIEW_MS = 100;

/** 兼容一次性响应、仅含 usage 的流末包，以及分开发送输入和输出计数的事件。 */
export function narrativeUsage(data: any, previous?: ApiUsage): ApiUsage | undefined {
  const next = normApiUsage(data?.usage ?? data?.message?.usage ?? data?.usageMetadata);
  if (!next) return previous;
  const prompt = next.prompt ?? previous?.prompt;
  const completion = next.completion ?? previous?.completion;
  const total = next.total ?? (prompt !== undefined && completion !== undefined ? prompt + completion : undefined);
  return { prompt, completion, total };
}

/** 非流式仍按 Response.text() 解码。首包取返回体的第一个分片，避免误记为收到响应头或读完全文。 */
export async function readNarrativeText(response: Response, timing: NarrativeTimer): Promise<string> {
  if (!response.body) return response.text();
  const observed = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (chunk.byteLength) timing.firstByte();
      controller.enqueue(chunk);
    },
  }));
  return new Response(observed).text();
}

/** 只识别独立推理事件，不拼接推理文本。正文内的 think 标签由显示层区分。 */
function hasReasoning(protocol: ApiProtocol, data: any): boolean {
  if (protocol === 'gemini') {
    const parts = data?.candidates?.[0]?.content?.parts;
    return Array.isArray(parts) && parts.some(part => part?.thought === true);
  }
  if (protocol === 'anthropic') {
    return data?.content_block?.type === 'thinking' || data?.content_block?.type === 'redacted_thinking'
      || data?.delta?.type === 'thinking_delta' || !!data?.delta?.thinking;
  }
  const choice = data?.choices?.[0];
  const part = choice?.delta ?? choice?.message;
  return !!(part?.reasoning_content || part?.reasoning || part?.reasoning_details?.length);
}

/** 逐行累积原文，每 100 ms 最多展示一次。终态由调用者统一清洗并结算，不补发旧预览。 */
export async function readNarrativeStream(
  body: ReadableStream<Uint8Array>, protocol: ApiProtocol, signal: AbortSignal,
  preview?: (text: string) => void,
  onUsage?: (usage: ApiUsage) => void,
  observe?: { timing?: NarrativeTimer; onReasoning?: () => void; capture?: (text: string) => void },
) {
  let accumulated = '';
  let usage: ApiUsage | undefined;
  let reasoning: 'none' | 'active' | 'ended' = 'none';
  let thinkingBlock: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextPreview = 0;
  function onLine(line: string) {
    // 完整行在 onChunk 之前交付，同一片里的推理事件也要先登记首包。
    observe?.timing?.firstByte();
    const trimmed = line.trim();
    const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
    if (!payload.startsWith('{')) {
      if (!accumulated && payload && payload !== '[DONE]' && !payload.startsWith(':')) observe?.capture?.(payload);
      return;
    }
    let delta: string;
    let data;
    try {
      data = JSON.parse(payload);
      if (onUsage && (data?.usage || data?.message?.usage || data?.usageMetadata)) {
        usage = narrativeUsage(data, usage);
        if (usage) onUsage(usage);
      }
      delta = String(extractStreamDelta(protocol, data) ?? '');
    }
    catch { if (!accumulated) observe?.capture?.(payload); return; } // 兼容不完整或非 JSON 的心跳
    if (data?.error) {
      observe?.capture?.(accumulated ? accumulated + '\n' + payload : payload);
      throw new Error(String(data.error.message || '正文流返回错误事件'));
    }
    if (observe && reasoning === 'none' && hasReasoning(protocol, data)) {
      reasoning = 'active';
      if (protocol === 'anthropic') thinkingBlock = data.index;
      observe.timing?.reasoning();
      if (!accumulated.trim()) observe.onReasoning?.();
    }
    // Anthropic 按同一个推理块的 stop 计时。其他流可在同一分片从推理切换到正文。
    // 心跳、空白、usage 或直接断流均不能证明推理已经结束。
    if (reasoning === 'active' && (delta.trim() ||
      (protocol === 'anthropic' && data?.type === 'content_block_stop' && data.index === thinkingBlock))) {
      reasoning = 'ended';
      observe?.timing?.reasoningEnd();
    }
    if (!delta) {
      if (!accumulated && !data?.usage && !data?.usageMetadata) observe?.capture?.(payload);
      return;
    }
    accumulated += delta;
    observe?.capture?.(accumulated);
    // 不能折叠更新块里的连续数字、编号或字符串，流式断点可恰好落在这些值中间。
    if (accumulated.length > 64 && /(.{1,8}?)\1{7,}$/s.test(accumulated.slice(-128))) {
      const block = accumulated.search(/<(?:UpdateVariable|Analysis|JSONPatch)\b/i);
      if (block < 0) accumulated = collapseRunaway(accumulated);
      else accumulated = collapseRunaway(accumulated.slice(0, block)) + accumulated.slice(block);
    }
    if (!preview || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (signal.aborted) return;
      nextPreview = Date.now() + PREVIEW_MS;
      preview(accumulated);
    }, Math.max(0, nextPreview - Date.now()));
  }
  try {
    // 首片可能只有半行、空行或心跳。
    await readStreamLines(body, { signal, onLine, onChunk: () => observe?.timing?.firstByte() });
    return { accumulated, aborted: signal.aborted };
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
      return { accumulated, aborted: true };
    }
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 预览通常只动末条。后台任务已追加消息时仍按 id 定位，保留图片等并发写入的字段。 */
export function updatePreview<T extends { id: number; content: string; think?: string }>(
  messages: T[], id: number, content: string, think?: string,
): T[] {
  const tail = messages.length - 1;
  const idx = messages[tail]?.id === id ? tail : messages.findIndex(m => m.id === id);
  if (idx < 0) return messages;
  const prior = messages[idx];
  if (prior.content === content && prior.think === think) return messages;
  const next = messages.slice();
  next[idx] = { ...prior, content, think };
  return next;
}
