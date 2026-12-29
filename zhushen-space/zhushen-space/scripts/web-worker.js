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
  // 验证完成才接管后续请求。正在运行的页面自行选择安全的重载时机。
  await self.skipWaiting();
}

self.addEventListener('install', event => event.waitUntil(install()));
self.addEventListener('message', event => {
  if (event.data?.type === 'GET_VERSION') {
    event.ports[0]?.postMessage({ build: RELEASE.build, version: RELEASE.version });
  }
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});

// 按创建顺序只取本次构建之前的缓存，避免读到仍在安装的下一版。
async function olderShells() {
  const keys = (await caches.keys()).filter(key => key.startsWith(prefix) && /^\d+$/.test(key.slice(prefix.length)));
  return keys.slice(0, Math.max(0, keys.indexOf(cacheName)));
}

self.addEventListener('activate', event => event.waitUntil((async () => {
  const older = await olderShells();
  await Promise.all(older.slice(0, -1).map(key => caches.delete(key)));
  await self.clients.claim();
})()));

// 旧标签页可能仍需加载前一版的代码。仅复用已缓存的同源哈希文件，不缓存额外请求。
function hashedAsset(url) {
  return url.startsWith(root) && /^assets\/(?:[\w.-]+-[\w-]{8}\.(?:js|css|woff2|webp)|j52-\d{2}-[\w-]{8}\.mp4)$/.test(url.slice(root.length));
}

async function serve(request, key) {
  const current = key === root || allowed.has(key);
  const hit = current && await caches.match(key, { cacheName }).catch(() => undefined);
  if (hit) return hit;
  if (request.mode !== 'navigate' && hashedAsset(key)) {
    const previous = (await olderShells().catch(() => [])).pop();
    const asset = previous && await caches.match(key, { cacheName: previous }).catch(() => undefined);
    if (asset && validAsset(key, asset)) return asset;
  }
  const response = await fetch(request);
  if (current && key !== root && validAsset(key, response)) {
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
  // 首页只使用当前构建。接口、查询参数、用户数据和大型资源不经过缓存。
  if (request.mode === 'navigate' && (request.url === root || request.url === absolute('index.html'))) {
    event.respondWith(serve(request, root));
  } else if (allowed.has(request.url) || (request.mode !== 'navigate' && hashedAsset(request.url))) {
    event.respondWith(serve(request, request.url));
  }
});
