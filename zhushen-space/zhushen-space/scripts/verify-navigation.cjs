'use strict';
// 使用本地构建和独立进度。故障场景只替换本次浏览器上下文内的开箱模块。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    progress: state => ({ turn: read(state, 'drpg-misc').turnCount }),
    respond: ({ model }) => model === 'text' ? '白塔守卫递给你一把钥匙，示意你检查仓库。' : '[]',
  });
  const { page, start, button, composer, errors, close } = game;
  const search = page.getByPlaceholder(/^跳转到面板/);
  const menu = page.getByRole('navigation', { name: '游戏功能' });
  const heading = page.getByRole('heading', { name: /开启宝箱/ });
  try {
    if (mode === 'failure') {
      await page.route('**/assets/ChestPanel-*.js', route => route.fulfill({
        contentType: 'application/javascript', body: 'export default function BrokenPanel(){throw Error("模拟面板异常")}',
      }));
    }
    await start('导航测试');
    await composer.fill('保留这条行动草稿');
    for (const label of ['分支树', '坐标', '公会', '采访', '直播', '幽冥', '深渊', '地图', '编年史']) {
      assert.equal(await menu.getByText(label, { exact: true }).count(), 0);
    }
    if (mode === 'keyboard') {
      await page.keyboard.press('Control+k');
      await search.fill('开箱');
      await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
      assert.ok(await search.isVisible(), '确认输入法候选词误开了面板');
      await search.press('Enter');
      await heading.waitFor();
      assert.ok(!await search.isVisible());
    } else if (mode === 'mobile') {
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 740 });
        const trigger = button('功能菜单');
        await trigger.click();
        await menu.waitFor();
        await menu.getByText('开箱', { exact: true }).click();
        await heading.waitFor();
        assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await heading.locator('..').getByRole('button').last().click();
        await heading.waitFor({ state: 'hidden' });
        await button('命令面板').click();
        await search.waitFor();
        await button('关闭命令面板').click();
      }
    } else {
      await menu.getByText('开箱', { exact: true }).click();
      const recover = button(/关闭弹窗继续游戏/);
      await recover.click();
      await recover.waitFor({ state: 'hidden' });
      await menu.getByText('储存空间', { exact: true }).click();
      await page.getByRole('dialog', { name: '储存空间' }).waitFor();
      assert.ok(!await recover.isVisible(), '重置后重新挂载了故障面板');
    }
    assert.equal(await composer.inputValue(), '保留这条行动草稿');
    const snapshot = await game.current();
    assert.equal(snapshot.chat.length, 2);
    assert.equal(snapshot.auto.turn, 1);
    assert.deepEqual(errors.filter(e => mode !== 'failure' || !e.includes('模拟面板异常')), []);
    console.log('NAVIGATION', mode, 'OK');
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-325), errors.slice(-3));
    throw e;
  } finally { await close(); }
}
run(scenario, ['keyboard', 'mobile', 'failure']).catch(error => { console.error(error); process.exitCode = 1; });
