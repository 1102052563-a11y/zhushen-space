// Isolated frame. Each virtual ST request belongs to one host-initiated turn.
function createStoryTransport() {
  const pending = new Map();
  let serial = 0;
  function fetch(input, init) {
    const url = input?.url || String(input);
    const run = pending.get(url);
    if (!run) return window.fetch(input, init);
    pending.delete(url);
    return new Promise((resolve, reject) => {
      run.reject = reject;
      run.reply = ({ body, mime }) => resolve(new Response(body, { headers: { 'Content-Type': mime } }));
      run.port.postMessage({ type: 'request', body: init?.body });
    });
  }
  function dispatch(event, patchedFetch) {
    if (event.data?.action !== 'story') return false;
    const port = event.ports[0];
    if (!port) return true;
    if (!patchedFetch || patchedFetch === fetch) {
      port.postMessage({ type: 'skip' });
      port.close();
      return true;
    }
    const url = '/api/backends/chat-completions/generate?turn=' + ++serial;
    const controller = new AbortController();
    const run = { port };
    pending.set(url, run);
    port.onmessage = ({ data }) => {
      if (data.type === 'reply') run.reply?.(data);
      else {
        controller.abort();
        run.reject?.(controller.signal.reason);
      }
    };
    (async () => {
      try {
        const response = await patchedFetch(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...event.data.body, type: 'normal', chat_completion_source: 'custom' }),
          signal: controller.signal,
        });
        if (!response.ok || !response.body) throw Error('正文插件未返回内容');
        port.postMessage({ type: 'result', body: response.body }, [response.body]);
      } catch {
        port.postMessage({ type: 'error' });
      } finally {
        pending.delete(url);
        port.close();
      }
    })();
    return true;
  }
  return { fetch, dispatch };
}
