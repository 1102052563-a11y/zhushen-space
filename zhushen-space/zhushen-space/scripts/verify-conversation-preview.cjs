'use strict';
// 独立上下文模拟长回复、等待下一回合和清空。剪贴板也只写入测试页内存。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser) {
  const old = '港口旧案卷。' + 'x'.repeat(16377) + '🌊船只到港。';
  const action = '打听码头周围的动静';
  const latest = '海鸥从钟楼上飞过。';
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'], delayed: action,
    progress: state => ({ turn: read(state, 'drpg-misc').turnCount }),
    async respond({ prompt, gate }) {
      if (!prompt.includes(action)) return old;
      await gate;
      return latest;
    },
  });
  const { page, button, composer, start, settled, deliver, close, errors } = game;
  try {
    await start('港口旅人');
    await page.setViewportSize({ width: 320, height: 640 });
    const panel = page.locator('main > div > pre');
    await button('查看返回').click();
    const first = await panel.textContent();
    assert.ok(first.includes('港口旧案卷') && !first.includes('船只到港'));
    await panel.evaluate(el => { el.parentElement.scrollTop = el.parentElement.scrollHeight; });
    await button('下一页').click();
    const raw = first + await panel.textContent();
    assert.equal(JSON.parse(raw).choices[0].message.content, old);
    await button('上一页').click();
    assert.equal(await panel.textContent(), first);
    await button('显示全文').click();
    assert.equal(await panel.textContent(), raw);
    await button('分页查看').click();
    assert.equal(await panel.textContent(), first);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await button('隐藏返回').click();

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        async writeText(text) {
          if (window.testCopy) throw new Error('模拟系统拒绝复制');
          window.testCopy = text;
        },
      } });
    });
    await button(/开发者/).click();
    const response = page.getByText('↩ 返回 response', { exact: true }).locator('../..');
    await response.getByRole('button', { name: '下一页' }).click();
    assert.ok(await response.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth + 1),
      '320 像素下调试详情需要横向滚动');
    assert.match(await response.locator('pre').textContent(), /船只到港/);
    const copy = response.getByRole('button', { name: '复制' });
    await copy.click();
    assert.ok(await page.evaluate(expected => window.testCopy === expected, old), '调试台应复制完整正文');
    await copy.click();
    await page.getByText(/复制失败，请手动/).waitFor();
    await button('← 返回').click();

    await page.setViewportSize({ width: 1280, height: 850 });
    await button('查看返回').click();
    await composer.fill(action);
    await composer.press('Enter');
    await panel.waitFor({ state: 'hidden' });
    assert.equal(await button('查看返回').count(), 0, '新输入不可搭配上一回合的回复');
    await button('查看输入').click();
    await panel.waitFor();
    await deliver();
    await settled(2);
    await button('查看返回').click();
    assert.equal(JSON.parse(await panel.textContent()).choices[0].message.content, latest);
    await button('清空对话').click();
    await button('确认清空').click();
    await panel.waitFor({ state: 'hidden' });
    assert.equal(await button(/开发者|查看输入|查看注入记忆|查看返回/).count(), 0);
    assert.deepEqual(errors, []);
    console.log('PREVIEW pagination, copy, next turn, clear OK');
  } catch (error) {
    console.error(errors, (await page.locator('body').innerText()).slice(-380));
    throw error;
  } finally { await close(); }
}

run(scenario, ['preview']).catch(error => { console.error(error); process.exitCode = 1; });
