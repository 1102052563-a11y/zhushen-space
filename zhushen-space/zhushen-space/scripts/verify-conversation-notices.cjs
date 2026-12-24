'use strict';
// 隔离浏览器只用本机回复和独立进度，核对诊断预览、存档重试、回退后的草稿。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const draft = '保留这条还没发送的行动';
  const action = '在雾港城门寻找同行者';
  const reply = '雾港的城门升起，商队缓缓走过青石桥。';
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text', 'nm'],
    progress: state => ({ turn: read(state, 'drpg-misc').turnCount }),
    settings: { storyConfig: { mode:'always', smallEvery:5, requestTimeout:60 } },
    respond({ model }) {
      if (model === 'text') return reply;
      return '{"largeSummaries":[],"smallSummaries":[],"characters":[],"items":[],"player":[]}';
    },
  });
  const { page, button, composer, start, settled, current, rollback, errors, close } = game;
  try {
    await start('行者');
    await composer.fill(draft);
    if (mode === 'narrow') {
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 640 });
        await button(/查看注入记忆/).click();
        await page.getByText(/本回合实际注入正文的记忆/).waitFor();
        await button('查看返回').click();
        await button('隐藏返回').waitFor();
        assert.equal(await page.getByText(/本回合实际注入正文的记忆/).count(), 0, '原始返回不应与注入预览叠加');
        const panel = page.locator('main > div > pre');
        assert.equal(await panel.count(), 1);
        assert.ok((await panel.innerText()).includes(reply));
        await button('查看输入').click();
        assert.equal(await panel.count(), 1);
        assert.equal(await button('隐藏返回').count(), 0);
        assert.ok(await composer.evaluate(el => {
          const r = el.getBoundingClientRect();
          return r.width > 100 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
        }), '输入区被挤出屏幕');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await button('隐藏输入').click();
        assert.equal(await panel.count(), 0);
        assert.equal(await composer.inputValue(), draft);
      }
      assert.equal((await current()).live.turn, 1);
    } else {
      if (mode === 'retry') {
        await page.evaluate(() => {
          const put = IDBObjectStore.prototype.put;
          const test = window.testNotice = { fail: true, count: 0, hold: false };
          IDBObjectStore.prototype.put = function (slot, ...args) {
            const request = put.call(this, slot, ...args);
            if (this.name !== 'slots' || slot.id !== 'autosave') return request;
            test.count++;
            if (test.fail) this.transaction.abort();
            else if (test.hold) {
              const wait = () => { if (test.hold) this.getKey(slot.id).onsuccess = wait; };
              request.addEventListener('success', wait, { once: true });
            }
            return request;
          };
        });
      }
      await composer.fill(action);
      await composer.press('Enter');
      if (mode === 'retry') {
        const retry = button('重试存档');
        await retry.waitFor();
        await page.setViewportSize({ width: 320, height: 640 });
        await composer.fill(draft);
        await retry.click();
        await page.getByText(/第 2 回合自动存档未完成。重试失败/).waitFor();
        const previous = await page.evaluate(() => {
          Object.assign(window.testNotice, { fail: false, hold: true });
          return window.testNotice.count;
        });
        try {
          await retry.click();
          await page.waitForFunction(n => window.testNotice.count > n, previous);
          assert.ok(await retry.isDisabled());
          const skip = button('本回合跳过');
          assert.ok(await skip.isDisabled());
          await skip.evaluate(el => el.click());
          await retry.evaluate(el => el.click());
          assert.equal(await page.evaluate(() => window.testNotice.count), previous + 1);
        } finally { await page.evaluate(() => { window.testNotice.hold = false; }); }
        await retry.waitFor({ state: 'hidden' });
        const restored = await settled(2);
        assert.equal(restored.undo.turn, 1);
        assert.equal(await composer.inputValue(), draft);
      } else {
        await settled(2);
        await composer.fill(draft);
        await rollback(1);
        // 主动回退保留玩家的新草稿。只有结算失败时自动恢复才会提示追加旧行动。
        assert.equal(await composer.inputValue(), draft);
        assert.equal(await page.getByText('查看已撤销的行动', { exact: true }).count(), 0);
        assert.equal((await current()).live.turn, 1);
      }
    }
    assert.deepEqual(errors, []);
    console.log('NOTICE', mode, 'OK');
  } catch (error) {
    console.error(mode, errors, (await page.locator('body').innerText()).slice(-520));
    throw error;
  } finally { await close(); }
}

run(scenario, ['narrow', 'retry', 'draft']).catch(error => { console.error(error); process.exitCode = 1; });
