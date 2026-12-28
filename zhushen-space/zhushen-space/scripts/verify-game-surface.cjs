'use strict';
// 新建独立存档，使用本地模拟回复。测试真实界面和布局，不调用在线接口。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const items = [
  ['雾港铜铃', '工具'], ['黄铜钥匙', '重要物品'], ['蓝色雨衣', '防具'], ['银叶药剂', '消耗品'],
  ['松木短弓', '武器'], ['带有火纹的细小晶石碎片'.repeat(5), '材料'],
].map(([name, category]) => ({ name, category, gradeDesc: '绿色', effect: '带有潮水的气息。', quantity: 3 }));
const reply = '你看见木栈桥尽头亮着一盏灯。雾中传来一阵脚步声。\n\n'.repeat(17) +
  '<upstore>\n' + items.map(it => 'createItem(' + JSON.stringify(it) + ')').join('\n') + '\n</upstore>';

async function verify(browser, theme) {
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'], settings: { navGrouped: true, uiTheme: theme },
    progress: s => ({ turn: read(s, 'drpg-misc').turnCount }),
    respond: () => reply,
  });
  const { page, start, button, composer, close, errors } = game;
  const draft = '把铜铃带回码头。';
  const chat = page.locator('#chat');
  const resize = async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.waitForTimeout(380);
  };
  try {
    await start('雾港旅人');
    await composer.fill(draft);
    const shelf = page.locator('.quick-shelf').filter({ hasText: '物品栏' });
    const toggle = shelf.locator(':scope > button');
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await shelf.locator('[data-open-detail]').count(), 0);
    await toggle.click();
    await shelf.getByTitle(items[0].name, { exact: true }).waitFor();
    const category = shelf.locator('select').first();
    await category.selectOption('工具');
    await page.keyboard.press('Escape');
    await shelf.locator('.shelf-popover').waitFor({ state: 'detached' });
    await toggle.click();
    assert.equal(await category.inputValue(), '工具');
    await page.keyboard.press('Escape');
    await shelf.locator('.shelf-popover').waitFor({ state: 'detached' });
    await chat.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(200);
    for (const [width, height] of [[1024, 720], [390, 844], [320, 568]]) {
      await resize(width, height);
      const gap = await chat.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
      assert.ok(gap <= 4, '切换到 ' + width + ' 后末楼下方仍有 ' + gap + 'px');
      const layout = await page.evaluate(() => {
        const rect = s => document.querySelector(s).getBoundingClientRect();
        const tools = rect('.turn-tools');
        const clear = rect('[aria-label="清空对话"]');
        const story = rect('#chat');
        const icons = ['.chat-trigger', '.music-dock button', '[aria-label="清空对话"]'];
        return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          inside: icons.every(s => rect(s).top >= story.bottom && rect(s).right <= innerWidth),
          separate: clear.bottom <= rect('[data-action=send]').top,
          row: tools.height,
        };
      });
      assert.ok(!layout.overflow && layout.inside && layout.separate && layout.row < 55,
        '操作区溢出、覆盖正文或错误换行 ' + width + JSON.stringify(layout));
    }
    await chat.evaluate(el => { el.scrollTop = 0; });
    await page.waitForTimeout(150);
    await resize(390, 800);
    assert.ok(await chat.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight > 80), '翻阅旧楼时被拉回底部');
    await button('角色面板').click();
    const player = page.locator('#player-panel');
    await player.getByRole('button', { name: '编辑', exact: true }).first().click();
    const status = player.getByPlaceholder(/^自由备注状态/);
    await status.fill('正在等船');
    await player.getByRole('button', { name: '完成', exact: true }).click();
    await status.waitFor({ state: 'hidden' });
    await player.getByText('正在等船', { exact: true }).waitFor();
    await button('角色面板').click();
    await resize(320, 568);
    await button('功能菜单').click();
    const nav = page.getByRole('navigation', { name: '游戏功能' });
    const jump = nav.getByLabel('跳转到功能分组');
    await jump.selectOption({ index: await jump.locator('option').count() - 1 });
    await page.waitForFunction(() => document.activeElement?.id.startsWith('nav-section-'));
    await jump.selectOption({ index: 1 });
    await nav.getByText('储存空间', { exact: true }).click();
    const bag = page.getByRole('dialog', { name: '储存空间' });
    const first = bag.getByTitle(items[0].name, { exact: true });
    await first.waitFor();
    const box = await first.boundingBox();
    assert.ok(box && box.y + box.height <= 568, '手机首件物品被其他信息挤出屏幕');
    assert.ok(await bag.evaluate(el => el.scrollWidth <= el.clientWidth), '储存空间横向溢出');
    await bag.getByLabel('搜索物品').fill('铜铃');
    assert.equal(await bag.locator('.bp-open').count(), 1);
    await bag.getByLabel('清空搜索').click();
    await bag.getByRole('button', { name: /^批量/ }).click();
    await first.click();
    assert.equal(await first.getAttribute('aria-pressed'), 'true');
    await bag.getByRole('button', { name: '退出多选' }).click();
    await bag.getByTitle('关闭储存空间').click();
    assert.equal(await composer.inputValue(), draft);
    assert.equal((await game.current()).auto.turn, 1);
    assert.deepEqual(errors, []);
    console.log('SURFACE', theme, 'OK');
  } finally { await close(); }
}
run(verify, ['default', 'solarized-light']).catch(e => { console.error(e); process.exitCode = 1; });
