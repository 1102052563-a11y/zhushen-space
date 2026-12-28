'use strict';
// 在独立浏览器中切换弹窗、名册和窗口尺寸。只操作临时角色。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-npc'], models: ['text'],
    progress: s => ({ turn: read(s, 'drpg-misc').turnCount, ids: Object.keys(read(s, 'drpg-npc').npcs || {}).sort() }),
    respond: () => '你站在草地边，远处钟声悠扬。',
  });
  const { page, button, start, composer, close, errors, until } = game;
  const menu = page.getByRole('navigation', { name: '游戏功能' });
  const open = async label => {
    if (page.viewportSize().width < 1024) await button('功能菜单').click();
    await menu.getByText(label, { exact: true }).click();
  };
  const header = label => page.locator('header').filter({ hasText: label }).last();
  const dismiss = async label => {
    const bar = header(label);
    await bar.getByRole('button', { name: '关闭' + label }).click();
    await bar.waitFor({ state: 'hidden' });
  };
  try {
    await start('弹窗测试');
    if (mode === 'roster') {
      await page.evaluate(() => {
        const rows = [
          ['C10', '石桥守卫', '土著'], ['C11', '城门侍卫', '土著'],
          ['G12', '苍狼', '宠物'], ['G13', '飞鹰', '召唤物'],
          ['C14', '葫芦商人', '土著', { archived: true, onScene: false }],
          ['C15', '上界使者', '土著', { frozenAt: 1, onScene: false }],
        ];
        const npcs = Object.fromEntries(rows.map(([id, name, npcTag, patch]) => [id, {
          id, name, npcTag, realm: '', personality: '', status: '正常', favor: 0, onScene: true, items: [], extra: {}, updatedAt: 1, ...patch,
        }]));
        localStorage.setItem('drpg-npc', JSON.stringify({ version: 0, state: { npcs } }));
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await button('返回当前对话').click();
      await composer.waitFor();
    }
    await composer.fill('保留弹窗切换前的草稿');

    if (mode === 'equipment') {
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 720 });
        await open('装备');
        const dialog = page.getByRole('dialog', { name: '装备栏' });
        await dialog.locator('button[title^="点击装备"]').last().click();
        const picker = dialog.getByText('选择装备', { exact: true });
        await picker.waitFor();
        await picker.locator('../..').getByRole('button', { name: '✕' }).click();
        await picker.waitFor({ state: 'hidden' });
        assert.ok(await dialog.isVisible());
        await button('关闭装备栏').click();
        await dialog.waitFor({ state: 'hidden' });
      }
    } else if (mode === 'landscape') {
      await page.setViewportSize({ width: 640, height: 300 });
      await open('乐园设施');
      const dialog = page.getByRole('dialog', { name: '乐园设施' });
      await dialog.waitFor();
      assert.ok(await dialog.evaluate(el => el.scrollHeight > el.clientHeight && el.getBoundingClientRect().bottom <= innerHeight));
      assert.equal(await dialog.getByText('赌场', { exact: true }).count(), 0);
      await dialog.getByText('装备强化', { exact: true }).click();
      await dismiss('装备强化所');
      await open('乐园设施');
      await dialog.getByText('技能升级', { exact: true }).click();
      const skills = page.getByRole('heading', { name: /技能升级/ });
      await skills.locator('..').getByRole('button', { name: '✕' }).click();
      await skills.waitFor({ state: 'hidden' });
      assert.equal(await dialog.isVisible(), false);
    } else {
      await page.setViewportSize({ width: 320, height: 740 });
      const dialog = page.getByRole('dialog', { name: '确认清空本页' });
      const clear = button('清空本页');
      const verify = ids => until(s => JSON.stringify(s.live.ids) === JSON.stringify(ids));
      await open('NPC');
      const search = page.getByPlaceholder('搜索姓名/ID/阶位…');
      await search.fill('石桥');
      await clear.click();
      await dialog.getByText(/石桥守卫/).waitFor();
      assert.ok(!(await dialog.getByText(/城门侍卫/).isVisible()));
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await verify(['C10', 'C11', 'C14', 'C15', 'G12', 'G13']);
      await clear.click();
      await dialog.getByRole('button', { name: '确认删除' }).click();
      await verify(['C11', 'C14', 'C15', 'G12', 'G13']);
      await dismiss('NPC 档案');
      await open('宠物/召唤物');
      await clear.click();
      await dialog.getByText(/飞鹰/).waitFor();
      await dialog.getByRole('button', { name: '确认删除' }).click();
      await verify(['C11', 'C14', 'C15']);
      await dismiss('宠物 / 召唤物');
    }

    assert.equal(await composer.inputValue(), '保留弹窗切换前的草稿');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const data = await game.current();
    assert.deepEqual([data.live.turn, data.auto.turn, data.chat.length], [1, 1, 2]);
    assert.deepEqual(errors, []);
    console.log('PANELS', mode, 'OK');
  } catch (error) {
    console.error(mode, errors.slice(-2), (await page.locator('body').innerText()).slice(-360));
    throw error;
  } finally { await close(); }
}

run(scenario, ['equipment', 'landscape', 'roster']).catch(error => { console.error(error); process.exitCode = 1; });
