'use strict';
// node scripts/verify-incoming-dm.cjs。隔离浏览器内只有模拟的正文和频道接口，正文不附通讯意图。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const examples = {
  交易: ['防水袋收不收？我多买了一捆。', '封口我试过了，泡了一宿也没漏。', '我想先看一只，怎么开价？', '单只十二，拿三只我抹个零。'],
  组队: ['跑过夜船吗？我们这趟还缺个人盯船尾。', '不下水。看见浮标就敲两下栏杆，别喊。', '几点出发？我得先去拿手套。', '十点半，东栈桥。你慢点，船长还没睡醒。'],
};

async function scenario(browser) {
  const calls = [];
  let sample;
  const { page, start, composer, settled, until, errors, close } = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-dm', 'drpg-npc', 'drpg-channel'],
    models: ['text', 'channel'],
    settings: { navGrouped: true, inlineComm: { on: false, everyN: 1 } },
    progress(stores) {
      return {
        turn: read(stores, 'drpg-misc').turnCount,
        threads: read(stores, 'drpg-dm').threads ?? {},
        npcs: Object.keys(read(stores, 'drpg-npc').npcs ?? {}),
        posts: read(stores, 'drpg-channel').messages?.length ?? 0,
      };
    },
    respond({ model, prompt }) {
      if (model === 'text') return '海雾散了，岸边响起了短促的汽笛声。';
      if (model !== 'channel') return '[]';
      calls.push(prompt);
      if (calls.length === 1) {
        const team = prompt.includes('话题：组队');
        sample = team ? examples.组队 : examples.交易;
        return '状态：有点困｜东栈桥｜捧着杯咖啡等船\n心声：' +
          (team ? '总不能又让我一个人盯两头吧。' : '再卖不出去，晚上还得背回去。') +
          '\n说：' + sample[0] + '\n说：' + sample[1];
      }
      return '说：' + sample[3];
    },
  });
  const nav = page.getByRole('navigation', { name: '游戏功能' });
  const inbox = nav.getByText('私信', { exact: true });
  const badge = nav.getByRole('button', { name: /^私信/ }).locator('.gn-unread');
  const panel = page.locator('[data-sheet="Dm"]');
  const toggle = panel.locator('button.dm-comm');
  async function setIncoming(on) {
    assert.equal(await toggle.getAttribute('aria-pressed'), String(!on));
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'), String(on));
    await panel.locator('[data-sheet-close]').click();
    await panel.waitFor({ state: 'hidden' });
  }
  async function advance(turn, action) {
    await composer.fill(action);
    await composer.press('Enter');
    return (await settled(turn)).live;
  }
  try {
    await start('林远');
    await advance(2, '到码头转一圈。');
    const before = await advance(3, '在岸边等雾散。');
    assert.deepEqual(before.npcs, []);
    assert.equal(before.posts, 0);
    assert.deepEqual(before.threads, {});
    assert.equal(calls.length, 0, '开关关闭时不应发起频道请求');
    await inbox.click();
    await panel.waitFor();
    await setIncoming(true);
    await advance(4, '在栈桥旁找个空位坐下。');
    const { live } = await until(s => Object.values(s.live.threads).some(t => t.unread));
    assert.equal(calls.length, 1);
    assert.match(calls[0], /话题：(交易|组队)/);
    assert.match(calls[0], /关系：初次联系/);
    assert.deepEqual(live.npcs, [], '初次来讯不应直接新建 NPC 档案');
    const [thread] = Object.values(live.threads);
    assert.deepEqual(Object.keys(live.threads), ['n:' + thread.targetName]);
    assert.notEqual(thread.targetName, '林远');
    assert.equal(thread.targetTag, '契约者');
    assert.equal(thread.unread, 2);
    assert.deepEqual(thread.messages.map(m => m.text), sample.slice(0, 2));
    assert.ok(thread.messages.every(m => m.from === 'npc' && m.replyTo === null && !m.deal));
    await badge.waitFor();
    assert.equal(await badge.innerText(), '2');
    await inbox.click();
    const log = panel.getByRole('log');
    await log.getByText(sample[1], { exact: true }).waitFor();
    await until(s => s.live.threads[thread.id]?.unread === 0);
    const input = panel.getByLabel('输入消息');
    await input.fill(sample[2]);
    await input.press('Enter');
    await log.getByText(sample[3], { exact: true }).waitFor();
    assert.equal(calls.length, 2);
    for (const line of sample.slice(0, 3)) assert.ok(calls[1].includes(line), '回信漏掉了上下文 ' + line);
    await page.evaluate(() => document.fonts.ready);
    const dir = resolve(process.env.ZS_CAPTURE || resolve(__dirname, '../.qa/dm'));
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: resolve(dir, '主动来讯.png'), animations: 'disabled' });
    await setIncoming(false);
    assert.equal(await badge.count(), 0);
    await advance(5, '起身整理背包。');
    await advance(6, '走到码头外。');
    const after = await advance(7, '看看远处的灯塔。');
    assert.equal(calls.length, 2, '再次关闭后不应继续来讯');
    assert.deepEqual(Object.keys(after.threads), [thread.id]);
    const saved = after.threads[thread.id];
    assert.equal(saved.unread, 0);
    assert.deepEqual(saved.messages.map(m => m.text), sample);
    assert.equal(saved.messages[3].replyTo, saved.messages[2].id);
    assert.deepEqual(errors, []);
    console.log('主动来讯检查通过。已验证开关、无名单时首次联系、导航未读、打开清零和原会话回复。');
  } catch (error) {
    console.error('频道调用次数', calls.length, errors, (await page.locator('body').innerText()).slice(-500));
    throw error;
  } finally { await close(); }
}

run(scenario, ['incoming']).catch(error => { console.error(error); process.exitCode = 1; });
