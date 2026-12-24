'use strict';
// 隔离长档，核对写入中止、关闭页面后的恢复和跨窗口版本冲突。所有接口由本地场景应答。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function preservedData(page) {
  const data = await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('drpg-chat');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(['messages', 'messageImages', 'archive', 'restore']);
      const old = tx.objectStore('archive').getAll();
      const pending = tx.objectStore('restore').get('pending');
      const inputs = [1, 299].map(id => [tx.objectStore('messages').get(id), tx.objectStore('messageImages').get(id)]);
      tx.oncomplete = () => {
        open.result.close();
        resolve({
          archived: old.result.map(row => row.content), pending: !!pending.result,
          images: inputs.map(([row, image]) => row.result?.inputImages?.[0] || image.result?.[0]?.[2]),
        });
      };
      tx.onabort = () => reject(tx.error);
    };
  }));
  assert.deepEqual(data, { archived: ['前一个世界'], pending: false, images: Array(2).fill('data:image/png;base64,iVBORw0KGgo=') });
}

async function scenario(browser, mode) {
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'], progress: state => ({ turn: read(state, 'drpg-misc').turnCount }),
    respond: () => '船回到了港口。',
  });
  const { page, button, start, composer, until, errors, close } = game;
  const clear = button('清空对话');
  const confirm = button('确认清空');
  const dialog = page.getByRole('dialog', { name: '清空当前对话？' });
  const expand = button('载入全部');
  try {
    await start('夜航员');
    if (mode === 'short') {
      await clear.click();
      await page.evaluate(() => new Promise((resolve, reject) => {
        const req = indexedDB.open('drpg-chat');
        req.onsuccess = () => {
          const tx = req.result.transaction(['messages', 'restore'], 'readwrite');
          const store = tx.objectStore('messages');
          const first = store.openCursor();
          first.onsuccess = () => first.result.update({ ...first.result.value, content: '另一窗口的第一条行动' });
          tx.objectStore('restore').put({ version: '另一窗口', origin: '已变更', total: 2 }, 'message-state');
          tx.oncomplete = () => { req.result.close(); resolve(); };
          tx.onabort = () => reject(tx.error);
        };
      }));
      await confirm.click();
      await dialog.getByRole('alert').filter({ hasText: /已变化/ }).waitFor();
      const result = await game.current();
      assert.equal(result.chat.length, 2);
      assert.equal(result.chat[0][1], '另一窗口的第一条行动');
      assert.equal(result.manual.length, 0);
      assert.deepEqual(errors, []);
      console.log('CLEAR', mode, 'OK');
      return;
    }
    await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('drpg-chat');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction(['messages', 'archive', 'restore'], 'readwrite');
        const table = tx.objectStore('messages');
        table.clear();
        for (let id = 1; id <= 300; id++) table.put({
          id, role: id % 2 ? 'user' : 'assistant', content: '航海记录' + id,
          ...([1, 299].includes(id) && { inputImages: ['data:image/png;base64,iVBORw0KGgo='] }),
        });
        tx.objectStore('archive').put({ seq: 1, role: 'assistant', content: '前一个世界' });
        tx.objectStore('restore').delete('message-state');
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    }));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await button('返回当前对话').click();
    await expand.waitFor();
    await composer.fill('推开舱门');
    await composer.press('Enter');
    const original = await until(s => s.chat.length === 302 && s.undo && s.auto?.turn === s.live.turn && !!s.chat[301][1]);
    await expand.waitFor();
    await page.evaluate(mode => {
      const trace = window.clearTrace = { mode, writes: 0, deletes: 0, failures: [], reads: 0, hold: mode === 'race' || mode === 'version' };
      const { put, clear, delete: del, getAll } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = function (slot, ...args) {
        const req = put.call(this, slot, ...args);
        if (this.name === 'slots' && slot.name?.startsWith('清空对话前')) {
          trace.writes++;
          const keep = () => { if (trace.hold) this.getKey(slot.id).onsuccess = keep; };
          req.addEventListener('success', keep, { once: true });
        }
        return req;
      };
      IDBObjectStore.prototype.delete = function (key) {
        const req = del.call(this, key);
        if (this.name === 'slots' && key === 'undo-point') {
          trace.deletes++;
          if ((mode === 'undo' || mode === 'newer') && trace.deletes === 1) {
            trace.failures.push('undo');
            this.transaction.abort();
          }
        }
        return req;
      };
      IDBObjectStore.prototype.clear = function () {
        const req = clear.call(this);
        const attempts = mode === 'restart' || mode === 'overwrite' ? 2 : mode === 'retry' ? 1 : 0;
        if (this.name === 'messages' && trace.failures.length < attempts) {
          trace.failures.push('clear');
          req.addEventListener('success', () => this.transaction.abort(), { once: true });
        }
        return req;
      };
      IDBObjectStore.prototype.getAll = function (...args) {
        if (this.name === 'messages' && args[0] == null && !args[1]) trace.reads++;
        return getAll.apply(this, args);
      };
    }, mode);
    await clear.click();
    assert.equal(await dialog.locator('strong').innerText(), '302');
    await confirm.click();
    if (mode === 'race' || mode === 'version') {
      await page.waitForFunction(() => window.clearTrace.writes > 0);
      try {
        if (mode === 'race') await page.evaluate(() => window.dispatchEvent(new CustomEvent('zs-comic-insert', {
          detail: { msgId: 302, pages: [{ url: '/地图.png', prompt: '地图' }] },
        })));
        else await page.evaluate(() => new Promise((resolve, reject) => {
          const req = indexedDB.open('drpg-chat');
          req.onsuccess = () => {
            const tx = req.result.transaction('restore', 'readwrite');
            tx.objectStore('restore').put({ version: '另一个窗口', total: 302, origin: '新版本' }, 'message-state');
            tx.oncomplete = () => { req.result.close(); resolve(); };
            tx.onabort = () => reject(tx.error);
          };
        }));
      } finally { await page.evaluate(() => { window.clearTrace.hold = false; }); }
      await dialog.getByRole('alert').waitFor();
      await expand.waitFor();
      if (mode === 'race') {
        await confirm.click();
        await dialog.getByText(/对话或回合已变化/).waitFor();
      }
      const trace = await page.evaluate(() => window.clearTrace);
      assert.equal(trace.deletes, 0);
      assert.equal(trace.writes, 1);
      assert.equal(trace.reads, 0);
      const kept = await game.current();
      assert.deepEqual(kept.chat, original.chat);
      assert.deepEqual(kept.undo, original.undo);
    } else if (mode === 'undo' || mode === 'newer') {
      // 已提交空对话但清理回退点中断。重启仅清理原槽，不能误删同编号的新回退点。
      await button('重新载入').waitFor();
      assert.equal(await page.evaluate(() => window.clearTrace.reads), 0);
      assert.deepEqual(await page.evaluate(() => window.clearTrace.failures), ['undo']);
      const pending = await game.current();
      assert.equal(pending.chat.length, 0);
      assert.deepEqual(pending.undo, original.undo);
      if (mode === 'newer') await page.evaluate(() => new Promise((resolve, reject) => {
        const req = indexedDB.open('drpg-archive');
        req.onsuccess = () => {
          const tx = req.result.transaction('slots', 'readwrite');
          const store = tx.objectStore('slots');
          const old = store.get('undo-point');
          old.onsuccess = () => {
            const { __undoCleanup, ...slot } = old.result;
            if (!__undoCleanup) throw new Error('缺少回退点标记');
            store.put({ ...slot, name: '另一个窗口的回退点' });
          };
          tx.oncomplete = () => { req.result.close(); resolve(); };
          tx.onabort = () => reject(tx.error);
        };
      }));
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), button('重新载入').click()]);
      await button('开始游戏').waitFor();
      const done = await game.current();
      assert.equal(done.chat.length, 0);
      assert.deepEqual(done.manual, [original.live]);
      assert.deepEqual(done.undo, mode === 'newer' ? original.undo : undefined);
      const linked = await page.evaluate(() => new Promise((resolve, reject) => {
        const req = indexedDB.open('drpg-archive');
        req.onsuccess = () => {
          const tx = req.result.transaction('historyLinks');
          const link = tx.objectStore('historyLinks').get('undo-point');
          tx.oncomplete = () => { req.result.close(); resolve(!!link.result); };
          tx.onabort = () => reject(tx.error);
        };
      }));
      assert.equal(linked, mode === 'newer');
    } else {
      await dialog.getByRole('alert').waitFor();
      await expand.waitFor();
      assert.equal(await page.evaluate(() => window.clearTrace.reads), 0);
      if (mode === 'restart' || mode === 'overwrite') {
        await confirm.click();
        await page.waitForFunction(() => window.clearTrace.failures.length === 2);
        await dialog.getByRole('alert').waitFor();
        const trace = await page.evaluate(() => window.clearTrace);
        assert.deepEqual(trace.failures, ['clear', 'clear']);
        assert.equal(trace.deletes, 0);
        assert.equal(trace.reads, 0);
        await preservedData(page);
        await dialog.getByRole('button', { name: '取消' }).click();
        await page.locator('header').getByRole('button', { name: /存档/ }).first().click();
        const backup = page.getByText(/清空对话前/).filter({ visible: true }).first();
        const row = backup.locator('xpath=ancestor::*[.//button[normalize-space(.)="删除"]][1]');
        if (mode === 'restart') {
          await row.getByRole('button', { name: '删除', exact: true }).click();
          await row.getByText('确认删除？', { exact: true }).waitFor();
          await row.getByRole('button', { name: '删除', exact: true }).click();
          await backup.waitFor({ state: 'hidden' });
          assert.equal((await game.current()).manual.length, 0);
        } else {
          const writes = await page.evaluate(() => window.clearTrace.writes);
          await row.getByRole('button', { name: '覆盖', exact: true }).click();
          const prompt = backup.locator('xpath=ancestor::*[.//button[normalize-space(.)="确认覆盖"]][1]');
          await prompt.getByRole('button', { name: '取消', exact: true }).click();
          assert.equal(await page.evaluate(() => window.clearTrace.writes), writes);
          await row.getByRole('button', { name: '覆盖', exact: true }).click();
          await prompt.getByRole('button', { name: '确认覆盖', exact: true }).click();
          await page.getByText(/已覆盖「清空对话前/).waitFor();
          assert.equal(await page.evaluate(() => window.clearTrace.writes), 3);
        }
        await page.reload({ waitUntil: 'domcontentloaded' });
        await button('返回当前对话').click();
        await expand.waitFor();
      } else {
        assert.deepEqual(await page.evaluate(() => window.clearTrace.failures), ['clear']);
        await preservedData(page);
        await confirm.click();
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(await page.evaluate(() => window.clearTrace.reads), 0);
        const empty = await until(s => !s.chat.length);
        assert.deepEqual(empty.live, original.live);
        assert.equal(empty.undo, undefined);
        assert.deepEqual(empty.manual, [original.live]);
        await page.locator('header').getByRole('button', { name: /存档/ }).first().click();
        const backup = page.getByText(/清空对话前/).filter({ visible: true }).first();
        const row = backup.locator('xpath=ancestor::*[.//button[normalize-space(.)="读取"]][1]');
        await row.getByRole('button', { name: '读取', exact: true }).first().click();
        await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), button('确认读取').click()]);
        await composer.waitFor();
      }
      const restored = await game.current();
      assert.deepEqual(restored.chat, original.chat);
      assert.deepEqual(restored.undo, original.undo);
      assert.deepEqual(restored.live, original.live);
      await preservedData(page);
      await button(/回退上一回合/).click();
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), button('确定').click()]);
      await composer.waitFor();
      const before = await game.current();
      assert.deepEqual(before.chat, original.chat.slice(0, 300));
      await preservedData(page);
    }
    assert.deepEqual(errors, []);
    console.log('CLEAR', mode, 'OK');
  } catch (error) {
    console.error(mode, errors, await page.evaluate(() => window.clearTrace), (await page.locator('body').innerText()).slice(-320));
    throw error;
  } finally { await close(); }
}

run(scenario, ['retry', 'restart', 'overwrite', 'version', 'race', 'short', 'undo', 'newer']).catch(error => { console.error(error); process.exitCode = 1; });
