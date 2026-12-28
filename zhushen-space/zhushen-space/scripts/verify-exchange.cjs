'use strict';
// 仅在 verify-mp-local.cjs 的两个新建浏览器上下文中运行，支持 dist（无需导出测试入口）。
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const locals = [
  { id: 'I_B1_901', name: '雾港短刀', category: '武器', quantity: 2, effect: '锋利' },
  { id: 'I_B1_902', name: '灯塔护腕', category: '防具', quantity: 1, effect: '格挡' },
];
const box = page => page.locator('[data-sheet="Multiplayer"] .mp-exchange');
const button = (p, name) => box(p).getByRole('button', { name, exact: true });

async function seed(host, guest) {
  await Promise.all([host, guest].map(async (page, index) => {
    const nickname = await page.getByLabel('你的称呼').inputValue();
    // 在刷新后的首次应用启动前放入测试装备，避免和上一页面 pagehide 写入相互覆盖。
    await page.addInitScript(({ origin, item }) => {
      if (location.origin !== origin || window !== top || sessionStorage.getItem('exchange-seeded')) return;
      sessionStorage.setItem('exchange-seeded', '1');
      const doc = JSON.parse(localStorage.getItem('drpg-items') || '{"version":0,"state":{}}');
      const base = { equipped:false, tags:[], gradeDesc:'蓝色', addedAt:Date.now(), ...item };
      doc.state.items = [...(doc.state.items || []), base,
        { ...base, id:'I_B1_910', name:'锁定装备', locked:true },
        { ...base, id:'I_B1_911', name:'补给包', category:'消耗品' }];
      localStorage.setItem('drpg-items', JSON.stringify(doc));
      localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf:1, v:'1', t:Date.now() }));
    }, { origin:new URL(page.url()).origin, item:locals[index] });
    await page.reload({ waitUntil:'domcontentloaded' });
    const resume = page.getByRole('button', { name:'返回当前对话' });
    const composer = page.getByPlaceholder(/^在此输入你的行动/);
    await composer.or(resume).first().waitFor();
    if (await resume.isVisible()) await resume.click();
    await composer.waitFor();
    await page.getByRole('button', { name:/联机/ }).first().click();
    await page.getByLabel('你的称呼').fill(nickname);
  }));
}

async function verifyBag(page, original, counterpart, borrowed) {
  await page.waitForFunction(({ original, counterpart, borrowed }) => {
    const s = JSON.parse(localStorage.getItem('drpg-items')).state;
    const mine = s.items.filter(i => i.name === original.name);
    const theirs = s.items.filter(i => i.name === counterpart.name);
    return borrowed
      ? !mine.length && theirs.length === 1 && theirs[0].locked && theirs[0].quantity === counterpart.quantity &&
          theirs[0].id.includes('__mp_loan_') && s.mpLoan?.original.id === original.id
      : !theirs.length && !s.mpLoan && mine.length === 1 && mine[0].id === original.id && mine[0].quantity === original.quantity;
  }, { original, counterpart, borrowed });
}

async function verifyExchange(host, guest) {
  const pages = [host, guest];
  const bags = borrowed => Promise.all(pages.map((p, i) => verifyBag(p, locals[i], locals[1-i], borrowed)));
  const pick = async (p, i) => {
    const select = box(p).getByLabel('借出装备');
    await select.selectOption(locals[i].id);
    assert.doesNotMatch(await select.innerText(), /补给包|锁定装备/);
  };
  await button(host, '发起互借').click();
  await pick(host, 0);
  await button(host, '发送邀请').click();
  await button(guest, '拒绝互借').click();
  await box(host).getByText(/拒绝了互借/).waitFor();
  const previous = host.getByRole('button', { name:/拒绝了互借/ });
  if (await previous.isVisible()) await previous.click();
  await bags(false);
  const exchange = async () => {
    await button(host, '发送邀请').click();
    await pick(guest, 1);
    await button(guest, '提交报价').click();
    await button(host, '确认互借').click();
    await button(host, '等待对方确认').waitFor();
    await bags(false);
    const text = await box(guest).innerText();
    assert.match(text, /雾港短刀 × 2/);
    assert.match(text, /灯塔护腕 × 1/);
    await button(guest, '确认互借').click();
    await Promise.all(pages.map(p => button(p, '归还装备').waitFor()));
    await bags(true);
  };
  await exchange();
  await box(host).scrollIntoViewIfNeeded();
  await host.screenshot({ path: resolve(__dirname, '../../../联机工具/验证记录/互借-双向成交.png') });
  await button(guest, '归还装备').click();
  await Promise.all(pages.map(p => box(p).getByText(/已归还双方装备/).waitFor()));
  await bags(false);
  console.log('PASS 双端互借拒绝、整组双向报价、确认后临时换包、任一方归还原件');
  await exchange();
  await guest.evaluate(() => window.roomLink.close());
  await box(host).getByText(/队友已离线|队友已断线|队友重新连接/).waitFor();
  await bags(false);
  await guest.waitForFunction(() => window.roomLink?.readyState === WebSocket.OPEN);
  await button(guest, '发起互借').waitFor();
  await bags(false);
  console.log('PASS 成交后客端断线，双方原件自动归还，重连未重复入账');
}

module.exports = verifyExchange;
module.exports.seed = seed;
