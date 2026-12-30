import { metheusFetch } from '../platform/metheusHttp';
import { metheusGallery } from './metheusGallery';

const offline = '未连接 Metheus。请在同一设备打开应用、选好模型，开启本地图片 API（8081）后重试。';

export async function metheusStatus(signal?: AbortSignal) {
  let result;
  try {
    const response = await metheusFetch('/status', undefined, signal);
    if (!response.ok) throw Error();
    result = await response.json();
  } catch {
    signal?.throwIfAborted();
    throw Error(offline);
  }
  if (result?.status !== 'ok' || typeof result.app !== 'string' || !/^Metheus(?:[- ]?(?:D|Qing))?$/i.test(result.app))
    throw Error('8081 端口的服务无法识别，请检查 Metheus 的本地图片 API。');
  if (result.activity === false) throw Error('请先打开 Metheus 主界面，选择已下载的模型后再连接。');
  const version = typeof result.version === 'string' ? result.version.slice(0, 50) : '';
  return { app: result.app as string, version, busy: !!(result.busy || result.generating) };
}

// The frame cannot choose a host, URL or headers. Only the packaged script's
// data and its gallery operations can cross this session's private port.
export function createMetheusBridge(chatId: string, visible: () => boolean) {
  let tail = Promise.resolve();
  const tasks = new Set<AbortController>();
  let active = false;
  async function serve(op: string, value: unknown, reply: MessagePort) {
    const task = new AbortController();
    tasks.add(task);
    reply.onmessage = () => task.abort();
    try {
      if (!active) throw Error('手机本地生图未启用。');
      if (op === 'status') {
        if (!visible()) throw Error('面板已隐藏。');
        reply.postMessage({ result: await metheusStatus(task.signal) });
      } else if (op === 'generate') {
        if (typeof value !== 'string' || value.length > 512 * 1024) throw Error('图片请求过大。');
        const payload = JSON.parse(value);
        if (typeof payload?.prompt !== 'string' || !payload.prompt.trim()) throw Error('请填写生图提示词。');
        const done = tail.then(async () => {
          task.signal.throwIfAborted();
          const status = await metheusStatus(task.signal);
          if (status.busy) throw Error('Metheus 正在生图，请稍后重试。');
          const res = await metheusFetch('/generate', value, task.signal);
          if (!res.ok) throw Error('Metheus 请求失败（HTTP ' + res.status + '）。');
          if (!res.body) throw Error('Metheus 未返回数据。');
          // Keep the original script's progress bar live, including on older
          // WebViews that cannot transfer a ReadableStream across frames.
          reply.postMessage({ stream: true });
          const reader = res.body.getReader();
          let total = 0;
          try {
            for (;;) {
              const chunk = await reader.read();
              task.signal.throwIfAborted();
              if (chunk.done) break;
              if ((total += chunk.value.byteLength) > 48 * 1024 * 1024) throw Error('图片响应过大。');
              const bytes = chunk.value.slice().buffer;
              reply.postMessage({ bytes }, [bytes]);
            }
            reply.postMessage({ end: true });
          } finally {
            await reader.cancel().catch(() => {});
          }
        });
        tail = done.catch(() => {});
        await done;
      } else {
        const result = await metheusGallery(chatId || '@menu', op, value);
        task.signal.throwIfAborted();
        reply.postMessage({ result });
      }
    } catch (e) {
      reply.postMessage({ error: e instanceof Error ? e.message : '本地生图插件请求失败。' });
    } finally {
      tasks.delete(task);
      reply.close();
    }
  }
  return {
    serve,
    get active() { return active; },
    setActive(value: boolean) {
      active = value;
      if (!active) for (const task of tasks) task.abort();
    },
  };
}
