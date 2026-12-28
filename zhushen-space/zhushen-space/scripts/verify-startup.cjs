'use strict';
// 仅对隔离上下文里的临时数据库注入故障。模型请求由 openGame 在本机应答。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function ledger(page, seed = false) {
  return page.evaluate(async seed => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('drpg-core-kv', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => resolve(open.result);
    });
    try {
      const rows = await new Promise((resolve, reject) => {
        const tx = db.transaction('kv', seed ? 'readwrite' : 'readonly');
        const store = tx.objectStore('kv');
        const requests = ['drpg-npc-core', 'drpg-items-core', 'drpg-wallet'].map(key => {
          if (seed) store.put('旧档-' + key, key);
          return store.get(key);
        });
        tx.oncomplete = () => resolve(requests.map(req => req.result ?? null));
        tx.onabort = () => reject(tx.error);
      });
      if (seed) localStorage.setItem('drpg-cores-reseed', JSON.stringify({ __rf: 1, t: Date.now(), v: '1' }));
      return { rows, flag: localStorage.getItem('drpg-cores-reseed') };
    } finally { db.close(); }
  }, seed);
}

async function legacyWallet(page, composer) {
  const old = await page.evaluate(async () => {
    const key = 'drpg-wallet';
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('drpg-core-kv');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    const data = store.get(key);
    store.delete(key);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    const raw = data.result ?? JSON.stringify({ state: { balances: { coin: 37 } }, events: [] });
    localStorage.setItem(key, raw);
    return raw;
  });
  await page.addInitScript(() => {
    localStorage.setItem('drpg-pending-started', '1');
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const req = put.apply(this, args);
      if (this.transaction.db.name === 'drpg-core-kv' && args[1] === 'drpg-wallet' &&
          !sessionStorage.getItem('wallet-aborted')) {
        req.addEventListener('success', () => {
          sessionStorage.setItem('wallet-aborted', '1');
          this.transaction.abort();
        }, { once: true });
      }
      return req;
    };
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await composer.waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('wallet-aborted')), '1');
  assert.equal(await page.evaluate(() => localStorage.getItem('drpg-wallet')), old);
  assert.equal((await ledger(page)).rows[2], null);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await composer.waitFor();
  assert.equal((await ledger(page)).rows[2], old);
  assert.equal(await page.evaluate(() => localStorage.getItem('drpg-wallet')), null);
}

async function scenario(browser, mode) {
  let calls = 0;
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    progress: s => ({ turn: read(s, 'drpg-misc').turnCount }),
    respond: () => '你在车站等到了第' + ++calls + '列车。列车缓慢地驶向北方。',
  });
  const { page, start, button, composer, current, errors, close } = game;
  const original = '等待下一趟列车', draft = '先检查车票';
  try {
    const first = await start('独立读档测试');
    if (mode === 'legacy') {
      await legacyWallet(page, composer);
      assert.deepEqual(await current(), first);
      assert.equal(calls, 1);
      assert.deepEqual(errors, []);
      console.log('STARTUP legacy OK');
      return;
    }
    await composer.fill(draft);
    await page.evaluate(({ original, mode }) => {
      const put = (name, v, ready = 1) => localStorage.setItem('drpg-pending-' + name, JSON.stringify({
        __rf: 1, v, t: Date.now(), ready,
      }));
      put('started', '1');
      put('regen', '\0turn-regen:1\n' + JSON.stringify({ turn: 2, input: original }), mode === 'staged' ? 0 : 1);
      if (mode === 'conflict') put('revar', JSON.stringify({ turn: 2, input: original, narrative: '已废弃' }));
      if (mode === 'interrupted') localStorage.setItem('drpg-unfinished-turn-v1',
        JSON.stringify({ turn: 1, inputId: 1, phase: 'generation' }));
    }, { original, mode });
    const beforeReset = mode === 'ledger' ? await ledger(page, true) : undefined;
    const failure = { images: '图片库读取失败', chat: '对话记录读取失败', ledger: '事件账本重置失败' }[mode];
    const failing = !!failure;
    if (failing) await page.addInitScript(mode => {
      const method = mode === 'ledger' ? 'delete' : 'getAll';
      const send = IDBObjectStore.prototype[method];
      window.aborted = 0;
      IDBObjectStore.prototype[method] = function (...args) {
        const req = send.apply(this, args);
        // 最后一项删除成功才中止事务，确认前两项也一并回滚。
        const target = mode === 'ledger'
          ? this.transaction.db.name === 'drpg-core-kv' && this.name === 'kv' && args[0] === 'drpg-wallet'
          : this.name === (mode === 'images' ? 'img' : 'messages');
        if (target && !window.aborted) {
          req.addEventListener('success', () => {
            if (window.aborted) return;
            window.aborted++;
            this.transaction.abort();
          }, { once: true });
        }
        return req;
      };
    }, mode);
    await page.reload({ waitUntil: 'domcontentloaded' });
    const stamp = await page.evaluate(() => performance.timeOrigin);
    if (failing) {
      await page.getByText(failure).waitFor();
      assert.equal(await page.evaluate(() => window.aborted), 1);
      if (mode === 'ledger') {
        const aborted = await ledger(page);
        assert.deepEqual(aborted.rows, beforeReset.rows, '中止事务必须保留全部旧账本');
        assert.ok(aborted.flag, '未成功的重置任务不能丢失');
      }
      assert.deepEqual(await current(), first);
      assert.equal(await composer.count(), 0);
      assert.equal(await page.evaluate(() => localStorage.getItem('drpg-pending-regen')), null);
      await button('重试读取').evaluate(el => { el.click(); el.click(); });
    }
    await composer.waitFor();
    if (mode === 'ledger') {
      const { rows, flag } = await ledger(page);
      assert.equal(flag, null);
      assert.deepEqual(rows.slice(0, 2), [null, null]);
      // 恢复时钱包立即按已读余额建账。不能保留旧流水，也不能跳过首次建账。
      const data = rows[2];
      assert.ok(data, '重置成功后应建立钱包初始流水');
      const snap = JSON.parse(data.startsWith('LZ') ? require('lz-string').decompressFromUTF16(data.slice(2)) : data);
      assert.deepEqual(snap.log.map(e => [e.op, e.payload.balances]), [
        ['seed', { 乐园币: 0, 灵魂钱币: 0, 技能点: 0, 黄金技能点: 0 }],
      ]);
    }
    assert.equal(await composer.inputValue(), draft);
    if (failing || mode === 'interrupted') {
      await page.getByText('查看已撤销的行动', { exact: true }).click();
      await button('追加到当前草稿').click();
      assert.equal(await composer.inputValue(), draft + '\n' + original);
    }
    if (mode === 'conflict') await page.getByText(/检测到冲突的恢复记录/).first().waitFor();
    if (mode === 'staged') {
      const raw = await page.evaluate(() => localStorage.getItem('drpg-pending-regen'));
      assert.equal(JSON.parse(raw).ready, 0, '不能清除另一窗口仍在写入的回退记录');
    }
    assert.equal(await page.evaluate(() => performance.timeOrigin), stamp);
    assert.equal(calls, 1);
    assert.deepEqual(await current(), first);
    assert.deepEqual(errors, []);
    console.log('STARTUP', mode, 'OK');
  } catch (error) {
    console.error(mode, calls, errors, (await page.locator('body').innerText()).slice(-280));
    throw error;
  } finally { await close(); }
}
run(scenario, ['chat', 'images', 'ledger', 'legacy', 'interrupted', 'conflict', 'staged'])
  .catch(error => { console.error(error); process.exitCode = 1; });
