'use strict';
// node scripts/verify-item-evolution-ui.cjs [desktop|mobile|small]
// ZS_TEST_BUNDLE 选择本地前端产物，ZS_ITEM_SHOTS 选择截图目录。只在独立 local.test 上下文打开系统设置。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { openGame, run } = require('./verify-domain-common.cjs');
const output = resolve(process.env.ZS_ITEM_SHOTS || '../预览/物品演化');
const modes = {
  desktop: [1366, 900, 'default'],
  mobile: [390, 844, 'paradise-light'],
  small: [320, 720, 'paradise-reincarnation'],
};
const titles = ['装备与消耗品分类', '拾取与交易', '装备耐久度', '技能点与灵魂钱币',
  '封存物品的更新边界', '材料与合成', '装备穿戴', '修复记录', '交易记录', '分解材料', '特殊道具'];
const fixture = {
  settings: {
    enabled: true, frequency: 2, presetName: '契约者物资手册', presetVersion: 3,
    entries: titles.map((name, i) => ({
      identifier: 'rule-' + i, name, content: '只记录本轮已发生的变化。数量按本次实际增减填写。' + name,
      enabled: i % 4 !== 2, role: 'system', source: 'prompts.item',
    })),
  },
  currency: { 乐园币: 12580, 灵魂钱币: 256, 技能点: 12, 黄金技能点: 3 },
  items: [
    ['雾隐长刀', '武器', '紫色', '攻击后留下短暂的雾痕。', 1],
    ['林地绷带', '消耗品', '绿色', '包扎浅表伤口，减缓流血。', 8],
    ['巡夜哨兵的铜质信物', '重要物品', '蓝色', '向北门哨兵出示后，可以通过封锁区。', 1],
    ['月光石', '材料', '蓝色', '用作饰品镶嵌，也能在昏暗区域提供微光。', 3],
  ].map(([name, category, gradeDesc, effect, quantity], i) => ({
    name, category, gradeDesc, effect, quantity, id: 'I_B1_' + (i + 1),
    addedAt: 1, equipped: i === 0, equipSlot: i ? undefined : 'weapon:main', tags: i === 3 ? ['镶嵌', '委托'] : [],
  })),
};

async function scenario(browser, mode) {
  const [width, height, uiTheme] = modes[mode];
  let requests = 0;
  const game = await openGame(browser, {
    models: [], keys: [], progress: () => ({}), respond: () => { requests++; return ''; },
    settings: { uiTheme, phaseSched: { item: { every: 3, read: 2 } },
      apiRoutes: { item: ['local'] }, apiLibrary: [{ id: 'local', name: '物品演化专用', modelId: '本地测试',
        baseUrl: 'https://local.test/offline/v1', apiKey: 'local-test', enabled: true }] },
  });
  const { page } = game;
  const root = page.locator('[data-manager="item-manager"] .ie-manager');
  const button = name => root.getByRole('button', { name, exact: typeof name === 'string' });
  async function shot(name) {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    const overflow = await root.evaluate(container => {
      const bounds = container.getBoundingClientRect();
      return [...container.querySelectorAll('button,input,select,textarea,h2,h3,h4,pre,section')].filter(el => {
        const box = el.getBoundingClientRect();
        return box.width && (box.left < Math.max(0, bounds.left) - 2 || box.right > Math.min(innerWidth, bounds.right) + 2);
      }).map(el => el.outerHTML.slice(0, 100));
    });
    assert.deepEqual(overflow, [], mode + '/' + name + ' 水平越界 ' + JSON.stringify(overflow));
    assert.doesNotMatch(await root.innerText(), /综合对账|物品对账纠错/);
    await page.screenshot({ path: resolve(output, mode + '-' + name + '.png'), animations: 'disabled' });
  }
  try {
    await page.setViewportSize({ width, height });
    await page.addInitScript(state => {
      if (location.origin === 'https://local.test')
        localStorage.setItem('drpg-items', JSON.stringify({ version: 0, state }));
    }, { ...fixture, settings: { enabled: true, frequency: 2 } });
    await page.goto('https://local.test/', { waitUntil: 'domcontentloaded' });
    await game.button('系统设置').click();
    await page.locator('.pref-nav').getByText('变量管理', { exact: true }).click();
    await page.locator('.vm-entry').filter({ hasText: /物品管理|物品演化/ }).click();
    await root.waitFor();
    // 首次启动会安装内置预设。待安装完成，再走实际文件导入界面，防止测试规则被覆盖。
    await root.locator('.ie-rule').first().waitFor();
    const [fileChooser] = await Promise.all([page.waitForEvent('filechooser'), button('导入预设').click()]);
    const { presetName: name, presetVersion: version, entries } = fixture.settings;
    await fileChooser.setFiles({
      name: 'offline-item.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ name, version,
        entrySharedRules: entries.map(({ identifier: id, name, content, enabled, role }) => ({ id, name, content, enabled, role })),
      })),
    });
    await root.locator('.ie-file').getByText(name, { exact: false }).waitFor();
    await root.getByRole('button', { name: '关闭提示', exact: true }).click();
    assert.match(await root.locator('.ie-frequency small').innerText(), /3 回合.*2 回合/);
    if (uiTheme.startsWith('paradise-'))
      assert.equal(await page.locator('html').getAttribute('data-paradise'), uiTheme.slice(9));
    await shot('overview');
    const control = root.getByRole('switch', { name: '物品更新', exact: true });
    await control.click();
    assert.equal(await control.getAttribute('aria-checked'), 'false');
    await control.click();
    await button('每回合').click();
    assert.match(await root.locator('.ie-frequency small').innerText(), /3 回合/);
    const interval = root.getByLabel('物品间隔回合数');
    await interval.focus();
    await interval.pressSequentially('12');
    await interval.press('Enter');
    assert.equal(await interval.inputValue(), '12');
    assert.match(await root.locator('.ie-frequency small').innerText(), /12 回合/);
    await button('下一页').click();
    await root.getByText('特殊道具', { exact: true }).waitFor();
    await button('上一页').click();
    await root.getByLabel('搜索预设规则').fill('耐久');
    assert.equal(await root.locator('.ie-rule').count(), 1);
    await button('编辑').click();
    await root.getByLabel('规则名称').fill('装备损耗与修复');
    await root.getByLabel('规则内容').evaluate(el => el.scrollIntoView({ block: 'center' }));
    await shot('edit');
    await button('保存').click();
    await root.getByLabel('搜索预设规则').fill('');
    await root.getByText('装备损耗与修复', { exact: true }).waitFor();
    await button('管理').click();
    await button('清除预设').click();
    await button('取消').click();
    await button(/^背包/).click();
    await shot('bag');
    await root.getByLabel('搜索物品').fill('绷带');
    assert.equal(await root.locator('.ie-card').count(), 1);
    await button('删除林地绷带').click();
    await button('取消').click();
    await button('编辑').click();
    await root.getByLabel('物品效果').evaluate(el => el.scrollIntoView({ block: 'center' }));
    await shot('item');
    await button('取消').click();
    await button('API 设置').click();
    await shot('api');
    assert.equal(requests, 0, '本地界面操作不应产生模型请求');
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, width, uiTheme, output);
  } finally { await game.close(); }
}

mkdirSync(output, { recursive: true });
run(scenario, Object.keys(modes)).catch(error => { console.error(error); process.exitCode = 1; });
