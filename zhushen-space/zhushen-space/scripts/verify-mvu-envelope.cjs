'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// node scripts/verify-mvu-envelope.cjs [joint|split]
// 只在新建的 local.test 上下文中发送模拟回复，每一楼结算后都重新加载。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const count = value => ({ op: 'replace', path: '/杂项/契约者人数', value });
const block = value => '<UpdateVariable><Analysis>Head count.</Analysis><JSONPatch>' +
  JSON.stringify([count(value)]) + '</JSONPatch></UpdateVariable>';

function fixtures(split) {
  // 保留换行缩进，避免用解析后重新序列化的 JSON 冒充模型原文。
  const patch = JSON.stringify([{ op: 'delta', path: '/主角/乐园币', value: 37 }, count(17)], null, 2);
  // 第一项完整且可独立执行。第二项截断时，整批必须拒绝，不能只取第一项。
  const partial = '[' + JSON.stringify(count(19)) + ',{"op":"replace","path":"/世界/地点","value":"北';
  return [
    { story: '你领取了37乐园币的酬金，名册显示另有17名契约者。', valid: true,
      code: split ? patch : '<JSONPatch>\n' + patch + '\n</JSONPatch>' },
    { input: '再看一遍名册。', story: '名册上的数字闪了一下。', valid: false,
      code: split ? partial : '<JSONPatch>\n' + partial },
    // 每一块单独取出都可安全修正数字字符串，但没有依据选择其中一块。
    { input: '核对人数。', story: '你发现两份名册上的人数互相矛盾。', valid: false,
      code: block('29') + '\n' + block('35') },
  ];
}

async function reload(game) {
  await game.page.evaluate(() => {
    if (location.origin !== 'https://local.test') throw Error('仅支持临时测试域名');
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  await game.page.reload();
  await game.composer.waitFor();
}

async function scenario(browser, mode) {
  const split = mode === 'split';
  const cases = fixtures(split);
  const requests = [], expected = [];
  let turn = 1;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-items'], models: ['text'],
    settings: { mvuSeparate: split, mvuBreak: { strategy: 'off', randomHeader: false } },
    progress(stores) {
      const misc = read(stores, 'drpg-misc');
      return { turn: misc.turnCount, count: misc.contractors?.count, coins: read(stores, 'drpg-items').currency?.乐园币 };
    },
    respond({ prompt }) {
      const update = prompt.includes('【MVU 独立更新');
      requests.push([turn, update ? 'update' : 'story']);
      const { story, code } = cases[turn - 1];
      return split ? (update ? code : story) : story + '\n' + code;
    },
  });
  const { page, button, composer } = game;
  const latest = () => page.getByRole('button', { name: /MVU 代码/ }).last();
  const repair = button('修复并重新应用 MVU');

  async function checkCode({ valid, code }) {
    await openSettlement(page);
    const control = latest();
    assert.match(await control.innerText(), valid ? /已应用/ : /未应用/);
    assert.equal(await repair.count(), 0);
    if (!valid) {
      const alert = control.locator('../..').getByRole('alert');
      assert.match(await alert.innerText(), /截断|不完整|多份|多个/);
    }
    if (await control.getAttribute('aria-expanded') !== 'true') await control.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').last().textContent(), code);
    await control.click();
  }

  function checkState(snapshot, fixture) {
    assert.equal(snapshot.chat.length, turn * 2);
    const [role, body] = snapshot.chat.at(-1);
    assert.equal(role, 'assistant');
    assert.ok(body.includes(fixture.story));
    assert.doesNotMatch(body, /JSONPatch|UpdateVariable|契约者人数|"op"/);
    for (const state of [snapshot.live, snapshot.auto, snapshot.rolls.at(-1)]) {
      assert.deepEqual(state, { turn, count: 17, coins: 37 });
    }
    assert.deepEqual(requests, expected);
  }

  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    for (const [index, fixture] of cases.entries()) {
      turn = index + 1;
      expected.push([turn, 'story']);
      if (split) expected.push([turn, 'update']);
      if (fixture.input) {
        await composer.fill(fixture.input);
        await composer.press('Enter');
      }
      const settled = turn === 1 ? await game.start('秋林') : await game.settled(turn);
      await checkCode(fixture);
      checkState(settled, fixture);
      await reload(game);
      await checkCode(fixture);
      const restored = await game.current();
      checkState(restored, fixture);
      assert.deepEqual(restored.chat, settled.chat);
      console.log(mode, turn, fixture.valid ? 'applied once' : 'rejected, repair hidden', restored.live);
    }
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'original code preserved, 3 reloads,', requests.length, 'requests');
  } catch (error) {
    console.error(mode, turn, requests, (await page.locator('body').innerText()).split('\n')
      .filter(line => /未更新|未应用|未完成|失败|JSONPatch|UpdateVariable/.test(line)).slice(-6));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(error => { console.error(error); process.exitCode = 1; });
