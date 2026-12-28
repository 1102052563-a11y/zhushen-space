'use strict';
// 在隔离浏览器中主动乱序返回两次物品重算，验证重试次数、状态和真实写入。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser) {
  let release;
  const fresh = new Promise(resolve => { release = resolve; });
  const requests = [];
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-items'], models: ['text', 'item'], delayed: '"model":"item"',
    progress: stores => ({
      turn: read(stores, 'drpg-misc').turnCount,
      coins: read(stores, 'drpg-items').currency?.['乐园币'] ?? 0,
    }),
    async respond({ model, prompt, gate }) {
      if (model !== 'item') return '山顶的云层缓慢散开，露出一条通往雪谷的小路。';
      requests.push(prompt);
      if (requests.length === 1) return '缺少正式更新指令';
      const stale = requests.length === 2;
      await (stale ? gate : fresh);
      return '<state>\ncurrency.乐园币 += ' + (stale ? 131 : 37) + '\n</state>';
    },
  });
  const { page, button, until, current } = game;
  const menu = button(/重算变量$/);
  const item = button(/物品 \/ 背包/);
  const dialog = page.getByRole('dialog', { name: /按楼层更新.*物品/ });
  async function batch(extra) {
    await item.click();
    await dialog.getByLabel('额外提示词').fill(extra);
    await dialog.getByRole('button', { name: /开始更新/ }).evaluate(el => { el.click(); el.click(); });
  }

  try {
    const initial = await game.start('雪谷行者');
    await menu.click();
    await batch('首次核对');
    await item.getByText(/更新失败/).waitFor();
    assert.equal(requests.length, 1);
    assert.ok(requests[0].includes('首次核对'));

    await button('变量记录').click();
    await button('重算本回合物品阶段').click();
    await page.evaluate(() => { window.__delayedReturned = false; });
    await button('确认重算').evaluate(el => { el.click(); el.click(); });
    await until(() => requests.length >= 2);
    await button('关闭回合变更记录').click();
    await menu.click();
    await item.getByText(/正在重 ROLL/).waitFor();
    assert.ok(await item.isDisabled());
    assert.equal(requests.length, 2);
    await button('关闭').click();
    await button('停止后台更新').click();
    await menu.click();
    await batch('第二次核对');
    await until(() => requests.length >= 3);
    assert.ok(requests[2].includes('第二次核对'));

    await game.deliver();
    await item.getByText(/批量 1\/1/).waitFor();
    assert.ok(await item.isDisabled(), '晚到结果不能释放新批次');
    assert.deepEqual(await current(), initial);
    release();
    await item.getByText(/按楼层/).waitFor();
    await game.until(async () => await item.isEnabled());
    assert.ok(await item.isEnabled());
    assert.equal(await item.getByText(/更新失败/).count(), 0);
    const result = await until(s => s.live.coins === initial.live.coins + 37);
    assert.deepEqual(result.chat, initial.chat);
    assert.equal(result.live.turn, initial.live.turn);
    assert.equal(requests.length, 3);
    assert.deepEqual(game.errors, []);
    console.log('PASS 重算失败、重复提交、停止重启和迟到回复隔离');
  } finally {
    release();
    await game.close();
  }
}

run(scenario, ['item']).catch(error => { console.error(error); process.exitCode = 1; });
