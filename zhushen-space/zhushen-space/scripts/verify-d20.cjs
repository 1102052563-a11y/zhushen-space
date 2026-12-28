'use strict';
// 在主版游戏里依次点击真实选项、确认掷骰、发送免检路线。浏览器隔离，模型由本地桩应答。
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser) {
  const requests = [];
  const { page, button, composer, start, settled, errors, close } = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-dice'],
    progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount,
      rolls: (read(stores, 'drpg-dice').history ?? []).length }),
    models: ['text'],
    async respond({ prompt }) {
      requests.push(prompt);
      return [
        '暮色笼罩港口，哨兵正转向灯塔。\n<dnd-check>\n主角 | 隐匿 | DC 14 | 优势 | 借雨声潜行绕过哨兵\n主角 | 对话 | 无 | 普通 | 询问下一班渡船时间\n</dnd-check>',
        '雨停了，渡船已靠岸。\n<dnd-check>\n主角 | 游说 | DC 16 | 普通 | 说服船夫载我渡河\n主角 | 行动 | 无 | 普通 | 按原价付钱买票\n</dnd-check>',
        '船夫把船票交给了你。',
      ][requests.length - 1] ?? '等候渡船。';
    },
  });
  const shot = async name => {
    if (process.env.ZS_QA) await page.screenshot({ path: join(process.env.ZS_QA, name + '.png') });
  };
  try {
    await page.addInitScript(() => {
      if (window === top && location.origin === 'https://local.test') {
        localStorage.setItem('drpg-dice', JSON.stringify({ version: 0, state: {
          settings: { enabled: true, autoMode: true, tabletop: true, tableManual: true, mode: 'd20', judgeMode: 'frontend' },
        } }));
      }
    });
    const first = await start('港口旅人');
    assert.equal(first.live.rolls, 0);
    assert(!first.chat[1][1].includes('<dnd-check>'));
    const choice = button(/借雨声潜行绕过哨兵/);
    await choice.waitFor();
    await shot('行动选项');
    await choice.click();
    assert.equal(await composer.inputValue(), '主角：借雨声潜行绕过哨兵');
    await composer.press('Enter');
    const modal = page.locator('[data-sheet="DiceReview"]');
    await modal.waitFor();
    assert.match(await modal.innerText(), /DC 14/);
    assert.match(await modal.innerText(), /优势/);
    assert.equal(requests.length, 1);
    await shot('出点前');
    await button('掷出 D20').click();
    await page.locator('.tp-ledger').first().waitFor();
    assert.equal(await modal.locator('.tp-ledger span').count(), 2);
    await page.keyboard.press('Escape');
    assert.equal(await modal.isVisible(),true);
    assert.equal(requests.length, 1);
    await shot('掷骰结果');
    await button('确认并续写').click();
    const second = await settled(2);
    assert.equal(second.live.rolls, 1);
    assert.equal(requests.length, 2);
    assert.match(requests[1], /系统盲骰仲裁最终裁决/);
    assert.match(requests[1], /P1=\d+ P2=\d+/);
    assert.equal(requests[1].split('系统盲骰仲裁最终裁决').length, 2);
    assert(!second.chat[2][1].includes('检定结果'));
    await button(/按原价付钱买票/).click();
    await composer.press('Enter');
    const third = await settled(3);
    assert.equal(requests.length, 3);
    assert.match(requests[2], /直接成功/);
    assert.equal(third.live.rolls, 2);
    assert.equal(await modal.count(), 0);
    assert.deepEqual(errors, []);
    await shot('主版实战');
    console.log('D20 主版对话通过，已覆盖候选、草稿、优势双骰、确认前不发请求、结果一次注入、免检和历史。');
  } catch (e) {
    await shot('异常');
    console.error('page:', (await page.locator('body').innerText()).slice(-620), errors, requests.length);
    throw e;
  } finally { await close(); }
}

run(scenario, ['story']).catch(e => { console.error(e); process.exitCode = 1; });
