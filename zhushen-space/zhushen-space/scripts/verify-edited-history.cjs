'use strict';
// 新建临时 Chromium 上下文，读取量只统计本轮准备存档期间，不含造档、检查和导出。
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const { resolve } = require('node:path');

async function exercise(compare) {
  const { saveDb, webReplaceMessages, webEditMessage, readWebWindow, webPatchMessages } = window.storageTest;
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const slot = id => ({ id, data: { messages: [], stores: {} } });
  const photo = 'data:image/png;base64,Q2hlY2s=';
  const rows = Array.from({ length: 10000 }, (_, i) => ({
    id: i * 3 + 17, role: i % 2 ? 'assistant' : 'user', content: '车站记录' + i + '站台的微光映在铁轨上。'.repeat(30),
    raw: '原文' + i,
  }));
  rows[5].images = [{ url: photo, anchor: '改字块' }];
  rows[2301].images = [{ url: photo, anchor: '原样块' }];
  rows[9900].inputImages = [photo];
  await webReplaceMessages(rows);
  let { version } = await readWebWindow({ countUsers: false }, 96);
  const measurements = [];
  async function plan(label, expected) {
    const proto = IDBObjectStore.prototype;
    const original = proto.getAll;
    const stats = { label, messages: 0, blocks: 0 };
    proto.getAll = function (...args) {
      const request = original.apply(this, args);
      if (this.name === 'messages' || this.name === 'historyParts') {
        const key = this.name === 'messages' ? 'messages' : 'blocks';
        request.addEventListener('success', () => { stats[key] += request.result.length; });
      }
      return request;
    };
    try {
      const start = performance.now();
      const result = await saveDb.planWeb(version, false);
      stats.ms = Math.round(performance.now() - start);
      measurements.push(stats);
      if (!compare) check(stats.messages === expected, label + ' 读取量异常 ' + JSON.stringify(stats));
      return result;
    } finally { proto.getAll = original; }
  }
  async function edit(i, content) {
    version = (await webEditMessage(version, rows[i].id, content)).version;
    rows[i].content = content;
    delete rows[i].raw;
  }
  async function verify(id, expected) {
    const saved = (await saveDb.get(id)).data.messages;
    check(saved.length === expected.length, id + ' 长度错误');
    for (const [i, row] of saved.entries()) {
      const target = expected[i];
      check(row.id === target.id && row.role === target.role && row.content === target.content &&
        row.raw === target.raw && JSON.stringify(row.images) === JSON.stringify(target.images) &&
        JSON.stringify(row.inputImages) === JSON.stringify(target.inputImages), id + ' 楼序或内容不一致 ' + i);
    }
  }
  await saveDb.put(slot('old'), await plan('首次封存', 10000));
  const before = structuredClone(rows);
  await edit(5, '更正早期正文');
  const first = await plan('改一楼', 128 + 144);
  const partial = structuredClone(rows);
  // 事务失败不能提前消费来源，也不能创建半份新档。
  const originalAdd = IDBObjectStore.prototype.add;
  let failed = false;
  try {
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'historyParts') throw new DOMException('测试写入中止', 'QuotaExceededError');
      return originalAdd.apply(this, args);
    };
    await saveDb.put(slot('edited'), first);
  } catch { failed = true; }
  finally { IDBObjectStore.prototype.add = originalAdd; }
  check(failed && !await saveDb.get('edited'), '失败写入遗留了新存档');
  await saveDb.put(slot('edited'), await plan('中止后重试', 272));
  await verify('old', before);
  await verify('edited', partial);
  await edit(127, '同一块末楼');
  await edit(128, '下一块首楼');
  await edit(129, '同一块再改');
  await edit(8501, '远处修改');
  await edit(9999, '末页修改');
  const next = await plan('跨三块并改末页', 384 + 144);
  // 计划完成后删除源槽，新档依然必须有完整的文字和图片，不能只复制图片引用。
  await saveDb.del('old');
  await saveDb.del('edited');
  await saveDb.put(slot('many'), next);
  await verify('many', rows);
  await edit(25, '源档回收');
  await saveDb.del('many');
  await saveDb.put(slot('rebuilt'), await plan('准备前源档已删除', 10000));
  await verify('rebuilt', rows);
  await edit(999, '尚未存档');
  const stale = version;
  rows[752].content = '改变其他旧楼';
  version = await webPatchMessages([rows[752]], [], version);
  let refused = false;
  try { await saveDb.planWeb(stale, false); } catch { refused = true; }
  check(refused, '未拒绝旧对话版本');
  await saveDb.put(slot('replaced'), await plan('混合写入切换来源', 10000));
  await verify('replaced', rows);
  return measurements;
}

(async () => {
  const baseline = process.argv.find(v => v.startsWith('--baseline='));
  const source = baseline ? resolve(baseline.slice(11)) : resolve(__dirname, '../src');
  const output = await build({
    // 此处绕过 Vite 直接打包，存档模块所依赖的平台检测仍需网页构建环境。
    define: { 'import.meta.env': JSON.stringify({ MODE: 'production', PROD: true, DEV: false, BASE_URL: '/' }) },
    stdin: { resolveDir: resolve(source, 'systems'), contents:
      'export { saveDb } from "./saveDb"; export { webReplaceMessages, webEditMessage, readWebWindow, webPatchMessages } from "./webMessageWindow";' },
    write: false, bundle: true, format: 'iife', platform: 'browser', globalName: 'storageTest',
    nodePaths: [resolve(__dirname, '../node_modules')],
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  try {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    await ctx.route('**/*', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' }));
    const page = await ctx.newPage();
    await page.goto('https://edits.test/');
    await page.addScriptTag({ content: output.outputFiles[0].text });
    const results = await page.evaluate(exercise, !!baseline);
    for (const stat of results) console.log(JSON.stringify(stat));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
