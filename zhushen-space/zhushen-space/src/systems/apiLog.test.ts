import { describe, expect, it } from 'vitest';
import { apiLogFailure, apiLogHost } from './apiLog';

describe('模型接口日志脱敏', () => {
  it('仅显示主机和端口，移除用户信息、路径、代理地址、参数和片段', () => {
    const source = 'https://user:secret@proxy.example:8443/token/path?url=https%3A%2F%2Fapi.example%3Fkey%3Dsecret#secret';
    expect(apiLogHost(source)).toBe('proxy.example:8443');
    expect(apiLogHost('http://127.0.0.1:9880/tts?text=私人剧情')).toBe('127.0.0.1:9880');
  });

  it.each([undefined, '', '/v1?key=secret', 'file:///private', 'not a url', 'https://user:secret@'])(
    '无安全主机时不回显原输入（%s）', (source) => expect(apiLogHost(source)).toBe(''),
  );

  it('错误只保留已知类型或 HTTP 状态码', () => {
    expect(apiLogFailure(new Error('HTTP 403 · invalid token: secret'))).toBe('HTTP 403');
    expect(apiLogFailure(new TypeError('网络错误 https://example.org?key=secret'))).toBe('TypeError');
    expect(apiLogFailure(Object.assign(new Error('secret'), { name: 'untrusted' }))).toBe('请求异常');
    expect(apiLogFailure('Authorization: Bearer secret')).toBe('请求异常');
  });
});
