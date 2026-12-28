'use strict';
// 两个临时同源标签页直接执行项目源码。所有请求均由 Playwright 本地拦截。
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { build } = require('esbuild');
const { resolve } = require('node:path');

async function verify(context, script) {
  await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  async function tab() {
    const page = await context.newPage();
    await page.goto('https://local.test/');
    await page.addScriptTag({ content: script });
    await page.evaluate(() => {
      window.archive = 'drpg-archive';
      window.result = req => new Promise((ok, fail) => {
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      });
      window.commit = tx => new Promise((ok, fail) => {
        tx.oncomplete = () => ok();
        tx.onabort = () => fail(tx.error);
      });
      window.api = window.storageTest.saveDb;
      window.slot = {
        id: 'slot_test', createdAt: 1, updatedAt: 2, name: '北港', appVersion: 'v3', tipMsgId: 129,
        preview: { turn: 3, playerName: '夜航员', location: '北港', lastText: '启航' },
        data: { messages: [{ id: 129, role: 'assistant', content: '尾部' }], stores: { foo: 'bar' } },
      };
    });
    return page;
  }
  const a = await tab(), b = await tab();
  const legacy = await a.evaluate(async () => {
    const req = indexedDB.open(archive, 3);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('slots', { keyPath: 'id' });
      req.result.createObjectStore('historyParts');
      req.result.createObjectStore('historyLinks', { keyPath: 'id' });
      req.result.createObjectStore('archiveImages');
    };
    const db = await result(req);
    const tx = db.transaction(['slots', 'historyParts', 'historyLinks'], 'readwrite');
    const slots = tx.objectStore('slots');
    const history = { origin: 'test', count: 128 };
    slots.put(slot);
    slots.put({ id: 'v1', name: '旧档', data: { messages: [], stores: {} } });
    slots.put({ ...slot, id: 'branch_1', branch: { origin: 'manual', parentMsgId: 128, pinned: true },
      data: { ...slot.data, history } });
    tx.objectStore('historyParts').put(Array.from({ length: 128 }, (_, i) => ({
      id: i + 1, role: 'assistant', content: '楼' + (i + 1),
    })), ['test', 0]);
    tx.objectStore('historyLinks').put({ id: 'branch_1', refs: [history] });
    await commit(tx);
    db.close();

    // 模拟创建摘要索引失败，升级需整体回滚，原连接仍允许打开版本 3。
    const create = IDBObjectStore.prototype.createIndex;
    IDBObjectStore.prototype.createIndex = function (...args) {
      if (args[0] === 'slotSummary') throw Error('模拟索引无法创建');
      return create.apply(this, args);
    };
    let list;
    try { list = await api.allMeta(); }
    finally { IDBObjectStore.prototype.createIndex = create; }
    const branch = await api.get('branch_1');
    window.holder = await result(indexedDB.open(archive));
    return { list, rows: branch.data.messages.length, version: holder.version,
      indexes: Array.from(holder.transaction('slots').objectStore('slots').indexNames) };
  });
  assert.deepEqual([legacy.version, legacy.indexes, legacy.rows], [3, [], 129]);
  assert.deepEqual(legacy.list.map(meta => meta.id), ['branch_1', 'slot_test', 'v1']);
  assert.deepEqual(legacy.list[2], { id: 'v1', name: '旧档' });
  assert.equal(legacy.list[0].branch.pinned, true);
  assert.match(await b.evaluate(() => api.allMeta().catch(error => error.message)), /旧页面仍占用存档库/);
  await a.evaluate(() => holder.close());
  const next = await b.evaluate(async () => {
    const list = await api.allMeta();
    const db = await result(indexedDB.open(archive));
    const version = db.version;
    db.close();
    const pinned = await result(indexedDB.open(archive, 3)).then(() => '', error => error.name);
    return { list, version, pinned };
  });
  const indexedList = legacy.list.map(({ branch: _old, ...meta }) => meta);
  assert.deepEqual(next, { list: indexedList, version: 4, pinned: 'VersionError' });
  // A 页仍记着先前建索引失败。B 页已升级后，A 页也须重新识别 v4。
  const lists = await Promise.all([a, b].map(page => page.evaluate(() => api.allMeta())));
  for (const list of lists) assert.deepEqual(list, indexedList);
  await a.evaluate(() => api.put({ ...slot, id: 'autosave', createdAt: 7 }));
  // 绕开应用层通知，模拟外部工具改写相同主键。
  await b.evaluate(async () => {
    const db = await result(indexedDB.open(archive));
    const tx = db.transaction('slots', 'readwrite');
    tx.objectStore('slots').put({ ...slot, id: 'autosave', createdAt: 19, name: '外部修改' });
    await commit(tx);
    db.close();
  });
  const changed = await a.evaluate(async () => {
    const reads = [];
    const restore = [];
    for (const prototype of [IDBObjectStore.prototype, IDBIndex.prototype]) {
      for (const op of ['get', 'openCursor', 'getAll']) {
        const original = prototype[op];
        prototype[op] = function (...args) {
          if ((this.objectStore ?? this).name === 'slots') reads.push(op);
          return original.apply(this, args);
        };
        restore.push(() => { prototype[op] = original; });
      }
    }
    try {
      const date = await api.get('autosave', { dateOnly: true });
      const list = await api.allMeta(id => id === 'autosave' || id.startsWith('slot_'));
      return { date, list, reads };
    } finally { for (const reset of restore) reset(); }
  });
  assert.deepEqual(changed.date, { createdAt: 19 });
  assert.equal(changed.list[0].name, '外部修改');
  assert.deepEqual(changed.reads, []);
  const branch = await b.evaluate(async () => {
    await api.editMeta('branch_1', { name: '新分支名' });
    const packed = await api.get('branch_1', { packed: true });
    const rows = (await api.get('branch_1')).data.messages;
    return [packed.name, packed.branch.pinned, packed.data.history, packed.data.messages.length,
      rows.length, rows[0].content, rows.at(-1).content];
  });
  assert.deepEqual(branch, ['新分支名', true, { origin: 'test', count: 128 }, 1, 129, '楼1', '尾部']);
  const rollback = await a.evaluate(async () => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const req = put.apply(this, args);
      if (this.name === 'slots') req.addEventListener('success', () => this.transaction.abort());
      return req;
    };
    let failed;
    try { failed = await api.editMeta('slot_test', { name: '错误' }).then(() => false, () => true); }
    finally { IDBObjectStore.prototype.put = put; }
    // 读完一项就取消，不能把部分结果返回给 UI。
    const next = IDBCursor.prototype.continue;
    IDBCursor.prototype.continue = function (...args) {
      next.apply(this, args);
      if (this.source.name === 'slotSummary') this.source.objectStore.transaction.abort();
    };
    let interrupted;
    try { interrupted = await api.allMeta().then(() => false, () => true); }
    finally { IDBCursor.prototype.continue = next; }
    return [failed, interrupted, (await api.allMeta()).find(row => row.id === slot.id).name];
  });
  assert.deepEqual(rollback, [true, true, '北港']);
  // 对方删除、重建档案且没有通知时，也不能返回旧 createdAt。
  await b.evaluate(async () => {
    const db = await result(indexedDB.open(archive));
    const tx = db.transaction('slots', 'readwrite');
    tx.objectStore('slots').delete('autosave');
    await commit(tx);
    db.close();
  });
  assert.equal(await a.evaluate(() => api.get('autosave', { dateOnly: true })), undefined);
  await b.evaluate(async () => {
    const db = await result(indexedDB.open(archive));
    const tx = db.transaction('slots', 'readwrite');
    tx.objectStore('slots').put({ id: 'autosave', createdAt: 31, data: slot.data });
    await commit(tx);
    db.close();
  });
  assert.deepEqual(await a.evaluate(() => api.get('autosave', { dateOnly: true })), { createdAt: 31 });
  console.log('Slot index OK · v3 升级中断、旧页占用、双页升级与回退、直接修改、删除、分支改名、读写中断');
}

(async () => {
  const { outputFiles } = await build({
    // 此处绕过 Vite 直接打包，存档模块所依赖的平台检测仍需网页构建环境。
    define: { 'import.meta.env': JSON.stringify({ MODE: 'production', PROD: true, DEV: false, BASE_URL: '/' }) },
    stdin: { resolveDir: resolve(__dirname, '../src/systems'), contents: 'export { saveDb } from "./saveDb";' },
    bundle: true, platform: 'browser', format: 'iife', globalName: 'storageTest', write: false,
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] });
  try { await verify(await browser.newContext({ serviceWorkers: 'block' }), outputFiles[0].text); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
