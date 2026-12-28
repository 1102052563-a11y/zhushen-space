'use strict';
// node scripts/verify-chest-turn.cjs [normal|invalid]。本地 dist、临时 Chrome、模型桩。
// 通过正常开局和开箱面板检查多只同堆宝箱的预览、重试、消费、入库与回退。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const chest = '雾港宝箱';
const opening = '仓库里码放着三个补给箱。\n<upstore>\ncreateItem(' +
  JSON.stringify({ name: chest, category: '重要物品', quantity: 3, gradeDesc: '白色' }) + ')\n</upstore>';

function progress(stores) {
  const bag = (read(stores, 'drpg-items').items || []).filter(it => it.name.startsWith('雾港'));
  return { turn: read(stores, 'drpg-misc').turnCount, items: bag.map(it => [it.name, it.quantity]).sort() };
}

async function scenario(browser, mode) {
  const requests = [], batches = [];
  const { page, current, start, composer, until, settled, rollback, errors, close } = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-items'], models: ['text', 'enhance'], progress,
    respond({ model, prompt }) {
      let content = '[]';
      if (model === 'text') {
        requests.push(prompt);
        content = requests.length === 1 ? opening : '补给品已收好。';
      } else if (model === 'enhance') {
        const count = Number(prompt.match(/输出长度为 (\d+) 的 JSON 数组/)?.[1]);
        if (!count || !prompt.includes(chest)) errors.push('开箱请求未包含槽数或宝箱名');
        const products = Array.from({ length: count }, (_, i) => ({
          name: '雾港奖励' + (batches.length + 1) + '-' + (i + 1), slot: i + 1,
          effect: '恢复生命 20 点', // 让随机锁定的槽位决定类别，避免碰巧抽到材料而误报失败。
        }));
        if (mode === 'invalid' && !batches.length && products[0]) delete products[0].name;
        batches.push(products);
        content = JSON.stringify(products);
      }
      return content;
    },
  });
  try {
    const first = await start('开箱演练');
    assert.deepEqual(first.live.items, [[chest, 3]]);
    await page.getByText('开箱', { exact: true }).first().click();
    const panel = page.getByRole('heading', { name: /开启宝箱/ }).locator('..').locator('..');
    const action = name => panel.getByRole('button', { name });
    const confirm = action(/全部收入/);
    await action(/雾港宝箱/).click();
    await action(/开启（共 1 只/).click();
    await confirm.waitFor();
    assert.equal(batches.length, 1);
    if (mode === 'invalid') {
      assert.ok(await confirm.isDisabled(), '缺少名称的产物不得入库');
      assert.match(await panel.innerText(), /缺少名称/);
    } else {
      await panel.getByText('雾港奖励1-1', { exact: true }).waitFor();
    }
    await action('放弃').click();
    assert.deepEqual(await current(), first, '放弃预览不应改变库存或存档');

    await action('+').click();
    await action(/开启（共 2 只/).click();
    await panel.getByText('雾港奖励3-1', { exact: true }).waitFor();
    await action(/全部重生成/).click();
    await panel.getByText('雾港奖励5-1', { exact: true }).waitFor();
    assert.equal(batches.length, 5);
    assert.deepEqual(await current(), first, '预览和重新生成不应改变库存或存档');
    const accepted = batches.slice(-2).flat().map(p => [p.name, 1]);
    const expected = [[chest, 1], ...accepted].sort();
    await confirm.evaluate(el => { el.click(); el.click(); });
    await action(/雾港宝箱/).waitFor();
    await action('✕').click();
    const claimed = await until(s => s.live.items.length > 1);
    assert.deepEqual(claimed.live.items, expected, '双击只消费两只，只发最后一批奖励');

    await composer.fill('检查补给。');
    await composer.press('Enter');
    const second = await settled(2);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].split('【场外·开箱】').length - 1, 1);
    assert.deepEqual(second.live.items, expected);
    assert.deepEqual(second.undo, claimed.live);
    assert.deepEqual(second.auto, second.live);
    assert.deepEqual(second.rolls.at(-1), second.live);
    const back = await rollback(1);
    assert.deepEqual(back.live, claimed.live);
    assert.deepEqual(back.chat, first.chat);
    assert.deepEqual(errors, []);
    console.log('CHEST', mode, 'OK 双击批量入库、存档、回退');
  } catch (error) {
    console.error(mode, (await current()).live, '请求数', requests.length, batches.length, errors);
    console.error((await page.locator('body').innerText()).split('📋')[0].slice(-480));
    throw error;
  } finally { await close(); }
}

run(scenario, ['normal', 'invalid'])
  .catch(error => { console.error(error); process.exitCode = 1; });

