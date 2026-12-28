'use strict';
// node scripts/verify-manufacturing.cjs [forge|invalid|recipe|ascend]。隔离 Chrome 内走正式开局、物品指令和面板。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const ore = '雾港铁矿', blade = '雾港短剑';
const opening = '在仓库里找到一捆铁矿和一柄旧剑。\n<state>\ncurrency.乐园币 += 5000\n</state>\n<upstore>\n' +
  [{ name: ore, category: '材料', quantity: 3 }, { name: blade, category: '武器', quantity: 1 }]
    .map(item => 'createItem(' + JSON.stringify({ ...item, grade: '白色', score: '6' }) + ')').join('\n') + '\n</upstore>';

function progress(stores) {
  const { items = [], currency } = read(stores, 'drpg-items');
  return {
    turn: read(stores, 'drpg-misc').turnCount, coin: currency?.乐园币, soul: currency?.灵魂钱币,
    inventory: items.filter(it => it.name.startsWith('雾港')).map(it => ({
      name: it.name, count: it.quantity, category: it.category, grade: it.gradeDesc,
      level: it.ascendLv ?? 0, score: it.score, effect: it.effect,
    })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

async function scenario(browser, mode) {
  const requests = [];
  let turns = 0, storyPrompt = '';
  const { page, button, current, start, until, composer, settled, rollback, errors, close } = await openGame(browser, {
    keys: ['drpg-items', 'drpg-misc'], models: ['text', 'craft', 'enhance'], progress,
    respond({ model, prompt }) {
      if (model === 'text') {
        if (++turns === 1) return opening;
        storyPrompt = prompt;
        const replay = mode === 'ascend' ? '<state>乐园币 -= 834</state>' :
          '<state>乐园币 -= 200</state>\n<upstore>consumeItem({"owner":"B1","name":"雾港铁矿","quantity":2})</upstore>' +
          '<upstore>createItem({"owner":"B1","item":{"name":"雾港锻刀3","category":"武器","quantity":1}})</upstore>';
        return '你点清工坊的材料，把装备放回箱子。\n' + replay;
      }
      requests.push({ model, prompt });
      if (model === 'enhance') return JSON.stringify({
        name: '雾港错误改名', gradeDesc: '创世', score: '12000', effect: '淬火' + requests.length,
      });
      if (mode === 'invalid' && requests.length === 1) return '[{"slot":1,"category":"武器"}]';
      return JSON.stringify([{ name: '雾港锻刀' + requests.length, category: '武器', slot: 1, effect: '破甲', gradeDesc: '创世' }]);
    },
  });
  try {
    const first = await start('工坊演练');
    const { coin, inventory } = first.live;
    const lookup = (s, name) => s.inventory.find(it => it.name === name);
    assert.equal(lookup(first.live, ore).count, 3);
    assert.equal(lookup(first.live, blade).grade, '白色');
    assert.equal(inventory.length, 2);
    assert.ok(coin >= 5000);

    let final;
    if (mode === 'ascend') {
      await page.keyboard.press('Control+k');
      const search = page.getByPlaceholder(/^跳转到面板/);
      await search.fill('装备强化');
      await search.press('Enter');
      await button(/品级进阶$/).click();
      await page.locator('header').filter({ hasText: '装备强化所' }).locator('..')
        .getByRole('button', { name: /雾港短剑/ }).click();
      const generate = button(/预览进阶.*白色.*绿色/);
      const confirm = button(/确认进阶/);
      await generate.click();
      await confirm.waitFor();
      await button(/↩ 取消/).click();
      assert.deepEqual(await current(), first, '进阶预览取消不扣费');
      await generate.click();
      await confirm.waitFor();
      assert.match(await confirm.innerText(), /834/);
      await confirm.evaluate(el => { el.click(); el.click(); });
      await page.getByText(/雾港短剑.*已进阶至/).waitFor();
      await page.locator('header').filter({ hasText: '装备强化所' }).getByRole('button', { name: '关闭装备强化所' }).click();
      final = await until(s => lookup(s.live, blade)?.level === 1);
      assert.deepEqual(final.live, {
        ...first.live, coin: coin - 834,
        inventory: inventory.map(it => it.name === blade
          ? { ...it, grade: '绿色', level: 1, score: '20', effect: '淬火2' } : it),
      }, '双击只付一次费、升一档，忽略模型指定的名称、品级和评分');
      assert.equal(requests.length, 2);
      assert.ok(requests.every(r => r.model === 'enhance' && r.prompt.includes(blade)));
    } else {
      await page.getByText('合成', { exact: true }).first().click();
      const panel = page.getByRole('heading', { name: /合成工坊/ }).locator('..').locator('..');
      const action = name => panel.getByRole('button', { name });
      const generate = action(/合成.*手工费 200/);
      const confirm = action(/确认入库/);
      if (mode === 'recipe') {
        await action(/魂铸融合/).click();
        await action(/雾港铁矿/).click();
        assert.ok(await generate.isDisabled());
        await panel.getByText('至少放入 2 种材料').waitFor();
        await action(/炼晶/).click();
        await action(/雾港铁矿/).click();
        const tendency = panel.getByLabel('合成倾向');
        await tendency.fill('力量');
        await panel.getByLabel('品质概率').getByText('10%', { exact: true }).waitFor();
        await generate.click();
        await panel.getByText(/已付手工费 200/).waitFor();
        await confirm.click();
        const made = await until(s => lookup(s.live, ore).count === 2);
        assert.equal(made.live.coin, coin - 200);
        await action(/锻造$/).first().click();
        await action(/雾港短剑/).click();
        await page.setViewportSize({ width: 390, height: 844 });
        await action('配方簿').click();
        await panel.getByLabel('搜索产物、材料或门类').fill(ore);
        await action('替换当前投料').click();
        assert.equal(await tendency.inputValue(), '力量');
        const qty = panel.getByLabel(ore + ' 投入数量');
        assert.equal(await qty.inputValue(), '1');
        assert.ok(await action(/炼晶/).getAttribute('aria-pressed') === 'true');
        await qty.fill('20');
        await qty.press('Enter');
        assert.equal(await qty.inputValue(), '2');
        await panel.getByLabel('品质概率').getByText('11.5%').waitFor();
        assert.deepEqual(await current(), made, '配方只填入投料台，不自动开炉或扣料');
        assert.equal(requests.length, 0);
        assert.deepEqual(errors, []);
        console.log('MANUFACTURE recipe OK 手机套用、炼晶、用量与品质预估');
        return;
      }
      await action(/雾港铁矿/).click();
      await action(/^＋$/).click();
      await generate.click();
      await action(/重新生成/).waitFor();
      if (mode === 'invalid') {
        assert.equal(await confirm.count(), 0);
        assert.match(await panel.innerText(), /缺少名称/);
      } else {
        await confirm.waitFor();
        await action(/撤销/).click();
      }
      const opened = await until(s => s.live.coin === coin - 200);
      assert.deepEqual(opened.live, { ...first.live, coin: coin - 200 }, '开炉即收费，取消或失败不吃材料');
      if (mode === 'invalid') await action(/重新生成/).click();
      else await generate.click();
      await panel.getByText('雾港锻刀2', { exact: true }).waitFor();
      await action(/重新生成/).click();
      await panel.getByText('雾港锻刀3', { exact: true }).waitFor();
      const fee = mode === 'invalid' ? 200 : 400;
      const preview = await until(s => s.live.coin === coin - fee);
      assert.deepEqual(preview.live, { ...first.live, coin: coin - fee }, '同炉重试不重复收费');
      await confirm.evaluate(el => { el.click(); el.click(); });
      await action(/雾港铁矿/).waitFor();
      await action('配方簿').click();
      await panel.getByText(/雾港铁矿 还缺 1 件/).waitFor();
      assert.ok(await action('套用配方').isDisabled());
      await action('返回投料').click();
      await action('✕').click();
      final = await until(s => s.live.inventory.length === 3);
      assert.equal(final.live.coin, coin - fee);
      assert.deepEqual(lookup(final.live, ore), { ...lookup(first.live, ore), count: 1 });
      assert.deepEqual(lookup(final.live, blade), lookup(first.live, blade));
      const made = lookup(final.live, '雾港锻刀3');
      assert.equal(made.count, 1);
      assert.equal(made.category, '武器');
      assert.notEqual(made.grade, '创世');
      assert.equal(requests.length, 3);
      assert.ok(requests.every(r => r.model === 'craft' && r.prompt.includes(ore + ' ×2')));
    }
    assert.deepEqual(final.auto, first.auto);
    assert.deepEqual(final.rolls, first.rolls);
    await composer.fill('核对工坊库存。');
    await composer.press('Enter');
    const second = await settled(2);
    assert.match(storyPrompt, /面板已结算/);
    assert.match(storyPrompt, mode === 'ascend' ? /品级进阶/ : /合成入库/);
    assert.deepEqual(second.live, { ...final.live, turn: 2 }, '正文重复回传已结算的费用、材料和产物时不改库存');
    assert.deepEqual(second.undo, final.live);
    assert.deepEqual(second.auto, second.live);
    assert.deepEqual(second.rolls.at(-1), second.live);
    const restored = await rollback(1);
    assert.deepEqual(restored.live, final.live);
    assert.deepEqual(restored.chat, first.chat);
    assert.equal(turns, 2);
    assert.deepEqual(errors, []);
    console.log('MANUFACTURE', mode, 'OK', requests.length, '次预览请求，扣费', coin - final.live.coin, '回退 2 → 1');
  } catch (error) {
    console.error(mode, (await current()).live, requests.map(r => r.model), errors);
    console.error((await page.locator('body').innerText()).slice(-600));
    throw error;
  } finally { await close(); }
}

run(scenario, ['forge', 'invalid', 'recipe', 'ascend']).catch(error => { console.error(error); process.exitCode = 1; });
