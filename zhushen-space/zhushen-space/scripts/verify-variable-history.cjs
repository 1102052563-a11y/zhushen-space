'use strict';
// 与 P0 共用本地拦截器、全新临时档及隔离浏览器。只打印时刻、尺寸和计数。
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, width) {
  let calls = 0;
  const sizes = [];
  const { page, composer, start, settled, errors, close } = await openGame(browser, {
    keys: ['drpg-misc','drpg-items'], models: ['text'],
    progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount, coins: read(stores, 'drpg-items').currency?.乐园币 ?? 0 }),
    async respond({ messages }) {
      sizes.push(JSON.stringify(messages).length);
      return ++calls === 1 ? '北港的清晨，码头开始装货。' : '守卫递来三十七枚乐园币。\n<state>\n乐园币 += 37\nevolve = 无\npresence = 无\n</state>';
    },
  });
  try {
    const opening = await start('巡港员');
    await page.setViewportSize({ width: +width, height: 844 });
    await composer.evaluate(el => {
      el.addEventListener('input', () => {
        const start = performance.now();
        requestAnimationFrame(() => { window.inputFrame = performance.now() - start; });
      }, { once: true });
    });
    await composer.fill('收下报酬。');
    await page.waitForFunction(() => Number.isFinite(window.inputFrame));
    await page.evaluate(() => {
      const sample = window.historySample = {};
      addEventListener('keydown', e => { if (e.key === 'Enter') sample.start = performance.now(); }, { once: true });
      const obs = new MutationObserver(() => {
        if (sample.start && document.body.innerText.includes('守卫递来三十七枚乐园币')) {
          sample.visible = performance.now() - sample.start;
          obs.disconnect();
        }
      });
      obs.observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await composer.press('Enter');
    const result = await settled(2);
    assert.equal(result.live.coins, opening.live.coins + 37);
    assert.equal(result.chat.filter(([, s]) => s.includes('守卫递来三十七枚乐园币')).length, 1);
    await page.locator('.turn-strip').getByRole('button', { name: /变量变化/ }).click({ timeout: 6000 });
    const history = page.getByRole('dialog', { name: '回合变更记录' });
    await history.getByText('乐园币', { exact: true }).first().waitFor();
    await history.getByText('AI 提议 ' + result.live.coins, { exact: true }).first().waitFor({ timeout: 5000 });
    const layout = await history.evaluate(el => {
      const r = el.getBoundingClientRect();
      return { width: r.width, fits: r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1,
        inputFrameMs: Math.round(window.inputFrame), visibleMs: Math.round(window.historySample.visible) };
    });
    assert.ok(layout.fits && Number.isFinite(layout.visibleMs), JSON.stringify(layout));
    if (process.env.ZS_HISTORY_SHOTS) await page.screenshot({ path: resolve(process.env.ZS_HISTORY_SHOTS, 'history-' + width + '.png') });
    await history.getByRole('button', { name: '关闭回合变更记录' }).click();
    await history.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    assert.equal(calls, 2);
    console.log('HISTORY OK', JSON.stringify({ viewport: +width, calls, sizes, ...layout }));
  } finally { await close(); }
}

run(scenario, ['390', '1280']).catch(e => { console.error(e); process.exitCode = 1; });
