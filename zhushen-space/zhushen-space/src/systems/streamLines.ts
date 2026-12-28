interface StreamCallbacks {
  /** 收到完整非空行时执行，保留原有 data: 前缀，协议字段由调用方处理。 */
  onLine: (line: string) => void;
  onDone?: () => void;
  /** 该块的所有完整行处理后执行。末行无换行符时，结束阶段会额外回调一次。 */
  onChunk?: (decoded: string) => void;
  signal?: AbortSignal;
}

/** SSE 与逐行 JSON 共用读取器，只缓存未完成的行。结束标记后立即释放连接。 */
export async function readStreamLines(
  body: ReadableStream<Uint8Array>, { onLine, onChunk, onDone, signal }: StreamCallbacks,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let finished = false;
  const cancel = (reason?: 'done') => {
    if (finished) return;
    finished = true;
    // 上游可能长时间保持连接，不能让关闭握手阻塞正文结算或停止操作。
    void reader.cancel(reason).catch(() => {});
  };
  const abort = () => cancel();
  const check = () => {
    if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
  };
  function emit(line: string): boolean {
    if (!line) return true;
    if (line.includes('[DONE]') && /^\s*(?:data:\s*)?\[DONE\]\s*$/.test(line)) { onDone?.(); return false; }
    onLine(line);
    check();
    return true;
  }
  signal?.addEventListener('abort', abort, { once: true });
  try {
    check();
    while (true) {
      const { done, value } = await reader.read();
      check();
      if (done) {
        finished = true;
        const tail = decoder.decode();
        if (pending || tail) {
          emit(pending + tail);
          onChunk?.(tail);
          check();
        }
        return;
      }
      const chunk = decoder.decode(value, { stream: true });
      // 只扫描新到的字节，避免超长 JSON 行在每次分片时被重新切分。
      let start = 0;
      const breaks = /\r\n?|\n/g;
      let match;
      while ((match = breaks.exec(chunk)) !== null) {
        const line = pending + chunk.slice(start, match.index);
        pending = '';
        start = breaks.lastIndex;
        if (!emit(line)) {
          cancel('done');
          onChunk?.(chunk.slice(0, start));
          check();
          return;
        }
      }
      pending += chunk.slice(start);
      onChunk?.(chunk);
      check();
    }
  } catch (error) {
    check();
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
    cancel();
    reader.releaseLock();
  }
}
