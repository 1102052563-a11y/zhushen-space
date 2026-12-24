'use strict';
// 临时浏览器档案模拟常规演化。实际网络请求由 verify-domain-common 拦截。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser) {
  const entries = ['createItem（｛持有人：“B1”，名称：“青岚石片”，分类：“材料”，数量：2，｝）',
    '<state>乐园币 += 500</state><upstore>createItem({name:"青岚石片",quantity:})</upstore>'];
  let count = 0;
  const game = await openGame(browser, {
    keys: ['drpg-misc','drpg-items'],
    models: ['text','item'],
    progress: stores => {
      const bag = read(stores,'drpg-items');
      return { turn: read(stores,'drpg-misc').turnCount, coin: bag.currency?.乐园币 ?? 0,
        held: bag.items?.filter(i => i.name === '青岚石片').map(i => i.quantity) };
    },
    respond({ model }) {
      if (model === 'item') return entries[count++] || '<upstore/>';
      return count ? '旧商铺的伙计在核对账本。' : '我在门槛旁拾得两枚青岚石片，收入背包。';
    },
  });
  const { page, composer, start, settled, errors } = game;
  try {
    await page.addInitScript(() => {
      if (!localStorage.getItem('drpg-items')) localStorage.setItem('drpg-items', JSON.stringify({ version: 0, state: {
        settings: { enabled: true, frequency: 1, entries: [{identifier: 'demo', name:'物品', enabled:true, content:'依正文结算'}] },
      } }));
    });
    const s = await start('青谷');
    assert.equal(count, 1);
    for (const saved of [s.live, s.auto, s.rolls.at(-1)]) assert.deepEqual(saved.held, [2]);
    const dialog = page.getByRole('dialog', { name: '生成记录' });
    const history = () => page.locator('.gen-open:visible').first().click({timeout:10000});
    await history();
    await dialog.getByRole('button', { name:'已修复', exact:true }).click();
    await dialog.getByText('本地自动修复', {exact:true}).waitFor({timeout:5000});
    assert.equal(await dialog.locator('pre').innerText(), entries[0]);
    await page.setViewportSize({width:320,height:680});
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '窄屏记录溢出');
    await dialog.getByLabel('关闭生成记录').click();
    await page.setViewportSize({width:1440,height:960});
    await composer.fill('听伙计念账本');
    await composer.press('Enter');
    const next = await settled(2);
    assert.equal(count, 2);
    for (const saved of [next.live,next.auto,next.rolls.at(-1)]) {
      assert.deepEqual(saved.held, [2]);
      assert.equal(saved.coin,s.live.coin);
    }
    await history();
    assert.match(await dialog.locator('.gen-error').first().innerText(),/createItem.*JSON/);
    assert.equal(await dialog.locator('pre').innerText(), entries[1]);
    assert.deepEqual(errors, []);
    console.log('STANDARD REPAIR OK · 两轮两次物品请求、原文筛选、失败拒绝整组、自动档和回退档一致');
  } catch (e) {
    console.error('item calls', count, 'page errors', errors);
    console.error((await page.locator('body').innerText()).slice(-450));
    throw e;
  } finally { await game.close(); }
}
run(scenario, ['repair']).catch(error => { console.error(error); process.exitCode = 1; });
