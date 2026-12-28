// node --test scripts/web-client.node-test.mjs。独立临时站点，不读写正式游戏或 dist。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { webClient } from './web-client.mjs';

async function fixture(id) {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'lunhui-pwa-'));
  const files = {
    'index.html': '<html><head></head><body><script type="module" src="./entry.js"></script></body></html>',
    'entry.js': `window.marker = import.meta.env.VITE_WEB_VERSION + '-' + import.meta.env.VITE_WEB_BUILD;
      window.play = () => import('./GameRuntime.js'); window.lazy = () => import('./Other.js');
      window.styles = () => import('./panel.css');`,
    'GameRuntime.js': 'import "./style.css"; export const loaded = true;',
    'style.css': 'body { background: #aabbcc }',
    'panel.css': '.optional { color: blue }',
    'Other.js': 'export const optional = true;',
  };
  for (const [name, body] of Object.entries(files)) writeFileSync(join(root, name), body);
  try {
    const { output } = await build({ root, base: '/game/', configFile: false, publicDir: false,
      logLevel: 'error', plugins: [webClient('1.2.3', id)], build: { write: false } });
    return Object.fromEntries(output.map(file => [file.fileName, file.code ?? file.source]));
  } finally {
    for (const name of Object.keys(files)) unlinkSync(join(root, name));
    rmdirSync(root);
  }
}

test('桌面构建保留正式版本且不输出网页更新程序', async () => {
  const files = await fixture('');
  assert.equal(files['sw.js'], undefined);
  assert.equal(files['web-version.json'], undefined);
  assert.ok(Object.values(files).some(body => body.includes('1.2.3')));
});

test('离线缓存清单只包含实际输出的静态资源，排除纯样式模块的临时脚本', async () => {
  const files = await fixture('100003');
  const { assets } = JSON.parse(files['sw.js'].split('\n')[0].slice('const RELEASE = '.length, -1));
  assert.deepEqual(assets.slice().sort(), Object.keys(files).filter(name => name.startsWith('assets/')).sort());
});

test('手机客户端离线启动、失败回退和确认升级', { timeout: 45000 }, async t => {
  const [first, next] = await Promise.all([fixture('100001'), fixture('100002')]);
  let site = first;
  const server = createServer((req, res) => {
    const name = req.url.slice('/game/'.length) || 'index.html';
    const mime = { js: 'application/javascript', css: 'text/css', html: 'text/html', webp: 'image/webp' };
    const body = site[name] ?? (name.endsWith('.webp') ? 'cover' : 'other');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', mime[name.split('.').pop()] || 'text/plain');
    res.end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.goto(`http://127.0.0.1:${server.address().port}/game/`);
  await page.evaluate(async () => {
    await caches.open('another-app');
    localStorage.progress = 'kept';
    await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  async function checkOffline(marker) {
    await page.context().setOffline(true);
    await page.reload();
    assert.equal(await page.evaluate(() => window.marker), marker);
    assert.ok(await page.evaluate(async () => (await window.play()).loaded));
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(170, 187, 204)');
    assert.equal(await page.evaluate(() => localStorage.progress), 'kept');
    await page.context().setOffline(false);
  }
  await checkOffline('1.2.3-100001');
  const keys = await page.evaluate(async () => {
    await fetch('/game/proxy/test');
    await fetch('/game/cover-bg.webp?custom=1');
    const name = (await caches.keys()).find(k => k.startsWith('lunhui-shell:'));
    return (await (await caches.open(name)).keys()).map(r => r.url);
  });
  assert.ok(!keys.some(url => /Other-|proxy|custom/.test(url)));

  // 部署过程中新版 worker 与旧首页同时出现，禁止激活不完整的版本。
  site = { ...next, 'index.html': first['index.html'] };
  const updated = () => page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    await reg.update();
    const worker = reg.installing ?? reg.waiting;
    if (!worker) return 'redundant';
    if (worker.state === 'installing') await new Promise(resolve => worker.addEventListener('statechange', resolve, { once: true }));
    return worker.state;
  });
  assert.equal(await updated(), 'redundant');
  await checkOffline('1.2.3-100001');
  site = next;
  assert.equal(await updated(), 'installed');
  const release = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    const channel = new MessageChannel();
    const version = new Promise(resolve => { channel.port1.onmessage = event => resolve(event.data); });
    reg.waiting.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
    return version;
  });
  assert.deepEqual(release, JSON.parse(next['web-version.json']));
  assert.equal(await page.evaluate(() => window.marker), '1.2.3-100001');
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    const claimed = new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    await claimed;
  });
  await checkOffline('1.2.3-100002');
  const remaining = await page.evaluate(() => caches.keys());
  assert.ok(remaining.includes('another-app'));
  assert.equal(remaining.filter(key => key.startsWith('lunhui-shell:')).length, 1);
});
