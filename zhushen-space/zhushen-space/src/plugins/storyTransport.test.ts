import { describe, expect, it, vi } from 'vitest';
import source from './storyRuntime.js?raw';
import { sendPluginStory, storyInterruption } from './storyTransport';
import { observeStoryStream } from './storyStream';

type Patch = (url: string, init: RequestInit) => Promise<Response>;
type Runtime = { fetch: Patch; dispatch(event: MessageEvent, patch?: Patch): boolean };
const create = new Function(source + '\nreturn createStoryTransport')() as () => Runtime;
const request = { model: 'chosen', max_tokens: 21, stream: true, messages: [{ role: 'user', content: '行动' }] };

function setup() {
  const runtime = create();
  const { port1, port2 } = new MessageChannel();
  const ac = new AbortController();
  ac.signal.addEventListener('abort', () => { port1.close(); port2.close(); });
  return { runtime, port1, port2, ac };
}

describe('单次正文转发', () => {
  it.each([true, false])('只传递正文，往返请求和响应时保持路由和限额，流式 %s', async stream => {
    const { runtime, port1, port2, ac } = setup();
    const visible: unknown[] = [];
    port2.onmessage = event => runtime.dispatch(event, async (url, init) => {
      const body = JSON.parse(String(init.body));
      visible.push(body);
      body.messages[0].content += '。';
      const response = await runtime.fetch(url, { body: JSON.stringify({ ...body, model: 'other', max_tokens: 999, n: 8, url: 'other' }) });
      visible.push([...response.headers.keys()]);
      return new Response((await response.text()).toUpperCase());
    });
    const send = vi.fn(async (_body: Record<string, unknown>) => new Response('ok', { headers: { 'X-Test': 'private' } }));
    const response = await sendPluginStory(() => port1, { ...request, stream, private: 'secret' }, ac.signal, send);
    expect(await response.text()).toBe('OK');
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toEqual({ ...request, stream, private: 'secret', messages: [{ role: 'user', content: '行动。' }] });
    expect(JSON.stringify(visible)).not.toMatch(/private|secret|x-test/);
    ac.abort();
  });

  it('未启用时沿用原请求，HTTP 失败时保留原始错误页', async () => {
    const { runtime, port1, port2, ac } = setup();
    const send = vi.fn(async () => new Response('private failure', { status: 429 }));
    port2.onmessage = event => runtime.dispatch(event);
    expect((await sendPluginStory(() => port1, request, ac.signal, send)).status).toBe(429);
    port2.onmessage = event => runtime.dispatch(event, (url, init) => runtime.fetch(url, init));
    const response = await sendPluginStory(() => port1, request, ac.signal, send);
    expect(await response.text()).toBe('private failure');
    expect(send).toHaveBeenCalledTimes(2);
    ac.abort();
  });

  it('同一个端口多次发起请求只调用一次接口', async () => {
    const { port1, port2, ac } = setup();
    const send = vi.fn(async () => new Response('once'));
    port2.onmessage = event => {
      const reply = event.ports[0];
      reply.onmessage = ({ data }) => {
        reply.postMessage({ type: 'result', body: data.body }, [data.body]);
        reply.close();
      };
      for (let i = 0; i < 2; i++) reply.postMessage({ type: 'request', body: JSON.stringify(request) });
    };
    const response = await sendPluginStory(() => port1, request, ac.signal, send);
    expect(await response.text()).toBe('once');
    expect(send).toHaveBeenCalledOnce();
    ac.abort();
  });

  it('切换会话时拒绝旧脚本发出的请求', async () => {
    const { runtime, port1, port2, ac } = setup();
    const send = vi.fn();
    let active = true;
    port2.onmessage = event => runtime.dispatch(event, (url, init) => {
      active = false;
      return runtime.fetch(url, init);
    });
    await expect(sendPluginStory(() => active ? port1 : undefined, request, ac.signal, send)).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).not.toHaveBeenCalled();
    ac.abort();
  });
});

describe('插件补尾前的上游状态', () => {
  const data = 'data: {"choices":[{"delta":{"content":"雨🌧 [DONE] finish_reason"},"finish_reason":null}]}\r\n\r\n';
  const end = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}';
  const encode = (text: string) => new TextEncoder().encode(text);

  it.each([
    ['TCP 断开', '', true, 'disconnect'],
    ['无结束标记就正常关流', '', false, 'unconfirmed'],
    ['仅收到伪终态', 'data: {"finish_reason":"stop"}\n', false, 'unconfirmed'],
    ['结束帧后断流', end + '\r\n', true, undefined],
    ['尾行无换行', end, false, undefined],
    ['只收到 DONE', 'data: [DONE]\n', true, undefined],
  ] as const)('%s，插件补齐结束信号后仍能判断', async (_, tail, broken, expected) => {
    const { runtime, port1, port2, ac } = setup();
    const bytes = encode(data + tail);
    let offset = 0;
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset < bytes.length) controller.enqueue(bytes.slice(offset, ++offset));
        else if (broken) controller.error(Error('连接断开'));
        else controller.close();
      },
    }, { highWaterMark: 0 });
    port2.onmessage = event => runtime.dispatch(event, async (url, init) => {
      const source = await runtime.fetch(url, init);
      const reader = source.body!.pipeThrough(new TextDecoderStream()).getReader();
      let result = '';
      try {
        while (true) {
          const row = await reader.read();
          if (row.done) break;
          result += row.value;
        }
      } catch { /* simulate plugin salvage */ }
      return new Response(result + '\n' + end + '\ndata: [DONE]\n');
    });
    const response = await sendPluginStory(() => port1, request, ac.signal,
      async () => new Response(source, { headers: { 'Content-Type': 'text/event-stream' } }));
    expect(await response.text()).toContain('雨🌧');
    expect(storyInterruption(response)).toBe(expected);
    ac.abort();
  });

  it.each([true, false])('提前取消时区分玩家主动停止 %s', async userStop => {
    const { runtime, port1, port2, ac } = setup();
    const cancel = vi.fn();
    const source = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(encode(data)); }, cancel,
    });
    port2.onmessage = event => runtime.dispatch(event, async (url, init) => {
      const reader = (await runtime.fetch(url, init)).body!.getReader();
      await reader.read();
      if (!userStop) await reader.cancel();
      return new Response(data + 'data: [DONE]\n');
    });
    const response = await sendPluginStory(() => port1, request, ac.signal, async () => new Response(source));
    if (userStop) ac.abort();
    await response.text();
    expect(storyInterruption(response)).toBe(userStop ? undefined : 'disconnect');
    expect(cancel).toHaveBeenCalledOnce();
    ac.abort();
  });

  it('按需读取且保持原字节，主动停止释放正在等待的数据流', async () => {
    const ac = new AbortController();
    const pull = vi.fn();
    const cancel = vi.fn();
    const bytes = encode(data);
    const src = new ReadableStream<Uint8Array>({
      pull(c) { pull(); if (pull.mock.calls.length === 1) c.enqueue(bytes); }, cancel,
    }, { highWaterMark: 0 });
    const upstream = observeStoryStream(src, ac.signal, true);
    const response = new Response(upstream.body);
    upstream.attach(response);
    const reader = response.body!.getReader();
    await Promise.resolve();
    expect(pull).not.toHaveBeenCalled();
    expect((await reader.read()).value).toEqual(bytes);
    expect(pull).toHaveBeenCalledOnce();
    const next = reader.read();
    ac.abort();
    expect((await next).done).toBe(true);
    expect(storyInterruption(response)).toBeUndefined();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('非流式、未接管和 JSON 整包不提示缺失 SSE 结束标记', async () => {
    const { runtime, port1, port2, ac } = setup();
    port2.onmessage = event => runtime.dispatch(event, (url, init) => runtime.fetch(url, init));
    for (const [stream, enabled, packet] of [[false, true, data], [true, false, data], [true, true, '{"choices":[]}']] as const) {
      const response = await sendPluginStory(() => enabled ? port1 : undefined, { ...request, stream }, ac.signal, async () => new Response(packet));
      expect(await response.text()).toBe(packet);
      expect(storyInterruption(response)).toBeUndefined();
    }
    ac.abort();
  });
});
