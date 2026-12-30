import { modelFetch, type ModelSchedule } from '../platform/network';
import type { buildProtocolRequest } from './apiUrl';
import { vertexAccessToken } from './vertexAuth';
import { vertexChatUrl } from './vertexUrl';

type Request = ReturnType<typeof buildProtocolRequest>;
type Send = (url: string, init?: RequestInit, schedule?: ModelSchedule) => Promise<Response>;

/** 普通接口仍走原有传输。Vertex 的令牌、请求头永不交给自动代理或插件。 */
export async function sendProtocolRequest(request: Request, signal: AbortSignal, schedule: ModelSchedule, send: Send) {
  const { url, headers, vertexRef } = request;
  const init: RequestInit = { method: 'POST', headers, body: JSON.stringify(request.body), signal };
  if (!vertexRef) return send(url, init, schedule);

  // 在挂载 Bearer 的最后一步再次确认目的地，避免被自定义接口或重写后的 URL 借用。
  const parts = /^(.+)\/models\/([\w.-]+):streamGenerateContent\?alt=sse$/.exec(url);
  if (!parts || vertexChatUrl(parts[1], parts[2]) !== url) throw Error('Vertex 直连请求地址无效。');
  const submit = async (token: string) => {
    if (signal.aborted) throw signal.reason ?? new DOMException('已取消', 'AbortError');
    try {
      return await modelFetch(url, {
        ...init, redirect: 'error', credentials: 'omit', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      }, schedule);
    } catch {
      if (signal.aborted) throw signal.reason ?? new DOMException('已取消', 'AbortError');
      throw Error('无法直连 Vertex AI，请检查网络、区域和联网授权。');
    }
  };
  const token = await vertexAccessToken(vertexRef, modelFetch, signal);
  const response = await submit(token);
  if (response.status !== 401) return response;
  await response.body?.cancel().catch(() => {});
  const fresh = await vertexAccessToken(vertexRef, modelFetch, signal, token);
  return submit(fresh);
}
