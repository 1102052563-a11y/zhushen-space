'use strict';
// node scripts/verify-creation-mobile.cjs [320|390|1280 ...]，只加载 dist，停在创角确认页。
const assert = require('node:assert/strict');
const { resolve, sep } = require('node:path');
const { statSync } = require('node:fs');
const { run } = require('./verify-domain-common.cjs');

const dist = resolve(__dirname, '../dist');
const origin = 'https://local.test';
const labels = ['力量', '敏捷', '体质', '智力', '魅力', '幸运'];
const long = 'MoonlightIslands'.repeat(4);
const legacy = {
  id: 'test_offline_01', name: '离线旧模板', createdAt: 1710030000000,
  data: {
    difficulty: '旧格式', paradise: '轮回乐园', name: '旧角色', age: 28, contractId: 10023,
    attrs: { str: 11, con: -2, int: '4', invalid: 99 },
    startItems: [{ name: '旧物品' + long, gradeDesc: long, effect: long }, { name: '备用物品' }],
    companions: [{ name: '旧随从' + long, realm: long, background: long }, { name: '备用随从' }],
  },
};

async function checkLayout(dialog, stage) {
  const problems = await dialog.evaluate(root => {
    const issues = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('页面横向溢出');
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (!(el instanceof HTMLElement) || el.matches('input,select,option,textarea')) continue;
      const rect = el.getBoundingClientRect(), css = getComputedStyle(el);
      if (!rect.width || !rect.height || css.visibility === 'hidden' || css.position === 'absolute') continue;
      if (rect.left < -1 || rect.right > innerWidth + 1 ||
        (css.textOverflow !== 'ellipsis' && el.clientWidth && el.scrollWidth > el.clientWidth + 2))
        issues.push(el.tagName + ' ' + el.innerText.slice(0, 20));
    }
    const actions = [...root.querySelectorAll('footer button')];
    if (new Set(actions.map(b => b.offsetTop)).size !== 1) issues.push('底栏换行或丢失');
    return issues;
  });
  assert.deepEqual(problems, [], stage + '布局');
}

async function scenario(browser, mode) {
  const width = Number(mode), height = { 320: 568, 390: 844, 1280: 850 }[mode], mobile = width < 800;
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
    locale: 'zh-CN', serviceWorkers: 'block', acceptDownloads: false, reducedMotion: 'reduce' });
  try {
    await ctx.routeWebSocket(/.*/, socket => socket.close());
    await ctx.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin || req.method() !== 'GET') return route.abort('blockedbyclient');
      const file = resolve(dist, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      if (file.startsWith(dist + sep) && statSync(file, { throwIfNoEntry: false })?.isFile())
        return route.fulfill({ path: file });
      return route.fulfill({ status: 404, body: 'missing' });
    });
    await ctx.addInitScript(template => {
      if (window === top) localStorage.setItem('drpg-creation-templates', JSON.stringify({ state: { templates: [template] }, version: 0 }));
    }, legacy);
    const page = await ctx.newPage(), errors = [];
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    const dialog = page.getByRole('dialog');
    const button = name => dialog.getByRole('button', { name, exact: typeof name === 'string' });
    const hero = dialog.getByPlaceholder('主角姓名');
    const plus = key => dialog.getByTitle('增加' + key);
    const minus = key => dialog.getByTitle('减少' + key);
    const next = button(/下一步.*确认设定|属性点超额/);
    const back = button(/返回修改/);

    async function reachable(locator, minSize = 0) {
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.evaluate(el => {
        const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
        const hit = el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        return { width, height, hit, visible: left >= -1 && top >= -1 && right <= innerWidth + 1 && bottom <= innerHeight + 1 };
      });
      assert.ok(box.visible && box.hit && box.width >= minSize && box.height >= minSize, locator + ' ' + JSON.stringify(box));
    }
    async function press(locator, minSize) {
      await reachable(locator, minSize);
      if (mobile) await locator.tap();
      else await locator.click();
    }
    async function budget(expected, total) {
      const actual = await Promise.all(labels.map(key => dialog.getByLabel(key + '点数').inputValue()));
      assert.deepEqual(actual, expected.map(String));
      const left = total - expected.reduce((a, b) => a + b, 0);
      const footer = await dialog.getByTitle('返回属性分配').innerText();
      assert.equal(footer.replace(/[\s↑]/g, ''), (left < 0 ? '超出' : '剩余') + Math.abs(left) + '点');
      assert.equal(await next.isDisabled(), left < 0, '仅超额时禁用下一步');
    }
    async function importTemplate(name) {
      if (!await button(/导入模板/).isVisible()) await press(button(/角色模板/));
      await press(button(/导入模板/));
      const title = dialog.getByTitle(name, { exact: true });
      await title.waitFor();
      await checkLayout(dialog, '模板列表');
      await press(title.locator('../..').getByRole('button', { name: '使用' }));
    }

    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    const start = page.getByRole('button', { name: '开始游戏', exact: true }).first();
    await start.click();
    try { await hero.waitFor({ timeout: 2400 }); } catch { await start.click(); }
    await hero.waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => innerWidth), width, '创角页宽度应与视口一致');
    await checkLayout(dialog, '初始');
    assert.ok(await dialog.getByText('无用之人', { exact: true }).evaluate(el =>
      el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) + 1), '难度名称应为单行');

    const empty = labels.map(() => 0);
    await budget(empty, 40);
    for (const key of labels) {
      await press(plus(key), 44);
      await budget(labels.map(label => Number(label === key)), 40);
      await press(minus(key), 44);
      await budget(empty, 40);
      assert.ok(await minus(key).isDisabled(), key + '归零后不能继续减点');
    }

    // 单项满点、总点数用尽、切换难度后超额，均要允许逐点退回。
    const strength = dialog.getByLabel('力量点数');
    await strength.fill('10');
    assert.ok(await plus('力量').isDisabled());
    await press(minus('力量'));
    await budget([9, 0, 0, 0, 0, 0], 40);
    await press(plus('敏捷'));
    await press(button(/^无用之人/));
    await budget([9, 1, 0, 0, 0, 0], 10);
    assert.ok(await plus('幸运').isDisabled());
    await press(minus('力量'));
    await budget([8, 1, 0, 0, 0, 0], 10);
    await press(plus('幸运'));
    await budget([8, 1, 0, 0, 0, 1], 10);
    await press(button(/^困难/));
    await strength.fill('10');
    await press(button(/^无用之人/));
    await budget([10, 1, 0, 0, 0, 1], 10);
    await checkLayout(dialog, '超额提示');
    for (const points of [9, 8]) {
      await press(minus('力量'));
      await budget([points, 1, 0, 0, 0, 1], 10);
    }

    await press(button(/^困难/));
    await hero.fill('角色' + long);
    await press(button(/角色模板/));
    for (const name of [/存为模板/, /导入模板/, /上传模板/, /创意工坊/]) await reachable(button(name), 44);
    await press(button('存为模板'));
    await dialog.getByLabel('模板名称').fill('模板' + long);
    await press(button('保存'));
    await hero.fill('临时修改');
    await press(button(/^普通/));
    await press(plus('力量'));
    await importTemplate('模板' + long);
    assert.equal(await hero.inputValue(), '角色' + long);
    await budget([8, 1, 0, 0, 0, 1], 30);
    await dialog.getByPlaceholder(/描述同伴的身份/).scrollIntoViewIfNeeded();
    const scrollTop = () => dialog.locator('div.overflow-y-auto').first().evaluate(el => el.scrollTop);
    const before = await scrollTop();
    await press(next);
    await back.waitFor();
    assert.match(await dialog.innerText(), /已用 10\/30/);
    await checkLayout(dialog, '确认页');
    await reachable(button(/确认.*进入/));
    await press(back);
    await hero.waitFor();
    assert.ok(before > 0 && Math.abs(await scrollTop() - before) <= 3, '返回修改时应恢复滚动位置');
    await budget([8, 1, 0, 0, 0, 1], 30);

    await importTemplate(legacy.name);
    assert.equal(await hero.inputValue(), '旧角色');
    assert.equal(await dialog.getByPlaceholder(/23\s*岁/).inputValue(), '28');
    assert.equal(await dialog.getByPlaceholder(/随机分配/).inputValue(), '10023');
    assert.equal(await button(/^普通/).getAttribute('aria-pressed'), 'true');
    await budget([10, 0, 0, 4, 0, 0], 40);
    await press(minus('力量'));
    await budget([9, 0, 0, 4, 0, 0], 40);
    await checkLayout(dialog, '旧模板');
    await press(next);
    await back.waitFor();
    await checkLayout(dialog, '旧模板确认页');
    const summary = await dialog.innerText();
    for (const key of ['旧物品', '旧随从']) assert.ok(summary.includes(key + long), '确认页缺少' + key);
    assert.deepEqual(errors, []);
    console.log('PASS 创角 ' + width + '×' + height + ' 六项减点、上限与超额、模板、确认返回、布局');
  } finally { await ctx.close(); }
}

run(scenario, ['320', '390', '1280']).catch(error => { console.error(error); process.exitCode = 1; });
