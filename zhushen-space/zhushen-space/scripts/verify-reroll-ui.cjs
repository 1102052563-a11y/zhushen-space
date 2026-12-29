'use strict';
const assert = require('node:assert/strict');

// 只看结算后的截图会漏掉短暂的主菜单或空楼层。逐帧检查，直到本次结果确实落地。
async function rerollInPlace(composer, confirm, settled, replacement) {
  const page = composer.page();
  await composer.evaluate((input, replacement) => {
    const visible = element => element?.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const latest = () => document.querySelector('.last_mes .narrative-content');
    const original = latest()?.innerText.trim();
    if (!original) throw Error('重 Roll 前缺少末楼正文');
    let failure, frame;
    function check() {
      const row = latest();
      const text = row?.innerText.trim();
      if (visible(document.querySelector('nav[aria-label="主菜单"]'))) failure = '重 Roll 期间闪回主菜单';
      else if (!input.isConnected || !visible(input)) failure = '重 Roll 期间原输入框被卸载或隐藏';
      else if (!visible(row) || !text) failure = '重 Roll 期间末楼正文闪空';
      else if (text !== original && !(replacement && text.includes(replacement))) failure = '新回复出现前原正文被替换';
      if (!failure) frame = requestAnimationFrame(check);
    }
    check();
    window.__finishRerollCheck = () => {
      cancelAnimationFrame(frame);
      delete window.__finishRerollCheck;
      return failure ?? null;
    };
  }, replacement);
  try {
    await confirm.click();
    return await settled();
  } finally {
    const failure = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(resolve));
      return window.__finishRerollCheck ? window.__finishRerollCheck() : '重 Roll 触发整页刷新';
    });
    assert.equal(failure, null, failure);
  }
}

module.exports = { rerollInPlace };
