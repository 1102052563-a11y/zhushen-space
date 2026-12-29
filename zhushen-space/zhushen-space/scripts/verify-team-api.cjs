'use strict';
// 只在隔离的浏览器里使用本地模型桩。joint / split 测试 MVU，standard 测试常规演化。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openSettlement } = require('./verify-mvu-ui.cjs');
const { openingHero } = require('./verify-mvu-opening.cjs');
const { rerollInPlace } = require('./verify-reroll-ui.cjs');

async function scenario(browser, mode) {
  const mvu = mode !== 'standard', separate = mode === 'split';
  const calls = [];
  const story = '我在公会大厅正式建立永久冒险团「潮汐」。';
  let opening = true;
  const game = await openGame(browser, {
    keys: ['drpg-team', 'drpg-misc'], models: ['text', 'team', 'mvu'],
    settings: { apiRoutes: { text: ['text'], mvu: ['mvu'] },
      mvuSeparate: separate, mvuUseSharedApi: false, mvuBreak: { strategy: 'off', randomHeader: false } },
    progress(stores) {
      const t = read(stores, 'drpg-team');
      return { turn: read(stores, 'drpg-misc').turnCount, name: t.name || '', exp: t.teamExp ?? 0,
        events: t.deeds?.length ?? 0, enabled: t.settings?.enabled, shared: t.teamUseSharedApi };
    },
    respond({ model, prompt }) {
      calls.push({ model, prompt });
      if (model === 'team' || model === 'team-direct') return '<upstore>establishTeam({"name":"潮汐"})\n' +
        'addTeamDeed({"description":"在公会大厅建团"})</upstore><state>team.exp += 7</state>';
      // 一起生成时，独立 MVU 路由同时负责正文。单独重 Roll 只返回更新。
      const changes = opening ? openingHero() : [];
      const patch = '<UpdateVariable><Analysis>Offline.</Analysis><JSONPatch>' + JSON.stringify(changes) + '</JSONPatch></UpdateVariable>';
      if (prompt.includes('【MVU 独立更新')) return patch;
      const text = calls.length > 1 ? story : '我抵达公会大厅。';
      return text + (mvu && !separate ? patch : '');
    },
  });
  const { page, button, composer } = game;
  async function settings() {
    await page.keyboard.press('Control+k');
    const search = page.getByPlaceholder(/^跳转到面板/);
    await search.fill('冒险团');
    await search.press('Enter');
    await page.locator('[data-sheet="AdventureTeam"]').getByRole('button', { name: /设置冒险团演化|演化设置/ }).click();
    const panel = page.locator('[data-manager="team-manager"]');
    await panel.waitFor();
    return panel;
  }
  try {
    if (mvu) await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const first = await game.start('鹭青');
    opening = false;
    assert.equal(first.live.name, '');
    assert.ok(!calls.some(c => c.model === 'team'));
    const panel = await settings();
    await panel.getByRole('button', { name: '独立 API', exact: true }).click();
    if (separate) {
      await panel.getByLabel('接口地址', { exact: true }).fill('https://local.test/offline/v1');
      await panel.getByLabel('API Key', { exact: true }).fill('offline');
      await panel.getByLabel('模型 ID', { exact: true }).fill('team-direct');
    } else {
      await panel.getByLabel('添加接口到路由').selectOption('team');
    }
    await panel.getByRole('switch', { name: '启用冒险团演化' }).click();
    await button('← 返回主界面').click();
    const start = calls.length;
    await composer.fill('申请组建永久冒险团潮汐。');
    await composer.press('Enter');
    const second = await game.settled(2);
    const expected = { turn: 2, name: '潮汐', exp: 7, events: 1, enabled: true, shared: false };
    assert.deepEqual(second.live, expected);
    assert.deepEqual(second.auto, expected);
    const updates = calls.slice(start);
    const team = updates.filter(c => c.model.startsWith('team'));
    assert.deepEqual(team.map(c => c.model), [separate ? 'team-direct' : 'team']);
    assert.ok(team[0].prompt.includes(story));
    assert.doesNotMatch(team[0].prompt, /<UpdateVariable>|<JSONPatch>|<status_current_variable>/);
    assert.ok(!updates.filter(c => !c.model.startsWith('team')).some(c => c.prompt.includes('【冒险团演化引擎】')));
    if (mvu) {
      await page.locator('header').getByRole('button', { name: /存档/ }).first().click();
      const slot = page.locator('.sv-entry[data-auto="true"]');
      await slot.getByRole('button', { name: '读取', exact: true }).click();
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        slot.getByRole('button', { name: '确认读取', exact: true }).click()]);
      await composer.waitFor();
      await openSettlement(page);
      const before = calls.length;
      await button('重 Roll MVU').click();
      const dialog = page.getByRole('dialog', { name: '重 Roll MVU' });
      const after = await rerollInPlace(composer, dialog.getByRole('button', { name: '确定', exact: true }), async () => {
        const state = await game.until(s => calls.length > before && s.rolls.length > second.rolls.length &&
          s.live.turn === 2 && s.live.name === '潮汐' && s.auto?.turn === 2);
        await openSettlement(page);
        await page.getByRole('button', { name: '重 Roll MVU', exact: true, disabled: false }).waitFor();
        return state;
      });
      assert.deepEqual(after.live, expected);
      assert.deepEqual(after.auto, expected);
      assert.deepEqual(calls.slice(before).map(c => c.model), ['mvu']);
    }
    const reopened = await settings();
    assert.equal(await reopened.getByRole('button', { name: '独立 API', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, calls.map(c => c.model));
  } catch (error) {
    console.error(mode, calls.map(c => c.model), game.errors, (await page.locator('body').innerText()).slice(-450));
    throw error;
  } finally { await game.close(); }
}

run(scenario, ['joint', 'split', 'standard']).catch(error => { console.error(error); process.exitCode = 1; });
