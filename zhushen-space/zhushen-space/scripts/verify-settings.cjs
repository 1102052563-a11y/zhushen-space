'use strict';
// 独立浏览器配置。总览操作不应请求模型，排版场景仅使用本地固定回复。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

// Chromium 会忽略 br 的 margin，这里直接量取正文两行文字的实际距离。
async function verifyReading(browser) {
  const game = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'],
    progress: state => ({ turn: read(state, 'drpg-misc').turnCount }),
    respond: () => '雾从长桥下升起，远处的钟声越过海面。\n下一站，你打算去哪儿？',
  });
  const { page, start, close, errors, button } = game;
  const measure = () => page.locator('#chat .narrative-content .narr-gap').first().evaluate(gap => {
    const block = gap.parentElement;
    const range = document.createRange();
    range.selectNodeContents(block);
    const lines = [...range.getClientRects()].filter(b => b.width > 45 && b.width < block.clientWidth - 3 && b.height > 10);
    return {
      gap: gap.getBoundingClientRect().height,
      line: parseFloat(getComputedStyle(block).lineHeight),
      distance: lines.at(-1).top - lines[0].top,
    };
  });
  try {
    await start('试读者');
    const before = await measure();
    await page.setViewportSize({ width: 390, height: 844 });
    await button('功能菜单').click();
    await page.getByRole('navigation', { name: '游戏功能' }).getByText('设置', { exact: true }).click();
    await page.getByText('阅读排版', { exact: true }).click();
    await page.getByRole('group', { name: '段落间距' }).getByText('1.2em', { exact: true }).click();
    const sample = await page.locator('.aps-sample').evaluate(el => parseFloat(getComputedStyle(el).rowGap));
    await button('← 返回主界面').click();
    await page.setViewportSize({ width: 1440, height: 960 });
    const after = await measure();
    assert.ok(Math.abs(after.gap - sample) < 0.1, '预览与正文段距一致');
    assert.ok(after.gap > before.gap && after.distance > before.distance, '调整段距应改变实际排版');
    assert.ok(Math.abs(after.distance - after.line - after.gap) <= 1, '两行文字之间的距离应为行高加段距');
    assert.deepEqual(errors, []);
    console.log('SETTINGS reading OK', before, after);
  } finally { await close(); }
}

async function scenario(browser, mode) {
  if (mode === 'reading') return verifyReading(browser);
  const mobile = mode === 'mobile';
  const storyModel = mobile ? 'deepseek-flash' : 'google/gemini-3.8-flash';
  let requests = 0;
  const { page, button, close, errors } = await openGame(browser, {
    keys: [], models: [storyModel], progress: () => ({}),
    settings: { uiTheme: mobile ? 'solarized-light' : 'default', historyLimit: 3, disableEnterSend: false, apiRoutes: { text: [storyModel] } },
    respond: () => { requests++; return ''; },
  });
  const layout = page.locator('.pref-layout');
  const menu = page.getByRole('navigation', { name: '设置栏目' });
  const back = () => button('← 系统设置').click();
  const enter = page.getByRole('switch', { name: '禁用回车发送' });
  const search = page.getByRole('combobox', { name: '搜索设置' });
  const active = async title => assert.equal(await page.locator('.pref-tabs [aria-pressed=true],.aps-tabs [aria-pressed=true]').innerText(), title);
  async function fit(label) {
    const width = await layout.evaluate(el => el.scrollWidth - el.clientWidth);
    assert.ok(width <= 1, mode + ' ' + label + ' 横向溢出 ' + width);
  }
  try {
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 });
    await page.goto('https://local.test/');
    await button('系统设置').click();
    await menu.waitFor();
    await fit('总览');
    assert.equal(await menu.locator('section button').count(), 13);
    assert.equal(await menu.getByText('剧情记忆', {exact:true}).count(), 1);
    assert.equal(await menu.getByText(/向量记忆|叙事记忆/).count(), 0);
    await menu.getByText('预设中心', { exact: true }).click();
    const profile = page.getByRole('group', { name: '模型适配' });
    const current = page.locator('.pref-model-current');
    const manual = mobile ? 'Gemini 版' : 'DeepSeek 版';
    await profile.waitFor();
    assert.equal(await profile.locator('[aria-pressed=true]').innerText(), '自动匹配');
    assert.equal(await current.locator('code').innerText(), storyModel);
    assert.equal(await current.locator('strong').innerText(), mobile ? 'DeepSeek 版' : 'Gemini 版');
    await profile.getByText('原样发送').click();
    assert.equal(await current.locator('strong').innerText(), '原样发送');
    await profile.getByText(manual).click();
    await page.getByText('对比两版提示词', { exact: true }).click();
    const preview = page.locator('.pref-model article p');
    const words = await preview.allInnerTexts();
    assert.equal(words.length, 2);
    assert.notEqual(words[0], words[1]);
    const selector = page.getByLabel('预览功能', { exact: true });
    assert.equal(await selector.inputValue(), 'narrative');
    await page.getByLabel('筛选功能', { exact: true }).fill('剧情资料索引');
    assert.equal(await selector.inputValue(), 'storyIndex');
    assert.notDeepEqual(await preview.allInnerTexts(), words);
    assert.equal(await current.locator('strong').innerText(), manual);
    assert.equal(await current.locator('code').innerText(), storyModel);
    await fit('模型适配');
    await back();
    await menu.getByText('剧情记忆', {exact:true}).click();
    const smallCycle = page.getByRole('spinbutton', { name:/小总结周期/ });
    assert.equal(await smallCycle.inputValue(), '5');
    assert.equal(await page.getByRole('spinbutton', { name:/大总结周期/ }).inputValue(), '20');
    await smallCycle.fill('6');
    await smallCycle.press('Enter');
    await page.getByRole('button', {name:'仅本地',exact:true}).click();
    await fit('剧情记忆');
    await back();
    await enter.click();
    await button('19 px').click();
    assert.equal(await page.locator('.pref-sample').evaluate(el => getComputedStyle(el).fontSize), '19px');
    const saved = await layout.evaluate(el => el.scrollTop);
    await button('对话设置').click();
    await active('对话与输入');
    assert.equal(await enter.getAttribute('aria-checked'), 'true');
    await button('10 楼').click();
    const history = page.getByLabel('历史楼层限制', { exact: true });
    assert.equal(await history.inputValue(), '10');
    await history.fill('7');
    await history.press('Enter');
    await back();
    assert.ok((await page.locator('.pref-status').innerText()).includes('最近 7 楼'));
    assert.ok(Math.abs(await layout.evaluate(el => el.scrollTop) - saved) < 3, '返回总览时应恢复滚动位置');
    await page.keyboard.press('/');
    await search.fill('绝无此配置');
    await page.locator('#pref-matches [role=status]').waitFor();
    await search.press('Escape');
    await search.waitFor({ state: 'hidden' });
    await button('搜索设置').click();
    await search.fill('  API 接口库 ');
    await search.press('Enter');
    await active('API 接口');
    await button('添加接口').click();
    await page.getByPlaceholder('https://api.openai.com/v1', { exact: true }).first().waitFor();
    await fit('接口编辑');
    await back();
    await page.locator('.pref-links').getByText('正文预设').click();
    await active('预设');
    await back();
    await page.locator('.pref-links').getByText('演化调度').click();
    await active('演化调度');
    const cap = page.getByLabel('自动演化调用上限');
    await page.getByRole('group', { name: '自动演化常用上限' }).getByRole('button', { name: '4 次' }).click();
    assert.equal(await cap.inputValue(), '4');
    await cap.fill('7');
    assert.equal(await cap.inputValue(), '7');
    await page.getByRole('group', { name: '自动演化常用上限' }).getByRole('button', { name: '不限' }).click();
    assert.equal(await cap.inputValue(), '0');
    await page.getByRole('switch', { name: '按本轮剧情安排演化' }).click();
    await back();
    await page.getByText('按剧情安排', { exact: true }).waitFor();
    await button('更多排版').click();
    await active('阅读');
    await button('主题').click();
    await page.keyboard.press('/');
    await search.fill('段落间距');
    await search.press('Enter');
    await active('阅读');
    await back();
    await button('音效设置').click();
    await page.getByRole('switch', { name: '游戏音效' }).click();
    assert.equal(await page.locator('.pref-mixer input:disabled').count(), 3);
    await back();
    await button('变量管理').click();
    const filter = page.getByLabel('搜索变量管理模块');
    await filter.fill('物品');
    await filter.press('/');
    assert.equal(await search.count(), 0);
    await filter.fill('物品');
    assert.equal(await page.locator('.vm-entry:visible').count(), 1);
    await back();
    await page.reload();
    await button('系统设置').click();
    await enter.waitFor();
    assert.equal(await enter.getAttribute('aria-checked'), 'true');
    assert.equal(await button('19 px').getAttribute('aria-pressed'), 'true');
    assert.ok((await page.locator('.pref-status').innerText()).includes('最近 7 楼'));
    await menu.getByText('预设中心', { exact: true }).click();
    assert.equal(await profile.locator('[aria-pressed=true]').innerText(), manual);
    await back();
    await menu.getByText('剧情记忆', {exact:true}).click();
    assert.equal(await smallCycle.inputValue(), '6');
    assert.equal(await page.getByRole('button',{name:'仅本地',exact:true}).getAttribute('aria-pressed'),'true');
    await back();
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 680 });
      await fit('窄屏总览');
      for (const label of await menu.locator('section button').allInnerTexts()) {
        if (label === '存档管理') continue;
        await menu.getByText(label, { exact: true }).click();
        await page.locator('.pref-page').waitFor();
        await fit(label);
        for (const tab of await page.locator('.pref-tabs button,.aps-tabs button').all()) {
          await tab.click();
          await fit(label + '/' + await tab.innerText());
        }
        if (label === '正则') {
          const clipped = await page.locator('.pref-regex-actions').evaluateAll(nodes =>
            nodes.some(e => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth));
          assert.ok(!clipped, '正则编辑工具栏应可见');
        }
        await back();
      }
    }
    await button('存档管理').click();
    await button('关闭存档管理').click();
    await button('系统设置').waitFor();
    assert.deepEqual(errors, []);
    assert.equal(requests, 0);
    console.log('SETTINGS', mode, 'OK');
  } catch (err) {
    console.error(errors, (await page.locator('body').innerText()).slice(0, 230));
    throw err;
  } finally { await close(); }
}

run(scenario, ['desktop', 'mobile', 'reading']).catch(err => { console.error(err); process.exitCode = 1; });
