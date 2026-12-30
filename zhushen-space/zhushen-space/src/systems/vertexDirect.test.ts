import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSettings, endpointToConfig, type ApiEndpoint } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { sendNarrativeRequest } from './narrativeRequest';
import { NarrativeTimer } from './narrativeTiming';
import { buildProtocolRequest, modelsFetchArgs, protocolOf } from './apiUrl';
import { vertexBaseUrl, vertexChatUrl, parseVertexBase } from './vertexUrl';
import { vertexConfig } from './vertexConfig';
import { sendProtocolRequest } from './protocolTransport';
import { vertexAccessToken, deleteVertexAccount } from './vertexAuth';
import { trackVertexAccounts } from './apiSlots';
import { currentSettings } from './retiredConfig';
import { buildGlobalConfig, importGlobalConfig } from './configExport';

vi.mock('./vertexAuth', () => ({
  vertexAccessToken: vi.fn(async () => 'local-test-token'),
  deleteVertexAccount: vi.fn(async () => {}),
}));
const api: ApiEndpoint = {
  protocol: 'vertex', apiKey: 'vertex-local:00000000-0000-0000-0000-000000000001',
  baseUrl: vertexBaseUrl('demo-project', 'global'), modelId: 'gemini-2.5-flash',
  temperature: 0.8, topP: 1, maxTokens: 6000, enabled: true, name: 'Vertex AI 直连', id: 'v1',
};
const messages = [{ role: 'system', content: '写故事' }, { role: 'user', content: '推开门' }];
const request = () => buildProtocolRequest(api, api.apiKey, { messages, response_format: { type: 'json_object' } });
const signal = new AbortController().signal;
const reply = () => new Response('data: {"candidates":[{"content":{"parts":[{"text":"门开了"}]},"finishReason":"STOP"}]}\n\n',
  { headers: { 'content-type': 'text/event-stream' } });

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('Vertex AI 直连', () => {
  it('只向项目及区域对应的官方地址发送 Gemini 请求', () => {
    expect(protocolOf(api)).toBe('gemini');
    expect(request()).toMatchObject({
      url: 'https://aiplatform.googleapis.com/v1/projects/demo-project/locations/global/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse',
      body: { systemInstruction: { parts: [{ text: '写故事' }] }, generationConfig: { responseMimeType: 'application/json' } },
    });
    expect(request().headers).toEqual({ 'Content-Type': 'application/json' });
    expect(parseVertexBase(vertexBaseUrl('', ''))).toEqual({ projectId: '', location: '' });
    expect(vertexChatUrl(vertexBaseUrl('demo-project', 'us-central1'), 'google/gemini-pro'))
      .toBe('https://us-central1-aiplatform.googleapis.com/v1/projects/demo-project/locations/us-central1/publishers/google/models/gemini-pro:streamGenerateContent?alt=sse');
    expect(() => vertexChatUrl(api.baseUrl, '../token')).toThrow();
    expect(() => vertexChatUrl(vertexBaseUrl('demo-project', 'bad.host'), 'test')).toThrow();
    expect(() => modelsFetchArgs(api)).toThrow(/手动/);
    expect(() => buildProtocolRequest({ ...api, protocol: 'openai' }, api.apiKey, {})).toThrow(/协议/);
    expect(() => buildProtocolRequest(api, 'plaintext', {})).toThrow(/JSON/);
  });

  it('改写地址不能借用令牌，网络错误也不回落网页代理', async () => {
    const proxy = vi.fn();
    const direct = vi.fn().mockRejectedValue(new Error('local-test-token'));
    vi.stubGlobal('fetch', direct);
    const forged = { ...request(), url: request().url.replace('aiplatform.googleapis.com', 'example.com') };
    await expect(sendProtocolRequest(forged, signal, { kind: 'background' }, proxy)).rejects.toThrow(/官方地址/);
    expect(vertexAccessToken).not.toHaveBeenCalled();
    await expect(sendProtocolRequest(request(), signal, { kind: 'background' }, proxy)).rejects.toThrow(/^无法直连 Vertex AI[^a-z]*$/);
    expect(direct).toHaveBeenCalledTimes(1);
    expect(proxy).not.toHaveBeenCalled();
  });

  it('401 换令牌后只重试一次，403 不重试', async () => {
    const proxy = vi.fn();
    const direct = vi.fn().mockImplementation(async () => new Response('denied', { status: 401 }));
    vi.stubGlobal('fetch', direct);
    vi.mocked(vertexAccessToken).mockResolvedValueOnce('expired').mockResolvedValueOnce('renewed');
    expect((await sendProtocolRequest(request(), signal, { kind: 'background' }, proxy)).status).toBe(401);
    expect(vertexAccessToken).toHaveBeenLastCalledWith(api.apiKey, expect.any(Function), signal, 'expired');
    expect(direct).toHaveBeenCalledTimes(2);
    expect(direct.mock.calls[1][1]).toMatchObject({ redirect: 'error', headers: { Authorization: 'Bearer renewed' } });
    expect(JSON.stringify(direct.mock.calls)).not.toContain('vertex-local:');
    direct.mockResolvedValueOnce(new Response('', { status: 403 }));
    expect((await sendProtocolRequest(request(), signal, { kind: 'background' }, proxy)).status).toBe(403);
    expect(direct).toHaveBeenCalledTimes(3);
    expect(proxy).not.toHaveBeenCalled();
  });

  it('正文和后台任务均按 Gemini 流解析，跳过插件及自动代理', async () => {
    const direct = vi.fn(async () => reply());
    const proxy = vi.fn(), storyPort = vi.fn();
    vi.stubGlobal('fetch', direct);
    const result = await sendNarrativeRequest({ apiChain: [api], signal, useStream: true, timing: new NarrativeTimer(), outMessages: messages, storyPort }, proxy);
    expect(result.protocol).toBe('gemini');
    expect(await result.response.text()).toContain('门开了');
    expect((await apiChatFallback([api], messages, { timeoutMs: 5000 })).content).toBe('门开了');
    expect(direct).toHaveBeenCalledTimes(2);
    expect(proxy).not.toHaveBeenCalled();
    expect(storyPort).not.toHaveBeenCalled();
  });

  it('删除旧网关的凭据，保留路由，直连凭据引用也不随配置导出', () => {
    const old = { ...api, protocol: 'openai', apiKey: 'oldSecret', name: 'Vertex (网关)', baseUrl: 'https://worker.example/api/gw/vertex' };
    const other = { baseUrl: 'https://custom.example/api/gw/aistudio', apiKey: 'unrelated' };
    const state = { apiLibrary: [old, api, other], textApi: old, apiRoutes: { text: ['v1'] } };
    const migrated = currentSettings(state);
    expect(migrated.apiRoutes.text).toEqual(['v1']);
    expect(migrated.apiLibrary[0]).toMatchObject({ id: 'v1', modelId: api.modelId, protocol: 'vertex', apiKey: '', baseUrl: '' });
    expect(migrated.apiLibrary[1]).toBe(api);
    expect(migrated.apiLibrary[2]).toBe(other);
    expect(JSON.stringify(migrated)).not.toContain('oldSecret');
    expect(JSON.stringify(vertexConfig(state, true))).not.toContain('vertex-local:');
    expect(() => buildProtocolRequest(old, 'oldSecret', {})).toThrow(/停用/);
    expect(() => modelsFetchArgs(old)).toThrow();
  });

  it('即使勾选含密钥，导出也不含本机引用，导入旧配置会清除旧密钥', () => {
    const previous = useSettings.getState();
    try {
      useSettings.setState({ apiLibrary: [api], textApi: endpointToConfig(api) });
      const config = buildGlobalConfig(true);
      expect(JSON.stringify(config)).not.toContain(api.apiKey);
      expect(useSettings.getState().apiLibrary[0].apiKey).toBe(api.apiKey);
      const old = { ...api, protocol: 'openai', baseUrl: 'https://old.test/api/gw/vertex', apiKey: 'oldSecret' };
      const stores = { 'drpg-settings': { apiLibrary: [old], textApi: api, apiRoutes: { text: [api.id] } } };
      expect(importGlobalConfig(JSON.stringify({ ...config, stores })).ok).toBe(true);
      expect(useSettings.getState().apiLibrary[0]).toMatchObject({ protocol: 'vertex', baseUrl: '', apiKey: '' });
      expect(useSettings.getState().textApi.apiKey).toBe('');
      expect(useSettings.getState().apiRoutes.text).toEqual([api.id]);
    } finally { useSettings.setState(previous); }
  });

  it('移除最后一个共享引用才清理本地私钥，快捷入口只新增指定的协议', () => {
    const previous = useSettings.getState();
    const stop = trackVertexAccounts();
    try {
      useSettings.setState({ apiLibrary: [api], textApi: endpointToConfig(api) });
      previous.removeApiEndpoint(api.id);
      expect(deleteVertexAccount).not.toHaveBeenCalled();
      useSettings.setState({ textApi: previous.textApi });
      expect(deleteVertexAccount).toHaveBeenCalledWith(api.apiKey);
      previous.addGatewayEndpoints();
      const id = previous.addVertexEndpoint();
      const list = useSettings.getState().apiLibrary;
      expect(list).toHaveLength(2);
      expect(list[0].baseUrl).toMatch(/gw\/aistudio$/);
      expect(list[1]).toMatchObject({ id, protocol: 'vertex', apiKey: '' });
    } finally { stop(); useSettings.setState(previous); }
  });
});
