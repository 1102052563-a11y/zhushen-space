import { networkInterfaces } from 'node:os';
import { request, createServer } from 'node:http';
import { randomInt, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { readFileSync } from 'node:fs';

const gate = readFileSync(new URL('lan-entry.html', import.meta.url));
const local = '127.0.0.1';
const localOrigin = 'http://' + local + ':15748';
const privateIp = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

export async function pickAddress() {
  const choices = Object.entries(networkInterfaces()).flatMap(([name, list]) =>
    list.filter(a => a.family === 'IPv4' && !a.internal && privateIp(a.address))
      .map(a => ({ name, address: a.address })))
    .sort((a,b) => Number(/WLAN|Wi-Fi|无线/i.test(b.name)) - Number(/WLAN|Wi-Fi|无线/i.test(a.name)));
  if (!choices.length) throw Error('没有可用的局域网 IPv4 地址。请先接入家庭网络，或使用本机双窗口版。');
  if (choices.length === 1) return choices[0].address;
  console.log('请选择与队友共用的网络，按回车默认选择第一项。');
  choices.forEach((a,i) => console.log('  ' + (i+1) + '. ' + a.name + '   ' + a.address));
  const input = createInterface({ input:process.stdin, output:process.stdout });
  try {
    const index = Number((await input.question('网卡编号 > ')).trim() || 1);
    if (!choices[index-1]) throw Error('网卡编号无效，请重新选择。');
    return choices[index-1].address;
  } finally { input.close(); }
}

// 仅代理固定的网页预览端口和房间 API。浏览器与网关同源，网关不转发口令或 Cookie。
export async function openGateway(address, port = 15751) {
  if (address !== local && !privateIp(address)) throw Error('请选择私有 IPv4 地址。');
  const authority = address + ':' + port, origin = 'http://' + authority;
  const pass = String(randomInt(10000000, 100000000));
  const session = randomBytes(32).toString('hex');
  const cookie = 'mp_lan=' + session;
  const attempts = new Map(), sockets = new Set();
  const allowed = req => req.headers.host === authority && (!req.headers.origin || req.headers.origin === origin)
    && (address === local ? req.socket.remoteAddress === local : privateIp(req.socket.remoteAddress))
    && /^\/(?!\/)/.test(req.url);
  const signed = req => (req.headers.cookie || '').split(/;\s*/).includes(cookie);
  const server = createServer((req,res) => {
    const reply = (status, body = '', type='text/plain') => {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control':'no-store',
        'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer' });
      res.end(body);
    };
    if (!allowed(req)) return reply(403);
    if (req.url === '/lan-entry' && req.method === 'POST' && req.headers.origin === origin) {
      if (Number(req.headers['content-length']) !== 8 || req.headers['transfer-encoding']) return reply(400);
      const ip = req.socket.remoteAddress;
      const now = Date.now();
      let slot = attempts.get(ip);
      if (!slot || slot.until < now) { slot = { n:0, until:now+60000 }; attempts.set(ip,slot); }
      if (++slot.n > 10) return reply(429);
      let input = '';
      req.on('data', d => {input += d;});
      req.on('end', () => {
        if (input !== pass) return reply(403);
        attempts.delete(ip);
        res.setHeader('Set-Cookie',cookie + '; Path=/; HttpOnly; SameSite=Strict');
        reply(204);
      });
      return;
    }
    if (!signed(req)) return req.method === 'GET' && req.url === '/' ? reply(200,gate,'text/html') : reply(403);
    const api = /^\/api\/multiplayer\/rooms(?:\/[A-Za-z0-9]{6}(?:\/(?:close|delete-save))?)?$/.test(req.url);
    if (!api && req.url.startsWith('/api/')) return reply(404);
    if (!['GET','HEAD'].includes(req.method) && !(api && req.method === 'POST' && req.headers.origin === origin)) return reply(405);
    const headers = { origin: localOrigin };
    for (const k of ['content-length','content-type','range','if-none-match','if-modified-since','accept','accept-encoding']) {
      if (req.headers[k]) headers[k] = req.headers[k];
    }
    const remote = request({ hostname:local, port:api?15750:15748, path:req.url, method:req.method, headers }, upstream => {
      const h = { ...upstream.headers, 'Referrer-Policy':'no-referrer' };
      for (const k of Object.keys(h)) if (k.startsWith('access-control-') || k==='set-cookie') delete h[k];
      res.writeHead(upstream.statusCode,h);
      upstream.pipe(res);
      upstream.on('error',()=>res.destroy());
    });
    remote.on('error', () => res.headersSent ? res.destroy() : reply(502, '房间服务连接失败'));
    res.on('close',()=>remote.destroy());
    req.pipe(remote);
  });
  server.on('connection', s => { sockets.add(s); s.on('close',()=>sockets.delete(s)); });
  server.on('upgrade', (req,client,head) => {
    if (!allowed(req) || !signed(req) || req.headers.origin !== origin || req.headers.upgrade?.toLowerCase() !== 'websocket'
        || !/^\/api\/multiplayer\/rooms\/[A-Za-z0-9]{6}\/ws\?/.test(req.url) || !req.headers['sec-websocket-key']) {
      client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return;
    }
    const remote = request({ hostname:local, port:15750, path:req.url, method:'GET',
      headers: { origin:localOrigin, connection:'Upgrade', upgrade:'websocket',
        'sec-websocket-key':req.headers['sec-websocket-key'], 'sec-websocket-version':'13' } });
    remote.on('upgrade',(response,upstream,rest) => {
      const close = () => { client.destroy(); upstream.destroy(); };
      upstream.on('error',close).on('close',close);
      client.on('error',close).on('close',close);
      if (client.destroyed) return close();
      client.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ' + response.headers['sec-websocket-accept'] + '\r\n\r\n');
      if (head.length) upstream.write(head);
      if (rest.length) client.write(rest);
      upstream.pipe(client).pipe(upstream);
    });
    remote.on('response', resp => {resp.resume(); client.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n');});
    remote.on('error',()=>client.destroy());
    client.on('error',()=>remote.destroy());
    remote.end();
  });
  await new Promise((ok,fail) => { server.once('error',fail); server.listen(port,address,ok); });
  return { origin, pass, close: () => new Promise(ok => {server.close(ok); for (const s of sockets) s.destroy();}) };
}
