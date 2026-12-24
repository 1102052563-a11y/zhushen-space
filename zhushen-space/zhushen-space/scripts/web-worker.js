// RELEASE 由 scripts/web-client.mjs 根据本次 Vite 产物注入。
const root = self.registration.scope;
const prefix = 'lunhui-shell:' + root + ':';
const cacheName = prefix + RELEASE.build;
const absolute = path => new URL(path, root).href;
const allowed = new Set([...RELEASE.shell, ...RELEASE.assets].map(absolute));

function validAsset(url, response) {
  // Pages 对已失效的哈希文件可能返回状态码 200 的首页。
  const type = response.headers.get('content-type') || '';
  return response.status === 200 && !response.redirected && !/text\/html/i.test(type)
    && (!url.endsWith('.js') || /javascript/i.test(type))
    && (!url.endsWith('.css') || /text\/css/i.test(type));
}

async function install() {
  const cache = await caches.open(cacheName);
  try {
    const urls = RELEASE.shell.map(absolute);
    await cache.addAll([root, ...urls].map(url => new Request(url, {
      cache: 'no-cache', credentials: 'omit', redirect: 'error',
    })));
    const index = await cache.match(root);
    if (!(await index.text()).includes(RELEASE.build)) throw new Error('首页与客户端版本不一致');
    for (const url of urls) {
      if (!validAsset(url, await cache.match(url))) throw new Error('客户端资源不可用 ' + url);
    }
  } catch (error) {
    await caches.delete(cacheName);
    throw error; // 继续使用之前安装完整的版本
  }
}

self.addEventListener('install', event => event.waitUntil(install()));
self.addEventListener('message', event => {
  if (event.data?.type === 'GET_VERSION') {
    event.ports[0]?.postMessage({ build: RELEASE.build, version: RELEASE.version });
  }
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
  await self.clients.claim();
})()));

async function serve(request, key) {
  const hit = await caches.match(key, { cacheName }).catch(() => undefined);
  if (hit) return hit;
  const response = await fetch(request);
  if (key !== root && validAsset(key, response)) {
    try {
      const cache = await caches.open(cacheName);
      await cache.put(key, response.clone());
    } catch { /* 空间不足时保留正常的网络响应 */ }
  }
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('Range') || request.headers.has('Authorization')) return;
  // 只处理准确匹配的应用首页和本次构建清单。接口、查询参数、用户数据和大型资源不经过缓存。
  if (request.mode === 'navigate' && (request.url === root || request.url === absolute('index.html'))) {
    event.respondWith(serve(request, root));
  } else if (allowed.has(request.url)) {
    event.respondWith(serve(request, request.url));
  }
});
