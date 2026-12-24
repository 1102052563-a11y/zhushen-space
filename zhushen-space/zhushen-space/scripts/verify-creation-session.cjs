'use strict';
// 隔离浏览器中连续开两局，分别中断测试库的旧局备份和对话替换事务。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function failChatReplacement(game, original) {
  const { page, button, composer, current, settled } = game;
  await page.evaluate(() => {
    const clear = IDBObjectStore.prototype.clear;
    IDBObjectStore.prototype.clear = function () {
      const request = clear.call(this);
      if (this.name === 'messages' && this.transaction.db.name === 'drpg-chat') {
        IDBObjectStore.prototype.clear = clear;
        window.chatAborted = true;
        this.transaction.abort();
      }
      return request;
    };
  });
  await button(/确认.*进入/).click();
  await page.getByRole('dialog').getByRole('alert').filter({ hasText: /已停止开局/ }).waitFor();
  assert.ok(await page.evaluate(() => window.chatAborted));
  await button(/返回修改/).click();
  await button('取消').click();
  await button('返回当前对话').click();
  await composer.waitFor();
  assert.deepEqual(await current(), { ...original, manual: [original.live] });
  await composer.fill('替换失败后继续旧局');
  await composer.press('Enter');
  const continued = await settled(3);
  assert.deepEqual(continued.chat.slice(0, 4), original.chat);
  assert.deepEqual(continued.undo, original.live);
  assert.equal(continued.live.player, original.live.player);
  assert.deepEqual(game.errors, []);
}

async function scenario(browser, mode) {
  let calls = 0;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-player-evo'], models: ['text'],
    progress: stores => ({
      turn: read(stores, 'drpg-misc').turnCount,
      player: read(stores, 'drpg-player-evo').profile?.name,
    }),
    respond: () => ++calls === 3 && mode === 'archive' ? '<think>没有正文</think>' : '远方的钟声再次响起，这是第' + calls + '次回响。',
  });
  const { page, button, composer, current, settled, until } = game;
  try {
    await game.start('上一局角色');
    await composer.fill('旧局的第二回合');
    await composer.press('Enter');
    const original = await settled(2);
    assert.equal(original.live.player, '上一局角色');
    assert.equal(original.undo.turn, 1);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await button('开始游戏').click();
    const hero = page.getByPlaceholder('主角姓名');
    try { await hero.waitFor({ timeout: 2400 }); } catch { await button('开始游戏').click(); }
    await hero.fill('新一局角色');
    await button(/下一步.*确认设定/).click();
    if (mode === 'chat') {
      await failChatReplacement(game, original);
      assert.equal(calls, 3);
      console.log('PASS 对话替换失败保留旧角色、存档和回退点，可继续旧局');
      return;
    }
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      window.archiveFailures = 0;
      IDBObjectStore.prototype.put = function (slot, ...args) {
        const request = put.call(this, slot, ...args);
        if (this.name === 'slots' && slot.id?.startsWith('slot_archive_')) {
          if (++window.archiveFailures === 2) IDBObjectStore.prototype.put = put;
          this.transaction.abort();
        }
        return request;
      };
    });
    const confirm = button(/确认.*进入/);
    await confirm.click();
    await page.getByRole('dialog').getByRole('alert').filter({ hasText: /已停止开局/ }).waitFor();
    assert.equal(await page.evaluate(() => window.archiveFailures), 2, '含图和无图备份都已尝试');
    assert.deepEqual(await current(), original, '上一局的对话、回退点及所有存档仍应保留');
    assert.equal(calls, 2);
    await button(/返回修改/).click();
    assert.equal(await hero.inputValue(), '新一局角色');
    await button(/下一步.*确认设定/).click();
    await confirm.evaluate(el => { el.click(); el.click(); });

    const retry = button('重试开局');
    await retry.waitFor();
    const interrupted = await until(s => s.live.turn === 1 && s.chat.length === 1);
    assert.equal(calls, 3, '重复确认只生成一次');
    assert.deepEqual(interrupted.manual, [original.live]);
    assert.equal(interrupted.undo, undefined);
    await retry.evaluate(el => { el.click(); el.click(); });
    const next = await settled(1);
    assert.deepEqual(next.live, { turn: 1, player: '新一局角色' });
    assert.deepEqual(next.manual, [original.live]);
    assert.deepEqual(next.rolls, [next.live]);
    assert.equal(next.undo, undefined);
    assert.equal(calls, 4, '重试开局只重发一次');
    assert.deepEqual(next.chat[0], interrupted.chat[0]);
    assert.ok(next.chat[0][1].includes('新一局角色'));

    await page.locator('header').getByRole('button', { name: /存档/ }).first().click();
    const slot = page.getByText(/上一局存档/).filter({ visible: true }).first();
    const row = slot.locator('xpath=ancestor::*[.//button[normalize-space(.)="读取"]][1]');
    await row.getByRole('button', { name: '读取', exact: true }).first().click();
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), button('确认读取').click()]);
    await composer.waitFor();
    const restored = await until(s => s.live.turn === 2 && s.chat.length === 4);
    assert.deepEqual(restored.live, original.live);
    assert.deepEqual(restored.chat, original.chat);
    assert.deepEqual(restored.undo, original.undo);
    assert.equal(calls, 4);
    assert.deepEqual(game.errors, []);
    console.log('PASS 旧局备份失败保护、重复建档、中断开局重试、上一局存档读回和回退点恢复');
  } finally { await game.close(); }
}

run(scenario, ['archive', 'chat']).catch(error => { console.error(error); process.exitCode = 1; });
