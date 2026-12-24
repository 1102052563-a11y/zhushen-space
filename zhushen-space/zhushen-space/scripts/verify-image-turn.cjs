'use strict';
// node scripts/verify-image-turn.cjs [normal|retry|cancel|partial]
// 本地模型与单像素图片桩。检查真实楼层操作、浏览器持久化、回退和迟到结果。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const promptText = '雾中灯塔';
const changed = '晴天的灯塔';
const opening = '晨雾散开，海边的灯塔隐约可见。';
const spec = text => '<image><anchor>海边</anchor><prompt>' + text + '</prompt></image>';

// 配图数据分表保存。先等待楼层更新落盘，再分别核对提示词、锚点与实际图片展示。
async function verifyPicture(page, expected) {
  await page.waitForFunction(async expected => {
    const rows = await new Promise((yes, no) => {
      const open = indexedDB.open('drpg-chat');
      open.onerror = () => no(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const req = db.transaction('messages').objectStore('messages').getAll();
        req.onerror = () => { db.close(); no(req.error); };
        req.onsuccess = () => { db.close(); yes(req.result); };
      };
    });
    const imgs = rows.find(row => row.role === 'assistant')?.images;
    return imgs?.length === 1 && imgs[0].prompt === expected && imgs[0].anchor === '海边';
  }, expected);
  await page.waitForFunction(() => {
    const images = document.querySelectorAll('img.story-illust');
    return images.length === 1 && images[0].complete && images[0].naturalWidth === 1;
  });
}

async function scenario(browser, mode) {
  const prompts = [], outputs = [];
  let turns = 0;
  const { page, button, start, composer, settled, rollback, until, deliver, errors, close } = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text', 'image_story_llm'],
    progress: data => ({ turn: read(data, 'drpg-misc').turnCount }),
    delayed: mode === 'cancel' ? 'image_story_llm' : undefined,
    async respond({ model, prompt, gate }) {
      if (model === 'text') return ++turns === 1 ? opening : '沿着灯塔继续前进。';
      if (model !== 'image_story_llm') return '[]';
      prompts.push(prompt);
      if (mode === 'cancel' && prompts.length === 1) { await gate; return spec('已停止'); }
      return spec(promptText) + (mode === 'partial' ? spec('远处小船') : '');
    },
  });
  try {
    await page.addInitScript(count => {
      if (window !== top || location.origin !== 'https://local.test') return;
      localStorage.setItem('drpg-image-gen', JSON.stringify({ version: 0, state: {
        autoStory: false, storyService: 'openai', storyImageCount: count,
        openai: { baseUrl: location.origin + '/offline/v1', model: 'test-image', apiKey: 'test', corsProxy: '' },
      } }));
    }, mode === 'partial' ? 2 : 1);
    await page.route('https://local.test/offline/v1/images/generations', route => {
      const request = route.request();
      if (request.method() !== 'POST') return route.abort();
      outputs.push(request.postDataJSON().prompt);
      const reject = (mode === 'retry' || mode === 'partial') && outputs.length === 2;
      return route.fulfill({ json: { data: reject ? [] : [{ b64_json: pixel }] } });
    });
    const first = await start('灯塔画师');
    const doubleClick = selector => selector.evaluate(el => { el.click(); el.click(); });
    const generate = button(/为本回合生图/);
    await doubleClick(generate);
    await until(() => prompts.length > 0);
    if (mode === 'cancel') {
      await button(/⛔ 停止生成/).click();
      await generate.waitFor();
      await generate.click();
      await verifyPicture(page, promptText);
      await deliver();
      assert.equal(prompts.length, 2);
    } else {
      await verifyPicture(page, promptText);
      assert.equal(prompts.length, 1, '重复点击不能重复请求提示词');
    }
    assert.ok(prompts[0].includes(opening), '抽取必须使用目标楼正文');
    if (mode === 'partial') {
      await page.getByText(/部分失败.*1\/2/).first().waitFor();
      assert.deepEqual(outputs, [promptText, '远处小船']);
    } else assert.deepEqual(outputs, [promptText]);
    let expected = promptText;
    if (mode === 'normal' || mode === 'retry') {
      const edit = button('编辑生图提示词');
      await edit.click();
      const input = page.getByPlaceholder('生图提示词…');
      assert.equal(await input.inputValue(), promptText);
      await input.fill(changed);
      const confirm = button('🔄 重新生成');
      await doubleClick(confirm);
      if (mode === 'retry') {
        await until(() => outputs.length === 2);
        await confirm.waitFor();
        await verifyPicture(page, promptText);
        assert.equal(await input.inputValue(), changed, '重绘失败保留修改稿');
        await confirm.click();
      }
      expected = changed;
      await input.waitFor({ state: 'hidden' });
      await verifyPicture(page, changed);
      assert.deepEqual(outputs, mode === 'retry' ? [promptText, changed, changed] : [promptText, changed]);
      assert.equal(prompts.length, 1, '单张重绘不应再请求提示词模型');
    }
    await composer.fill('向灯塔前进。');
    await composer.press('Enter');
    const second = await settled(2);
    assert.deepEqual(second.undo, first.live);
    assert.deepEqual(second.live, second.auto);
    const back = await rollback(1);
    assert.deepEqual(back.chat, first.chat);
    await verifyPicture(page, expected);
    if (mode === 'partial') {
      const retry = button('补这张');
      await retry.waitFor();
      await doubleClick(retry);
      await page.waitForFunction(() => {
        const images = document.querySelectorAll('img.story-illust');
        return images.length === 2 && [...images].every(img => img.complete && img.naturalWidth === 1);
      });
      await retry.waitFor({ state: 'hidden' });
      assert.equal(prompts.length, 1, '回退后单张补图必须沿用已有提示词');
      assert.deepEqual(outputs, [promptText, '远处小船', '远处小船'], '只补失败的图片，重复点击不额外生图');
    }
    assert.equal(turns, 2);
    assert.deepEqual(errors, []);
    console.log('IMAGE', mode, 'OK', expected, '2 → 1');
  } catch (error) {
    console.error('IMAGE', mode, prompts.length, outputs, errors, (await page.locator('body').innerText()).slice(-550));
    throw error;
  } finally { await close(); }
}

run(scenario, ['normal', 'retry', 'cancel', 'partial'])
  .catch(error => { console.error(error); process.exitCode = 1; });
