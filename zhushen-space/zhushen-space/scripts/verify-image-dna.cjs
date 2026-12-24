'use strict';
// 角色设置 → 正文提词 → Gemini 原生出图。所有模型均由隔离浏览器里的本地响应替身提供。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const story = '渡鸦走上甲板，天边已经出现第一缕曙光。';
const face = '墨蓝长发，浅灰色眼睛，左眼角有一颗痣';

async function scenario(browser) {
  const prompts = [], images = [];
  const { page, start, button, close, errors } = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text', 'image_story_llm'],
    progress: s => ({ turn: read(s, 'drpg-misc').turnCount }),
    respond: ({ model, prompt }) => {
      if (model === 'text') return story;
      prompts.push(prompt);
      return '<image><anchor>渡鸦走上甲板</anchor><prompt>晨光照在甲板上</prompt></image>';
    },
  });
  try {
    await page.addInitScript(() => {
      if (window !== top || location.origin !== 'https://local.test') return;
      localStorage.setItem('drpg-image-gen', JSON.stringify({ version: 0, state: {
        autoStory: false, storyService: 'gemini', storyImageCount: 1,
        gemini: { protocol: 'google', baseUrl: location.origin + '/offline/v1beta', model: 'gemini-nano-banana-3', apiKey: 'test', corsProxy: '' },
      } }));
    });
    await page.route('https://local.test/offline/v1beta/models/gemini-nano-banana-3:generateContent', route => {
      const request = route.request();
      images.push({ key: request.headers()['x-goog-api-key'], body: request.postDataJSON() });
      const parts = [{ thought: true, inlineData: { data: 'ignore' } }, { inlineData: { mimeType: 'image/png', data: pixel } }];
      return route.fulfill({ json: { candidates: [{ content: { parts } }] } });
    });
    await start('远航者');
    await page.setViewportSize({ width: 390, height: 844 });
    await button('功能菜单').click();
    await page.getByRole('navigation', { name: '游戏功能' }).getByText('设置', { exact: true }).click();
    await page.getByText('生图设置', { exact: true }).first().click();
    await button('角色 DNA').click();
    await button('锁定固定外貌').click();
    await page.locator('#dna-appearance').fill(face);
    await page.locator('#dna-alias').fill('行者、渡鸦');
    await page.locator('#dna-alias').blur();
    await button('兽形').click();
    assert.equal(await page.locator('#dna-appearance').inputValue(), '');
    await button('默认').click();
    assert.equal(await page.locator('#dna-appearance').inputValue(), face);
    await button('正文生图').click();
    await page.getByText(/预计提词 1 次/).waitFor();
    assert.equal(prompts.length + images.length, 0, '角色设置不应调用模型');
    await button('← 系统设置').click();
    await button('← 返回主界面').click();
    await button(/为本回合生图/).click();
    await page.waitForFunction(() => document.querySelector('img.story-illust')?.naturalWidth === 1);
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].split(story).length, 2);
    assert.equal(prompts[0].split(face).length, 2, '仅靠别称就能注入该角色的外貌');
    assert.equal(images.length, 1);
    assert.equal(images[0].key, 'test');
    assert.deepEqual(images[0].body.contents[0].parts, [{ text: '晨光照在甲板上' }]);
    assert.deepEqual(errors, []);
    console.log('DNA OK · 手动锁定、切形态、别称引入、单次提词、Gemini 原生解析');
  } finally { await close(); }
}
run(scenario, ['dna']).catch(error => { console.error(error); process.exitCode = 1; });
