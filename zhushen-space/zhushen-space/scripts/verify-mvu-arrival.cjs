'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// node scripts/verify-mvu-arrival.cjs [joint|split|legacy]
// 仅在 verify-domain-common 的全新 local.test 上下文里模拟玩家、模型和待修复楼层。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const input = '进入雾海世界';
const world = '雾海世界';
const time = world + '·霜月3日 06:15';
const place = world + '·东港大厅';
const title = '雾中灯塔';
const goals = ['取回东港灯芯', '点亮海岸灯塔'];
const objective = goals.join('，再') + '。';
const notice = '【主线·第一环：' + title + '】' + objective;
const story = [
  '你已进入雾海世界。叶青走进大厅。',
  '任务区域：' + place,
  '任务目标：' + notice,
  '任务奖励：乐园币 300',
].join('\n');
const reward = '乐园币 300';
const replace = (path, value) => ({ op: 'replace', path, value });
const ops = [
  replace('/世界/时间', time),
  replace('/世界/地点', place),
  replace('/杂项/轮回历', time),
  { op: 'insert', path: '/新增任务/-', value: {
    名称: title, 类型: '主线', 描述: objective, 证据: notice, 终局: '恢复东港航路', 奖励: reward,
    分环: goals.map(目标 => ({ 目标 })),
  } },
  { op: 'insert', path: '/新增NPC/-', value: { 姓名: '叶青', 身份: '引航员', 类别: '土著' } },
];
const block = rows => '<UpdateVariable><Analysis>Arrival fixture.</Analysis><JSONPatch>' +
  JSON.stringify(rows) + '</JSONPatch></UpdateVariable>';
const original = block(ops);
const invalid = block([...ops, { op: 'delta', path: '/主角/生命值', value: '非法数值' }]);

function progress(stores) {
  const misc = read(stores, 'drpg-misc');
  const records = read(stores, 'drpg-worldrecord');
  const npcs = read(stores, 'drpg-npc').npcs ?? {};
  return {
    turn: misc.turnCount, world: misc.worldName, time: misc.worldTime, calendar: misc.paradiseTime,
    place: read(stores, 'drpg-player-evo').profile?.location,
    wallet: read(stores, 'drpg-items').currency,
    active: (records.records ?? []).filter(r => r.status === 'active').map(r =>
      [r.name, r.id === records.activeId, r.enteredAt?.turn, r.enteredAt?.worldTime]),
    tasks: (misc.tasks ?? []).map(t => ({
      name: t.name, world: t.worldName, type: t.kind, reward: t.reward, status: t.status,
      current: t.currentRing, rings: t.rings?.map(r => [r.goal, r.status]),
    })),
    people: Object.values(npcs).map(n => [n.name, n.onScene, n.worldName]),
  };
}

function checkArrival(row, before) {
  assert.equal(row.turn, 2);
  assert.equal(row.world, world);
  assert.equal(row.time, time);
  assert.equal(row.place, place);
  assert.equal(row.calendar, before.calendar);
  assert.deepEqual(row.wallet, before.wallet, '预告奖励不得发钱');
  assert.deepEqual(row.active, [[world, true, 2, time]]);
  assert.deepEqual(row.tasks, [{
    name: title, world, type: '主线', reward, status: '进行中', current: 1,
    rings: [[goals[0], 'active'], [goals[1], 'planned']],
  }]);
  assert.deepEqual(row.people, [['叶青', true, world]]);
}

async function reload(game) {
  await game.page.evaluate(() => {
    if (location.origin !== 'https://local.test') throw Error('仅支持临时测试域名');
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  await game.page.reload();
  await game.composer.waitFor();
}

// 先让新版本真实拒绝一次非法补丁，再只替换本次模拟生成的失败行，还原旧版的报错与原始代码。
async function oldFailure(page) {
  await page.evaluate(async ({ invalid, original, title }) => {
    if (location.origin !== 'https://local.test' || !(await indexedDB.databases()).some(db => db.name === 'drpg-chat'))
      throw Error('隔离测试库缺失');
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('drpg-chat');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('messages', 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error || Error('本次模拟的失败楼层不匹配')); };
        const last = tx.objectStore('messages').openCursor(null, 'prev');
        last.onsuccess = () => {
          const cursor = last.result, row = cursor?.value;
          if (row?.role !== 'assistant' || !row.content.includes(title) || row.mvu?.code !== invalid ||
              !row.mvu.pending || row.mvu.receipt) return tx.abort();
          cursor.update({ ...row, mvu: { ...row.mvu, code: original, pending: 'MVU 任务更新失败：乐园或无世界时不可新建任务' } });
        };
      };
    });
  }, { invalid, original, title });
}

async function scenario(browser, mode) {
  const split = mode === 'split', legacy = mode === 'legacy';
  const calls = [];
  let turn = 1;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-worldrecord', 'drpg-npc', 'drpg-items', 'drpg-player-evo'], progress, models: ['text'],
    settings: { mvuSeparate: split, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      const update = prompt.includes('【MVU 独立更新');
      calls.push([turn, update ? 'update' : 'story']);
      const prose = turn === 1 ? '你在乐园大厅等待传送。' : story;
      const reply = turn === 1 ? block([]) : legacy ? invalid : original;
      return split ? (update ? reply : prose) : prose + reply;
    },
  });
  const { page, button, composer } = game;
  const latest = () => page.getByRole('button', { name: /MVU 代码/ }).last();
  async function checkCode() {
    const control = latest();
    if (await control.getAttribute('aria-expanded') !== 'true') await control.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').last().textContent(), original);
    await control.click();
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const before = (await game.start('秋林')).live;
    assert.ok(!before.world || before.world === '轮回乐园');
    assert.ok(Number.isFinite(before.wallet?.乐园币));
    assert.deepEqual(before.tasks, []);
    turn = 2;
    await composer.fill(input);
    await composer.press('Enter');
    const second = await game.settled(turn);
    await openSettlement(page);
    assert.ok(second.chat.at(-1)[1].includes(title));
    assert.ok(!second.chat.at(-1)[1].includes('JSONPatch'));
    if (legacy) {
      assert.match(await latest().innerText(), /未应用/);
      assert.deepEqual(second.live, { ...before, turn });
      await oldFailure(page);
      await reload(game);
      await openSettlement(page);
      await checkCode();
      const repair = button('修复并重新应用 MVU');
      const preview = page.getByRole('dialog').filter({ hasText: '确认应用' });
      await repair.click();
      await preview.waitFor();
      assert.match(await preview.textContent(), /雾海世界/);
      assert.match(await preview.textContent(), /雾中灯塔/);
      await preview.getByRole('button', { name: '取消' }).click();
      assert.deepEqual((await game.current()).live, second.live);
      await repair.click();
      await preview.getByRole('button', { name: '确认应用' }).click();
      await repair.waitFor({ state: 'detached' });
      const fixed = await game.until(s => s.live.tasks.length === 1 && s.live.world === world);
      assert.deepEqual(fixed.chat, second.chat);
      checkArrival(fixed.live, before);
    } else {
      for (const row of [second.live, second.auto, second.rolls.at(-1)]) checkArrival(row, before);
      assert.deepEqual(second.undo, before);
    }
    assert.match(await latest().innerText(), /已应用/);
    await checkCode();
    await reload(game);
    await openSettlement(page);
    const saved = await game.current();
    checkArrival(saved.live, before);
    assert.deepEqual(saved.chat, second.chat);
    assert.match(await latest().innerText(), /已应用/);
    assert.match(await page.locator('[data-mvu-receipt]').last().textContent(), /雾海世界/);
    await checkCode();
    assert.equal(await button('修复并重新应用 MVU').count(), 0);
    assert.deepEqual(calls, split ? [[1, 'story'], [1, 'update'], [2, 'story'], [2, 'update']] : [[1, 'story'], [2, 'story']]);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'arrival, two goals, no payout, reload, no additional calls', calls.length);
  } catch (error) {
    console.error(mode, turn, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /未应用|未更新|失败|未完成/.test(line)).slice(-6));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split', 'legacy']).catch(error => { console.error(error); process.exitCode = 1; });
