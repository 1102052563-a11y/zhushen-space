type Interruption = 'disconnect' | 'unconfirmed';
const checks = new WeakMap<Response, () => Interruption | undefined>();

/** Call after reading the plugin response, including when reading failed. */
export function storyInterruption(response: Response): Interruption | undefined {
  return checks.get(response)?.();
}

// The plugin can salvage a partial response and append its own stop and [DONE].
// Observe the original wire bytes before transfer. Never tee or buffer the story.
export function observeStoryStream(source: ReadableStream<Uint8Array>, signal: AbortSignal, sse: boolean) {
  const reader = source.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let terminal = false;
  let closed = false;
  let interruption: Interruption | undefined;

  function inspect(line: string) {
    const text = line.trim();
    if (text.startsWith('data:')) sse = true;
    const data = text.startsWith('data:') ? text.slice(5).trim() : text;
    if (data === '[DONE]') { terminal = true; return; }
    if (!data.startsWith('{') || !data.includes('finish_reason')) return;
    try {
      const reason = JSON.parse(data)?.choices?.[0]?.finish_reason;
      if (typeof reason === 'string' && reason.trim()) terminal = true;
    } catch { /* Incomplete frames and quoted markers do not end a stream. */ }
  }

  function scan(chunk?: Uint8Array) {
    if (terminal) return;
    const text = decoder.decode(chunk, { stream: !!chunk });
    let start = 0;
    for (const match of text.matchAll(/[\r\n]/g)) {
      inspect(pending + text.slice(start, match.index));
      pending = '';
      if (terminal) return;
      start = match.index + 1;
    }
    pending += text.slice(start);
    if (!chunk) inspect(pending);
  }

  function finish(reason: Interruption) {
    closed = true;
    signal.removeEventListener('abort', abort);
    scan();
    pending = '';
    if (!terminal && (reason === 'disconnect' || sse)) interruption = reason;
  }
  function cancel(reason?: unknown) {
    if (closed) return;
    finish('disconnect');
    void reader.cancel(reason).catch(() => {});
    reader.releaseLock();
  }
  let output: ReadableStreamDefaultController<Uint8Array>;
  function stop(reason?: unknown) {
    if (closed) return;
    cancel(reason);
    output.close();
  }
  function abort() { stop(signal.reason); }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller;
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    },
    async pull(controller) {
      if (closed) { controller.close(); return; }
      try {
        const { done, value } = await reader.read();
        if (closed) return;
        if (done) {
          finish('unconfirmed');
          reader.releaseLock();
          controller.close();
        } else {
          scan(value);
          controller.enqueue(value);
        }
      } catch (error) {
        if (closed) return;
        finish('disconnect');
        reader.releaseLock();
        if (terminal) controller.close();
        else controller.error(error);
      }
    },
    cancel,
  }, { highWaterMark: 0 });
  function attach(response: Response) {
    checks.set(response, () => {
      // A plugin may return a shortened stream before its cancel crosses the port.
      if (!closed) stop(terminal ? 'done' : undefined);
      return signal.aborted ? undefined : interruption;
    });
  }
  return { body, attach, cancel: stop };
}
