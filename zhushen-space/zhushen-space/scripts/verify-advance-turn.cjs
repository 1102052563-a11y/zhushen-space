'use strict';
// 全程在隔离的 Chrome 配置和本地模型中运行，直接核对对话与 IndexedDB 快照。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const phrase = '沿着石阶继续向上探索';
  let calls = 0;
  const failSlot = { undo: 'undo-point', fixed: 'autosave', rolling: 'autosnap_' }[mode];
  const fast = failSlot || mode === 'consecutive' || mode === 'during';
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount }),
    settings: {
      advancePresets: [{ name: '探索', text: phrase }], advanceSelected: 0,
      autoAdvance: { maxLoops: 3, delayMs: fast ? 0 : 1100 },
    },
    delayed: mode === 'during' ? phrase : undefined,
    async respond({ model, gate }) {
      if (model !== 'text') return '[]';
      const n = ++calls;
      if (mode === 'during' && n === 2) await gate;
      return '远处传来第' + n + '声钟响，你在石阶上发现了新的记号。';
    },
  });
  const { page, button, composer, start, settled, current, rollback, errors, deliver, close } = game;
  const loop = button('循环自动推进'), stop = button('停止循环自动推进');
  try {
    await start('推进测试');
    await composer.fill('别动这份草稿');
    if (failSlot) {
      // 从第二回合开始让指定存档槽提交失败，之后恢复正常写入并检查重试用的编号。
      await page.evaluate(target => {
        const put = IDBObjectStore.prototype.put;
        window.saveTrace = { fail: true, attempted: [], snapshots: [] };
        IDBObjectStore.prototype.put = function (slot, ...rest) {
          const request = put.call(this, slot, ...rest);
          if (this.name !== 'slots') return request;
          const record = window.saveTrace;
          if (slot.id.startsWith('autosnap_')) record.snapshots.push(slot.id);
          if (record.fail && slot.id.startsWith(target)) {
            record.attempted.push(slot.id);
            this.transaction.abort();
          }
          return request;
        };
      }, failSlot);
      await loop.click();
      const retry = button('重试存档');
      if (mode === 'undo') await page.getByText(/未能保存回退点/).first().waitFor();
      else await retry.waitFor();
      await loop.waitFor();
      const before = await page.evaluate(() => window.saveTrace);
      assert.ok(before.attempted.length > 0);
      assert.equal(new Set(before.attempted).size, 1);
      const data = await current();
      const turn = mode === 'undo' ? 1 : 2;
      assert.equal(calls, turn);
      assert.deepEqual([data.live.turn, data.chat.length], [turn, turn * 2]);
      assert.equal(data.auto.turn, mode === 'rolling' ? 2 : 1);
      assert.deepEqual(data.rolls.map(r => r.turn), mode === 'fixed' ? [1, 2] : [1]);
      assert.equal(await composer.inputValue(), '别动这份草稿');
      await page.evaluate(() => { window.saveTrace.fail = false; });
      if (mode !== 'undo') {
        await retry.click();
        await retry.waitFor({ state: 'hidden' });
        const saved = await settled(2);
        assert.equal(saved.undo.turn, 1);
        assert.deepEqual(saved.rolls.map(r => r.turn), [1, 2]);
        const ids = await page.evaluate(() => window.saveTrace.snapshots);
        assert.equal(new Set(ids).size, 1);
      }
      await page.waitForTimeout(350);
      assert.equal(calls, turn, '重试写入后不能直接恢复自动发送');
    } else if (mode === 'mobile') {
      const bubble = button('聊天室');
      const pos = await bubble.boundingBox();
      await page.mouse.move(pos.x + 15, pos.y + 15);
      await page.mouse.down();
      await page.mouse.move(890, 128, { steps: 4 });
      await page.mouse.up();
      assert.ok((await bubble.boundingBox()).x > 700, '气泡拖动未生效');
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 740 });
        await page.waitForFunction(() => {
          const r = document.querySelector('button[title="聊天室（可拖动）"]').getBoundingClientRect();
          return r.x >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
        });
        const buttons = await page.locator('header button:visible').evaluateAll(nodes => nodes.map(n => {
          const { x, right } = n.getBoundingClientRect();
          return { x, right };
        }));
        assert.ok(buttons.length >= 4 && buttons.every((b, i) =>
          b.x >= 0 && b.right <= width && (!i || b.x >= buttons[i - 1].right)), '窄屏顶栏重叠');
        await button(/本回合操作/).click();
        await button(/回退上一回合/).waitFor();
        await button(/本回合操作/).click();
        await loop.scrollIntoViewIfNeeded();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      }
      assert.equal(await composer.inputValue(), '别动这份草稿');
    } else {
      const sent = mode === 'during' ? page.waitForRequest(r => r.method() === 'POST' && r.postData()?.includes(phrase)) : null;
      await loop.click();
      if (mode === 'consecutive') {
        const data = await settled(4);
        await loop.waitFor();
        assert.deepEqual(data.rolls.map(r => r.turn), [1, 2, 3, 4]);
        assert.equal(data.undo.turn, 3);
        assert.deepEqual(data.chat.filter(([role]) => role === 'user').slice(1).map(row => row[1]), Array(3).fill(phrase));
        assert.equal(await composer.inputValue(), '别动这份草稿');
        const restored = await rollback(3);
        assert.equal(restored.chat.length, 6);
        assert.equal(calls, 4);
      } else {
        if (mode === 'during') {
          await sent;
          await stop.click();
          await deliver();
        }
        await settled(2);
        if (mode === 'confirm') {
          await button(/回退上一回合/).click();
          await button('确定').waitFor();
        }
        if (mode === 'draft') await composer.fill('手动选择其他路线');
        if (mode === 'menu') await button('返回主界面').click();
        if (mode === 'stop') await stop.click();
        if (mode !== 'menu') await loop.waitFor();
        await page.waitForTimeout(1350);
        assert.equal(calls, 2, '停止后不应再生成');
        const data = await current();
        assert.deepEqual([data.live.turn, data.auto.turn, data.undo.turn, data.chat.length], [2, 2, 1, 4]);
        if (mode === 'draft') assert.equal(await composer.inputValue(), '手动选择其他路线');
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS advance', mode, 'requests', calls);
  } catch (error) {
    console.error(mode, calls, errors, (await page.locator('body').innerText()).slice(0, 380));
    throw error;
  } finally { await close(); }
}

run(scenario, ['consecutive', 'stop', 'during', 'draft', 'confirm', 'menu', 'mobile', 'undo', 'fixed', 'rolling'])
  .catch(error => { console.error(error); process.exitCode = 1; });
