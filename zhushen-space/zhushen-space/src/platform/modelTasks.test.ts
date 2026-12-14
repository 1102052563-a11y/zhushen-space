import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mockIPC, clearMocks } from '@tauri-apps/api/mocks';
import type { Channel } from '@tauri-apps/api/core';
import { beginModelTask, modelTasks } from './modelTasks';
import { abortAllApiCalls, apiChatFallback } from '../systems/apiChat';
import { useSettings } from '../store/settingsStore';
import { useApiDebugLog } from '../systems/apiDebugLog';

const api = { baseUrl: 'https://model.test/v1', apiKey: 'never-record-key', modelId: 'local', maxTokens: 200, temperature: 0.5, topP: 1 };
type Call = { events: Channel<unknown>; request: { kind: string; minGapMs: number } };
const calls: Call[] = [];
const cancelled: number[] = [];
const ask = (signal?: AbortSignal) => apiChatFallback([api, { ...api, baseUrl: 'https://other.test' }],
  [{ role: 'user', content: 'unpublished-context' }], { signal, timeoutMs: 5000 });
const head = { status: 200, headers: { 'content-type': 'text/event-stream' } };
function reply(call: Call, delta = '中文') {
  call.events.onmessage({ stage: 'running' });
  call.events.onmessage(head);
  call.events.onmessage(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"' + delta + '"}}]}\n\ndata: [DONE]\n\n').buffer);
}

beforeEach(() => {
  vi.stubGlobal('window', { crypto: globalThis.crypto });
  vi.stubGlobal('isTauri', true);
  const settings = useSettings.getState();
  vi.spyOn(useSettings, 'getState').mockReturnValue({ ...settings, apiThrottle: { maxConcurrent: 1, minGapMs: 333 } });
  mockIPC((cmd, args) => {
    if (cmd === 'cancel_model_http') {
      cancelled.push((args as { id: number }).id);
      return;
    }
    const call = args as unknown as Call;
    calls.push(call);
    call.events.onmessage({ stage: 'authorizing' });
    call.events.onmessage({ stage: 'queued' });
  });
});
afterEach(() => {
  abortAllApiCalls();
  clearMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  modelTasks.clearHistory();
  calls.length = cancelled.length = 0;
});

describe('桌面请求调度', () => {
  it('取消排队任务时不发请求，已运行的任务遇到 DONE 后无需等待连接关闭', async () => {
    const first = ask();
    const second = ask();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].request).toMatchObject({ kind: 'background', minGapMs: 333 });
    const queued = modelTasks.snapshot().find(t => !t.attempts)!;
    expect(queued.stage).toBe('queued');
    modelTasks.cancel(queued.id);
    await expect(second).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toHaveLength(0);
    reply(calls[0]);
    await expect(first).resolves.toMatchObject({ content: '中文' });
    expect(calls).toHaveLength(1);
    expect(modelTasks.snapshot().map(t => t.stage)).toEqual(['completed','cancelled']);
    expect(cancelled).toEqual([calls[0].events.id]);
    expect(useApiDebugLog.getState().calls.some(t => t.pending)).toBe(false);
    expect(JSON.stringify(modelTasks.snapshot())).not.toMatch(/unpublished-context|never-record-key|model\.test/);
  });

  it('停止全部会连同排队项一起结束，跳过备用接口，之后的新请求不受影响', async () => {
    const pending = Promise.allSettled([ask(), ask(), ask()]);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].events.onmessage({ stage: 'running' });
    calls[0].events.onmessage(head);
    abortAllApiCalls();
    for (const result of await pending) expect(result).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } });
    expect(calls).toHaveLength(1);
    expect(cancelled).toEqual([calls[0].events.id]);
    expect(modelTasks.snapshot().every(t => t.stage === 'cancelled')).toBe(true);
    const next = ask();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    reply(calls[1], '新任务');
    await expect(next).resolves.toMatchObject({ content: '新任务' });
  });

  it('外部中止与单项取消都不走备用接口，迟到的字节不会复活任务', async () => {
    const signal = new AbortController();
    const first = ask(signal.signal);
    const second = ask();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    signal.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    modelTasks.cancel(modelTasks.snapshot().find(t => t.cancellable)!.id);
    await expect(second).rejects.toMatchObject({ name: 'AbortError' });
    reply(calls[0]);
    expect(calls).toHaveLength(2);
    expect(modelTasks.snapshot().map(t => t.stage)).toEqual(['cancelled', 'cancelled']);
  });

  it('真正的失败仍然走备用接口，同一逻辑任务记录两次尝试', async () => {
    const result = ask();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].events.onmessage({ error: '网络中断' });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    reply(calls[1]);
    await expect(result).resolves.toMatchObject({ content: '中文' });
    expect(modelTasks.snapshot()).toMatchObject([{ attempts: 2, stage: 'completed' }]);
  });

  it('桌面保留最近 100 条历史，清空历史不影响仍在排队的任务', () => {
    const notify = vi.fn();
    const unsub = modelTasks.subscribe(notify);
    const live = beginModelTask('narrative');
    for (let i = 0; i < 105; i++) beginModelTask('auxiliary').finish('completed');
    expect(modelTasks.snapshot()).toHaveLength(101);
    modelTasks.clearHistory();
    expect(modelTasks.snapshot()).toMatchObject([{kind: 'narrative',stage:'queued'}]);
    expect(notify).toHaveBeenCalled();
    unsub();
    live.finish('completed');
  });
});
