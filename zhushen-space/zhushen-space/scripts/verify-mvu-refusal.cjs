'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// node scripts/verify-mvu-refusal.cjs
// 使用全新的 local.test 上下文，所有正文与变量回复均由本文件提供。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const refused = '抱歉，我无法回应这个请求或按此设定生成内容。';
const explanation = '上一轮的正文本身是拒答，没有产生任何可记账的事实变更。请提供角色资料和更新块的字段规范。';
const opening = '你领取了37乐园币的酬金，收好钱袋。';
const story = '你翻开登记册，检查门廊上的铭牌。';
const valid = '<UpdateVariable><Analysis>Payment received.</Analysis><JSONPatch>' +
  JSON.stringify([{ op: 'delta', path: '/主角/乐园币', value: 37 }]) + '</JSONPatch></UpdateVariable>';

// 不使用 game.start()，它会等待成功结算，而本场开局必须先停在可重试状态。
async function startUntilRefusal({ page, button }) {
  await page.goto('https://local.test/', { waitUntil: 'domcontentloaded' });
  await button('开始游戏').click();
  const hero = page.getByPlaceholder('主角姓名');
  try { await hero.waitFor({ timeout: 2400 }); } catch { await button('开始游戏').click(); }
  await hero.fill('秋林');
  for (const attr of ['力量', '敏捷', '体质', '智力'])
    await page.getByText(attr, { exact: true }).first().locator('..').locator('input').fill('10');
  await button(/下一步.*确认设定/).click();
  await button(/确认.*进入/).click();
  await button('重试开局').waitFor();
}

// 仅替换本测试刚刚写入的第二回合失败楼，模拟旧版把拒答当作正文、把笼统错误存入 pending。
async function simulateOldReply({ page, composer }) {
  await page.evaluate(async ({ refused, explanation, story }) => {
    if (location.origin !== 'https://local.test' || !(await indexedDB.databases()).some(db => db.name === 'drpg-chat'))
      throw Error('未找到本次测试的临时对话');
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('drpg-chat');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('messages', 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error || Error('测试楼层不匹配')); };
        const find = tx.objectStore('messages').openCursor(null, 'prev');
        find.onsuccess = () => {
          const cursor = find.result, row = cursor?.value;
          if (row?.role !== 'assistant' || !row.content.includes(story) || row.mvu?.code !== explanation ||
              !row.mvu.separate || !row.mvu.pending || row.mvu.receipt) return tx.abort();
          cursor.update({ ...row, content: refused, raw: refused,
            mvu: { ...row.mvu, pending: 'MVU 变量更新失败：未收到完整的 UpdateVariable 更新块。' } });
        };
      };
    });
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  }, { refused, explanation, story });
  await page.reload();
  await composer.waitFor();
}

async function scenario(browser) {
  const calls = [];
  let phase = 'refusal';
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-items'], models: ['text'],
    settings: { mvuSeparate: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    progress: stores => ({
      turn: read(stores, 'drpg-misc').turnCount,
      coins: read(stores, 'drpg-items').currency?.乐园币,
    }),
    respond({ prompt }) {
      const update = prompt.includes('【MVU 独立更新');
      calls.push(phase + (update ? '/update' : '/story'));
      if (update) return phase === 'retry' ? valid : explanation;
      return phase === 'refusal' ? refused : phase === 'retry' ? opening : story;
    },
  });
  const { page, button, composer } = game;
  const latest = () => page.getByRole('button', { name: /MVU 代码/ }).last();
  async function checkPending(legacy) {
    await openSettlement(page);
    const control = latest();
    assert.match(await control.innerText(), /未应用|无更新块/);
    const panel = control.locator('../..');
    const reason = await panel.getByRole('alert').innerText();
    assert.match(reason, legacy ? /拒绝|拒答|重新生成正文/ : /拒答|未返回 JSONPatch|没有返回 JSONPatch/);
    assert.equal(await button('修复并重新应用 MVU').count(), 0);
    const reroll = panel.getByRole('button', { name: '重 Roll MVU', exact: true });
    if (legacy) {
      assert.match(reason, /重新生成/);
      assert.ok(!await reroll.isVisible() || await reroll.isDisabled(), '旧档的拒答正文不能单独重算变量');
    } else {
      assert.ok(await reroll.isVisible(), '正文有效，只有独立变量更新失败时保留重算入口');
    }
    if (await control.getAttribute('aria-expanded') !== 'true') await control.click();
    assert.equal(await panel.locator('pre[aria-label="MVU 原始代码"]').textContent(), explanation);
    await control.click();
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    await startUntilRefusal(game);
    const interrupted = await game.until(s => s.live.turn === 1 && s.chat.length === 1);
    assert.deepEqual(calls, ['refusal/story']);
    assert.equal(interrupted.live.coins, 0);
    assert.equal(interrupted.chat[0][0], 'user');
    assert.equal(interrupted.auto, undefined);
    assert.deepEqual(interrupted.rolls, []);
    assert.equal(await latest().count(), 0);
    assert.equal(await page.getByRole('button', { name: /^(展开|收起) MVU 结算$/ }).count(), 0);
    const detail = page.locator('.gen-toast button').first();
    if (await detail.isVisible()) await detail.click();
    else await page.locator('.gen-open:visible').first().click();
    const log = page.getByRole('dialog', { name: '生成记录' });
    assert.match(await log.locator('.gen-detail .gen-error p').innerText(), /正文模型拒绝|正文拒答/);
    assert.equal(await log.locator('.gen-detail pre').textContent(), refused);
    await log.getByRole('button', { name: '关闭生成记录' }).click();

    phase = 'retry';
    await button('重试开局').click();
    const first = await game.settled(1);
    assert.deepEqual(calls, ['refusal/story', 'retry/story', 'retry/update']);
    assert.deepEqual(first.chat[0], interrupted.chat[0]);
    assert.ok(first.chat[1][1].includes(opening));
    assert.deepEqual(first.live, { turn: 1, coins: 37 });
    assert.deepEqual(first.rolls, [first.live]);
    assert.deepEqual(first.auto, first.live);
    await openSettlement(page);
    assert.match(await latest().innerText(), /已应用/);

    phase = 'explanation';
    await composer.fill('检查门廊。');
    await composer.press('Enter');
    const second = await game.settled(2);
    assert.ok(second.chat.at(-1)[1].includes(story));
    assert.ok(!second.chat.at(-1)[1].includes(explanation));
    assert.deepEqual(second.live, { turn: 2, coins: 37 });
    assert.deepEqual(second.auto, second.live);
    assert.deepEqual(second.rolls.at(-1), second.live);
    await checkPending(false);

    phase = 'legacy';
    await simulateOldReply(game);
    await checkPending(true);
    const restored = await game.current();
    assert.deepEqual(restored.chat.at(-1), ['assistant', refused]);
    assert.deepEqual(restored.live, second.live);
    assert.deepEqual(restored.auto, second.auto);
    assert.deepEqual(restored.rolls, second.rolls);
    assert.deepEqual(calls, ['refusal/story', 'retry/story', 'retry/update', 'explanation/story', 'explanation/update']);
    assert.deepEqual(game.errors, []);
    console.log('PASS MVU refusal, no extra request, retry, explanation preserved, legacy recovery UI');
  } catch (error) {
    console.error(phase, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /未应用|未更新|失败|未完成|拒绝|拒答|JSONPatch/.test(line)).slice(-6));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['split']).catch(error => { console.error(error); process.exitCode = 1; });
