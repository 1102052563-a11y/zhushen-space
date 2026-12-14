import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import type { Channel } from '@tauri-apps/api/core';
import { modelFetch } from './network';
import { modelTasks } from './modelTasks';
import { apiChatFallback, fetchWithProxy } from '../systems/apiChat';
import { requestModels } from '../systems/requestModels';
import { runAgentNarrative } from '../systems/agent/agentRuntime';

interface Args {
  request: { url: string; method: string; headers: Record<string, string>; body: string };
  events: Channel<unknown>;
}
const api = { baseUrl: 'https://model.test/v1', apiKey: 'fake', modelId: 'local', temperature: 0.5, maxTokens: 400, topP: 1 };
const head = (status = 200, type = 'application/json') => ({ status, headers: { 'content-type': type } });
const encode = (text: string) => new TextEncoder().encode(text);
function json(events: Channel<unknown>, data: unknown, status = 200) {
  events.onmessage(head(status));
  events.onmessage(encode(JSON.stringify(data)).buffer);
  events.onmessage({ done: true });
}

beforeEach(() => {
  vi.stubGlobal('window', { crypto: globalThis.crypto });
  vi.stubGlobal('isTauri', true);
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  clearMocks();
  vi.unstubAllGlobals();
});

describe('桌面模型网络', () => {
  it('原生请求失败不转发给网页网关', async () => {
    mockIPC(() => { throw new Error('用户拒绝'); });
    await expect(fetchWithProxy(api.baseUrl)).rejects.toThrow('用户拒绝');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('Web 和本地静态资源保持原路径', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('ok'));
    await modelFetch('/presets/example.json');
    vi.stubGlobal('isTauri', false);
    await modelFetch(api.baseUrl);
    expect(vi.mocked(fetch).mock.calls.map(call => call[0])).toEqual(['/presets/example.json', api.baseUrl]);
  });

  it('拒绝绕开桌面授权的模糊地址和文件协议', async () => {
    for (const url of ['//model.test/llm', '\\\\model.test\\llm', 'file:///C:/test']) {
      await expect(modelFetch(url)).rejects.toThrow('HTTP');
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('模型列表保留协议头与第一个 Key', async () => {
    mockIPC((cmd, args) => {
      const { request, events } = args as unknown as Args;
      expect(cmd).toBe('model_http');
      expect(request.method).toBe('GET');
      expect(request.url).toMatch(/\/models$/);
      expect(request.headers['x-api-key']).toBe('first');
      json(events, { data: [{ id: 'model' }] });
    });
    const res = await requestModels({ ...api, apiKey: 'first,second', protocol: 'anthropic' });
    expect(await res.json()).toEqual({ data: [{ id: 'model' }] });
  });

  it('演化请求收到 429 后轮换 Key，跨分片还原中文 SSE', async () => {
    const auth: string[] = [];
    mockIPC((_, args) => {
      const { request, events } = args as unknown as Args;
      auth.push(request.headers.authorization);
      expect(JSON.parse(request.body).stream).toBe(true);
      if (auth.length === 1) return json(events, { error: 'limit' }, 429);
      events.onmessage(head(200, 'text/event-stream'));
      const bytes = encode('data: {"choices":[{"delta":{"content":"进度"}}]}\n\ndata: [DONE]\n\n');
      const offset = bytes.indexOf(0xe8) + 1;
      expect(offset).toBeGreaterThan(0);
      events.onmessage(bytes.slice(0, offset).buffer);
      events.onmessage(bytes.slice(offset).buffer);
      events.onmessage({ done: true });
    });
    const onDelta = vi.fn();
    const result = await apiChatFallback([{ ...api, apiKey: 'first,second' }], [{ role: 'user', content: '测试' }], { onDelta, timeoutMs: 1000 });
    expect(auth).toEqual(['Bearer first', 'Bearer second']);
    expect(onDelta).toHaveBeenCalledWith('进度');
    expect(result.content).toBe('进度');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('Agent 用默认传输接收工具调用并完成提交', async () => {
    mockIPC((_, args) => {
      const { request, events } = args as unknown as Args;
      expect(request.url).toBe(api.baseUrl + '/chat/completions');
      expect(JSON.parse(request.body).tools.length).toBeGreaterThan(0);
      const call = (name: string, data = {}) => ({ id: name, type: 'function', function: { name, arguments: JSON.stringify(data) } });
      json(events, { choices: [{ message: { tool_calls: [
        call('workspace_write_file', { path: 'output/main.md', content: '已生成正文' }),
        call('workspace_commit'), call('workspace_finish'),
      ] } }] });
    });
    const result = await runAgentNarrative({
      baseMessages: [{ role: 'user', content: '行动' }], chain: [api], signal: new AbortController().signal,
      inputs: { userText: '行动', history: [], wbHits: [] },
      settings: { enabled: true, protocol: 'native', maxRounds: 3, maxToolCalls: 10, toolToggles: {}, useTextApi: false },
    });
    expect(result.status).toBe('completed');
    expect(result.narrative).toBe('已生成正文');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('注册未完成时中止，会在确认后通知 Rust', async () => {
    const ctrl = new AbortController();
    const canceled = vi.fn();
    let confirm!: () => void;
    let id: number | undefined;
    mockIPC((cmd, args) => {
      if (cmd === 'cancel_model_http') return canceled(args);
      id = (args as unknown as Args).events.id;
      return new Promise<void>(resolve => { confirm = resolve; });
    });
    const response = modelFetch(api.baseUrl, { signal: ctrl.signal });
    ctrl.abort();
    await expect(response).rejects.toMatchObject({ name: 'AbortError' });
    expect(canceled).not.toHaveBeenCalled();
    confirm();
    await vi.waitFor(() => expect(canceled).toHaveBeenCalledWith({ id }));
  });

  it('入队订阅者同步中止时不会留下未交给 Rust 的 Channel', async () => {
    const ctrl = new AbortController();
    const invoke = vi.fn();
    mockIPC(invoke);
    const runtime = (window as unknown as { __TAURI_INTERNALS__: { callbacks: Map<number, unknown> } }).__TAURI_INTERNALS__;
    const unsubscribe = modelTasks.subscribe(() => ctrl.abort());
    try {
      await expect(modelFetch(api.baseUrl, { signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' });
      expect(runtime.callbacks.size).toBe(0);
      expect(invoke).not.toHaveBeenCalled();
      expect(modelTasks.snapshot()[0].stage).toBe('cancelled');
    } finally {
      unsubscribe();
    }
  });

  it('注册时收到阶段回调并中止，只在登记成功后取消一次', async () => {
    const ctrl = new AbortController();
    const cancelled = vi.fn();
    let confirm!: () => void;
    mockIPC((cmd, args) => {
      if (cmd === 'cancel_model_http') return cancelled(args);
      const { events } = args as unknown as Args;
      events.onmessage({ stage: 'running' });
      events.onmessage(head());
      events.onmessage({ done: true });
      return new Promise<void>(resolve => { confirm = resolve; });
    });
    const response = modelFetch(api.baseUrl, { signal: ctrl.signal }, {
      kind: 'background', onStage: () => ctrl.abort(),
    });
    await expect(response).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).not.toHaveBeenCalled();
    confirm();
    await vi.waitFor(() => expect(cancelled).toHaveBeenCalledTimes(1));
  });

  it('流中途出错时向读取者报错，主动取消只影响对应连接', async () => {
    const channels: Channel<unknown>[] = [];
    const canceled = vi.fn();
    mockIPC((cmd, args) => {
      if (cmd === 'cancel_model_http') return canceled(args);
      const { events } = args as unknown as Args;
      channels.push(events);
      events.onmessage(head());
    });
    const a = await modelFetch(api.baseUrl);
    const b = await modelFetch(api.baseUrl);
    const c = await modelFetch(api.baseUrl);
    await a.body!.cancel();
    channels[1].onmessage({ error: '断开' });
    await expect(b.text()).rejects.toThrow('断开');
    channels[2].onmessage(new Uint8Array([0, 255, 128, 9]).buffer);
    channels[2].onmessage({ done: true });
    expect(new Uint8Array(await c.arrayBuffer())).toEqual(new Uint8Array([0, 255, 128, 9]));
    expect(canceled).toHaveBeenCalledTimes(1);
    expect(canceled).toHaveBeenCalledWith({ id: channels[0].id });
  });
});
