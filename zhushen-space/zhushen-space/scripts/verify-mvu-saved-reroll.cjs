'use strict';
const { openingHero } = require('./verify-mvu-opening.cjs');
// node scripts/verify-mvu-saved-reroll.cjs [joint|split]
// 新建浏览器隔离环境，手动、固定自动和滚动存档只通过界面创建和读取。
// 每个模型响应来自本地夹具。回读的不只是显示值，还要核实下一次请求的行动前状态。
const assert = require('node:assert/strict');
const { load } = require('js-yaml');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openSettlement } = require('./verify-mvu-ui.cjs');
const { rerollInPlace } = require('./verify-reroll-ui.cjs');

const goods = { 名称: '红玉散', 类型: '消耗品', 数量: 5, 品级: '白色', 效果: '止血' };
const turns = {
  1: { story: '你觉醒了天赋「回声」，收到了乐园币和五瓶红玉散。', delta: 100 },
  2: { action: '支付渡船费，用一瓶红玉散。', story: '你付了船费，喝下一瓶红玉散。', delta: -9 },
  3: { action: '支付入城费，再用一瓶红玉散。', story: '你支付入城费，又喝下一瓶红玉散。', delta: -11 },
};

function progress(stores) {
  const bag = read(stores, 'drpg-items');
  const potions = (bag.items || []).filter(item => item.name === goods.名称);
  return {
    turn: read(stores, 'drpg-misc').turnCount, coins: bag.currency?.乐园币,
    potion: potions.map(({ id, quantity }) => ({ id, quantity })),
  };
}

async function scenario(browser, mode) {
  const split = mode === 'split';
  let turn = 1, delta = turns[turn].delta, id, phase = 'creation';
  const calls = [];
  function patch() {
    const change = [...(turn === 1 ? openingHero() : []), { op: 'delta', path: '/主角/乐园币', value: delta },
      turn === 1 ? { op: 'insert', path: '/新增物品/-', value: goods }
        : { op: 'delta', path: '/背包/' + id + '/数量', value: -1 }];
    return '<UpdateVariable><Analysis>Saved state test.</Analysis><JSONPatch>' +
      JSON.stringify(change) + '</JSONPatch></UpdateVariable>';
  }
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-items'], models: ['text'], progress,
    settings: { mvuSeparate: split, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ messages, prompt }) {
      const update = prompt.includes('【MVU 独立更新');
      const yaml = prompt.match(/<status_current_variable>\n([\s\S]*?)\n<\/status_current_variable>/)?.[1];
      calls.push({ kind: update ? 'update' : 'story', yaml, user: messages.filter(m => m.role === 'user').at(-1)?.content });
      if (update) return patch();
      return turns[turn].story + (split ? '' : '\n' + patch());
    },
  });

  const { page, button, composer } = game;
  const available = page.getByRole('button', { name: '重 Roll MVU', exact: true, disabled: false });
  const panel = () => page.locator('header').getByRole('button', { name: /存档/ }).first().click();
  const original = {};
  async function reloadAfter(trigger) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), trigger.click()]);
    await composer.waitFor();
  }
  async function check(snapshot, coins) {
    await openSettlement(page);
    const status = page.getByRole('button', { name: /MVU 代码/ }).last();
    if (!(await status.innerText()).includes('已应用')) {
      if (await status.getAttribute('aria-expanded') !== 'true') await status.click();
      throw Error(await status.locator('../../..').innerText());
    }
    assert.deepEqual(snapshot.chat, original[turn].chat, '不能改写本轮原正文、玩家输入或已有楼层');
    assert.equal(snapshot.live.turn, turn);
    assert.equal(snapshot.live.coins, coins);
    assert.equal(snapshot.live.potion.length, 1);
    assert.equal(snapshot.live.potion[0].quantity, 6 - turn, '不能对同一行动重复扣药');
    if (turn > 1) {
      assert.equal(snapshot.live.potion[0].id, id);
      assert.deepEqual(snapshot.undo, original[turn - 1].live, '不能串用当前进度或者其他分支的回退点');
    }
    await available.waitFor();
    assert.equal(await available.count(), 1, '仅末楼可重新结算');
  }
  async function play(n) {
    phase = 'play-' + n;
    turn = n;
    delta = turns[n].delta;
    const from = calls.length;
    await composer.fill(turns[n].action);
    await composer.press('Enter');
    original[n] = await game.settled(n);
    assert.deepEqual(calls.slice(from).map(c => c.kind), split ? ['story', 'update'] : ['story']);
    await check(original[n], original[n - 1].live.coins + delta);
  }
  async function restore(kind, n) {
    phase = 'load-' + kind + '-' + n;
    const count = calls.length;
    turn = n;
    await panel();
    if (kind === 'roll') {
      await button(/🛟.*自动备份|🛟.*快照/).click();
      const card = page.locator('.sv-snap').filter({ hasText: new RegExp('回合 ' + n + ' ·') });
      await card.getByRole('button', { name: '回滚', exact: true }).click();
      await reloadAfter(card.getByRole('button', { name: '确认', exact: true }));
    } else {
      const card = page.locator('.sv-entry[data-auto="' + (kind === 'auto') + '"]');
      await card.getByRole('button', { name: '读取', exact: true }).click();
      await reloadAfter(card.getByRole('button', { name: '确认读取', exact: true }));
    }
    const state = await game.until(s => s.live.turn === n && s.chat.length === 2 * n);
    await check(state, original[n].live.coins);
    assert.equal(calls.length, count, '恢复快照不应请求模型');
  }
  async function reroll(value) {
    phase = 'reroll-' + turn + '-' + value;
    delta = value;
    const from = calls.length;
    await available.click();
    const dialog = page.getByRole('dialog', { name: '重 Roll MVU' });
    await dialog.waitFor();
    assert.equal(calls.length, from);
    const before = original[turn - 1]?.live;
    const coins = (before?.coins ?? 0) + value;
    const now = await rerollInPlace(composer, dialog.getByRole('button', { name: '确定', exact: true }), async () => {
      const result = await game.until(s => s.live.coins === coins && s.live.turn === turn &&
        s.chat.length === turn * 2 && s.auto?.coins === coins && s.rolls.some(r => r.turn === turn && r.coins === coins));
      await check(result, coins);
      return result;
    });
    assert.deepEqual(calls.slice(from).map(c => c.kind), ['update'], '只请求一次 MVU，不再生成正文');
    const req = calls[from], data = load(req.yaml);
    assert.equal(data.主角.乐园币, before?.coins ?? 0, '模型看见的必须是本轮行动之前的余额');
    const input = JSON.parse(req.user);
    assert.ok(input.本轮正文.includes(turns[turn].story));
    assert.doesNotMatch(input.本轮正文, /JSONPatch|UpdateVariable/);
    if (before) {
      assert.ok(input.玩家行动.includes(turns[turn].action));
      assert.equal(data.物品[id].数量, before.potion[0].quantity);
    }
    assert.deepEqual(now.auto, now.live);
    assert.equal(calls.length, from + 1);
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    original[1] = await game.start('星霜');
    id = original[1].live.potion[0]?.id;
    assert.ok(id);
    await check(original[1], 100);
    await play(2);
    phase = 'save-manual';
    await panel();
    await button('+ 新建存档').click();
    await page.getByText(/已新建存档/).waitFor();
    await button('关闭存档管理').click();
    assert.deepEqual((await game.current()).manual, [original[2].live]);
    await play(3);
    await restore('auto', 3);
    await reroll(-12);
    await reroll(-13);
    await restore('roll', 2);
    await reroll(-14);
    await restore('manual', 2);
    await reroll(-16);
    // 开局没有常规 undo-point。即使中途玩过数轮，从首轮滚动存档恢复仍应能重算。
    await restore('roll', 1);
    await reroll(120);
    assert.deepEqual((await game.current()).manual, [original[2].live]);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'automatic, rolling, manual, opening and repeated rerolls, original text, coins, potion, calls', calls.length);
  } catch (error) {
    console.error(mode, phase, calls.map(c => c.kind), (await page.locator('body').innerText()).split('\n')
      .filter(line => /重 Roll|回退点|重算|失败|未应用|未完成|无法|快照/.test(line)).slice(-9));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(error => { console.error(error); process.exitCode = 1; });
