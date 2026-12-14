import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import type { Channel } from '@tauri-apps/api/core';
import { modelTasks } from '../platform/modelTasks';
import { modelFetch } from '../platform/network';
import { useSettings } from '../store/settingsStore';
import { abortAllApiCalls, apiChatFallback } from './apiChat';
import { backgroundQueue } from './apiThrottle';

const api = { baseUrl: 'https://model.test/v1', apiKey: 'fake', modelId: 'local', temperature: 0.5, maxTokens: 400, topP: 1 };
const calls: Array<{ events: Channel<unknown>; request: { kind: string; minGapMs: number } }> = [];
const ask = (opts?: { foreground?: boolean; signal?: AbortSignal }) => apiChatFallback(
  [api, { ...api, baseUrl: 'https://other.test/v1' }],
  [{ role: 'user', content: 'never list this' }],
  { ...opts, timeoutMs: 5000 },
);
function reply(i: number, text: string) {
  const events = calls[i].events;
  events.onmessage({ stage: 'running' });
  events.onmessage({ status: 200, headers: { 'content-type': 'application/json' } });
  events.onmessage(new TextEncoder().encode(JSON.stringify({ choices: [{ message: { content: text } }] })).buffer);
  events.onmessage({ done: true });
}

beforeEach(() => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { crypto: globalThis.crypto }));
  vi.stubGlobal('isTauri', true);
  const settings = useSettings.getState();
  vi.spyOn(useSettings, 'getState').mockReturnValue({ ...settings, apiThrottle: { maxConcurrent: 1, minGapMs: 200 } });
  mockIPC((cmd, args) => {
    if (cmd !== 'model_http') return;
    const call = args as unknown as typeof calls[number];
    calls.push(call);
    call.events.onmessage({ stage: 'queued' });
  });
});
afterEach(() => {
  abortAllApiCalls();
  backgroundQueue.setPaused(false);
  modelTasks.clearHistory();
  clearMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe('桌面后台逻辑队列', () => {
  it('等待中的前置先于后台取得空闲名额，在途任务不被抢占', async () => {
    const active = ask();
    const back = ask();
    const front = ask({ foreground: true });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    reply(0, '在途');
    await active;
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    reply(1, '前置');
    await expect(front).resolves.toMatchObject({ content: '前置' });
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    reply(2, '后台');
    await expect(back).resolves.toMatchObject({ content: '后台' });
  });

  it('窗口关闭中止在途和排队请求，不触发备用接口，退出受阻时可重新调用', async () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    const pending = Promise.allSettled([ask(), ask(), ask({ foreground: true })]);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    window.dispatchEvent(new Event('lunhui:close'));
    for (const result of await pending) expect(result).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } });
    expect(calls).toHaveLength(1);
    expect(backgroundQueue.snapshot().waiting).toEqual([]);
    expect(remove).toHaveBeenCalledWith('lunhui:close', abortAllApiCalls);
    const retry = ask();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    reply(1, '继续');
    await expect(retry).resolves.toMatchObject({ content: '继续' });
  });

  it('原生层等待中的请求不再参与置顶，暂停不打断这次调用的备用接口', async () => {
    const active = ask();
    const earlier = ask();
    const promoted = ask();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const [a, b, c] = modelTasks.snapshot();
    expect(a.stage).toBe('queued');
    expect(backgroundQueue.snapshot().waiting).toEqual([b.id, c.id]);
    backgroundQueue.setPaused(true);
    backgroundQueue.promote(c.id);
    calls[0].events.onmessage({ error: 'offline' });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].request).toMatchObject({ kind: 'background', minGapMs: 200 });
    reply(1, '已回退');
    await expect(active).resolves.toMatchObject({ content: '已回退' });
    expect(backgroundQueue.snapshot().waiting).toEqual([c.id, b.id]);
    useSettings.getState().apiThrottle.minGapMs = 650;
    backgroundQueue.setPaused(false);
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2].request.minGapMs).toBe(650);
    backgroundQueue.cancelWaiting();
    await expect(earlier).rejects.toMatchObject({ name: 'AbortError' });
    reply(2, '置顶成功');
    await expect(promoted).resolves.toMatchObject({ content: '置顶成功' });
    expect(calls).toHaveLength(3);
    expect(modelTasks.snapshot().find(t => t.id === b.id)).toMatchObject({ stage: 'cancelled', attempts: 0 });
    expect(modelTasks.snapshot().find(t => t.id === a.id)).toMatchObject({ stage: 'completed', attempts: 2 });
  });

  it('暂停不拦截正文、Agent 或正文前置调用，停止全部会清理等待者', async () => {
    backgroundQueue.setPaused(true);
    const pending = ask();
    const front = ask({ foreground: true });
    const independent = ['narrative', 'agent'] as const;
    const runs = independent.map(kind => modelFetch(api.baseUrl, {}, { kind }));
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(backgroundQueue.snapshot().waiting).toHaveLength(1);
    expect(calls.map(c => c.request.kind).sort()).toEqual(['agent', 'background', 'narrative']);
    calls.forEach((call, i) => reply(i, call.request.kind));
    await Promise.all(runs);
    await expect(front).resolves.toMatchObject({ content: 'background' });
    expect(modelTasks.snapshot()).toContainEqual(expect.objectContaining({ category: '正文前置', stage: 'completed' }));
    abortAllApiCalls();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    backgroundQueue.setPaused(false);
    expect(backgroundQueue.snapshot().waiting).toEqual([]);
    expect(calls).toHaveLength(3);
  });

  it('暂停期间外部中止和手动取消都生效，恢复不重放已取消的请求', async () => {
    backgroundQueue.setPaused(true);
    const ctrl = new AbortController();
    const cancelled = Promise.allSettled([ask({ signal: ctrl.signal }), ask()]);
    ctrl.abort();
    const [id] = backgroundQueue.snapshot().waiting;
    modelTasks.cancel(id);
    backgroundQueue.setPaused(false);
    for (const result of await cancelled) expect(result).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } });
    expect(calls).toHaveLength(0);
    expect(backgroundQueue.snapshot().waiting).toEqual([]);
  });

  it('网页请求不受桌面调度开关影响', async () => {
    vi.stubGlobal('isTauri', false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ choices: [{ message: { content: '网页' } }] })));
    backgroundQueue.setPaused(true);
    await expect(ask()).resolves.toMatchObject({ content: '网页' });
    expect(calls).toHaveLength(0);
    expect(backgroundQueue.snapshot().waiting).toEqual([]);
  });
});
