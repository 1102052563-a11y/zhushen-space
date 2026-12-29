'use strict';
const { openingHero } = require('./verify-mvu-opening.cjs');
const { openSettlement } = require('./verify-mvu-ui.cjs');
// node scripts/verify-mvu-arrival.cjs [joint|split|legacy]
// 仅在 verify-domain-common 的全新 local.test 上下文里模拟玩家、模型和待修复楼层。
const assert = require('node:assert/strict');
const { load } = require('js-yaml');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const input = '进入雾海世界';
const world = '雾海世界';
const time = world + '·霜月3日 06:15';
const place = world + '·东港大厅';
const title = '雾中灯塔';
const currency = '雾海银铢';
const guild = '东港灯会';
const goals = ['取回东港灯芯', '点亮海岸灯塔'];
const objective = goals.join('，再') + '。';
const notice = '【主线·第一环：' + title + '】' + objective;
const story = [
  '你已进入雾海世界。叶青走进大厅。',
  '东港灯会的告示写明本地通用货币为' + currency + '。',
  '任务区域：' + place,
  '任务目标：' + notice,
  '任务奖励：乐园币 300',
].join('\n');
const reward = '乐园币 300';
const replace = (path, value) => ({ op: 'replace', path, value });
const ops = [
  replace('/世界/时间', time),
  replace('/世界/地点', place),
  replace('/世界/当地货币名', currency),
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
// 旧失败楼层沿用旧路径。新回复用同一个字典创建条目，再从下一轮变量表读回分配的编号。
const current = block([
  ...ops.map(op => op.path === '/新增任务/-' ? { ...op, path: '/任务/' + title } : op),
  { op: 'insert', path: '/势力/' + guild, value: {
    名称: guild, 类型: '行会', 规模: '小型', 实力等级: '一阶水手为主', 地盘: '东港码头', 首领: '灯会会长',
    核心成员: '三名守塔人', 势力关系: '港务署：友好', 对主角态度: 0, 目标: '恢复航路', 资源: '两艘快艇',
    状态: '修缮灯塔', 背景: '由守塔人组建', 资产: '码头与灯塔',
  } },
]);

function progress(stores) {
  const misc = read(stores, 'drpg-misc');
  const records = read(stores, 'drpg-worldrecord');
  const npcs = read(stores, 'drpg-npc').npcs ?? {};
  return {
    turn: misc.turnCount, world: misc.worldName, time: misc.worldTime, calendar: misc.paradiseTime,
    currency: misc.localCurrencyName, balance: misc.localCurrency,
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
  assert.equal(row.currency, currency);
  assert.equal(row.balance, 0);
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
  const expected = legacy ? original : current;
  const calls = [];
  const snapshots = [];
  let turn = 1;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-worldrecord', 'drpg-npc', 'drpg-items', 'drpg-player-evo'], progress, models: ['text'],
    settings: { storyConfig: { mode: 'local', autoSummary: false }, mvuGuardMode: legacy ? 'manual' : 'relaxed', mvuSeparate: split, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      const update = prompt.includes('【MVU 独立更新');
      calls.push([turn, update ? 'update' : 'story']);
      if (turn === 3) snapshots.push(prompt.match(/<status_current_variable>\n([\s\S]*?)\n<\/status_current_variable>/)?.[1]);
      const prose = turn === 1 ? '你在乐园大厅觉醒了天赋「回声」，等待传送。' : turn === 2 ? story : '你又看了一眼大厅里的告示。';
      const reply = turn === 1 ? block(openingHero()) : turn === 2 ? (legacy ? invalid : current) : block([]);
      return split ? (update ? reply : prose) : prose + reply;
    },
  });
  const { page, button, composer } = game;
  const latest = () => page.getByRole('button', { name: /MVU 代码/ }).last();
  async function checkCode() {
    const control = latest();
    if (await control.getAttribute('aria-expanded') !== 'true') await control.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').last().textContent(), expected);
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
      assert.match(await preview.textContent(), /雾海银铢/);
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
    turn = 3;
    await composer.fill('再看一眼东港灯会的告示与雾中灯塔任务。');
    await composer.press('Enter');
    await game.settled(turn);
    assert.equal(snapshots.length, split ? 2 : 1);
    for (const yaml of snapshots) {
      assert.ok(yaml, '重新加载后缺少行动前变量表');
      const data = load(yaml);
      assert.equal(data.世界.当地货币名, currency);
      assert.equal(data.世界.当地货币, 0);
      assert.ok(!Object.hasOwn(data, '新增任务') && !Object.hasOwn(data, '新增势力'));
      const tasks = Object.entries(data.任务);
      assert.equal(tasks.length, 1);
      assert.match(tasks[0][0], /^T_\d+$/);
      assert.equal(tasks[0][1].名称, title);
      // 精简协议在没有势力时省去空表。有势力时仍必须找到指定编号、名称和世界。
      const factions = Object.entries(data.势力 ?? {});
      assert.equal(factions.length, legacy ? 0 : 1);
      if (!legacy) {
        assert.match(factions[0][0], /^F\d+$/);
        assert.equal(factions[0][1].名称, guild);
        assert.equal(factions[0][1]._世界, world);
      }
    }
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'arrival, two goals, no payout, reload, next-turn currency and dictionaries', calls.length);
  } catch (error) {
    console.error(mode, turn, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /未应用|未更新|失败|未完成/.test(line)).slice(-6));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split', 'legacy']).catch(error => { console.error(error); process.exitCode = 1; });
