'use strict';
// node scripts/verify-turn-reviews.cjs。隔离浏览器，检定与正文均不外发。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser) {
  const stories = [];
  const { page, composer, current, start, settled, errors, close } = await openGame(browser, {
    keys: ['drpg-misc'], progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount }),
    models: ['text'],
    dice: { enabled: true, autoMode: true, tabletop: true, tableManual: true, mode: 'd20',
      judgeMode: 'frontend', diceReview: true, animMs: 10 },
    async respond({ messages }) {
      stories.push(messages);
      return stories.length === 1 ? '雾港旧灯塔已经熄灭。' : '你将灯芯翻转，点亮了塔灯。';
    },
  });
  try {
    const opening = await start('雾港守灯人');
    const action = '调查雾港灯芯上的线索 🎲[力量:普通]';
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
    const desk = page.getByRole('dialog', { name: '本回合检定' });
    const roll = desk.getByRole('button', { name: '掷出 D20' });
    const cancel = desk.getByRole('button', { name: '取消行动' });
    const acceptDice = desk.getByRole('button', { name: '确认并续写' });
    const history = async () => read({ dice: await page.evaluate(() => localStorage.getItem('drpg-dice')) }, 'dice').history ?? [];
    await roll.waitFor();
    await desk.getByText('调查', { exact: true }).waitFor();
    assert.equal(await acceptDice.count(), 0);
    await cancel.click();
    await desk.waitFor({ state: 'hidden' });
    assert.equal(await composer.inputValue(), action);
    await attachment.waitFor();
    assert.equal(stories.length, 1);
    assert.deepEqual(await history(), [], '掷骰前取消不写入检定记录');
    assert.deepEqual(await current(), opening);

    await composer.press('Enter');
    await roll.evaluate(el => { el.click(); el.click(); });
    await acceptDice.waitFor();
    assert.equal(await roll.count(), 0);
    assert.equal(await cancel.count(), 0);
    assert.equal(await desk.locator('textarea').count(), 0, '检定结果不可编辑');
    assert.equal(await desk.getByRole('button', { name: /重掷/ }).count(), 0);
    const faces = await desk.locator('.tp-ledger b').allTextContents();
    assert.equal(faces.length, 1, '双击只消耗一枚 D20');
    const face = Number(faces[0]);
    assert.ok(Number.isInteger(face) && face >= 1 && face <= 20);
    await page.keyboard.press('Escape');
    assert.ok(await acceptDice.isVisible(), '投出后不得取消并反复重投');
    await acceptDice.evaluate(el => { el.click(); el.click(); });
    const result = await settled(2);
    assert.equal(result.undo?.turn, 1);
    assert.deepEqual(result.chat[2], ['user', action]);
    assert.equal(stories.length, 2);
    const records = await history();
    assert.equal(records.length, 1, '重复确认只提交一张卡');
    assert.deepEqual(records[0].dice, [face]);
    const request = stories[1];
    const raw = JSON.stringify(request);
    assert.equal(raw.split(action).length - 1, 1, action);
    const parts = request.findLast(m => m.role === 'user').content;
    assert.ok(Array.isArray(parts), '正文保留图片');
    const blocks = parts.filter(p => p.type === 'text').flatMap(p => p.text.match(/<检定结果>[\s\S]*?<\/检定结果>/g) ?? []);
    assert.equal(blocks.length, 1, '每次请求都只注入一份检定');
    assert.ok(blocks[0].includes('P1=' + face + '\n'), '提示中的骰点与盲掷台不一致');
    const urls = parts.filter(p => p.type === 'image_url').map(p => p.image_url.url);
    assert.equal(urls.length, 1);
    assert.deepEqual(errors, []);
    assert.ok(urls[0].startsWith('data:image/'));
    console.log('TURN REVIEWS OK', '投前撤销、投后锁定，带图确认只提交一次');
  } catch (error) {
    console.error('正文', stories.length, errors);
    throw error;
  } finally { await close(); }
}
run(scenario, ['review']).catch(error => { console.error(error); process.exitCode = 1; });
