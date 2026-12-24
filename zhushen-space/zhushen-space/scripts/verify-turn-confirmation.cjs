'use strict';

const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  let requests = 0;
  const { page, button, composer, start, settled, until, current, errors, close } = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount }),
    respond({ model }) {
      if (model !== 'text') return '[]';
      return '窗外的雨还没停，你在车站等到了第' + ++requests + '列火车。';
    },
  });
  const trigger = button(/回退上一回合/);
  const modal = page.getByRole('dialog', { name: '回退上一回合' });
  const accept = modal.getByRole('button', { name: '确定', exact: true });
  async function reload() {
    await page.reload({ waitUntil: 'domcontentloaded' });
    const resume = button('返回当前对话');
    await resume.or(composer).first().waitFor();
    if (await resume.isVisible()) await resume.click();
    await composer.waitFor();
    await trigger.waitFor();
  }

  // 仅改独立测试库。保留相同回合号、原正文和前缀，只换回退点的唯一编号。
  async function replacePoint(legacy = false) {
    await page.evaluate(async legacy => {
      const db = await new Promise((ok, fail) => {
        const request = indexedDB.open('drpg-archive');
        request.onsuccess = () => ok(request.result);
        request.onerror = () => fail(request.error);
      });
      try {
        await new Promise((ok, fail) => {
          const tx = db.transaction('slots', 'readwrite');
          const store = tx.objectStore('slots');
          tx.oncomplete = () => ok();
          tx.onabort = () => fail(Error('替换测试回退点失败'));
          const get = store.get('undo-point');
          get.onsuccess = () => {
            const slot = get.result;
            const stores = slot.data.stores;
            const raw = stores.__turnPointV1;
            if (!raw) { tx.abort(); return; }
            if (legacy) delete stores.__turnPointV1;
            else stores.__turnPointV1 = JSON.stringify({ ...JSON.parse(raw), id: 'other-branch' });
            store.put(slot);
          };
        });
      } finally { db.close(); }
    }, legacy);
  }

  try {
    await start('车站测试');
    await composer.fill('登上列车');
    await composer.press('Enter');
    await settled(2);
    if (mode === 'legacy') await replacePoint(true);
    if (mode === 'reload' || mode === 'legacy') await reload();
    await composer.fill('保留草稿');
    if (mode === 'edited') {
      const token = await page.evaluate(() => performance.timeOrigin);
      await page.locator('button[title="编辑这段正文"]').last().click();
      await page.locator('textarea:focus').fill('我把车站改成了港口，原始正文不能覆盖这句话。');
      await button('✓ 保存').click();
      await until(s => s.chat.at(-1)?.[1].includes('我把车站改成了港口'));
      await button(/重算变量$/).click();
      await button(/全部变量/).click();
      await button('确定').click();
      await page.getByText(/本回合正文已经编辑/).waitFor();
      assert.equal(await page.evaluate(() => performance.timeOrigin), token);
      assert.match((await current()).chat.at(-1)[1], /港口/);
      assert.equal(requests, 2);
      assert.deepEqual(errors, []);
      console.log('CONFIRM edited OK');
      return;
    }
    await trigger.click();
    await modal.waitFor();
    assert.match(await modal.innerText(), /第 2 回合/);
    if (mode === 'keyboard') {
      assert.equal(await page.evaluate(() => document.activeElement.textContent), '取消');
      await page.keyboard.press('Control+k');
      await page.keyboard.press('Enter');
      await modal.waitFor({ state: 'hidden' });
      assert.equal(await page.getByPlaceholder(/^跳转到面板/).isVisible(), false);
      await trigger.click();
      await page.keyboard.press('Escape');
      await modal.waitFor({ state: 'hidden' });
      assert.equal(await composer.inputValue(), '保留草稿');
      assert.equal((await current()).live.turn, 2);
    } else if (mode === 'reload' || mode === 'replace') {
      const token = await page.evaluate(() => performance.timeOrigin);
      await replacePoint();
      await accept.click();
      await page.getByText(/找不到与当前对话匹配的上一回合|回退点已变化/).first().waitFor();
      assert.equal(await page.evaluate(() => performance.timeOrigin), token);
      const state = await current();
      assert.deepEqual([state.live.turn, state.auto.turn, state.chat.length], [2, 2, 4]);
      assert.equal(await composer.inputValue(), '保留草稿');
    } else {
      if (mode === 'double') {
        await page.setViewportSize({ width: 568, height: 320 });
        const box = await accept.boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height <= 320, '确认按钮在横屏视口之外');
      }
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        accept.evaluate(node => { node.click(); node.click(); }),
      ]);
      await composer.waitFor();
      await until(s => s.live.turn === 1 && s.chat.length === 2);
      assert.equal((await current()).live.turn, 1);
    }
    assert.equal(requests, 2);
    assert.deepEqual(errors, []);
    console.log('CONFIRM', mode, 'OK');
  } catch (error) {
    console.error(mode, errors, (await page.locator('body').innerText()).slice(0, 465));
    throw error;
  } finally { await close(); }
}

run(scenario, ['keyboard', 'double', 'replace', 'reload', 'legacy', 'edited'])
  .catch(error => { console.error(error); process.exitCode = 1; });
