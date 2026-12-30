import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import { handleGateway } from './src/gateway.js';

const headers = { authorization: 'Bearer placeholder', 'content-type': 'application/json' };
const post = { method: 'POST', headers, body: '{}' };
const retired = '/api/gw/vertex/chat/completions';
const throughProxy = target => '/api/gw/proxy?url=' + encodeURIComponent('https://service.invalid' + target);

async function verifyRetirement(send, upstream) {
  for (const [path, init] of [
    [retired, post], ['/api/gw/vertex/models', { headers }],
    ['/api/gw/%76ertex/', post], [throughProxy(retired), post],
  ]) {
    const response = await send(path, init);
    assert.equal(response.status, 410, path);
    assert.doesNotMatch(await response.text(), /placeholder/);
  }
  assert.equal(upstream.mock.callCount(), 0);
  const accepted = await send(throughProxy('/v1/chat/completions'), post);
  assert.equal(await accepted.text(), 'ok');
  assert.equal(upstream.mock.callCount(), 1);
  const [url, init] = upstream.mock.calls[0].arguments;
  assert.equal(url, 'https://service.invalid/v1/chat/completions');
  assert.equal(new Headers(init.headers).get('authorization'), headers.authorization);
}

test('Worker 拒绝旧网关，AI Studio 和通用代理可用', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response('ok'));
  const send = (path, init) => handleGateway(new Request('https://worker.invalid' + path, init), {}, {});
  await verifyRetirement(send, upstream);
  const models = await send('/api/gw/aistudio/models');
  assert.ok((await models.json()).data.length);
  assert.equal(await (await send('/api/gw/aistudio/chat/completions', post)).text(), 'ok');
  assert.equal(upstream.mock.calls[1].arguments[0], 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
});

test('本地网关不向云端透传旧凭据，包括 X-Upstream 指向旧地址的请求', async t => {
  const localFetch = globalThis.fetch;
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response('ok'));
  // 独立脚本在加载时自行监听。测试只绑定本机随机端口。
  let server;
  const listen = http.Server.prototype.listen;
  t.mock.method(http.Server.prototype, 'listen', function () {
    server = this;
    return listen.call(this, 0, '127.0.0.1');
  });
  await import('../zhushen-space/zhushen-space/tools/local-gateway/local-gateway.mjs');
  if (!server.listening) await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const send = (path, init) => localFetch('http://127.0.0.1:' + server.address().port + path, init);
  const legacy = await send('/api/gw/proxy', { ...post, headers: { ...headers, 'x-upstream': 'service.invalid' + retired } });
  assert.equal(legacy.status, 410);
  await verifyRetirement(send, upstream);
  assert.equal(await (await send('/api/gw/aistudio/chat/completions', post)).text(), 'ok');
  assert.match(upstream.mock.calls[1].arguments[0], /\/api\/gw\/aistudio\/chat\/completions$/);
});
