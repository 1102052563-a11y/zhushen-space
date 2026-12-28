'use strict';
// 在隔离的测试库中操作页面。只中止指定存档的写入，随后让浏览器正常提交。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function failWrites(page, kind, count) {
  await page.evaluate(({ kind, count }) => {
    const put = IDBObjectStore.prototype.put;
    window.failedWrites = 0;
    IDBObjectStore.prototype.put = function (slot, ...args) {
      const request = put.call(this, slot, ...args);
      if (this.name === 'slots' && (kind === 'clear' ? slot.name?.startsWith('清空对话前') : slot.id === 'autosave')) {
        if (++window.failedWrites === count) IDBObjectStore.prototype.put = put;
        this.transaction.abort();
      }
      return request;
    };
  }, { kind, count });
}

async function reloadAfter({ page, composer }, trigger) {
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), trigger.click()]);
  await composer.waitFor();
}

async function clearAndRestore(game, original) {
  const { button, page, current, until } = game;
  const clear = button('清空对话');
  const dialog = page.getByRole('dialog', { name: '清空当前对话？' });
  for (const key of ['Enter', 'Escape']) {
    if (key === 'Escape') await page.setViewportSize({ width: 390, height: 844 });
    await clear.click();
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.innerText), '取消');
    assert.equal(await dialog.locator('strong').innerText(), String(original.chat.length));
    await page.keyboard.press(key);
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(await current(), original);
  }
  await failWrites(page, 'clear', 1);
  await clear.click();
  await button('确认清空').click();
  await dialog.getByText(/恢复档保存失败/).waitFor();
  assert.deepEqual(await current(), original);
  await button('确认清空').click();
  await dialog.waitFor({ state: 'hidden' });
  const empty = await until(s => !s.chat.length);
  assert.deepEqual(empty.manual, [original.live]);
  assert.deepEqual(empty.live, original.live);
  assert.equal(empty.undo, undefined);
  assert.equal(await clear.isEnabled(), false);

  await page.setViewportSize({ width: 1440, height: 960 });
  await page.locator('header').getByRole('button', { name: /存档/ }).first().click();
  const backup = page.getByText(/清空对话前/).filter({ visible: true }).first();
  const row = backup.locator('xpath=ancestor::*[.//button[normalize-space(.)="读取"]][1]');
  await row.getByRole('button', { name: '读取', exact: true }).first().click();
  await reloadAfter(game, button('确认读取'));
  const restored = await until(s => s.live.turn === original.live.turn && s.chat.length === original.chat.length);
  assert.deepEqual(restored.chat, original.chat);
  assert.deepEqual(restored.undo, original.undo);
}

async function scenario(browser, mode) {
  let calls = 0;
  const summaries = [];
  const enabled = mode !== 'disabled';
  const every = mode === 'interval' ? 2 : 1;
  const count = every === 2 ? 5 : 4;
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    settings: { autoSaveEvery: every, autoSaveEnabled: enabled },
    progress: stores => {
      const state = read(stores, 'drpg-misc');
      return { turn: state.turnCount, small: state.storyMemory?.small?.map(s => s.title) ?? [] };
    },
    respond: ({ model, messages }) => {
      // 第五回合使用共享的正文接口写第一份小总结，核对素材和请求次数。
      const input = messages.at(-1).content;
      const material = input.split('\n').find(line => line.startsWith('【待总结的回合原文】'));
      if (material) {
        summaries.push({ model, turns: JSON.parse(material.slice('【待总结的回合原文】'.length)).map(row => row.turn) });
        return JSON.stringify({ title: '五段雪线', text: '在雪地里认清方向，继续前进。', characters: [], items: [], threads: [] });
      }
      return '雪地里留下了第' + ++calls + '串脚印。你在风雪中辨认出前进的方向。';
    },
  });
  const { page, button, composer, current, until, settled, rollback, errors } = game;
  try {
    await game.start('雪线档案');
    if (mode === 'retry') await failWrites(page, 'fixed', 2);
    for (let turn = 2; turn <= count; turn++) {
      await composer.fill('行动记录' + turn);
      await composer.press('Enter');
      if (mode === 'retry' && turn === 2) {
        const retry = button('重试存档');
        await retry.waitFor();
        const failed = await current();
        assert.equal(await page.evaluate(() => window.failedWrites), 2);
        assert.equal(failed.auto.turn, 1);
        assert.deepEqual(failed.rolls.map(r => r.turn), [1, 2]);
        await retry.click();
        await retry.waitFor({ state: 'hidden' });
      }
      const state = enabled && turn % every === 0 ? await settled(turn)
        : await until(s => s.live.turn === turn && s.chat.length === turn * 2 && !!s.chat.at(-1)[1]);
      assert.equal(state.undo.turn, turn - 1);
      assert.ok(state.chat.at(-1)[1].includes('第' + turn + '串脚印'));
    }
    const final = count === 5 ? await until(s => s.live.small.length === 1) : await current();
    assert.deepEqual(final.live.small, count === 5 ? ['五段雪线'] : []);
    const expected = !enabled ? [] : every === 2 ? [2, 4] : [1, 2, 3, 4];
    assert.equal(final.auto?.turn, expected.at(-1));
    assert.deepEqual(final.rolls.map(r => r.turn), expected);

    let from = count;
    if (mode === 'clear') await clearAndRestore(game, final);
    if (mode === 'retry' || mode === 'interval') {
      from--;
      await page.locator('header').getByRole('button', { name: /存档/ }).first().click();
      await button(/🛟.*自动备份|🛟.*快照/).click();
      const row = page.getByText(new RegExp('^回合 ' + from + ' ')).filter({ visible: true }).locator('../..');
      await row.getByRole('button', { name: '回滚', exact: true }).first().click();
      await reloadAfter(game, button('确认'));
      const restored = await until(s => s.live.turn === from && s.chat.length === from * 2);
      assert.deepEqual(restored.chat, final.chat.slice(0, from * 2));
      assert.equal(restored.undo.turn, from - 1);
    }
    const previous = await rollback(from - 1);
    assert.deepEqual(previous.chat, final.chat.slice(0, (from - 1) * 2));
    assert.deepEqual(previous.rolls.map(r => r.turn), expected);
    assert.equal(previous.auto?.turn, final.auto?.turn);
    assert.equal(calls, count);
    assert.deepEqual(summaries, count === 5 ? [{ model: 'text', turns: [1, 2, 3, 4, 5] }] : []);
    assert.deepEqual(previous.live.small, [], '读回早期回合后不能保留第五回合的总结');
    assert.deepEqual(errors, []);
    console.log('SAVE', mode, 'OK', expected, from, '→', from - 1);
  } finally { await game.close(); }
}

run(scenario, ['clear', 'disabled', 'interval', 'retry'])
  .catch(error => { console.error(error); process.exitCode = 1; });
