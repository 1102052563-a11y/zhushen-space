'use strict';
// 离线验收。正文由公共测试桩提供，NPC 第一个虚拟密钥被限流，换密钥后收到缺失闭合标签的更新。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const preview = resolve(__dirname, '../../预览');
const endpoint = 'https://local.test/offline/v1';
const keys = ['offline-sample-01', 'offline-sample-02'];
const narrative = '雾港的钟声渐远。哨兵扶住门框，低声向你询问来意。';
// 只缺结束标签时前端能够补齐。截断到对象内部，测试不能安全修复的响应。
const update = '<upstore>\nadd("C1", {\n  "1": "雾港哨兵|男",\n  "2": "一阶",\n  "4": "警惕';
const reason = '短时请求过多，请在 30 秒后重试。';
const hidden = /offline-sample|private-signature|private-thought|private-token|local-test/;
const failure = { reasoning_content: 'private-thought', error: { message: reason, type: 'rate_limit_exceeded', details: keys[0] },
  api_key: keys[1], url: '/chat?key=private-token', authorization: 'Bearer private-signature' };

async function scenario(browser, width) {
  const size = Number(width);
  const apiLibrary = ['text', 'npc'].map(id => ({
    id, name: id, modelId: id, enabled: true, baseUrl: endpoint,
    apiKey: id === 'npc' ? keys.join(',') : 'local-test', temperature: .2, topP: 1, maxTokens: 4096,
  }));
  const { page, start, close, errors } = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text', 'npc'], settings: {
      apiLibrary, storyConfig: { mode: 'local' }, uiTheme: size === 390 ? 'paradise-light' : 'paradise-watch',
    },
    progress: s => ({ turn: read(s, 'drpg-misc').turnCount }),
    respond: ({ model }) => model === 'text' ? narrative : '<upstore></upstore>',
  });
  const attempts = [];
  let leaked = false;
  page.on('console', message => { if (hidden.test(message.text())) leaked = true; });
  const dialog = page.getByRole('dialog', { name: '生成记录' });
  const toast = page.locator('.gen-toast');
  const entry = page.locator('.gen-open:visible').first();
  const detail = dialog.locator('.gen-detail');
  const click = name => dialog.getByRole('button', { name, exact: true }).click();
  const rows = dialog.locator('.gen-list button');
  const search = dialog.getByRole('searchbox', { name: '搜索生成记录' });
  try {
    mkdirSync(preview, { recursive: true });
    // 不访问系统剪贴板。
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async value => { window.__copy = value; } },
    }));
    await page.route(endpoint + '/chat/completions', async route => {
      const req = route.request();
      const { model } = req.postDataJSON();
      if (model !== 'npc') return route.fallback();
      attempts.push(keys.findIndex(k => req.headers().authorization === 'Bearer ' + k));
      if (attempts.length === 1) return route.fulfill({ status: 429, json: failure });
      const message = { role: 'assistant', content: update, reasoning_content: 'private-thought' };
      return route.fulfill({ json: { model, choices: [{ message, finish_reason: 'stop' }] } });
    });
    await start('巡星者');
    await page.setViewportSize({ width: size, height: size < 500 ? 844 : 900 });
    assert.deepEqual(attempts, [0, 1], '429 后应只切换一次密钥');
    await toast.waitFor();
    assert.equal(await entry.locator('b').textContent(), '1', '已恢复的尝试不应计入未解决问题');
    assert.doesNotMatch(await page.locator('body').innerText(), hidden);
    assert.match(await toast.innerText(), /NPC.*校验失败/);
    assert.match(await toast.innerText(), /缺少闭合标签/);
    assert.doesNotMatch(await toast.innerText(), /雾港哨兵/, '摘要不能泄露原始人物数据，原文仅在记录中查看');
    assert.doesNotMatch(await toast.textContent(), hidden);
    await toast.locator('button').first().click();
    await dialog.waitFor();
    assert.equal(await rows.count(), 2, '应分别显示限流和校验失败，且不重复计数');
    assert.match(await detail.locator('.gen-meta').innerText(), /HTTP 200.*第 2 次/);
    assert.match(await detail.locator('.gen-error p').innerText(), /缺少闭合标签 <\/upstore>/);
    assert.equal(await detail.locator('pre').textContent(), update);
    await snapshot();
    await copyAndCheck('雾港哨兵');

    await search.fill('429');
    assert.equal(await rows.count(), 1);
    assert.match(await detail.locator('.gen-meta').innerText(), /HTTP 429.*第 1 次/);
    assert.match(await detail.locator('.gen-name').innerText(), /重试已恢复/);
    assert.match(await detail.locator('.gen-error p').innerText(), /429.*短时请求过多/);
    const raw = await detail.locator('pre').textContent();
    assert.ok(raw.includes(reason) && raw.includes('rate_limit_exceeded'), '保留错误原文及类型');
    assert.match(raw, /已隐藏/);
    await copyAndCheck(reason);
    await search.fill('没有对应模型');
    assert.equal(await rows.count(), 0);
    await search.fill('');
    await click('全部');
    await rows.filter({ hasText: '正文生成' }).first().click();
    assert.ok((await detail.locator('pre').textContent()).includes(narrative));
    assert.equal(await detail.locator('.gen-error').count(), 0);
    await click('关闭生成记录');

    await entry.click();
    await dialog.waitFor();
    assert.equal(await rows.count(), 2);
    await click('清空记录');
    await click('取消');
    assert.equal(await rows.count(), 2, '取消应保留历史');
    await click('清空记录');
    await click('确认清空记录');
    await click('全部');
    assert.equal(await rows.count(), 0);
    assert.match(await dialog.innerText(), /还没有生成记录/);
    await click('关闭生成记录');
    assert.equal(await entry.locator('b').count(), 0);
    assert.equal(await toast.count(), 0);
    assert.equal(leaked, false, '控制台不应暴露虚拟密钥或推理片段');
    assert.deepEqual(errors, []);
    console.log('GENERATION', width, 'OK');

    async function copyAndCheck(marker) {
      assert.doesNotMatch(await dialog.textContent(), hidden);
      await click('复制记录');
      const copied = await page.evaluate(() => window.__copy);
      assert.ok(copied.includes(marker));
      assert.doesNotMatch(copied, hidden);
    }
    async function snapshot() {
      await page.mouse.move(1, 1);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: resolve(preview, 'diag-' + width + '.png'), animations: 'disabled' });
      const overflow = await dialog.locator('.gen-frame,.gen-filters,.gen-split,.gen-detail,pre,header').evaluateAll(nodes =>
        nodes.filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
          .map(el => [el.className || el.tagName, el.clientWidth, el.scrollWidth]));
      assert.deepEqual(overflow, [], '生成记录不应超出可视宽度');
    }
  } catch (e) {
    console.error(width, attempts, errors);
    throw e;
  } finally {
    await close();
  }
}
run(scenario, ['1280', '390', '320']).catch(e => { console.error(e); process.exitCode = 1; });
