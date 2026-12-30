import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { metheusFetch } from './metheusHttp';
import { modelFetch } from './network';

const native = vi.hoisted(() => ({ request: vi.fn(), cancel: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android' },
  registerPlugin: (name: string) => { expect(name).toBe('MetheusHttp'); return native; },
}));
const body = JSON.stringify({ prompt: '风景' });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
  vi.stubGlobal('window', { crypto: globalThis.crypto });
  vi.stubGlobal('isTauri', false);
  native.cancel.mockResolvedValue(undefined);
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('同机 Metheus 传输', () => {
  it('网页固定回环地址、不发送凭据、不跟随重定向，只向 generate 提交正文', async () => {
    for (const path of ['/status', '/props', '/health'] as const) {
      await metheusFetch(path);
      expect(fetch).toHaveBeenLastCalledWith('http://127.0.0.1:8081' + path, expect.objectContaining({
        method: 'GET', credentials: 'omit', redirect: 'error', headers: undefined, body: undefined,
      }));
    }
    await metheusFetch('/generate', body);
    expect(fetch).toHaveBeenLastCalledWith('http://127.0.0.1:8081/generate', expect.objectContaining({
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: expect.any(AbortSignal),
    }));
  });

  it('运行时拒绝非白名单路径、错误方法和预先取消的请求', async () => {
    for (const path of ['@example.org', '/status?url=other', '/generate/../x', '/other']) {
      await expect(metheusFetch(path as '/health')).rejects.toThrow('无效');
    }
    await expect(metheusFetch('/generate')).rejects.toThrow('无效');
    await expect(metheusFetch('/health', body)).rejects.toThrow('无效');
    await expect(metheusFetch('/status', undefined, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('Windows 走原生联网确认，拒绝后不回退至浏览器或代理', async () => {
    vi.stubGlobal('isTauri', true);
    mockIPC((cmd, args) => {
      expect(cmd).toBe('model_http');
      expect(args).toMatchObject({ request: {
        url: 'http://127.0.0.1:8081/generate', method: 'POST', body,
        headers: { 'content-type': 'application/json' },
      } });
      throw new Error('未允许连接该服务');
    });
    await expect(metheusFetch('/generate', body)).rejects.toThrow('未允许');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('Android 不改普通模型 HTTPS 限制，原始字节分片可增量读取，支持跨片中文', async () => {
    vi.stubEnv('MODE', 'mobile');
    await expect(modelFetch('http://127.0.0.1:8081/health')).rejects.toThrow('HTTPS');
    native.request.mockImplementation(async (_, send) => {
      send({ status: 200, type: 'text/event-stream' });
      return '12';
    });
    const response = await metheusFetch('/generate', body);
    expect(native.request).toHaveBeenCalledWith({ path: '/generate', body }, expect.any(Function));
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    const send = native.request.mock.calls[0][1];
    const bytes = new TextEncoder().encode('data: 进度\n\n');
    const reader = response.body!.getReader();
    send({ bytes: btoa(String.fromCharCode(...bytes.slice(0, 7))) });
    expect((await reader.read()).value).toEqual(bytes.slice(0, 7));
    send({ bytes: btoa(String.fromCharCode(...bytes.slice(7))) });
    send({ done: true });
    expect((await reader.read()).value).toEqual(bytes.slice(7));
    expect((await reader.read()).done).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('Android 响应头后取消立即中断读取，按回调编号断开，忽略迟到的数据', async () => {
    vi.stubEnv('MODE', 'mobile');
    const ctrl = new AbortController();
    native.request.mockImplementation(async (_, send) => {
      send({ status: 200 });
      return '31';
    });
    const response = await metheusFetch('/generate', body, ctrl.signal);
    const reading = response.text();
    ctrl.abort();
    native.request.mock.calls[0][1]({ done: true });
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(native.cancel).toHaveBeenCalledExactlyOnceWith({ id: '31' });
  });

  it('旧 WebView 在等候首包时也可超时并释放原生请求', async () => {
    vi.stubEnv('MODE', 'mobile');
    const ctrl = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(ctrl.signal);
    vi.stubGlobal('AbortSignal', Object.create(AbortSignal, { any: { value: undefined } }));
    native.request.mockResolvedValue('42');
    const result = metheusFetch('/status', undefined, new AbortController().signal);
    await vi.waitFor(() => expect(native.request).toHaveBeenCalledOnce());
    ctrl.abort(new DOMException('超时', 'TimeoutError'));
    await expect(result).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(native.cancel).toHaveBeenCalledExactlyOnceWith({ id: '42' });
  });
});
