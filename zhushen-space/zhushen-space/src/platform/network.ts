import { Channel, invoke } from '@tauri-apps/api/core';
import { isDesktop } from './index';
import { beginModelTask, type ModelTask, type ModelKind, type TransportStage } from './modelTasks';

export interface ModelSchedule {
  kind: ModelKind;
  minGapMs?: number;
  task?: ModelTask;
  onStage?: (stage: TransportStage) => void;
}

type ModelEvent =
  | { stage: TransportStage }
  | { status: number; statusText: string; headers: Record<string, string> }
  | ArrayBuffer
  | { done: true }
  | { error: string };

// Rust 释放 Channel 前仍可能有迟到的分片。终态后不再通过回调持有请求和响应流。
const ignoreEvent = () => {};

/** 桌面和手机安装包只把模型 HTTP 请求交给原生端。静态资源和 blob/data URL 保留浏览器语义。 */
export async function modelFetch(url: string, init: RequestInit = {}, schedule?: ModelSchedule): Promise<Response> {
  if (import.meta.env.MODE !== 'mobile' && !isDesktop()) return globalThis.fetch(url, init);
  const target = url.trim();
  if (!/^https?:\/\//i.test(target)) {
    // 不允许无协议的 //host 或反斜杠变体绕开桌面联网确认。
    if (/^(?:blob:|data:)/i.test(target) || (!/^[a-z][\w+.-]*:/i.test(target) && !/^[\\/]{2}/.test(target))) {
      return globalThis.fetch(url, init);
    }
    throw new TypeError('请填写完整的 HTTP 或 HTTPS 地址');
  }
  if (import.meta.env.MODE === 'mobile') {
    const { mobileModelFetch } = await import('./mobileHttp');
    return mobileModelFetch(target, init);
  }
  const { signal, body } = init;
  if (signal?.aborted) throw signal.reason ?? new DOMException('已取消', 'AbortError');
  if (body != null && typeof body !== 'string') throw new TypeError('模型请求仅支持文本请求体');
  const request = {
    kind: schedule?.kind ?? 'auxiliary',
    minGapMs: Math.min(2_147_483_647, Math.max(0, Math.trunc(schedule?.minGapMs || 0))),
    url: target,
    method: (init.method ?? 'GET').toUpperCase(),
    headers: Object.fromEntries(new Headers(init.headers)),
    body: body ?? null,
  };

  // Channel 保证头、字节流和完成事件的顺序。不要用 invoke 返回的时间推断流已结束。
  return new Promise<Response>((resolve, reject) => {
    let closed = false;
    let received = false;
    let ok = false;
    let started: Promise<void> | undefined;
    let cancelRequested = false;
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const task = schedule?.task ?? beginModelTask(request.kind);
    task.attempt();
    // 任务订阅者可能在入队时中止。未交给 Rust 的 Channel 收不到结束帧，必须延后创建。
    if (signal?.aborted) {
      if (!schedule?.task) task.finish('cancelled');
      reject(signal.reason ?? new DOMException('已取消', 'AbortError'));
      return;
    }
    const events = new Channel<ModelEvent>();
    function finish(status: 'completed' | 'failed' | 'cancelled') {
      closed = true;
      events.onmessage = ignoreEvent;
      signal?.removeEventListener('abort', abort);
      if (!schedule?.task) task.finish(status);
    }
    function fail(error: unknown) {
      if (closed) return;
      finish(signal?.aborted ? 'cancelled' : 'failed');
      if (controller) controller.error(error);
      else reject(error);
    }
    function cancel() {
      // 注册成功后才能取消，处理开始调用和收到确认之间的中止。
      if (!started) { cancelRequested = true; return; }
      void started.then(() => invoke('cancel_model_http', { id: events.id })).catch(() => {});
    }
    function abort() {
      if (closed) return;
      fail(signal?.reason ?? new DOMException('已取消', 'AbortError'));
      cancel();
    }
    events.onmessage = event => {
      if (closed) return;
      if (event instanceof ArrayBuffer) {
        if (!received) {
          received = true;
          task.stage('receiving');
        }
        if (!closed) controller?.enqueue(new Uint8Array(event));
      } else if ('stage' in event) {
        task.stage(event.stage);
        if (!closed) schedule?.onStage?.(event.stage);
      } else if ('error' in event) {
        fail(new Error(event.error));
      } else if ('done' in event) {
        finish(ok ? 'completed' : 'failed');
        controller?.close();
      } else {
        ok = event.status >= 200 && event.status < 300;
        const stream = [204, 205, 304].includes(event.status) ? null : new ReadableStream<Uint8Array>({
          start(c) { controller = c; },
          cancel(reason) { if (!closed) { finish(reason === 'done' && ok ? 'completed' : 'cancelled'); cancel(); } },
        });
        resolve(new Response(stream, event));
      }
    };
    // IPC 可能在 invoke 返回前就推送事件，先挂载监听，避免终态后再次注册。
    signal?.addEventListener('abort', abort, { once: true });
    started = invoke<void>('model_http', { request, events });
    if (cancelRequested) cancel();
    void started.catch(error => fail(new Error(String(error))));
  });
}
