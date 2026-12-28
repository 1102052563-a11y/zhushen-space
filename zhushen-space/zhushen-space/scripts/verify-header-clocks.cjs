'use strict';
// node scripts/verify-header-clocks.cjs，ZS_CAPTURE 可选，所有存档仅写入临时测试域名。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { decompressFromUTF16 } = require('lz-string');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser) {
  const game = await openGame(browser, {
    models: ['text'], keys: ['drpg-misc'], settings: { uiTheme: 'paradise', weatherFx: false },
    progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount }),
    respond: () => '清晨，一艘快艇驶入峡湾。',
  });
  const { page, button } = game;
  const header = page.locator('.game-mast');
  const clocks = header.locator('.hdr-clocks > span');
  // 两套日期格式共用一份 DOM。只读屏幕上实际排版的文本，同时排除被截断的时分。
  const shown = () => clocks.evaluateAll(rows => rows.map(row => [...row.children]
    .filter(n => n.getClientRects().length)
    .map(n => n.scrollWidth > n.clientWidth + 1 ? '[截断]' : n.innerText).join('')));
  await page.addInitScript(() => {
    if (window !== top || location.origin !== 'https://local.test') return;
    const value = sessionStorage.getItem('header-fixture');
    if (!value) return;
    localStorage.setItem('drpg-misc', value);
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  async function loadTime(patch) {
    const raw = await page.evaluate(() => localStorage.getItem('drpg-misc'));
    const misc = JSON.parse(raw.startsWith('LZ') ? decompressFromUTF16(raw.slice(2)) : raw);
    Object.assign(misc.state, patch);
    await page.evaluate(value => sessionStorage.setItem('header-fixture', value), JSON.stringify(misc));
    await page.reload();
    await game.composer.waitFor();
    await page.evaluate(() => document.fonts.ready);
  }
  async function fit(width) {
    await page.setViewportSize({ width, height: width > 760 ? 850 : 680 });
    const issues = await header.evaluate(el => {
      const elements = [...el.querySelectorAll('button, .hdr-clocks > span')].filter(node => node.clientWidth);
      const box = el.getBoundingClientRect();
      const problems = [];
      for (const node of elements) {
        const r = node.getBoundingClientRect();
        if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom ||
          node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1)
          problems.push(['溢出', node.outerHTML.slice(0, 100)]);
        for (const other of elements) {
          if (node.contains(other) || other.contains(node)) continue;
          const b = other.getBoundingClientRect();
          if (r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom)
            problems.push(['重叠', node.innerText, other.innerText]);
        }
      }
      return problems;
    });
    assert.deepEqual(issues, [], width + 'px 顶栏溢出或重叠 ' + JSON.stringify(issues));
  }
  try {
    await game.start('旅人');
    const paradiseTime = '轮回历0001年01月01日 08:00';
    await loadTime({ worldName: '白雾峡湾', paradiseTime, worldTime: '白雾峡湾·第3天 18:45', weather: '小雨' });
    assert.deepEqual(await shown(), [paradiseTime, '当地第3天 18:45']);
    for (const width of [1440, 1024, 768, 430, 390, 375, 360, 320]) {
      await fit(width);
      const [a, b] = await Promise.all([clocks.first().boundingBox(), clocks.last().boundingBox()]);
      if (width >= 1024) assert.ok(b.x - (a.x + a.width) >= 12, '桌面双时钟应有间隔');
      if (width <= 430) {
        assert.deepEqual(await shown(), ['轮回历08:00', '当地18:45']);
        assert.ok(b.x >= a.x + a.width + 6 || b.y >= a.y + a.height, '窄屏双时钟应分开显示');
      }
      if (process.env.ZS_CAPTURE) {
        mkdirSync(process.env.ZS_CAPTURE, { recursive: true });
        await header.screenshot({ path: resolve(process.env.ZS_CAPTURE, '双时间-' + width + '.png'), animations: 'disabled' });
      }
    }
    for (const [name, selector] of [['角色面板', '#player-panel'], ['功能菜单', '.gn-rail']]) {
      await button(name).click();
      await page.locator(selector).waitFor();
      const drawer = await page.locator(selector).boundingBox();
      const bar = await header.boundingBox();
      assert.ok(Math.abs(drawer.y - bar.y - bar.height) < 1, name + '应对齐顶栏下沿');
      await button(name).click();
    }
    await header.locator('.game-clock').click();
    await button('关闭主题选择').click();
    await loadTime({ worldTime: '白雾峡湾·北风历第二百零一年霜雪月第十八日 23:45', weather: '狂风暴雨' });
    await fit(320);
    assert.deepEqual(await shown(), ['轮回历08:00', '当地23:45']);
    assert.match(await header.locator('.game-clock').getAttribute('title'), /北风历第二百零一年霜雪月第十八日 23:45/);
    await loadTime({ worldTime: paradiseTime });
    assert.deepEqual(await shown(), ['轮回历08:00']);
    await loadTime({ worldName: '轮回乐园', worldTime: '第4日 11:11' });
    assert.deepEqual(await shown(), ['轮回历08:00']);
    assert.deepEqual(game.errors, []);
    console.log('PASS 聊天顶栏 320–1440px、双时间间距和紧凑显示、长历法、两侧抽屉、主题选择、相同时刻及回归乐园去重');
  } finally { await game.close(); }
}
run(scenario, ['header']).catch(error => { console.error(error); process.exitCode = 1; });
