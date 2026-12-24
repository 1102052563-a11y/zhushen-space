'use strict';
// node scripts/verify-library-startup.cjs [read|migration]。隔离临时浏览器，在请求成功与事务提交之间中止。
const assert = require('node:assert/strict');
const { openGame, run } = require('./verify-domain-common.cjs');
const origin = 'https://local.test';
const book = { id: 'test-local', name: '本地雾港志', entries: [], enabled: true, createdAt: 1 };
const preset = { id: 'test-preset', name: '雾港个人预设', entries: [], regexScripts: [] };
const data = { worldBooks: [book], textWorldBooks: [], textPresets: [preset] };

async function snapshot(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('drpg-wb');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const records = await new Promise((resolve, reject) => {
        const tx = db.transaction('kv');
        const result = tx.objectStore('kv').getAll();
        tx.oncomplete = () => resolve(result.result);
        tx.onabort = () => reject(tx.error);
      });
      const { worldBooks, textWorldBooks, textPresets } = JSON.parse(localStorage.getItem('drpg-settings')).state;
      return { records, settings: { worldBooks, textWorldBooks, textPresets }, ...window.__library };
    } finally { db.close(); }
  });
}

async function scenario(browser, mode) {
  const { page, button, errors, close } = await openGame(browser, {
    keys: [], progress: () => ({}), models: [],
    respond() { errors.push('启动期间不应发起模型请求'); return ''; },
  });
  try {
    await page.goto(origin + '/empty-test');
    const old = mode === 'migration' ? data : { ...data, worldBooks: [{ ...book, id: 'other', name: '过期设置副本' }] };
    await page.evaluate(async ({ mode, data, old }) => {
      localStorage.setItem('drpg-settings', JSON.stringify({ version: 0, state: old }));
      if (mode !== 'read') return;
      await new Promise((resolve, reject) => {
        const open = indexedDB.open('drpg-wb', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('kv').put(data, 'books');
        open.onsuccess = () => { open.result.close(); resolve(); };
        open.onerror = () => reject(open.error);
      });
    }, { mode, data, old });
    await page.addInitScript(mode => {
      if (window !== top) return;
      const state = window.__library = { fail: true, aborted: 0, writes: 0 };
      for (const method of ['get', 'put', 'add']) {
        const send = IDBObjectStore.prototype[method];
        IDBObjectStore.prototype[method] = function (...args) {
          const request = send.apply(this, args);
          const tx = this.transaction;
          if (tx.db.name !== 'drpg-wb' || this.name !== 'kv') return request;
          if (method !== 'get') tx.addEventListener('complete', () => state.writes++);
          if (state.fail && (mode === 'read') === (method === 'get')) {
            request.addEventListener('success', () => { state.aborted++; tx.abort(); });
          }
          return request;
        };
      }
    }, mode);
    let downloads = 0;
    page.on('request', request => { if (request.url().startsWith(origin + '/presets/')) downloads++; });
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    await page.getByText(/个人资料库读取失败/).first().waitFor();
    await page.waitForTimeout(1100); // 超过旧设置与资料库的两段防抖窗口。
    const failed = await snapshot(page);
    assert.ok(failed.aborted >= 1);
    assert.equal(failed.writes, 0);
    assert.deepEqual(failed.settings, old, '升级旧设置后，重试前必须保留旧资料');
    assert.deepEqual(failed.records, mode === 'read' ? [data] : []);
    assert.equal(downloads, 0);
    await page.evaluate(() => { window.__library.fail = false; });
    await button('重试读取').click();
    await button('系统设置').click();
    await page.getByText('世界选择', { exact: true }).first().click();
    const own = page.locator('button[title="点击重命名"]').filter({ hasText: book.name });
    await own.waitFor();
    await page.locator('button[title="点击重命名"]').filter({ hasText: '休闲世界' }).waitFor();
    await page.waitForTimeout(1050);
    const ready = await snapshot(page);
    assert.ok(downloads > 0);
    assert.deepEqual(ready.records, [data]);
    assert.deepEqual(ready.settings, { worldBooks: [], textWorldBooks: [], textPresets: [] });
    assert.equal(ready.writes, mode === 'read' ? 0 : 1, '内置补种不能改写个人库');
    await own.click();
    const input = page.locator('input:focus');
    await input.fill('新雾港志');
    await input.press('Enter');
    await page.waitForFunction(n => window.__library.writes > n, ready.writes);
    const edited = await snapshot(page);
    assert.deepEqual(edited.records, [{ ...data, worldBooks: [{ ...book, name: '新雾港志' }] }]);
    assert.equal(edited.writes, ready.writes + 1);
    assert.deepEqual(errors, []);
    console.log('LIBRARY OK', mode, '事务中止 → 安全重试 → 内置补种 → 个人改名写入一次');
  } catch (error) {
    console.error(mode, errors, (await page.locator('body').innerText()).slice(0, 200));
    throw error;
  } finally { await close(); }
}
run(scenario, ['read', 'migration']).catch(error => { console.error(error); process.exitCode = 1; });
