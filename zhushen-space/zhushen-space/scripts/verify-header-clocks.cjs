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
  const clocks = header.locator('.hdr-pair:visible').first().locator(':scope > span');
  const source = header.locator('.hdr-source');
  // 两套日期格式共用一份 DOM。只读屏幕上实际排版的文本，同时排除被截断的时分。
  const shown = () => clocks.evaluateAll(rows => rows.map(row => [...row.children]
    .filter(n => n.getClientRects().length)
    .map(n => n.scrollWidth > n.clientWidth + 1 ? '[截断]' : n.innerText).join('')));
  await page.addInitScript(() => {
    if (window !== top || location.origin !== 'https://local.test') return;
    const value = sessionStorage.getItem('header-fixture');
    if (!value) return;
    const { misc, player } = JSON.parse(value);
    localStorage.setItem('drpg-misc', JSON.stringify(misc));
    localStorage.setItem('drpg-player-evo', JSON.stringify(player));
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  async function loadTime(patch, worldSource = 0, homeParadise = '轮回乐园') {
    const [misc, player] = await page.evaluate(() => ['drpg-misc', 'drpg-player-evo'].map(key => localStorage.getItem(key)))
      .then(rows => rows.map(raw => JSON.parse(raw.startsWith('LZ') ? decompressFromUTF16(raw.slice(2)) : raw)));
    Object.assign(misc.state, patch);
    Object.assign(player.state.profile, { worldSource, homeParadise });
    await page.evaluate(value => sessionStorage.setItem('header-fixture', value), JSON.stringify({ misc, player }));
    await page.reload();
    await game.composer.waitFor();
    await page.evaluate(() => document.fonts.ready);
  }
  async function checkTheme(skin) {
    const result = await header.evaluate(el => {
      const root = getComputedStyle(document.documentElement);
      const rgb = name => 'rgb(' + root.getPropertyValue('--c-' + name).trim().split(/\s+/).join(', ') + ')';
      const probe = document.createElement('span');
      probe.style.color = 'var(--fine-pause)';
      el.appendChild(probe);
      const sourceColor = getComputedStyle(probe).color;
      probe.remove();
      const style = getComputedStyle(el);
      const color = selector => getComputedStyle(el.querySelector(selector)).color;
      return {
        skin: document.documentElement.dataset.paradise ?? '',
        art: style.backgroundImage.includes('url('),
        actual: [style.backgroundColor, style.color, color('.hdr-time'), color('.hdr-source b'), color('.mast-save')],
        expected: [rgb('panel'), rgb('ink'), rgb('gold'), sourceColor, rgb('god')],
      };
    });
    assert.equal(result.skin, skin);
    assert.equal(result.art, !!skin && skin !== 'custom', '顶栏应随乐园加载和清除底图');
    assert.deepEqual(result.actual, result.expected, '顶栏应使用当前主题的面板、正文、标题与强调色');
  }
  async function chooseTheme(selector, key, skin) {
    await header.locator('.game-clock').click();
    await page.locator('.realm-picker ' + selector).click();
    await button('关闭主题选择').click();
    await page.mouse.move(0, 0);
    await page.locator('html[data-ui-theme="' + key + '"]').waitFor();
    await header.evaluate(el => Promise.all(el.getAnimations({ subtree: true })
      .filter(a => a instanceof CSSTransition).map(a => a.finished)));
    await checkTheme(skin);
  }
  async function fit(width) {
    await page.setViewportSize({ width, height: width > 760 ? 850 : 680 });
    const issues = await header.evaluate(el => {
      const elements = [...el.querySelectorAll('button, .hdr-time, .hdr-source, .hdr-scroll')].filter(node => node.clientWidth);
      const box = el.getBoundingClientRect();
      const problems = [];
      for (const node of elements) {
        const r = node.getBoundingClientRect();
        if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom ||
          (!node.matches('.hdr-scroll') && node.scrollWidth > node.clientWidth + 1) || node.scrollHeight > node.clientHeight + 1)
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
  async function checkScroll(selector) {
    const result = await header.locator(selector).evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const box = el.getBoundingClientRect();
      el.scrollLeft = 0;
      const start = range.getBoundingClientRect().left;
      el.scrollLeft = el.scrollWidth;
      const end = range.getBoundingClientRect().right;
      const moved = el.scrollLeft > 0;
      el.scrollLeft = 0;
      return getComputedStyle(el).overflowX === 'auto' && moved && start >= box.left - 1 && end <= box.right + 1;
    });
    assert.ok(result, selector + ' 的长文本应可从首字滚到末字');
  }
  try {
    await game.start('旅人');
    await loadTime({ worldName: '黑王座大陆', paradiseTime: '第 31 日  06:40', worldTime: '第 3 日  23:17', weather: '小雨' }, 12.6);
    await fit(1440);
    assert.deepEqual(await header.evaluate(el => {
      const css = sel => getComputedStyle(el.querySelector(sel));
      return [el.offsetHeight, css('.hdr-time').fontSize, css('.mast-save').borderTopWidth];
    }), [68, '23px', '0px']);
    await checkTheme('reincarnation');
    assert.equal(await source.textContent(), '世界之源 12.6%');
    if (process.env.ZS_CAPTURE) {
      mkdirSync(process.env.ZS_CAPTURE, { recursive: true });
      await header.screenshot({ path: resolve(process.env.ZS_CAPTURE, '顶栏-1440.png'), animations: 'disabled' });
    }
    await fit(1280);
    for (const skin of ['reincarnation', 'death', 'sanctuary', 'apocalypse', 'light', 'dawn', 'watch']) {
      await chooseTheme('[data-skin="' + skin + '"]', 'paradise-' + skin, skin);
      await fit(1280);
    }
    await chooseTheme('.realm-modes button:first-child', 'default', '');
    if (process.env.ZS_CAPTURE)
      await header.screenshot({ path: resolve(process.env.ZS_CAPTURE, '顶栏-默认.png'), animations: 'disabled' });
    await chooseTheme('.realm-modes button:last-child', 'paradise', 'reincarnation');
    if (process.env.ZS_CAPTURE)
      await header.screenshot({ path: resolve(process.env.ZS_CAPTURE, '顶栏-轮回.png'), animations: 'disabled' });
    await loadTime({ worldName: '黑王座大陆' }, 12.6, '无名乐园');
    await checkTheme('custom');
    const paradiseTime = '轮回历0001年01月01日 08:00';
    await loadTime({ worldName: '白雾峡湾', paradiseTime, worldTime: '白雾峡湾·第3天 18:45', weather: '小雨' }, 112.3);
    assert.match(await header.locator('.game-clock').getAttribute('aria-label'), /世界之源 112\.3%/);
    assert.deepEqual(await shown(), [paradiseTime, '当地第3天 18:45']);
    for (const width of [1440, 1024, 768, 430, 390, 375, 360, 320]) {
      await fit(width);
      assert.equal(await source.textContent(), '世界之源 112.3%');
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
    await loadTime({ worldTime: '白雾峡湾·北风历第二百零一年霜雪月第十八日 23:45', weather: '狂风暴雨' }, 0.6);
    assert.equal(await source.textContent(), '世界之源 0.6%');
    await fit(320);
    assert.deepEqual(await shown(), ['轮回历08:00', '当地23:45']);
    await checkScroll('.hdr-clocks');
    assert.match(await header.locator('.hdr-pair').last().innerText(), /北风历第二百零一年霜雪月第十八日 23:45/);
    assert.match(await header.locator('.game-clock').getAttribute('title'), /北风历第二百零一年霜雪月第十八日 23:45/);
    const weather = '清晨天色泛白，空气微凉略回暖，站前马路上还有昨夜的雨水，远处的高架桥笼罩在薄雾里。'.repeat(2);
    await loadTime({ worldName: '亚人世界', paradiseTime: '适应期 第1日 00:03', worldTime: '第2日 06:45', weather });
    for (const width of [1440, 1280, 1024, 768, 492, 390, 320]) {
      await fit(width);
      assert.equal(await header.locator('.hdr-time').innerText(), '亚人世界');
      assert.equal(await header.locator('.hdr-weather').innerText(), weather);
      await checkScroll('.hdr-weather');
      if (process.env.ZS_CAPTURE)
        await header.screenshot({ path: resolve(process.env.ZS_CAPTURE, '长天气-' + width + '.png'), animations: 'disabled' });
    }
    const longName = '北境群岛·TheForgottenKingdomBeyondTheWinterSea';
    // 测试域默认减少动态效果，仅在这里启用滚动，确认世界名与两条信息彼此独立。
    const nameBox = await header.locator('.hdr-time').boundingBox();
    const weatherRow = header.locator('.hdr-weather');
    await page.mouse.move(5, 500);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => ['.hdr-weather', '.hdr-clocks'].every(s => document.querySelector(s).scrollLeft > 8));
    await weatherRow.hover();
    const paused = await weatherRow.evaluate(el => el.scrollLeft);
    const clockLeft = await header.locator('.hdr-clocks').evaluate(el => el.scrollLeft);
    await page.waitForFunction(x => document.querySelector('.hdr-clocks').scrollLeft > x + 10, clockLeft);
    assert.equal(await weatherRow.evaluate(el => el.scrollLeft), paused, '悬停应只暂停所在行');
    await page.mouse.move(5, 500);
    await page.waitForFunction(x => document.querySelector('.hdr-weather').scrollLeft > x + 5, paused);
    assert.deepEqual(await header.locator('.hdr-time').boundingBox(), nameBox, '滚动时世界名应保持原位');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loadTime({ worldName: longName, worldTime: '北风历第二百零一年霜雪月第十八日·黎明前'.repeat(4) });
    for (const width of [1024, 390, 320]) {
      await fit(width);
      assert.equal(await header.locator('.hdr-time').textContent(), longName);
      await checkScroll('.hdr-weather');
      await checkScroll('.hdr-clocks');
      if (process.env.ZS_CAPTURE)
        await header.screenshot({ path: resolve(process.env.ZS_CAPTURE, '长世界名-' + width + '.png'), animations: 'disabled' });
    }
    await loadTime({ worldName: '白雾峡湾', paradiseTime, worldTime: paradiseTime, weather: '小雨' });
    assert.equal(await source.textContent(), '世界之源 0%');
    assert.deepEqual(await shown(), ['轮回历08:00']);
    await loadTime({ worldName: '轮回乐园', worldTime: '第4日 11:11' }, 8.5);
    assert.equal(await source.count(), 0);
    assert.doesNotMatch(await header.locator('.game-clock').getAttribute('title'), /世界之源/);
    assert.deepEqual(await shown(), ['轮回历08:00']);
    assert.deepEqual(game.errors, []);
    console.log('PASS 聊天顶栏 320–1440px、世界之源百分比、双时间间距和紧凑显示、长历法、两侧抽屉、默认与七个乐园切换、跟随自定义乐园、相同时刻及回归乐园去重');
  } finally { await game.close(); }
}
run(scenario, ['header']).catch(error => { console.error(error); process.exitCode = 1; });
