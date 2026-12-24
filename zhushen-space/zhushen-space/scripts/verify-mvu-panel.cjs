'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// 本地模型夹具故意复述合成交易，同时带有一笔真实的新收入。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const separate = mode === 'split';
  let ore, step = 1;
  const sent = [];
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-items'], models: ['text', 'craft'],
    settings: { mvuSeparate: separate, mvuBreak: { strategy: 'off', randomHeader: false } },
    progress(s) {
      const state = read(s, 'drpg-items');
      return { turn: read(s, 'drpg-misc').turnCount, coin: state.currency?.乐园币, soul: state.currency?.灵魂钱币,
        events: (state.panelEvents ?? []).map(e => e.source),
        bag: (state.items ?? []).map(it => ({ id: it.id, name: it.name, qty: it.quantity })) };
    },
    respond({ model, prompt }) {
      if (model === 'craft') return JSON.stringify([{ name: '雾港锻刀', category: '武器', slot: 1, effect: '破甲', gradeDesc: '白色' }]);
      const update = prompt.includes('【MVU 独立更新');
      sent.push({ step, update, hasReceipt: prompt.includes('面板已结算') && prompt.includes('合成入库') });
      const story = step === 1 ? '你在仓库收到雾港铁矿三份和5000乐园币。' :
        step === 2 ? '你收起刚合成的雾港锻刀，获得巡逻报酬12灵魂钱币。' : '你出门散步。';
      if (separate && !update) return story;
      const ops = step === 1 ? [
        { op: 'insert', path: '/新增物品/-', value: { 名称: '雾港铁矿', 类型: '材料', 数量: 3, 品级: '白色', 效果: '锻造原料', 获得途径: '仓库领取' } },
        { op: 'delta', path: '/主角/乐园币', value: 5000 },
      ] : step === 2 ? [
        { op: 'delta', path: '/主角/乐园币', value: -200 },
        { op: 'delta', path: '/背包/' + ore + '/数量', value: -2 },
        { op: 'insert', path: '/新增装备/-', value: { 名称: '雾港锻刀', 类型: '武器', 品级: '白色', 效果: '破甲' } },
        { op: 'delta', path: '/主角/灵魂钱币', value: 12 },
      ] : [];
      return (separate ? '' : story) + '<UpdateVariable><Analysis>Review</Analysis><JSONPatch>' +
        JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
    },
  });
  const { page, composer, start, until, settled } = game;
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const { live } = await start('渡鸦');
    ore = live.bag.find(i => i.name === '雾港铁矿')?.id;
    assert.ok(ore);
    await page.getByText('合成', { exact: true }).first().click();
    const panel = page.getByRole('heading', { name: /合成工坊/ }).locator('..').locator('..');
    const action = name => panel.getByRole('button', { name });
    await action(/雾港铁矿/).click();
    await action(/^＋$/).click();
    await action(/合成.*手工费 200/).click();
    await action(/确认入库/).click();
    await action(/雾港铁矿/).waitFor();
    await action('✕').click();
    const { live: made } = await until(s => s.live.bag.some(i => i.name === '雾港锻刀'));
    assert.equal(made.coin, live.coin - 200);
    assert.deepEqual(made.events, ['合成开炉', '合成入库']);
    for (step = 2; step <= 3; step++) {
      await composer.fill(step === 2 ? '核对工坊库存，领取巡逻报酬。' : '出门。');
      await composer.press('Enter');
      const result = await settled(step);
      assert.deepEqual(result.live, { ...made, turn: step, soul: made.soul + 12, events: [] });
      if (step === 2) {
        await openSettlement(page);
        const receipt = await page.locator('[data-mvu-receipt]').last().textContent();
        assert.match(receipt, /面板已结算/);
        assert.match(receipt, /灵魂钱币.*12/);
        assert.deepEqual(result.undo, made);
      }
    }
    assert.equal(sent.length, separate ? 6 : 3);
    assert.ok(sent.every(row => row.hasReceipt === (row.step === 2)));
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'craft receipt once, duplicate charge, ingredients and reward blocked, new income retained', sent.length);
  } catch (e) {
    console.error((await game.current()).live, sent, (await page.locator('body').innerText()).slice(-360));
    throw e;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(e => { console.error(e); process.exitCode = 1; });
