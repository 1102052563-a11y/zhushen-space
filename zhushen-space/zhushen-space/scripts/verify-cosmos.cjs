'use strict';
// 隔离浏览器只运行本地构建与固定回包，覆盖切换开关、自动存档、快讯、时代和 MVU 重算。
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openSettlement } = require('./verify-mvu-ui.cjs');
const { openingHero } = require('./verify-mvu-opening.cjs');
const { rerollInPlace } = require('./verify-reroll-ui.cjs');

async function scenario(browser, mode) {
  const long = mode === 'era';
  const disabled = mode === 'split-disabled';
  const mvu = mode !== 'standard' && !long, split = mode === 'split' || disabled;
  const calls = [];
  const story = '你在接引大厅看见地精商会的告示。虚空北线航道重开，第一批船队已经启航。';
  let opening = true;
  const game = await openGame(browser, {
    keys: ['drpg-cosmos', 'drpg-misc', 'drpg-player-evo'], models: ['text', 'cosmos', 'mvu'],
    settings: { mvuSeparate: split, mvuUseSharedApi: false, mvuBreak: { strategy: 'off', randomHeader: false } },
    progress(stores) {
      const c = read(stores, 'drpg-cosmos');
      return { turn: read(stores, 'drpg-misc').turnCount,
        ...(disabled ? { location: read(stores, 'drpg-player-evo').profile?.location } : {}),
        names: (c.entities || []).map(e => e.name), news: (c.news || []).map(n => n.digest),
        eras: (c.eras || []).map(e => e.pct), history: (c.eraHistory || []).map(e => e.verdict) };
    },
    respond({ model, prompt }) {
      calls.push({ model, prompt });
      if (long && model === 'cosmos') {
        const n = calls.filter(c => c.model === 'cosmos').length;
        const event = '地精商会点亮第' + n + '处跨界航标。';
        return JSON.stringify({
          entities: n === 1 ? [{ name: '地精商会', category: '文明组织', isPlayerKnown: true }] : [],
          eras: [{ name: '虚空航路贯通', drivers: '联合护航', blockers: '深渊风暴', criticalEvent: '最后的星门',
            node: { direction: '推动', intensity: '高', desc: event } }], digest: event,
        });
      }
      if (model === 'cosmos') return JSON.stringify({
        digest: '地精商会重开北线航道，首批船队已经启航。',
        entities: [{ name: '地精商会', category: '文明组织', status: '扩张', isPlayerKnown: true,
          goal: '恢复与北境各族的贸易', deeds: [{ desc: '商会重建三处航标，护航队已驶离空港。' }] }],
        eras: [{ name: '虚空航路贯通', drivers: '商会护航', blockers: '深渊风暴', desc: '跨世界贸易逐渐恢复。',
          node: { direction: '推动', intensity: '高', desc: '北线三处航标重新点亮。' } }],
      });
      const updates = disabled ? [{ op: 'replace', path: '/世界/地点', value: '轮回乐园·北线港口' }] : [];
      const patch = '<UpdateVariable><Analysis>Offline.</Analysis><JSONPatch>' +
        JSON.stringify(opening ? openingHero() : updates) + '</JSONPatch></UpdateVariable>';
      if (prompt.includes('【MVU 独立更新')) return patch;
      return (opening ? '我抵达接引大厅。' : story) + (mvu && !split ? patch : '');
    },
  });
  const { page, button, composer } = game;
  const panel = page.locator('[data-sheet="Cosmos"]');
  const pictures = process.env.COSMOS_SHOTS;
  async function verifyLayout(name) {
    await page.evaluate(() => document.fonts.ready);
    const widths = await panel.evaluate(el => [el, ...el.querySelectorAll('.cs-body:not([hidden]),.cs-pages,.cs-entity,.cs-era,.cs-issue')]
      .filter(item => item.scrollWidth > item.clientWidth + 2).map(item => item.className));
    assert.deepEqual(widths, []);
    if (pictures) await page.screenshot({ path: join(pictures, mode + '-' + name + '.png') });
  }
  try {
    if (mvu) await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    await game.start('鹭青');
    opening = false;
    assert.equal(calls.some(c => c.model === 'cosmos'), false);
    if (disabled) {
      assert.equal((await game.current()).live.location, '轮回乐园·接引大厅');
      for (let turn = 2; turn <= 3; turn++) {
        await composer.fill(turn === 2 ? '前往北线港口。' : '在港口查看告示。');
        await composer.press('Enter');
        const state = await game.settled(turn);
        assert.deepEqual(state.live, state.auto);
        assert.equal(state.live.location, '轮回乐园·北线港口');
        assert.deepEqual(state.live.names, []);
        assert.deepEqual(state.live.news, []);
      }
      assert.deepEqual(calls.map(c => c.model), ['text', 'mvu', 'text', 'mvu', 'text', 'mvu']);
      assert.ok(calls.every(c => !c.prompt.includes('<万族态势>')));
      assert.deepEqual(game.errors, []);
      console.log('PASS', mode, calls.map(c => c.model).join(' '), JSON.stringify((await game.current()).live));
      return;
    }
    await page.keyboard.press('Control+k');
    const search = page.getByPlaceholder(/^跳转到面板/);
    await search.fill('万族');
    await search.press('Enter');
    await panel.getByRole('button', { name: '万族演化设置', exact: true }).click();
    const manager = page.locator('[data-manager="cosmos-manager"]');
    const master = manager.getByRole('switch', { name: '启用万族演化' });
    assert.equal(await master.getAttribute('aria-checked'), 'false');
    await master.click();
    const toggle = manager.getByRole('switch', { name: 'MVU 模式独立推演' });
    assert.equal(await toggle.getAttribute('aria-checked'), 'false');
    if (mvu) await toggle.click();
    await manager.getByRole('button', { name: /空白起步/ }).click();
    await manager.getByRole('spinbutton').first().fill(long ? '1' : '2');
    await button('← 返回主界面').click();
    await composer.fill('查看商会告示。');
    await composer.press('Enter');
    const second = await game.settled(2);
    assert.deepEqual(second.live, second.auto);
    assert.deepEqual(second.live.names, ['轮回乐园', '地精商会']);
    assert.deepEqual(second.live.eras, [6]);
    assert.equal(second.live.news.length, 1);
    const cosmos = calls.filter(c => c.model === 'cosmos');
    assert.equal(cosmos.length, 1);
    assert.ok(cosmos[0].prompt.includes(story));
    assert.doesNotMatch(cosmos[0].prompt, /<UpdateVariable>|<JSONPatch>|<status_current_variable>|setEra\(/);
    if (long) {
      for (let turn = 3; turn <= 19; turn++) {
        await composer.fill('查看第' + (turn - 1) + '处航标的进展。');
        await composer.press('Enter');
        const state = await game.settled(turn);
        assert.deepEqual(state.live, state.auto);
        assert.deepEqual(state.live.eras, turn < 18 ? [(turn - 1) * 6] : []);
        assert.deepEqual(state.live.history, turn < 18 ? [] : ['settle']);
        if (turn === 15 || turn === 18) {
          await button('查看宇宙快讯').click();
          await panel.locator('details[open]').first().getByText('时代动向', { exact: true }).click();
          await panel.locator('article').getByText(turn === 15 ? /临界事件 · 最后的星门/ : '定鼎').first().waitFor();
          await verifyLayout(turn === 15 ? 'critical' : 'settle');
          await panel.locator('[data-sheet-close]').click();
        }
      }
      const requests = calls.filter(c => c.model === 'cosmos');
      assert.equal(requests.length, 18);
      assert.ok(requests.at(-1).prompt.includes('近期时代裁决') && requests.at(-1).prompt.includes('定鼎'));
      const archived = await game.rollback(18);
      assert.deepEqual(archived.live.history, ['settle']);
      const active = await game.rollback(17);
      assert.deepEqual(active.live.eras, [96]);
      assert.deepEqual(active.live.history, []);
      assert.ok(!active.live.news.includes('地精商会点亮第17处跨界航标。'));
      assert.equal(calls.filter(c => c.model === 'cosmos').length, 18);
      assert.deepEqual(game.errors, []);
      console.log('PASS era 19 turns, 18 evolutions, 1 final verdict, 2 rollbacks, restored to 96% without duplicate');
      return;
    }
    const wide = { width: 1440, height: 960 };
    await button('查看宇宙快讯').click();
    await panel.getByText(second.live.news[0], { exact: true }).waitFor();
    await verifyLayout('wide-news');
    await panel.locator('[data-sheet-close]').click();
    await page.setViewportSize({ width: 360, height: 780 });
    // 在窄屏模拟读档，再次从游戏顶栏进入。
    await page.reload({ waitUntil: 'domcontentloaded' });
    if (!await composer.isVisible()) {
      const resume = page.getByRole('button', { name: /继续游戏/ }).first();
      await Promise.race([resume.waitFor(), composer.waitFor()]);
      if (await resume.isVisible()) {
        await resume.click();
        await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), button('读取并继续').click()]);
      }
    }
    await composer.waitFor();
    await button('查看宇宙快讯').click();
    await panel.getByText(second.live.news[0], { exact: true }).waitFor();
    await verifyLayout('mobile-news');
    await panel.getByTitle('查看势力档案').first().click();
    await panel.getByText('恢复与北境各族的贸易', { exact: false }).waitFor();
    await verifyLayout('mobile-archive');
    await panel.getByText('返回快讯', { exact: true }).click();
    await panel.getByText('时代动向', { exact: true }).click();
    await panel.getByRole('progressbar', { name: '虚空航路贯通' }).waitFor();
    await panel.locator('.cs-nodes summary').click();
    await verifyLayout('mobile-era');
    await panel.locator('[data-sheet-close]').click();
    await page.setViewportSize(wide);
    if (mvu) {
      await openSettlement(page);
      const before = calls.length;
      await button('重 Roll MVU').click();
      const dialog = page.getByRole('dialog', { name: '重 Roll MVU' });
      const after = await rerollInPlace(composer, dialog.getByRole('button', { name: '确定', exact: true }), async () => {
        const state = await game.until(s => calls.length > before && s.rolls.length > second.rolls.length &&
          s.live.turn === 2 && s.auto?.turn === 2);
        await openSettlement(page);
        await page.getByRole('button', { name: '重 Roll MVU', exact: true, disabled: false }).waitFor();
        return state;
      });
      assert.deepEqual(after.live, second.live);
      assert.deepEqual(after.auto, second.live);
      assert.deepEqual(calls.slice(before).map(c => c.model), ['mvu']);
    }
    const before = calls.length;
    await composer.fill('打听北线消息。');
    await composer.press('Enter');
    const third = await game.settled(3);
    assert.deepEqual(third.live.news, second.live.news);
    assert.equal(calls.filter(c => c.model === 'cosmos').length, 1);
    assert.ok(calls.slice(before).some(c => c.prompt.includes('<万族态势>') && c.prompt.includes('地精商会')));
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, calls.map(c => c.model).join(' '), JSON.stringify(third.live));
  } catch (e) {
    console.error('FAIL', mode, calls.map(c => c.model), game.errors, (await game.current()).live);
    if (pictures) await page.screenshot({ path: join(pictures, mode + '-error.png') });
    throw e;
  } finally { await game.close(); }
}
run(scenario, ['split-disabled', 'joint', 'split', 'standard', 'era']).catch(e => { console.error(e); process.exitCode = 1; });
