'use strict';
// node scripts/verify-mvu-guard-ui.cjs  使用本地构建和独立浏览器上下文，无外部 API 请求。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openingHero, physician } = require('./verify-mvu-opening.cjs');

const block = op => '<UpdateVariable><Analysis>Offline.</Analysis><JSONPatch>' +
  JSON.stringify(Array.isArray(op) ? op : [op]) + '</JSONPatch></UpdateVariable>';
async function scenario(browser, mode) {
  let calls = 0;
  const game = await openGame(browser, {
    keys: ['drpg-settings', 'drpg-misc', 'drpg-npc', 'drpg-player-evo'],
    models: ['text'],
    settings: { mvuSeparate: false, mvuGuardMode: mode, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond() {
      if (++calls === 1) return '你在乐园觉醒了初始天赋「回声」。医师叶青走进大厅，摊开登记册。' +
        block([...openingHero(), { op: 'insert', path: '/NPC/叶青', value: physician }]);
      if (mode === 'native') {
        if (calls === 3) return '店主拿出账本。' + block({ op: 'delta', path: '/世界/当地货币', value: 2 });
        return '你只询价，没有买东西。' + block([
          { op: 'replace', path: '/NPC/C1/在场', value: false },
          { op: 'replace', path: '/世界/当地货币', value: -9 },
          { op: 'replace', path: '/主角/等级', value: 0 },
          { op: 'replace', path: '/主角/外观', value: '新衣' },
          { op: 'insert', path: '/新字段', value: { 计数: 1 } },
        ]);
      }
      return '门房说，听说叶青已经离开了大厅。' +
        block({ op: 'replace', path: '/NPC/C1/在场', value: false });
    },
    progress: stores => ({
      turn: read(stores, 'drpg-misc').turnCount,
      cash: read(stores, 'drpg-misc').localCurrency,
      appearance: read(stores, 'drpg-player-evo').profile?.appearance,
      level: read(stores, 'drpg-player-evo').profile?.level,
      guard: read(stores, 'drpg-settings').mvuGuardMode,
      present: read(stores, 'drpg-npc').npcs?.C1?.onScene,
    }),
  });
  const { page, composer } = game;
  const choice = key => page.locator('[data-mvu-guard="' + key + '"]');
  async function open() {
    await page.keyboard.press('Control+k');
    const search = page.getByPlaceholder(/^跳转到面板/);
    await search.fill('设置');
    await page.locator('[data-sheet="CommandPalette"]').getByText('设置', { exact: true }).click();
    await page.locator('.pref-links').getByText('演化调度', { exact: true }).click();
    const mvu = page.getByRole('button', { name: 'MVU 同步更新', exact: true });
    assert.equal(await mvu.getAttribute('aria-pressed'), 'true');
    assert.equal(await choice('relaxed').count(), 0);
    await mvu.click();
    await choice('relaxed').waitFor();
  }
  async function verify(key) {
    assert.equal(await choice(key).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-mvu-guard][aria-pressed="true"]').count(), 1);
    assert.ok(await page.locator('[data-mvu-guard-status="' + key + '"]').isVisible());
    await game.until(s => s.live.guard === key);
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const initial = await game.start('秋林');
    const migrated = mode === 'lenient' ? 'relaxed' : mode;
    assert.equal(initial.live.guard, migrated);
    assert.equal(initial.live.present, true);
    await composer.fill('我翻开登记册。');
    await composer.press('Enter');
    const before = await game.settled(2);
    assert.equal(before.live.present, migrated === 'manual');
    assert.equal(before.auto.present, before.live.present);
    if (mode === 'native') {
      assert.equal(before.live.level, 0);
      assert.equal(before.live.appearance, '新衣');
      assert.equal(before.live.cash, -9);
      assert.equal(before.auto.cash, -9);
    }
    await open();
    await verify(migrated);
    const end = mode === 'native' ? 'native' : 'lenient';
    for (const key of ['native', 'manual', 'relaxed', 'lenient', end]) {
      await choice(key).click();
      await verify(key);
    }
    await page.evaluate(() => {
      if (location.origin !== 'https://local.test') throw Error('仅限本地测试');
      localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
    });
    await page.reload();
    await composer.waitFor();
    await open();
    await verify(end);
    const after = await game.current();
    assert.deepEqual(after.chat, before.chat);
    assert.equal(after.live.present, before.live.present);
    assert.deepEqual(game.errors, []);
    assert.equal(calls, 2);
    if (mode === 'native') {
      assert.equal(after.live.cash, -9);
      await page.locator('.pref-exit').click();
      await composer.fill('翻到下一页。');
      await composer.press('Enter');
      const third = await game.settled(3);
      assert.equal(third.auto.cash, -7);
      assert.equal(calls, 3);
      assert.deepEqual(game.errors, []);
    }
    console.log('PASS', mode, '->', migrated, calls, 'offline turns, 4 guard choices, autosave and reload');
  } finally { await game.close(); }
}

run(scenario, ['native', 'lenient', 'manual']).catch(error => { console.error(error); process.exitCode = 1; });
