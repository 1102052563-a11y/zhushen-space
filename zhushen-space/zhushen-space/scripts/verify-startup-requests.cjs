'use strict';
// node scripts/verify-startup-requests.cjs [390|1280]
// 使用独立 Chrome 和本地模型回复，统计从封面创角到首轮存档实际请求的 JS，含异步侧栏与浮窗。
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { gzipSync } = require('node:zlib');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const bundle = resolve(process.env.ZS_TEST_BUNDLE || resolve(__dirname, '../dist'));
const item = { name: '雾港铜铃', category: '工具', quantity: 1, grade: '白色', score: '6' };

async function measure(browser, width) {
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    progress: state => ({ turn: read(state, 'drpg-misc').turnCount }),
    respond: () => '雾港旧案卷。\n<upstore>\ncreateItem(' + JSON.stringify(item) + ')\n</upstore>',
  });
  const { page, start, composer, close, errors } = game;
  const requests = [];
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (/^\/assets\/[^/]+\.js$/.test(path)) requests.push(path.slice(1));
  });
  try {
    await page.setViewportSize({ width: Number(width), height: 820 });
    await start('港口旅人');
    await composer.waitFor();
    if (width === '1280') {
      // 确认两组组件真的完成渲染，避免只测到拆分后的主入口。
      await page.getByTitle(/^衣柜·/).waitFor();
      const shelf = page.getByRole('button', { name: /物品栏/ });
      await shelf.waitFor();
      assert.equal(await shelf.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.getByTitle(item.name, { exact: true }).count(), 0);
    }
    await page.waitForTimeout(1200); // 计入首轮结束后自动发起的空闲加载
    const files = new Set(requests);
    const names = [];
    let bytes = 0, gzip = 0;
    for (const file of files) {
      const data = readFileSync(resolve(bundle, file));
      names.push(file.slice('assets/'.length).replace(/-[\w-]{8}\.js$/, ''));
      bytes += data.length;
      gzip += gzipSync(data).length;
    }
    console.log('STARTUP JS', JSON.stringify({ width, requests: requests.length, bytes, gzip, chunks: names.sort() }));
    assert.deepEqual(errors, []);
    assert.equal(requests.length, files.size, '同名 JS 存在重复请求');
    assert.ok(names.includes('GameRuntime') && names.includes('CharacterCreation'), '没有经过真实创角流程');
    for (const name of ['PlayerSidebar', 'ConversationWidgets']) {
      assert.equal(names.includes(name), width === '1280', name + ' 加载时机不符');
    }
    for (const name of ['NpcDetail', 'BackpackModal', 'SettingsPanel', 'ItemDetailModal', 'ApiPromptPanel',
      'TtsSettings', 'OutfitPanel', 'WorldSelector', 'WorldCardView', 'ShelfItems', 'ShelfEquipment', 'catalog']) {
      assert.ok(!names.includes(name), name + ' 不应随开局加载');
    }
    assert.ok(requests.length <= 20, '开局 JS 请求超过 20 个，请检查分块和自动预载');
  } finally { await close(); }
}

run(measure, ['390', '1280']).catch(error => { console.error(error); process.exitCode = 1; });
