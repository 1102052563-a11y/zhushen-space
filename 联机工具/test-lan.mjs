import { openGateway } from './lan.mjs';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';

test('局域网入口需要本次访问码和同源请求，重启后旧会话失效', async () => {
  const ip = '127.0.0.1';
  let gateway = await openGateway(ip,15752);
  const {origin,pass} = gateway;
  // 每次用新连接，避免测试进程把旧服务关闭时的 keep-alive 连接复用给新服务。
  const get = (url,headers={}) => fetch(url,{headers:{connection:'close',...headers}});
  const post = (body,from=origin) => fetch(origin+'/lan-entry',{method:'POST',headers:{origin:from, connection:'close'},body});
  try {
    assert.match(await (await get(origin)).text(),/访问码/);
    assert.equal((await get(origin+'/api/multiplayer/rooms')).status,403);
    assert.equal((await post(pass,'https://invalid.example')).status,403);
    assert.equal((await post('00000000')).status,403);
    const auth = await post(pass);
    assert.equal(auth.status,204);
    const cookie = auth.headers.get('set-cookie').split(';')[0];
    assert.equal((await get(origin+'/api/other',{cookie})).status,404);
    await gateway.close();
    gateway = await openGateway(ip,15752);
    assert.equal((await get(origin+'/api/multiplayer/rooms',{cookie})).status,403);
    for(let i=0;i<10;i++) assert.equal((await post('00000000')).status,403);
    assert.equal((await post(gateway.pass)).status,429);
  } finally { await gateway.close(); }
});
