'use strict';
// 只在独立 Chrome 上下文中模拟输入法、延迟读图和回退点写入。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const requests = [];
  const { page, composer, button, start, current, settled, errors, close } = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'], progress: s => ({ turn: read(s, 'drpg-misc').turnCount }),
    respond({ messages }) {
      requests.push(messages);
      return '灯塔已记录第' + requests.length + '次信号，岸上的灯光渐渐亮起。';
    },
  });
  const action = '向灯塔发送信号';
  const send = button('发送行动');
  try {
    const initial = await start('灯塔守望者');
    await composer.fill(action);
    if (mode === 'keyboard') {
      for (const input of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
        await composer.evaluate((el, options) => {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options }));
        }, input);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await composer.inputValue(), action);
        assert.deepEqual(await current(), initial);
        assert.equal(requests.length, 1);
      }
      await composer.press('Shift+Enter');
      assert.equal(await composer.inputValue(), action + '\n');
      await composer.press('Enter');
    } else if (mode === 'image') {
      await page.setViewportSize({ width: 320, height: 640 });
      await composer.evaluate(async el => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 12;
        const file = await new Promise(resolve => canvas.toBlob(resolve));
        const read = FileReader.prototype.readAsDataURL;
        FileReader.prototype.readAsDataURL = function (blob) {
          FileReader.prototype.readAsDataURL = read;
          window.finishImage = () => read.call(this, blob);
        };
        const data = new DataTransfer();
        data.items.add(new File([file], 'light.png', { type: 'image/png' }));
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await page.getByText(/正在处理图片/).waitFor();
      assert.equal(await send.isDisabled(), true);
      await composer.press('Enter');
      assert.deepEqual(await current(), initial);
      assert.equal(requests.length, 1);
      await page.evaluate(() => window.finishImage());
      await page.getByAltText('待发送图片').waitFor();
      await send.click();
    } else if (mode === 'draft') {
      // 固定回退点正在写入时改写输入，再输入完全相同的行动。应保留这一份新草稿。
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, ...args) {
          const result = put.call(this, value, ...args);
          if (this.name === 'slots' && value.id === 'undo-point') {
            IDBObjectStore.prototype.put = put;
            let waiting = true;
            const deadline = performance.now() + 10000;
            window.finishPoint = () => { waiting = false; };
            const delay = () => {
              if (waiting && performance.now() < deadline) this.getKey('undo-point').onsuccess = delay;
            };
            delay();
          }
          return result;
        };
      });
      await composer.press('Enter');
      await page.waitForFunction(() => !!window.finishPoint);
      try {
        await composer.fill('准备再次发信');
        await composer.fill(action);
        await composer.press('Enter');
        assert.equal(requests.length, 1);
      } finally { await page.evaluate(() => window.finishPoint()); }
    } else {
      await page.locator('button[title="编辑这段正文"]').last().click();
      await composer.press('Enter');
      await page.getByText(/请先保存或取消当前楼层的编辑/).waitFor();
      assert.deepEqual(await current(), initial);
      assert.equal(await composer.inputValue(), action);
      await button(/取消/).click();
      await send.click();
    }
    const state = await settled(2);
    assert.deepEqual(state.chat.slice(0, 2), initial.chat);
    assert.deepEqual(state.chat[2], ['user', action]);
    assert.equal(requests.length, 2);
    assert.equal((JSON.stringify(requests[1]).match(/"type":"image_url"/g) ?? []).length, mode === 'image' ? 1 : 0);
    assert.equal(await composer.inputValue(), mode === 'draft' ? action : '');
    assert.equal(await page.getByAltText('待发送图片').count(), 0);
    assert.deepEqual(state.rolls.map(r => r.turn), [1, 2]);
    assert.deepEqual(errors, []);
    console.log('COMPOSER', mode, 'OK');
  } finally { await close(); }
}

run(scenario, ['keyboard', 'image', 'draft', 'edit']).catch(error => { console.error(error); process.exitCode = 1; });
