import { afterEach, expect, it, vi } from 'vitest';
import type { Channel } from '@tauri-apps/api/core';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useSettings } from '../store/settingsStore';
import { abortAllApiCalls, apiChatFallback } from '../systems/apiChat';
import { useApiDebugLog } from '../systems/apiDebugLog';
import { backgroundQueue } from '../systems/apiThrottle';
import { modelTasks, TASK_HISTORY_LIMIT } from './modelTasks';

// mockIPC 不会像 Rust 那样在丢弃 Channel 时发送结束帧。通过模拟帧走真实的 Channel 分派与注销。
type MockRuntime = {
  runCallback(id: number, frame: { index: number; message?: unknown; end?: boolean }): void;
  callbacks: Map<number, unknown>;
};
type Transfer = { request: { url: string }; events: Channel<unknown> };
const api = (host: string) => ({
  baseUrl: 'https://' + host + '.test/v1', apiKey: 'dummy-key', modelId: 'local',
  temperature: 0.5, topP: 1, maxTokens: 100,
});

afterEach(() => {
  abortAllApiCalls();
  modelTasks.clearHistory();
  clearMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('1000 次桌面流式调用覆盖成功、备用接口、断流、流中取消和排队取消，每组释放全部名额与监听', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { crypto: globalThis.crypto }));
  vi.stubGlobal('isTauri', true);
  vi.stubGlobal('fetch', vi.fn());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(useSettings, 'getState').mockReturnValue({
    ...useSettings.getState(), apiThrottle: { maxConcurrent: 2, minGapMs: 0 },
  });
  const opened = new Map<number, () => void>();
  let attempts = 0;
  let cancelled = 0;
  let peak = 0;
  mockIPC((cmd, args) => {
    if (cmd === 'cancel_model_http') {
      cancelled++;
      opened.get((args as { id: number }).id)!();
      return;
    }
    const { request, events } = args as unknown as Transfer;
    const host = new URL(request.url).hostname.split('.')[0];
    const { id } = events;
    const handler = events.onmessage;
    let index = 0;
    const send = (message: unknown) => runtime.runCallback(id, { index: index++, message });
    const close = () => {
      expect(events.onmessage).not.toBe(handler);
      runtime.runCallback(id, { index, end: true });
      opened.delete(id);
    };
    attempts++;
    opened.set(id, close);
    peak = Math.max(peak, opened.size);
    send({ stage: 'queued' });
    send({ stage: 'running' });
    send({ status: 200, headers: { 'content-type': 'text/event-stream' } });
    const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"' + host + '中文"}}]}\n\n');
    const split = bytes.indexOf(0xe4) + 1;
    send(bytes.slice(0, split).buffer);
    send(bytes.slice(split).buffer);
    if (host === 'normal') {
      // 让第二路先打开，再推送第一路的完成帧，真实覆盖两个并行连接。
      queueMicrotask(() => { send({ done: true }); close(); });
      return;
    }
    if (host === 'stop') return; // 调用者在收到首段后中止
    if (host === 'backup') {
      send(new TextEncoder().encode('data: [DONE]\n\n').buffer);
      return; // 后端保持连接，等读取器主动结束
    }
    send({ error: '模拟断流' });
    close();
  });
  const runtime = (window as unknown as { __TAURI_INTERNALS__: MockRuntime }).__TAURI_INTERNALS__;
  modelTasks.snapshot(); // 全会话共用的日志刷新监听先完成初始化
  const add = vi.spyOn(AbortSignal.prototype, 'addEventListener');
  const remove = vi.spyOn(AbortSignal.prototype, 'removeEventListener');
  const listen = vi.spyOn(window, 'addEventListener');
  const unlisten = vi.spyOn(window, 'removeEventListener');
  const ask = (hosts: string[], onDelta?: (text: string) => void, signal?: AbortSignal) =>
    apiChatFallback(hosts.map(api), [{ role: 'user', content: '本地测试' }], { timeoutMs: 5000, onDelta, signal });

  for (let i = 0; i < 200; i++) {
    const ctrl = new AbortController();
    let partial = '';
    const tasks = Promise.allSettled([
      ask(['normal']),
      ask(['stop', 'unused'], text => { partial = text; ctrl.abort(); }, ctrl.signal),
      ask(['retry', 'backup']),
      ask(['broken']),
      ask(['unused']),
    ]);
    // 每组都能立即拿满两个名额，多占或少释放一次都会改变等待数量。
    const { waiting } = backgroundQueue.snapshot();
    expect(waiting).toHaveLength(3);
    backgroundQueue.cancelWaiting([waiting[2]]);
    const results = await tasks;
    expect(partial).toBe('stop中文');
    expect(results).toMatchObject([
      { status: 'fulfilled', value: { content: 'normal中文' } },
      { status: 'rejected', reason: { name: 'AbortError' } },
      { status: 'fulfilled', value: { content: 'backup中文' } },
      { status: 'rejected', reason: { message: '模拟断流' } },
      { status: 'rejected', reason: { name: 'AbortError' } },
    ]);
    expect(backgroundQueue.snapshot().waiting).toHaveLength(0);
    expect(opened.size).toBe(0);
    expect(runtime.callbacks.size).toBe(0);
    expect(add.mock.calls.length).toBeGreaterThan(0);
    expect(remove.mock.calls).toHaveLength(add.mock.calls.length);
    expect(add.mock.calls.every(([type, fn], j) => remove.mock.calls.some(([t, f], k) =>
      type === t && fn === f && add.mock.contexts[j] === remove.mock.contexts[k]))).toBe(true);
    expect(listen.mock.calls).toEqual(unlisten.mock.calls);
    add.mockClear();
    remove.mockClear();
    listen.mockClear();
    unlisten.mockClear();
    window.dispatchEvent(new Event('pagehide'));
    expect(vi.getTimerCount()).toBe(0);
    const rows = modelTasks.snapshot();
    expect(rows).toHaveLength(Math.min(TASK_HISTORY_LIMIT, (i + 1) * 5));
    expect(rows.every(row => !row.cancellable && row.ended !== undefined)).toBe(true);
    expect(useApiDebugLog.getState().calls.some(row => row.pending)).toBe(false);
  }
  expect({ attempts, cancelled, peak }).toEqual({ attempts: 1000, cancelled: 400, peak: 2 });
  expect(useApiDebugLog.getState().calls).toHaveLength(60);
  expect(fetch).not.toHaveBeenCalled();
}, 30_000);
