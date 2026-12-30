import { observeStoryStream } from './storyStream';
export { storyInterruption } from './storyStream';

type Body = Record<string, unknown>;
type Send = (body: Body) => Promise<Response>;

// The frame can only edit text and OpenAI function declarations. Routing,
// credentials, generation limits, and the actual HTTP call stay in the host.
function editedRequest(original: Body, raw: string): Body {
  const bad = Error('插件返回的正文请求格式无效。');
  if (typeof raw !== 'string' || raw.length > 16 * 1024 * 1024) throw bad;
  const { messages, tools, tool_choice, parallel_tool_calls, reasoning_effort } = JSON.parse(raw);
  if (!Array.isArray(messages) || !messages.length || messages.length > (original.messages as unknown[]).length + 100) throw bad;
  const body: Body = { ...original, messages: messages.map(m => {
    if (!m || !['system', 'assistant', 'user', 'tool'].includes(m.role) ||
        !(typeof m.content === 'string' || (m.role === 'assistant' && m.content == null && Array.isArray(m.tool_calls)))) throw bad;
    return { role: m.role, content: m.content, tool_calls: m.tool_calls, tool_call_id: m.tool_call_id, name: m.name };
  }) };
  if (tools != null) {
    if (!Array.isArray(tools) || !tools.every(t => t?.type === 'function' && typeof t.function?.name === 'string')) throw bad;
    body.tools = tools;
    if (tool_choice != null) body.tool_choice = tool_choice;
    if (typeof parallel_tool_calls === 'boolean') body.parallel_tool_calls = parallel_tool_calls;
  }
  if (typeof reasoning_effort === 'string') body.reasoning_effort = reasoning_effort;
  return body;
}

export async function sendPluginStory(portForTurn: () => MessagePort | undefined, original: Body, signal: AbortSignal, send: Send) {
  const port = portForTurn();
  if (!port || !Array.isArray(original.messages) || original.messages.some(m => typeof m.content !== 'string')) return send(original);
  signal.throwIfAborted();
  const { port1, port2 } = new MessageChannel();
  const { model, stream, max_tokens, reasoning_effort, messages } = original;
  const body = { model, stream, max_tokens, reasoning_effort, messages: messages.map(({ role, content }) => ({ role, content })) };
  return new Promise<Response>((resolve, reject) => {
    let sent = false;
    let closed = false;
    let mime = '';
    let upstream: ReturnType<typeof observeStoryStream> | undefined;
    let timer = setTimeout(() => fail(Error('插件处理正文请求超时。')), 30000);
    const cancel = () => fail(signal.reason);
    function finish() {
      closed = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      port1.close();
    }
    function fail(error: unknown) {
      if (closed) return;
      upstream?.cancel();
      port1.postMessage({ type: 'cancel' });
      finish();
      reject(error);
    }
    signal.addEventListener('abort', cancel, { once: true });
    port1.onmessageerror = () => fail(Error('无法接收插件正文。'));
    port1.onmessage = async ({ data }) => {
      try {
        if (portForTurn() !== port || signal.aborted) throw new DOMException('插件会话已切换', 'AbortError');
        if (sent && (data.type === 'request' || data.type === 'skip')) return;
        if (data.type === 'skip') {
          const result = send(original);
          finish();
          resolve(result);
        } else if (data.type === 'request') {
          sent = true;
          clearTimeout(timer);
          const response = await send(editedRequest(original, data.body));
          if (closed || portForTurn() !== port || signal.aborted) {
            void response.body?.cancel().catch(() => {});
            throw new DOMException('插件会话已切换', 'AbortError');
          }
          if (!response.ok || !response.body) {
            // Error pages can contain private details from the upstream proxy.
            port1.postMessage({ type: 'cancel' });
            finish();
            resolve(response);
            return;
          }
          const sse = !!response.headers.get('content-type')?.toLowerCase().includes('text/event-stream');
          mime = sse || stream ? 'text/event-stream' : 'application/json';
          timer = setTimeout(() => fail(Error('插件处理正文响应超时。')), stream ? 30000 : 300000);
          if (stream === true) upstream = observeStoryStream(response.body, signal, sse);
          const bytes = upstream?.body ?? response.body;
          port1.postMessage({ type: 'reply', mime, body: bytes }, [bytes]);
        } else if (data.type === 'result' && mime && data.body instanceof ReadableStream) {
          const result = new Response(data.body, { headers: { 'Content-Type': mime } });
          upstream?.attach(result);
          finish();
          resolve(result);
        } else throw Error('插件未能处理本轮正文。');
      } catch (error) { fail(error); }
    };
    try { port.postMessage({ action: 'story', body }, [port2]); }
    catch (error) { fail(error); }
  });
}
