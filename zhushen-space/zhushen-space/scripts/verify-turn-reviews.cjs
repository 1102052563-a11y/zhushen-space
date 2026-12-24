'use strict';
// node scripts/verify-turn-reviews.cjs。隔离浏览器，检定、细纲与正文均不外发。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser) {
  const outlines = [], stories = [];
  const { page, button, composer, current, start, settled, deliver, errors, close } = await openGame(browser, {
    keys: ['drpg-misc'], progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount }),
    models: ['text', 'outline'], settings: { outlineEnabled: true }, delayed: '"outline"',
    async respond({ model, messages, gate }) {
      if (model === 'outline') {
        outlines.push(messages);
        if (outlines.length === 1) { await gate; return '迟到的废稿'; }
        return outlines.length === 2 ? '首份待改稿' : '新生成的细纲';
      }
      stories.push(messages);
      return stories.length === 1 ? '雾港旧灯塔已经熄灭。' : '你将灯芯翻转，点亮了塔灯。';
    },
  });
  try {
    await page.addInitScript(() => {
      if (window === top && location.origin === 'https://local.test') {
        localStorage.setItem('drpg-dice', JSON.stringify({ version: 0, state: {
          settings: { enabled: true, autoMode: true, diceReview: true, animMs: 10 },
        } }));
      }
    });
    const opening = await start('雾港守灯人');
    const confirm = button(/确认并生成正文/);
    const pending = page.waitForRequest(request => request.method() === 'POST' && request.postDataJSON().model === 'outline');
    const discarded = '在雾港等天明';
    await composer.fill(discarded);
    await composer.press('Enter');
    await pending;
    await confirm.waitFor();
    await page.keyboard.press('Escape');
    await confirm.waitFor({ state: 'hidden' });
    await deliver();
    assert.equal(await composer.inputValue(), discarded);
    assert.deepEqual(await current(), opening, '取消和迟到的细纲均不能落楼或改写回退点');

    const action = '观察雾港灯芯 🎲[力量:普通]';
    await composer.fill(action);
    await composer.evaluate(async el => {
      const board = document.createElement('canvas');
      board.width = board.height = 12;
      board.getContext('2d').fillRect(0, 0, 8, 6);
      const image = await new Promise(resolve => board.toBlob(resolve));
      const data = new DataTransfer();
      data.items.add(new File([image], 'lamp.png', { type: 'image/png' }));
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    const attachment = page.locator('button[title="移除这张图片"]');
    await attachment.waitFor();
    await composer.press('Enter');
    const acceptDice = button(/确认并写正文/);
    await acceptDice.waitFor();
    await button(/取消（作废本回合）/).click();
    await acceptDice.waitFor({ state: 'hidden' });
    assert.equal(await composer.inputValue(), action);
    await attachment.waitFor();
    assert.equal(outlines.length, 1);
    assert.deepEqual(await current(), opening);

    await composer.press('Enter');
    await button('🎲 重掷').click();
    await acceptDice.click({ trial: true });
    const edited = '<检定结果>灯芯判定已审核</检定结果>';
    await page.locator('div').filter({ has: page.getByRole('heading', { name: /本回合检定/ }) })
      .filter({ has: acceptDice }).last().locator('textarea').fill(edited);
    await acceptDice.click();
    const draft = page.getByPlaceholder(/内容将在这里生成/);
    await confirm.click({ trial: true });
    assert.equal(await draft.inputValue(), '首份待改稿');
    await button('🔄 重新生成').evaluate(el => { el.click(); el.click(); });
    await confirm.click({ trial: true });
    assert.equal(await draft.inputValue(), '新生成的细纲');
    assert.equal(outlines.length, 3);
    assert.deepEqual(await current(), opening);
    await draft.fill('改稿点灯一次');
    await confirm.evaluate(el => { el.click(); el.click(); });
    const result = await settled(2);
    assert.equal(result.undo?.turn, 1);
    assert.deepEqual(result.chat[2], ['user', action]);
    assert.equal(stories.length, 2);
    const pictures = [...outlines.slice(1), stories[1]].map(request => {
      const raw = JSON.stringify(request);
      for (const token of [action, edited]) assert.equal(raw.split(token).length - 1, 1, token);
      assert.ok(!raw.includes(discarded));
      const parts = request.findLast(m => m.role === 'user').content;
      assert.ok(Array.isArray(parts), '生成细纲、重新生成和正文都需保留图片');
      const urls = parts.filter(p => p.type === 'image_url').map(p => p.image_url.url);
      assert.equal(urls.length, 1);
      return urls[0];
    });
    assert.ok(pictures[0].startsWith('data:image/'));
    assert.equal(new Set(pictures).size, 1);
    assert.match(JSON.stringify(stories[1]), /改稿点灯一次/);

    // 审核稿已加载，收起弹窗后继续修改下一条行动。全局停止应保留正在编辑的行动。
    await composer.fill('走过雾港拱桥');
    await composer.press('Enter');
    await confirm.click({ trial: true });
    await draft.fill('即将取消的手改稿');
    await page.locator('button[title^="收起：缩成顶部小条"]').click();
    const revised = '回到雾港小屋';
    await composer.fill(revised);
    await page.locator('button[title^="停止正在进行的全部变量"]').click();
    await button(/⤢ 展开/).waitFor({ state: 'hidden' });
    assert.equal(await composer.inputValue(), revised);
    await composer.press('Enter');
    await confirm.click({ trial: true });
    assert.equal(await draft.inputValue(), '新生成的细纲');
    await page.keyboard.press('Escape');
    await confirm.waitFor({ state: 'hidden' });
    assert.equal(await composer.inputValue(), revised);
    assert.equal(outlines.length, 5);
    assert.equal(stories.length, 2);
    assert.deepEqual(await current(), result);
    assert.deepEqual(errors, []);
    console.log('TURN REVIEWS OK', '细纲取消 → 检定取消和重掷 → 带图重新生成 → 编辑确认 → 全局停止后重开，仅提交一次');
  } catch (error) {
    console.error('细纲', outlines.length, '正文', stories.length, errors);
    throw error;
  } finally { await close(); }
}
run(scenario, ['review']).catch(error => { console.error(error); process.exitCode = 1; });
