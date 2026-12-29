'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
const { openingHero, physician } = require('./verify-mvu-opening.cjs');
const { rerollInPlace } = require('./verify-reroll-ui.cjs');
// node scripts/verify-mvu-opening-reroll.cjs [joint|split]
// 仅用 local.test 的离线上下文。通过创角页面建立第一回合，不注入对话、回退点或快照。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const story = '医师叶青走进大厅。开局酬金已经打到了你的乐园币账户。';
const delta = value => ({ op: 'delta', path: '/主角/乐园币', value });
const award = (amount, hero = openingHero()) => '<UpdateVariable><Analysis>Opening pay.</Analysis><JSONPatch>' +
  JSON.stringify([...hero, delta(amount), { op: 'insert', path: '/新增NPC/-', value: physician }]) +
  '</JSONPatch></UpdateVariable>';
const broken = '<UpdateVariable><Analysis>Incomplete.</Analysis><JSONPatch>[' + JSON.stringify(delta(999)) + ',{"op":';

function progress(stores) {
  return {
    turn: read(stores, 'drpg-misc').turnCount,
    name: read(stores, 'drpg-player-evo').profile?.name,
    coins: read(stores, 'drpg-items').currency?.乐园币,
    people: Object.values(read(stores, 'drpg-npc').npcs ?? {}).map(n => [n.name, n.onScene]),
  };
}

async function scenario(browser, mode) {
  const split = mode === 'split';
  const calls = [], inputs = [], expected = split ? ['story', 'update'] : ['story'];
  let phase = 'opening', reply = award(13);
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-player-evo', 'drpg-items', 'drpg-npc'], models: ['text'], progress,
    settings: { mvuSeparate: split, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt, messages }) {
      const update = prompt.includes('【MVU 独立更新');
      calls.push(update ? 'update' : 'story');
      if (update) {
        inputs.push(messages.filter(m => m.role === 'user').at(-1)?.content);
        return reply;
      }
      return split ? story : story + '\n' + reply;
    },
  });
  const { page, button, composer } = game;
  const reroll = button('重 Roll MVU');
  const available = page.getByRole('button', { name: '重 Roll MVU', exact: true, disabled: false });
  const confirm = page.getByRole('dialog', { name: '重 Roll MVU' });
  const note = confirm.locator('textarea');
  const cancelled = '取消后不应出现的提醒';
  const reminder = '请核对叶青漏掉的银针和皮手套。';
  const latest = page.getByRole('button', { name: /MVU 代码/ }).last();

  function checkState(snapshot, original, coins) {
    assert.deepEqual(snapshot.chat, original.chat, '开局设定与原正文必须逐字保留');
    assert.equal(snapshot.chat.length, 2);
    // 滚动档可能保留同一回合的多个历史版本，只验证最新版本和所有快照的回合号。
    assert.ok(snapshot.rolls.every(s => s.turn === 1), '重算首轮不能创建额外回合');
    for (const state of [snapshot.live, snapshot.auto, snapshot.rolls.at(-1)]) {
      assert.deepEqual(state, { turn: 1, name: '秋林', coins, people: [['叶青', true]] });
    }
    assert.deepEqual(calls, expected, '每次确认只能有一条变量请求，不能重新生成正文');
    for (const input of inputs) {
      const [facts] = input.split('\n', 1);
      const payload = JSON.parse(facts);
      assert.ok(payload.本轮正文.includes(story));
      assert.doesNotMatch(payload.本轮正文, /JSONPatch|UpdateVariable/);
      assert.ok(!facts.includes(reminder), '提醒不能写入玩家行动或正文');
      assert.ok(!input.includes(cancelled), '已取消的提醒不能送往模型');
    }
  }

  async function checkCode(amount) {
    await openSettlement(page);
    assert.match(await latest.innerText(), /已应用/);
    if (await latest.getAttribute('aria-expanded') !== 'true') await latest.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').textContent(), award(amount));
    await latest.click();
  }

  async function ask(text = '') {
    await available.waitFor();
    await reroll.click();
    await confirm.waitFor();
    await note.waitFor();
    assert.equal(await note.inputValue(), '', '每次重算的提醒框应从空白开始');
    if (text) await note.fill(text);
    if (text === reminder) {
      const original = page.viewportSize();
      for (const width of [360, 1440]) {
        await page.setViewportSize({ width, height: width === 360 ? 640 : 960 });
        assert.ok(await confirm.evaluate(d => d.scrollWidth <= d.clientWidth), '提醒框不应横向溢出');
        if (process.env.ZS_CAPTURE) {
          require('node:fs').mkdirSync(process.env.ZS_CAPTURE, { recursive: true });
          await confirm.screenshot({ path: require('node:path').resolve(process.env.ZS_CAPTURE, '重算提醒-' + width + '.png') });
        }
      }
      await page.setViewportSize(original);
    }
    assert.deepEqual(calls, expected, '显示确认框时不能先发请求');
  }

  async function rerun(amount, original, text = '') {
    phase = 'reroll-' + amount;
    reply = award(amount);
    await ask(text);
    expected.push('update');
    const next = await rerollInPlace(composer, confirm.getByRole('button', { name: '确定', exact: true }),
      () => game.until(s => s.chat.length === 2 && s.live.coins === amount &&
        s.auto?.coins === amount && s.rolls.at(-1)?.coins === amount));
    await checkCode(amount);
    await available.waitFor();
    checkState(next, original, amount);
    const input = inputs.at(-1);
    assert.equal(input.split('【玩家提醒】').length - 1, text ? 1 : 0, '玩家提醒只随填写它的请求发送一次');
    assert.equal(input.split(reminder).length - 1, text ? 1 : 0);
    return next;
  }

  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    // 公共 start 从封面点击开始游戏，填写姓名、属性并确认创角。
    const first = await game.start('秋林');
    assert.deepEqual(first.chat.map(row => row[0]), ['user', 'assistant']);
    assert.ok(first.chat[0][1].includes('秋林'));
    assert.ok(first.chat[1][1].includes(story));
    checkState(first, first, 13);
    await checkCode(13);
    await ask(cancelled);
    await confirm.getByRole('button', { name: '取消', exact: true }).click();
    await available.waitFor();
    assert.deepEqual(calls, expected);
    assert.deepEqual(await game.current(), first);

    await rerun(29, first, reminder);
    const accepted = await rerun(41, first);
    phase = 'invalid';
    reply = broken;
    await ask();
    expected.push('update');
    await rerollInPlace(composer, confirm.getByRole('button', { name: '确定', exact: true }), async () => {
      await openSettlement(page);
      const failed = page.locator('pre[aria-label="重 Roll 未应用的 MVU 代码"]');
      assert.equal(await failed.textContent(), broken);
      await available.waitFor();
    });
    await checkCode(41);
    const rejected = await game.current();
    checkState(rejected, first, 41);
    assert.deepEqual(rejected, accepted, '截断更新不能改变上一版开局与存档');

    // 语法正确但缺天赋，进入首轮结算后才会被拒绝。必须原地恢复备份和再次重算的能力。
    phase = 'recover';
    reply = award(101, openingHero().filter(op => op.path !== '/天赋/-'));
    await ask();
    expected.push('update');
    await rerollInPlace(composer, confirm.getByRole('button', { name: '确定', exact: true }), async () => {
      await game.until(s => s.rolls.length > accepted.rolls.length && s.live.coins === 41);
      await openSettlement(page);
      await page.getByRole('status').filter({ hasText: /缺初始天赋/ }).first().waitFor();
      await available.waitFor();
      await checkCode(41);
    });
    checkState(await game.current(), first, 41);
    assert.match(inputs.at(-1), /第1次重算/);
    assert.doesNotMatch(inputs.at(-1), /第2次重算/);

    // 截断在回退前拒绝，缺天赋在重放时拒绝。恢复备份后两次诊断都应能用于下一次请求。
    await rerun(47, first);
    const feedback = inputs.at(-1);
    assert.match(feedback, /第1次重算[\s\S]*第2次重算[\s\S]*初始天赋/);
    assert.doesNotMatch(feedback, /Incomplete\.|Opening pay\./, '纠错提示不能复制旧代码');

    phase = 'manual-reload';
    await page.reload();
    await button('返回当前对话').click();
    await composer.waitFor();
    await checkCode(47);
    await available.waitFor();
    checkState(await game.current(), first, 47);
    await rerun(53, first);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'creation, cancellation, one-time note 13 → 29 → 41, two failures, history → 47, reload → 53', calls);
  } catch (error) {
    console.error(mode, phase, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /重 Roll|回退点|重算|失败|未应用|未完成|无法/.test(line)).slice(-9));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(error => { console.error(error); process.exitCode = 1; });
