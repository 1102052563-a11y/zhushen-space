'use strict';
// 隔离浏览器存储。按表记录实际读取的行数，逐楼比对写入后的结果。
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const { resolve } = require('node:path');

async function exercise(baseline) {
  const { db, readWebWindow, webReplaceMessages, saveDb, IdleHistory } = window.storage;
  function check(result, msg) { if (!result) throw Error(msg); }
  const image = 'data:image/png;base64,' + 'dGVz'.repeat(256);
  const text = '穿过林地，过桥后到达湖边。'.repeat(15);
  const rows = Array.from({ length: 10000 }, (_, i) => ({
    id: i * 3 + 7, role: i % 2 ? 'assistant' : 'user', content: i + text, raw: undefined,
    ...(i % 8 ? {} : { dice: [{ actorName: '访客', action: '探索', chosen: i % 20 + 1, success: !!(i % 16),
      rerolls: undefined, consequences: ['线索', String(i)] }] }),
    ...(i % 128 === 1 ? { images: [{ url: image, anchor: '湖边', prompt: '山林', ts: i, nsfw: '0' },
      { url: '/map.webp', anchor: '过桥' }] } : {}),
    ...(i % 128 === 2 ? { inputImages: [image, '/route.webp', image] } : {}),
  }));
  const connection = await db();
  async function run(mode) {
    await webReplaceMessages(rows);
    const legacy = mode === 'legacy';
    const expired = mode === 'expired';
    const copy = structuredClone(rows);
    // 旧图直接保存在消息表，模拟 v3 就地升级后仍未改写的记录。每块最后一楼故意跳号。
    if (legacy) {
      const tx = connection.transaction('messages', 'readwrite');
      for (let i = 127; i < 9856; i += 128) {
        copy[i].images = [{ url: image, anchor: '旧图' }];
        tx.objectStore('messages').put(copy[i]);
      }
      await new Promise((ok, fail) => { tx.oncomplete = ok; tx.onabort = () => fail(tx.error); });
    }
    // 用测试时钟只触发 30 秒缓存释放。压缩、解压、IDB 事务均实际执行。
    let expire, packing;
    const clock = window.setTimeout;
    const pack = IdleHistory.prototype.pack;
    if (expired) {
      window.setTimeout = (fn, ms, ...args) => {
        if (ms === 30000) { expire = fn; return -1; }
        return clock(fn, ms, ...args);
      };
      IdleHistory.prototype.pack = function (...args) { return packing = pack.apply(this, args); };
    }
    let page;
    try {
      page = await readWebWindow({}, 96);
      if (expired) {
        expire?.();
        if (!baseline) check(packing, '旧块没有进入压缩流程');
        await packing;
      }
    } finally {
      window.setTimeout = clock;
      IdleHistory.prototype.pack = pack;
    }
    const stats = { mode, messages: 0, pictures: 0 };
    const proto = IDBObjectStore.prototype;
    const get = proto.get, getAll = proto.getAll;
    for (const [name, read] of [['get', get], ['getAll', getAll]]) {
      proto[name] = function (...args) {
        const req = read.apply(this, args);
        if (this.name === 'messages' || this.name === 'messageImages') {
          const field = this.name === 'messages' ? 'messages' : 'pictures';
          req.addEventListener('success', () => { stats[field] += name === 'get' ? 1 : req.result.length; });
        }
        return req;
      };
    }
    let plan;
    try {
      const start = performance.now();
      plan = await saveDb.planWeb(page.version, false);
      stats.ms = Math.round(performance.now() - start);
    } finally {
      proto.get = get;
      proto.getAll = getAll;
    }
    check(stats.pictures === 158, '附件读取异常 ' + JSON.stringify(stats));
    if (!baseline) check(stats.messages === 144 + (legacy ? 77 : 0), '整块重复读取 ' + JSON.stringify(stats));
    await saveDb.put({ id: mode, data: { stores: {}, messages: [] } }, plan);
    const saved = (await saveDb.get(mode)).data.messages;
    check(saved.length === copy.length, '存档长度');
    for (let i = 0; i < copy.length; i++) {
      const row = saved[i];
      check(JSON.stringify(row) === JSON.stringify(copy[i]) && Object.hasOwn(row, 'raw') &&
        (!row.dice || Object.hasOwn(row.dice[0], 'rerolls')), mode + ' 第 ' + (i + 1) + ' 楼不一致');
    }
    return stats;
  }
  const results = [];
  for (const mode of ['warm', 'expired', 'legacy']) results.push(await run(mode));
  await webReplaceMessages(rows);
  const fresh = await readWebWindow({}, 96);
  const tx = connection.transaction('messageImages', 'readwrite');
  tx.objectStore('messageImages').delete(rows[1].id);
  await new Promise((ok, fail) => { tx.oncomplete = ok; tx.onabort = () => fail(tx.error); });
  let error;
  try { await saveDb.planWeb(fresh.version, false); } catch (reason) { error = reason; }
  check(error && /图片记录不完整/.test(error.message), '缺图时不能写入不完整存档');
  return results;
}

(async () => {
  const old = process.argv.find(s => s.startsWith('--baseline='));
  const src = old ? resolve(old.slice(11)) : resolve(__dirname, '../src');
  const bundle = await build({
    // 此处绕过 Vite 直接打包，存档模块所依赖的平台检测仍需网页构建环境。
    define: { 'import.meta.env': JSON.stringify({ MODE: 'production', PROD: true, DEV: false, BASE_URL: '/' }) },
    stdin: { resolveDir: resolve(src, 'systems'), contents: [
      'export { db } from "./webChatStorage";',
      'export { readWebWindow, webReplaceMessages } from "./webMessageWindow";',
      'export { saveDb } from "./saveDb";',
      'export { IdleHistory } from "./idleHistory";',
    ].join('\n') },
    nodePaths: [resolve(__dirname, '../node_modules')],
    write: false, bundle: true, format: 'iife', globalName: 'storage', platform: 'browser',
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html>' }));
    await page.goto('https://history.test/');
    // 固定普通设备的缓存预算，低内存回退另由单测覆盖。
    await page.evaluate(() => Object.defineProperty(navigator, 'deviceMemory', { value: 8 }));
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    console.log('RICH HISTORY OK', JSON.stringify(await page.evaluate(exercise, !!old)));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
