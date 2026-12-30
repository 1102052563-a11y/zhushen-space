import { isDesktop } from './index';
import { modelFetch } from './network';

type Path = '/status' | '/generate' | '/props' | '/health';
type Frame = { status: number; type?: string } | { bytes: string } | { done: true };
interface AndroidHttp {
  request(options: { path: Path; body?: string }, callback: (frame: Frame, error?: Error) => void): Promise<string>;
  cancel(options: { id: string }): Promise<void>;
}

let androidHttp: AndroidHttp | undefined;

// 不把整张图塞进一条桥接消息。原生层只转发字节，SSE 帧可能跨多个分片。
async function androidFetch(path: Path, body: string | undefined, signal: AbortSignal): Promise<Response> {
  const { Capacitor, registerPlugin } = await import('@capacitor/core');
  if (signal.aborted) throw signal.reason;
  if (Capacitor.getPlatform() !== 'android') throw new Error('手机本地 Metheus 仅支持 Android');
  const native = androidHttp ??= registerPlugin<AndroidHttp>('MetheusHttp');
  return new Promise<Response>((resolve, reject) => {
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
    let closed = false;
    function finish() {
      closed = true;
      signal.removeEventListener('abort', abort);
    }
    function fail(error: unknown) {
      if (closed) return;
      finish();
      if (stream) stream.error(error);
      else reject(error);
    }
    function cancel() {
      void started.then(id => native.cancel({ id })).catch(() => {});
    }
    function abort() {
      fail(signal.reason);
      cancel();
    }
    signal.addEventListener('abort', abort, { once: true });
    const started = native.request({ path, body }, (frame, error) => {
      if (closed) return;
      if (error) return fail(error);
      if ('status' in frame) {
        const data = [204, 205].includes(frame.status) ? null : new ReadableStream<Uint8Array>({
          start(controller) { stream = controller; },
          cancel() { if (!closed) { finish(); cancel(); } },
        });
        resolve(new Response(data, {
          status: frame.status,
          headers: frame.type ? { 'Content-Type': frame.type } : undefined,
        }));
      } else if ('bytes' in frame) {
        stream?.enqueue(Uint8Array.from(atob(frame.bytes), c => c.charCodeAt(0)));
      } else {
        finish();
        stream?.close();
      }
    });
    void started.catch(fail);
  });
}

// 超时覆盖响应体读取。旧版 Android WebView 没有 AbortSignal.any。
function deadline(ms: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout]);
  const controller = new AbortController();
  const options = { once: true, signal: controller.signal };
  signal.addEventListener('abort', () => controller.abort(signal.reason), options);
  timeout.addEventListener('abort', () => controller.abort(timeout.reason), options);
  return controller.signal;
}

/** 同机专用。网页直连，Windows 沿用原生联网确认，均不走模型代理或 Key 轮换。 */
export async function metheusFetch(path: Path, body?: string, signal?: AbortSignal): Promise<Response> {
  const generate = path === '/generate';
  if ((!generate && path !== '/status' && path !== '/props' && path !== '/health')
    || (generate ? typeof body !== 'string' : body !== undefined)) throw new TypeError('无效的 Metheus 请求');
  if (signal?.aborted) throw signal.reason;
  const timed = deadline(generate ? 600_000 : isDesktop() ? 60_000 : 10_000, signal);
  if (import.meta.env.MODE === 'mobile') return androidFetch(path, body, timed);
  return modelFetch('http://127.0.0.1:8081' + path, {
    method: generate ? 'POST' : 'GET',
    headers: generate ? { 'Content-Type': 'application/json' } : undefined,
    body, signal: timed, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
  });
}
