'use strict';
// 在隔离长档中记录 getAll 和实际写入，核对末页写回与历史编辑的不同先后顺序。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    progress: state => ({ turn: read(state, 'drpg-misc').turnCount }),
    respond: () => '抵达雾港。',
  });
  const { page, button, start, composer, errors, close } = game;
  const expand = button('载入全部');
  const save = button('✓ 保存');
  const message = id => page.locator('[data-msg-id="' + id + '"]');
  const comic = {
    msgId: 300, source: '雾港记录300', pages: [{ url: '/港口.png', prompt: '帆船' }],
  };
  const insert = () => page.evaluate(detail => window.dispatchEvent(new CustomEvent('zs-comic-insert', { detail })), comic);
  try {
    await start('航海员');
    await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('drpg-chat');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction(['messages', 'restore'], 'readwrite');
        const rows = tx.objectStore('messages');
        rows.clear();
        for (let id = 1; id <= 300; id++) rows.put({
          id, role: id % 2 ? 'user' : 'assistant', content: '雾港记录' + id, raw: '旧原文' + id,
        });
        tx.objectStore('restore').delete('message-state');
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    }));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await button('返回当前对话').click();
    await composer.waitFor();
    await expand.waitFor();
    await page.evaluate(mode => {
      const trace = window.floorTrace = {
        hold: ['paged', 'remount', 'late'].includes(mode), fail: mode === 'retry', fullReads: 0, tailReads: 0, writes: [], failures: [],
      };
      window.addEventListener('lunhui:storage-error', e => trace.failures.push(e.detail));
      const { put, getAll } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.getAll = function (...args) {
        if (this.name === 'messages' && args[0] == null && !args[1]) trace.fullReads++;
        if (this.name === 'messages' && args[1] === 96 && trace.writes.length) trace.tailReads++;
        return getAll.apply(this, args);
      };
      IDBObjectStore.prototype.put = function (row, ...args) {
        const req = put.call(this, row, ...args);
        if (this.name !== 'messages') return req;
        if (trace.fail) {
          trace.fail = false;
          this.transaction.abort();
          return req;
        }
        trace.writes.push(row);
        const wait = () => { if (trace.hold) this.getKey(row.id).onsuccess = wait; };
        if (trace.hold) req.addEventListener('success', wait, { once: true });
        return req;
      };
    }, mode);
    const tailFirst = mode === 'remount' || mode === 'settled' || mode === 'instant';
    if (mode !== 'tail') {
      const id = tailFirst ? 4 : 3;
      const search = page.getByRole('searchbox');
      await search.fill('#' + id);
      await search.press('Enter');
      await message(id).locator('button[title^="编辑这"]').click();
      const draft = message(id).locator('textarea');
      // 楼 3 和 4 都早于末尾的第 300 楼。编辑历史应说明本次回退风险，不能让人误点重写最新回合。
      const description = await draft.evaluate(el => document.getElementById(el.getAttribute('aria-describedby'))?.textContent ?? '');
      assert.match(description, /历史记录.*回退点.*存档/);
      assert.match(description, /替代原始文本/);
      assert.doesNotMatch(description, /可用「重新生成正文」/);
      const text = '校正行动与正文' + id;
      await draft.fill(text);
      if (tailFirst && mode !== 'instant') {
        const initial = await draft.elementHandle();
        await insert();
        await page.waitForFunction(() => window.floorTrace.writes.some(row => row.id === 300));
        if (mode === 'settled') {
          await page.waitForFunction(() => window.floorTrace.tailReads > 0);
          await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))));
        }
        assert.ok(await expand.isDisabled());
        assert.ok(await draft.evaluate((node, old) => node === old && node === document.activeElement, initial));
        assert.equal(await draft.inputValue(), text);
      }
      if (mode === 'instant') {
        await save.evaluate((button, detail) => {
          window.dispatchEvent(new CustomEvent('zs-comic-insert', { detail }));
          button.click();
        }, comic);
      } else await save.click();
      if (mode === 'retry') {
        const alert = page.getByRole('alert').filter({ hasText: '编辑未保存' });
        await alert.getByRole('button', { name: /^返回/ }).click();
        assert.equal(await draft.inputValue(), text);
        assert.equal(await page.evaluate(id => new Promise((resolve, reject) => {
          const open = indexedDB.open('drpg-chat');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const read = open.result.transaction('messages').objectStore('messages').get(id);
            read.onerror = () => reject(read.error);
            read.onsuccess = () => { open.result.close(); resolve(read.result.content); };
          };
        }), id), '雾港记录' + id);
        await save.click();
      }
      if (mode === 'paged' || mode === 'remount' || mode === 'late') {
        try {
          await page.waitForFunction(() => window.floorTrace.writes.length);
          assert.ok(await draft.isDisabled());
          assert.ok(await button('保存中…').isDisabled());
          assert.ok(await message(id).getByText('取消', { exact: true }).isDisabled());
          if (mode === 'late') await insert();
        } finally { await page.evaluate(() => { window.floorTrace.hold = false; }); }
      }
      await draft.waitFor({ state: 'hidden' });
      if (mode !== 'late') await message(id).getByText(text, { exact: true }).waitFor();
      await page.waitForFunction(id => window.floorTrace.writes.some(row => row.id === id), id);
      const edited = await page.evaluate(id => window.floorTrace.writes.filter(row => row.id === id), id);
      assert.equal(edited.length, 1);
      assert.equal(edited[0].content, text);
      assert.ok(!('raw' in edited[0]));
    } else await insert();
    if (mode === 'tail' || tailFirst || mode === 'late') {
      await page.waitForFunction(() => window.floorTrace.writes.some(row => row.id === 300));
      const tail = await page.evaluate(() => window.floorTrace.writes.find(row => row.id === 300));
      assert.equal(tail.images[0].prompt, '帆船');
      assert.equal(tail.raw, '旧原文300');
    }
    await expand.waitFor();
    if (mode === 'late') await message(3).getByText('校正行动与正文3', { exact: true }).waitFor();
    const trace = await page.evaluate(() => window.floorTrace);
    assert.equal(trace.fullReads, 0);
    assert.deepEqual(trace.failures, []);
    assert.deepEqual(trace.writes.map(row => row.id), mode === 'tail' ? [300] : tailFirst ? [300, 4] : mode === 'late' ? [3, 300] : [3]);
    assert.deepEqual(errors, []);
    console.log('FLOOR', mode, 'OK');
  } catch (error) {
    console.error(mode, errors, (await page.locator('body').innerText()).slice(-600));
    throw error;
  } finally { await close(); }
}

run(scenario, ['tail', 'paged', 'remount', 'settled', 'late', 'instant', 'retry']).catch(error => { console.error(error); process.exitCode = 1; });
