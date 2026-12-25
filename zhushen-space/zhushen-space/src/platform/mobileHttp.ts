import { Capacitor, CapacitorHttp, type HttpResponse } from '@capacitor/core';

// CapacitorHttp 会把 application/json 自动转换成对象。其余响应以原始字节传回，
// 兼容 SSE、图片和音频。Android 的错误响应例外，会直接返回文本。
function responseBody({ status, data }: HttpResponse, headers: Headers): BodyInit | null {
  if ([204, 205, 304].includes(status) || data == null) return null;
  if (typeof data !== 'string') return JSON.stringify(data);
  if (headers.get('content-type')?.toLowerCase().includes('application/json')
    || (status >= 400 && Capacitor.getPlatform() === 'android')) return data;
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * 仅接管模型接口，不改全局 fetch。原生请求可直连未配置网页 CORS 的接口，
 * 但会等整份响应到齐。中止后立即结束调用方等待，丢弃原生层迟到的响应。
 */
export async function mobileModelFetch(url: string, init: RequestInit): Promise<Response> {
  const { signal, body } = init;
  if (signal?.aborted) throw signal.reason ?? new DOMException('已取消', 'AbortError');
  if (!/^https:\/\//i.test(url)) throw new TypeError('手机端请填写完整的 HTTPS 接口地址');
  if (body != null && typeof body !== 'string') throw new TypeError('模型请求仅支持文本请求体');
  const headers = new Headers(init.headers);
  if (body != null && !headers.has('content-type')) headers.set('content-type', 'text/plain;charset=UTF-8');

  let cancel: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal?.reason ?? new DOMException('已取消', 'AbortError'));
    signal?.addEventListener('abort', cancel, { once: true });
  });
  try {
    const request = CapacitorHttp.request({
      url, method: (init.method ?? 'GET').toUpperCase(),
      headers: Object.fromEntries(headers), data: body ?? undefined,
      disableRedirects: true, responseType: 'arraybuffer', readTimeout: 600_000,
    });
    const result = await Promise.race([request, aborted]);
    const responseHeaders = new Headers(result.headers);
    return new Response(responseBody(result, responseHeaders), { status: result.status, headers: responseHeaders });
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel);
  }
}
