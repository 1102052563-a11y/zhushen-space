'use strict';
// 隔离浏览器：从手机开局、在线/离线切换到宽屏，检查实际模块请求与操作状态。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser) {
  const item = { name: '雾港铜铃', category: '工具', quantity: 1, grade: '白色', score: '6' };
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    progress: s => ({ turn: read(s, 'drpg-misc').turnCount }),
    respond: () => '你在港口捡起一只铜铃。\n<upstore>\ncreateItem(' + JSON.stringify(item) + ')\n</upstore>',
  });
  const { page, button, start, current, composer, close, errors } = game;
  const seen = [];
  page.on('request', req => {
    const name = new URL(req.url()).pathname.match(/^\/assets\/([A-Za-z]+)-[^/]+\.js$/)?.[1];
    if (name) seen.push(name);
  });
  const online = value => page.evaluate(v => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: v });
  }, value);
  const unloaded = (...names) => {
    for (const name of names) assert.ok(!seen.includes(name), name + ' 提前加载');
  };
  const loaded = name => assert.equal(seen.filter(n => n === name).length, 1, name + ' 应只请求一次');
  const draft = '保留未发送的草稿';

  try {
    await page.setViewportSize({ width: 390, height: 800 });
    await start('港口旅人');
    await composer.fill(draft);
    unloaded('PlayerSidebar', 'ConversationWidgets', 'ItemDetailModal', 'OutfitPanel',
      'ApiPromptPanel', 'WorldSelector', 'WorldCardView', 'TtsSettings');

    await online(false);
    await button('角色面板').click();
    const failure = page.getByRole('alert').filter({ hasText: '角色面板加载失败' });
    await failure.waitFor();
    unloaded('PlayerSidebar');
    await online(true);
    await failure.getByRole('button', { name: '重试' }).click();
    const outfit = page.getByTitle(/^衣柜·/);
    await outfit.waitFor();
    loaded('PlayerSidebar');
    unloaded('ConversationWidgets', 'OutfitPanel');
    await button('角色面板').click();
    await online(false);
    await button('角色面板').click();
    assert.equal(await failure.count(), 0);
    await outfit.click();
    const missing = page.getByRole('alert').filter({ hasText: '衣柜加载失败' });
    await missing.getByRole('button', { name: '关闭' }).click();
    await missing.waitFor({ state: 'hidden' });
    await online(true);
    await outfit.click();
    await page.getByText(/港口旅人 的衣柜/).locator('..').getByRole('button', { name: '✕' }).click();
    loaded('OutfitPanel');
    await button('角色面板').click();

    await button(/开发者/).click();
    await button('← 返回').click();
    loaded('ApiPromptPanel');
    const toggle = page.getByTitle(/展开.*选择世界/);
    await toggle.click();
    await button(/^🌍 选择世界$/).click();
    loaded('WorldSelector');
    const custom = page.getByPlaceholder(/^手动输入想生成的世界/);
    await custom.fill('雾港旧城');
    await toggle.click();
    await toggle.click();
    assert.equal(await custom.inputValue(), '雾港旧城');
    await page.getByPlaceholder('X', { exact: true }).press('Escape');
    await toggle.click();
    unloaded('WorldCardView', 'ConversationWidgets');

    await page.setViewportSize({ width: 1280, height: 820 });
    const row = page.getByTitle(item.name, { exact: true });
    const shelf = button(/物品栏/);
    await shelf.waitFor();
    unloaded('ShelfItems', 'ShelfEquipment', 'catalog');
    await online(false);
    await shelf.click();
    const retryList = page.getByRole('alert').filter({ hasText: '物品栏加载失败' });
    await retryList.waitFor();
    unloaded('ShelfItems', 'ItemDetailModal');
    await online(true);
    await retryList.getByRole('button', { name: '重试' }).click();
    await row.waitFor();
    loaded('ShelfItems');
    await page.locator('.shelf-popover select').first().selectOption('工具');
    loaded('ConversationWidgets');
    unloaded('ItemDetailModal');
    await row.click();
    await page.locator('header').filter({ hasText: item.name }).getByRole('button', { name: '✕' }).click();
    loaded('ItemDetailModal');
    await page.setViewportSize({ width: 320, height: 720 });
    await row.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 1280, height: 820 });
    await button(/物品栏/).click();
    await row.waitFor();
    loaded('ConversationWidgets');
    loaded('PlayerSidebar');
    loaded('ShelfItems');
    unloaded('ShelfEquipment', 'TtsSettings');
    await page.getByRole('navigation', { name: '游戏功能' }).getByText('语音', { exact: true }).click();
    const speech = page.getByRole('heading', { name: /语音朗读设置/ });
    await speech.locator('..').getByRole('button', { name: '✕' }).click();
    await speech.waitFor({ state: 'hidden' });
    loaded('TtsSettings');
    assert.equal(await composer.inputValue(), draft);
    const state = await current();
    assert.deepEqual([state.live.turn, state.auto.turn, state.chat.length], [1, 1, 2]);
    assert.deepEqual(errors, []);
    console.log('RUNTIME PANELS mobile, retry, layout, world, detail OK');
  } catch (error) {
    console.error(errors, seen.slice(-16), (await page.locator('body').innerText()).slice(-420));
    throw error;
  } finally { await close(); }
}

run(scenario, ['runtime']).catch(error => { console.error(error); process.exitCode = 1; });
