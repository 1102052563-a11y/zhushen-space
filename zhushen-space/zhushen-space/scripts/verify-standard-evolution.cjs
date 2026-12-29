'use strict';
// 独立浏览器存储，接口回复由本脚本提供。检查首轮、同名进阶和回退后的实际存档。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const json = mode === 'json';
  const call = (name, ...args) => json
    ? JSON.stringify({ 更新: [{ op: 'call', name, args }] })
    : '<upstore>' + name + '(' + args.map(a => JSON.stringify(a)).join(',') + ')</upstore>';
  const empty = json ? '{"更新":[]}' : '<upstore></upstore>';
  const calls = { item: 0, player: 0 };
  const sent = [];
  let turn = 0;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-items', 'drpg-characters', 'drpg-turn-insight'],
    models: ['text', 'item', 'player'],
    settings: { smartEvolution: true, variableJson: json, evolutionCallLimit: 4, storyConfig: { mode: 'local', autoSummary: false } },
    progress: stores => ({
      turn: read(stores, 'drpg-misc').turnCount,
      stock: read(stores, 'drpg-items').items?.filter(i => i.name === '青岚石片').map(i => i.quantity),
      talents: read(stores, 'drpg-characters').characters?.B1?.traits?.filter(t => t.name === '听潮')
        .map(t => [t.level, t.rarity, t.effect]),
      budget: read(stores, 'drpg-turn-insight').snapshots?.at(-1)?.evolution?.used,
    }),
    respond({ model, prompt }) {
      if (model === 'text') {
        const body = ['你捡起了两枚【青岚石片】。你觉醒了天赋「听潮」。',
          json ? '你用掉一枚青岚石片。「听潮」Lv.1 → Lv.2。' : '你用掉一枚青岚石片。「听潮」由 Lv.1 升至 Lv.2。',
          '你坐在石阶上，用天赋「听潮」听见远处的潮声。'][turn++];
        return body + '\n<state>\nevolve = 无\n</state>';
      }
      sent.push({ turn, model, prompt });
      calls[model]++;
      if (turn === 1 && calls[model] === 1 || turn > 2) return empty;
      if (model === 'item') return turn === 1
        ? call('createItem', { owner: 'B1', item: { name: '青岚石片', category: '材料', quantity: 2 }, acquisition: '拾取' })
        : call('consumeItem', { owner: 'B1', name: '青岚石片', quantity: 1, reason: '镶入石门' });
      return call('addTalent', 'B1', turn === 1
        ? { name: '听潮', rarity: 'D', level: 'Lv.1', effect: '听清十米内的潮声', source: '印记觉醒' }
        : { 名称: '听潮', 等级: 'Lv.2', 效果: '听清二十米内的潮声' });
    },
  });
  const { page, start, composer, settled, rollback, errors } = game;
  const verify = (state, n) => {
    assert.deepEqual(state.stock, [n === 1 ? 2 : 1]);
    assert.deepEqual(state.talents, [[n === 1 ? 'Lv.1' : 'Lv.2', 'D', n === 1 ? '听清十米内的潮声' : '听清二十米内的潮声']]);
  };
  try {
    await page.addInitScript(() => {
      for (const key of ['drpg-items', 'drpg-player-evo']) {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 0, state: {
          settings: { enabled: true, frequency: 1, entries: [] },
        } }));
      }
    });
    let state = await start('江遥');
    for (let n = 1; n <= 3; n++) {
      if (n > 1) {
        await composer.fill(n === 2 ? '打开石门。' : '听潮。');
        await composer.press('Enter');
        state = await settled(n);
      }
      for (const save of [state.live, state.auto, state.rolls.at(-1)]) {
        verify(save, n);
        assert.equal(save.budget, [4, 2, 1][n - 1]);
      }
      console.log(mode, n, state.live);
    }
    assert.deepEqual(calls, { item: 3, player: 4 });
    assert.match(sent.find(c => c.turn === 2 && c.model === 'item').prompt, /青岚石片/);
    assert.match(sent.find(c => c.turn === 2 && c.model === 'player').prompt, /听清十米内的潮声/);
    verify((await rollback(2)).live, 2);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(mode, calls, errors, (await game.current()).live);
    console.error((await page.locator('body').innerText()).slice(-440));
    throw error;
  } finally { await game.close(); }
}

run(scenario, ['standard', 'json']).catch(error => { console.error(error); process.exitCode = 1; });
