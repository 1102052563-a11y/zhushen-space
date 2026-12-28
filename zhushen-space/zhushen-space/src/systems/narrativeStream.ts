import { finishReason, isModelServiceError, serviceErrorReason, trackFinish } from './completionStatus';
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
export function hasNarrativeReasoning(protocol: ApiProtocol, data: any): boolean {
  if (protocol === 'gemini') {
    const parts = data?.candidates?.[0]?.content?.parts;
    return Array.isArray(parts) && parts.some(part => part?.thought === true);
  }
  if (protocol === 'anthropic') {
    return data?.content_block?.type === 'thinking' || data?.content_block?.type === 'redacted_thinking'
      || data?.delta?.type === 'thinking_delta' || !!data?.delta?.thinking
      || (Array.isArray(data?.content) && data.content.some((block: { type?: string }) =>
        block?.type === 'thinking' || block?.type === 'redacted_thinking'));
  }
  const choice = data?.choices?.[0];
  const part = choice?.delta ?? choice?.message;
  return !!(part?.reasoning_content || part?.reasoning || part?.reasoning_details?.length);
}

/** 只区分有新内容与空等。心跳、计费包、断流均不会触发重发或更换模型。 */
export function streamSilence(signal: AbortSignal, notify: (quiet: boolean) => void) {
  const limit = 45_000;
  let last = Date.now();
  let quiet = false;
  let stopped = false;
  let timer = setTimeout(check, limit);
  function check() {
    if (stopped || signal.aborted) return;
    const remaining = limit - (Date.now() - last);
    if (remaining > 0) timer = setTimeout(check, remaining);
    else { quiet = true; notify(true); }
  }
  return {
    progress() {
      if (stopped || signal.aborted) return;
      last = Date.now();
      if (!quiet) return;
      quiet = false;
      timer = setTimeout(check, limit);
      notify(false);
    },
    dispose() { stopped = true; clearTimeout(timer); },
  };
}

/** 逐行累积原文，每 100 ms 最多展示一次。终态由调用者统一清洗并结算，不补发旧预览。 */
export async function readNarrativeStream(
  body: ReadableStream<Uint8Array>, protocol: ApiProtocol, signal: AbortSignal,
  preview?: (text: string) => void,
  onUsage?: (usage: ApiUsage) => void,
  observe?: { onQuiet?: (quiet: boolean) => void; finish?: (reason: string) => void; timing?: NarrativeTimer; onReasoning?: () => void; capture?: (text: string) => void },
) {
  const monitor = observe?.onQuiet && streamSilence(signal, observe.onQuiet);
  let accumulated = '';
  let finish: string | undefined;
  let usage: ApiUsage | undefined;
  let reasoning: 'none' | 'active' | 'ended' = 'none';
  const reasoningOnly = () => reasoning !== 'none' && !accumulated.trim();
  let serviceError: Error | undefined;
  let thinkingBlock: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextPreview = 0;
  function onLine(line: string) {
    // 完整行在 onChunk 之前交付，同一片里的推理事件也要先登记首包。
    observe?.timing?.firstByte();
    const trimmed = line.trim();
    const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
    if (!payload.startsWith('{')) {
      if (isModelServiceError(payload) && !accumulated.trim()) {
        observe?.capture?.(payload);
        serviceError = new Error(serviceErrorReason.story);
        throw serviceError;
      }
      return;
    }
    let delta: string;
    let data;
    try {
      data = JSON.parse(payload);
      finish = trackFinish(finish, finishReason(data));
      if (onUsage && (data?.usage || data?.message?.usage || data?.usageMetadata)) {
        usage = narrativeUsage(data, usage);
        if (usage) onUsage(usage);
      }
      delta = String(extractStreamDelta(protocol, data) ?? '');
    }
    catch { return; } // 兼容不完整或非 JSON 的心跳，不能把协议片段当成模型回复。
    if (data?.error) {
      serviceError = new Error(String(data.error.message || (typeof data.error === 'string' && data.error) || '正文流返回错误事件'));
      throw serviceError;
    }
    const reasoningChunk = hasNarrativeReasoning(protocol, data);
    if (delta.trim() || reasoningChunk) monitor?.progress();
    if (reasoning === 'none' && reasoningChunk) {
      reasoning = 'active';
      if (protocol === 'anthropic') thinkingBlock = data.index;
      observe?.timing?.reasoning();
      if (!accumulated.trim()) observe?.onReasoning?.();
    }
    // Anthropic 按同一个推理块的 stop 计时。其他流可在同一分片从推理切换到正文。
    // 心跳、空白、usage 或直接断流均不能证明推理已经结束。
    if (reasoning === 'active' && (delta.trim() ||
      (protocol === 'anthropic' && data?.type === 'content_block_stop' && data.index === thinkingBlock))) {
      reasoning = 'ended';
      observe?.timing?.reasoningEnd();
    }
    if (!delta) return;
    accumulated += delta;
    if (delta.trim()) observe?.capture?.(accumulated);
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
    await readStreamLines(body, { signal, onLine, onDone: () => { finish = trackFinish(finish, 'done'); },
      onChunk: () => observe?.timing?.firstByte() });
    observe?.finish?.(finish ?? 'no_marker');
    return { accumulated, aborted: signal.aborted, ...(!signal.aborted && reasoningOnly() && { reasoningOnly: true }) };
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
      return { accumulated, aborted: true };
    }
    if (serviceError) throw serviceError;
    if (isModelServiceError(accumulated)) throw new Error(serviceErrorReason.story);
    if (reasoningOnly()) {
      throw new Error('正文流中断，仅收到推理，未收到正文。' + (error instanceof Error ? error.message : ''));
    }
    throw error;
  } finally {
    monitor?.dispose();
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
