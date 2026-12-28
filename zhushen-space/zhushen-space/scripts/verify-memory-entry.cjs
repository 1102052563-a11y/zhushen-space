'use strict';
// 仅在临时浏览器上下文内模拟回合与模型答复。可用 ZS_CAPTURE 指定截图目录。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser) {
  const names = ['剧情记忆', '记忆小项', '伏笔设置', 'NPC日记', '私信', '群聊'];
  const clue = '船长约定在涨潮前归还铜铃。';
  const manual = '钟楼的钥匙上有一道新刻痕';
  const summaries = [];
  let turn = 0;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-settings'], models: ['text', 'nm'],
    progress(stores) {
      const misc = read(stores, 'drpg-misc');
      return { turn: misc.turnCount, threads: misc.storyThreads, memory: misc.storyMemory,
        config: read(stores, 'drpg-settings').storyConfig };
    },
    settings: { navGrouped: true, storyConfig: { mode: 'local', smallEvery: 1, largeEvery: 2, summaryModel: 'archive' } },
    respond({ model, prompt }) {
      if (model === 'text') return ++turn === 1 ? '雾港的钟敲过六下。' + clue : '潮水渐涨，信号灯亮了起来。';
      if (model !== 'archive') return '{}';
      if (prompt.includes('【待归档小总结】')) return JSON.stringify({ title: '雾港之行', text: '在雾港等候船长。' });
      summaries.push(prompt);
      const first = summaries.length === 1;
      return JSON.stringify({ title: first ? '渡口的约定' : '灯塔来讯', text: first ? clue : '涨潮时，灯塔发出了信号。',
        characters: ['船长'], items: ['铜铃'], threads: first ? [{ text: clue, status: 'open' }] : [{ id: 'F0001', status: 'done' }] });
    },
  });
  const { page, button, start, until, settled, composer, errors, close } = game;
  const menu = page.getByRole('navigation', { name: '游戏功能' });
  const panel = page.getByRole('dialog', { name: '剧情记忆' });
  const tab = name => panel.getByRole('button', { name, exact: true });
  const pick = async name => {
    if (page.viewportSize().width < 1024) await button('功能菜单').click();
    await menu.getByText(name, { exact: true }).click();
    await panel.waitFor();
  };
  async function capture(name, root = panel) {
    await page.evaluate(() => document.fonts.ready);
    const bad = await root.evaluate(el => [...el.querySelectorAll('button, .sm-body, .sm-card, .sm-title, .sm-row, .sm-tabs, .sm-grid, .gn-item')]
      .filter(node => node.clientWidth && (node.scrollWidth > node.clientWidth + 2 || node.getBoundingClientRect().right > innerWidth + 1))
      .map(node => [node.className, node.textContent?.slice(0, 32)]));
    if (process.env.ZS_CAPTURE) {
      mkdirSync(process.env.ZS_CAPTURE, { recursive: true });
      await page.screenshot({ path: resolve(process.env.ZS_CAPTURE, name + '.png'), animations: 'disabled' });
    }
    assert.deepEqual(bad, [], name + ' 溢出 ' + JSON.stringify(bad));
  }
  try {
    await start('北港旅人');
    assert.deepEqual((await menu.locator('.gn-section').first().locator('.gn-label').allTextContents()), names);
    await capture('功能导航', menu);
    await pick('伏笔设置');
    await panel.getByText(clue, { exact: true }).waitFor();
    await capture('伏笔设置');
    await panel.getByRole('switch', { name: '小总结自动跟踪伏笔' }).click();
    await tab('增加无进展满').click();
    await tab('新建伏笔').click();
    await panel.getByLabel('线索', { exact: true }).fill(manual);
    await panel.getByLabel('涉及对象').fill('钟楼');
    await tab('保存').click();
    await panel.getByText(manual, { exact: true }).waitFor();
    await until(s => s.live.config?.trackThreads === false && s.live.config.reminderAge === 16 && s.live.threads?.length === 1);
    await tab('关闭剧情记忆').click();
    await composer.fill('沿着栈道前往灯塔。');
    await composer.press('Enter');
    const second = await settled(2);
    assert.ok(summaries[1].includes('本次不改动伏笔状态'));
    assert.equal(second.live.memory.threads[0].status, 'open');
    assert.equal(second.live.memory.large.length, 1);
    await pick('记忆小项');
    await panel.getByLabel('筛选记忆小项').selectOption('archived');
    assert.equal(await panel.getByRole('article').count(), 2);
    await panel.getByRole('button', { name: /S0001/ }).click();
    await capture('记忆小项');
    await tab('查看伏笔 F0001').click();
    await panel.getByText(clue, { exact: true }).waitFor();
    await tab('查看来源 S0001').click();
    await tab('查看原文').click();
    await panel.locator('.sm-source').getByText(/雾港的钟/).waitFor();
    await tab('关闭剧情记忆').click();
    await page.keyboard.press('Control+k');
    const palette = page.locator('[data-sheet="CommandPalette"]');
    for (const [query, label] of [['NPC 日记', 'NPC日记'], ['qunliao', '群聊'], ['伏笔', '伏笔设置'], ['小总结', '记忆小项']]) {
      await palette.locator('input').fill(query);
      await palette.getByText(label, { exact: true }).waitFor();
    }
    await palette.locator('input').press('Enter');
    await panel.getByLabel('筛选记忆小项').waitFor();
    await tab('关闭剧情记忆').click();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 660 });
      await pick('伏笔设置');
      await capture('伏笔设置-' + width);
      await tab('新建伏笔').click();
      await capture('新建伏笔-' + width);
      await tab('取消').click();
      await tab('记忆小项').click();
      await capture('记忆小项-' + width);
      await tab('关闭剧情记忆').click();
    }
    assert.deepEqual(errors, []);
    console.log('PASS 记忆与社交入口、跟踪开关与实际生成、新建伏笔、归档小项、原文互跳、命令搜索、桌面与手机排版');
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-800), errors);
    throw e;
  } finally { await close(); }
}
run(scenario, ['entry']).catch(e => { console.error(e); process.exitCode = 1; });
