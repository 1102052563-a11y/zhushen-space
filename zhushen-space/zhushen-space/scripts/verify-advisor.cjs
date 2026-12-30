'use strict';
// node scripts/verify-advisor.cjs [normal|joint|split]。截图设 ZS_ADVISOR_SCREENSHOTS=1。
// 只使用本地构建、临时存档和模拟接口。故意让一次请求在停止后才返回。
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { mkdirSync } = require('node:fs');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openingHero } = require('./verify-mvu-opening.cjs');

const opening = '雨幕遮住了北港的信号灯，最后一班渡船还没靠岸。';
const question = '帮我设计一条与渡船有关的支线，尽量避开战斗。';
const answer = '先从灯塔查起。守塔人失踪，码头的旧航线图也许能解释渡船为什么迟到。';
const quest = { name: '失落的航标', desc: '在涨潮前找到北港的信号灯', reward: '航线图' };
const followup = '有什么线索值得先查？';
const clue = '先核对浮标的编号。';
const stop = '我想把这条支线改成三环。';
const late = '已取消的回复不应出现';
const action = '沿着防波堤前往灯塔。';

function progress(stores) {
  const misc = read(stores, 'drpg-misc');
  const advisor = read(stores, 'drpg-advisor');
  return {
    turn: misc.turnCount,
    world: { tasks: misc.tasks, threads: misc.storyThreads, dates: read(stores, 'drpg-calendar').items },
    msgs: advisor.msgs ?? [], draft: advisor.draft ?? '',
  };
}

async function scenario(browser, mode) {
  const requests = [], main = [];
  const mvu = mode !== 'normal', separate = mode === 'split';
  const updates = [];
  const patch = round => '<UpdateVariable><Analysis>Recorded facts</Analysis><JSONPatch>' +
    JSON.stringify(round === 1 ? openingHero() : []) + '</JSONPatch></UpdateVariable>';
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-calendar', 'drpg-advisor'], models: ['text', 'advisor'], progress,
    settings: { mvuSeparate: separate, mvuBreak: { strategy: 'off', randomHeader: false } },
    delayed: stop,
    async respond({ model, prompt, messages, gate }) {
      if (model === 'text') {
        if (separate && prompt.includes('【MVU 独立更新')) { updates.push(prompt); return patch(updates.length); }
        main.push(prompt);
        return (main.length === 1 ? opening : '灯塔的门半掩着。') + (mvu && !separate ? patch(main.length) : '');
      }
      if (model !== 'advisor') return '[]';
      requests.push(messages);
      if (prompt.includes(stop)) { await gate; return late; }
      if (prompt.includes(followup)) return clue;
      return answer + '\n<proposal kind="quest">' + JSON.stringify(quest) + '</proposal>';
    },
  });
  const { page, start, composer, current, until, settled, deliver, errors, close } = game;
  const sheet = page.locator('[data-sheet="Advisor"]');
  const input = sheet.locator('textarea');
  const button = name => sheet.getByRole('button', { name, exact: true });
  const closePanel = async () => {
    await sheet.locator('[data-sheet-close]').click();
    await sheet.waitFor({ state: 'hidden' });
  };
  async function checkLayout(name) {
    await page.evaluate(() => document.fonts.ready);
    const fits = await sheet.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 &&
        el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1 &&
        [...el.querySelectorAll('textarea,button')].every(node => {
          const box = node.getBoundingClientRect();
          return box.left >= 0 && box.right <= innerWidth + 1;
        });
    });
    assert.ok(fits, name + '参谋面板溢出');
    if (mode === 'joint' && process.env.ZS_ADVISOR_SCREENSHOTS === '1') {
      const dir = resolve(process.env.ZS_ADVISOR_QA || resolve(__dirname, '../.qa/advisor'));
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: resolve(dir, '参谋-' + name + '.png'), animations: 'disabled' });
    }
  }

  try {
    if (mvu) await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const first = await start('远舟');
    await composer.fill(action);
    await page.getByRole('navigation', { name: '游戏功能' }).getByText('参谋', { exact: true }).click();
    await sheet.waitFor();
    await checkLayout('首页');
    await button('设计支线').click();
    assert.match(await input.inputValue(), /支线/);
    assert.equal(requests.length, 0, '常用问题只应填入草稿');
    await input.fill(question);
    await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
    assert.equal(await input.inputValue(), question);
    await closePanel();
    assert.equal(await composer.inputValue(), action);
    await page.keyboard.press('Control+k');
    const search = page.getByPlaceholder(/^跳转到面板/);
    await search.fill('canmou');
    await search.press('Enter');
    assert.equal(await input.inputValue(), question, '重开应恢复独立草稿');
    await button('发送').click();
    await button('应用').waitFor();
    assert.equal(requests.length, 1);
    assert.ok(requests[0].some(m => m.content.includes(opening)), '参谋没有读取最近正文');
    assert.deepEqual((await current()).live.world, first.live.world, '收到提案不应写入');
    await checkLayout('桌面');
    await page.setViewportSize({ width: 360, height: 760 });
    await checkLayout('手机');
    await button('让参谋调整').click();
    assert.ok((await input.inputValue()).includes(quest.name));
    await input.fill('');
    await button('应用').click();
    await button('确认应用').waitFor();
    assert.deepEqual((await current()).live.world, first.live.world, '尚未确认就写入');
    await button('确认应用').evaluate(el => { el.click(); el.click(); });
    await sheet.getByText(/已应用/).first().waitFor();
    const accepted = await until(s => s.live.msgs.some(m => m.applied?.includes(0)));
    assert.equal(accepted.live.world.tasks.filter(t => t.name === quest.name).length, 1, '连点不得重复写入');
    assert.deepEqual(accepted.live.world.threads, first.live.world.threads);
    assert.deepEqual(accepted.live.world.dates, first.live.world.dates);
    await sheet.getByRole('button', { name: /参考资料/ }).click();
    await sheet.getByRole('checkbox', { name: /附带最近行动和正文/ }).uncheck();
    await input.fill(followup);
    await input.press('Enter');
    await sheet.getByText(clue).first().waitFor();
    assert.equal(requests.length, 2);
    assert.ok(!requests[1].some(m => m.content.includes(opening)), '取消附带正文后仍在发送');
    assert.ok(requests[1].some(m => m.content.includes(quest.name)), '追问缺少已采纳的任务');
    assert.ok(requests[1].some(m => m.role === 'assistant' && m.content.includes(answer)), '追问缺少上轮回答');
    assert.ok(!requests[1].some(m => m.role === 'assistant' && m.content.includes('<proposal')), '重复发送了旧卡原文');
    await input.fill(stop);
    await button('发送').click();
    await until(() => requests.length === 3);
    await button('停止').click();
    await deliver();
    await button('发送').waitFor();
    assert.equal(await input.inputValue(), stop, '停止后应恢复问题');
    const stopped = await current();
    assert.deepEqual(stopped.live.msgs.map(m => m.role), ['user', 'assistant', 'user', 'assistant']);
    assert.ok(!stopped.live.msgs.some(m => m.content.includes(late)), '取消后仍收到了迟到回复');
    assert.deepEqual(stopped.live.world, accepted.live.world);
    assert.equal(stopped.live.turn, 1);
    assert.deepEqual(stopped.chat, first.chat);
    await closePanel();
    await page.setViewportSize({ width: 1440, height: 960 });
    assert.equal(await composer.inputValue(), action);
    await composer.press('Enter');
    const second = await settled(2);
    assert.equal(main.length, 2);
    assert.equal(updates.length, separate ? 2 : 0);
    for (const text of [question, answer, followup, clue, stop, late])
      assert.ok(!main[1].includes(text) && !updates.some(prompt => prompt.includes(text)), '局外对话进入了正文或变量提示');
    assert.deepEqual(second.auto.msgs, stopped.live.msgs, '自动存档未保留会话');
    const back = await game.rollback(1);
    assert.deepEqual(back.live.msgs, stopped.live.msgs, '回退丢失了参谋会话');
    assert.deepEqual(back.live.world, accepted.live.world, '回退丢失了已确认的提案');
    assert.deepEqual(errors, []);
    console.log('ADVISOR', mode, 'OK · 入口、草稿、提案确认、追问、停止、正文隔离、自动存档、回退、360px');
  } catch (error) {
    console.error(mode, requests.length, errors, (await page.locator('body').innerText()).slice(-850));
    throw error;
  } finally { await close(); }
}

run(scenario, ['normal', 'joint', 'split']).catch(error => { console.error(error); process.exitCode = 1; });
