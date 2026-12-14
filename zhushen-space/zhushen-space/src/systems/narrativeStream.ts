import { extractStreamDelta, type ApiProtocol } from './apiUrl';
import { collapseRunaway } from './collapseRunaway';
import { readStreamLines } from './streamLines';

const PREVIEW_MS = 100;

/** 逐行累积原文，每 100 ms 最多展示一次。终态由调用者统一清洗并结算，不补发旧预览。 */
export async function readNarrativeStream(
  body: ReadableStream<Uint8Array>, protocol: ApiProtocol, signal: AbortSignal,
  preview?: (text: string) => void,
) {
  let accumulated = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextPreview = 0;
  function onLine(line: string) {
    const trimmed = line.trim();
    const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
    if (!payload.startsWith('{')) return;
    let delta: string;
    try { delta = String(extractStreamDelta(protocol, JSON.parse(payload)) ?? ''); }
    catch { return; } // 兼容不完整或非 JSON 的心跳
    if (!delta) return;
    accumulated += delta;
    // 仅预检末尾，遇到失控复读才折叠全文，避免每段正文都做全量正则。
    if (accumulated.length > 64 && /(.{1,8}?)\1{7,}$/s.test(accumulated.slice(-128))) {
      accumulated = collapseRunaway(accumulated);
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
    await readStreamLines(body, { signal, onLine });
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
