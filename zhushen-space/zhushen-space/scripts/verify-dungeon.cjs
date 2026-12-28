'use strict';
const assert = require('node:assert/strict');
const { resolve } = require('node:path');

module.exports = async function verifyDungeon(host, guest) {
  const room = p => p.locator('[data-sheet="Multiplayer"]');
  const muster = p => room(p).getByRole('region', { name:'副本集结' });
  const button = (p, name) => muster(p).getByRole('button', { name, exact:true });
  const select = id => room(host).locator('button[data-encounter="' + id + '"]').click();
  const started = () => button(host, '全队开战');
  const waitReady = async n => {
    await Promise.all([host, guest].map(p => muster(p).getByText('队友就绪 ' + n + '/1', { exact:true }).waitFor()));
    assert.equal(await started().isEnabled(), n === 1, '成员确认与开战权限应同步变化');
  };
  const capture = name => resolve(__dirname, '../../../联机工具/验证记录/' + name + '.png');

  await room(host).getByRole('button', { name:/巴卡尔/ }).click();
  await room(guest).getByText(/巴卡尔攻坚战/).first().waitFor();
  assert.equal(await room(host).locator('button[data-encounter="bakal"]').count(), 0, '血锁期间不能集结本体');
  await select('ice');
  await waitReady(0);
  await button(guest, '准备').click();
  await waitReady(1);
  await button(guest, '取消准备').click();
  await waitReady(0);
  await button(guest, '准备').click();
  await waitReady(1);

  await select('poison');
  await muster(guest).getByText(/毒龙/).first().waitFor();
  await waitReady(0);
  await button(host, '取消集结').click();
  await muster(guest).waitFor({state:'hidden'});
  console.log('PASS 血锁、准备、撤销、改选与取消集结');

  await select('stun');
  await waitReady(0);
  await button(guest, '准备').click();
  await waitReady(1);
  await guest.evaluate(() => window.roomLink.close());
  await muster(host).getByText('等待重连', {exact:true}).waitFor();
  assert.equal(await started().isEnabled(), false, '掉线保席期间不允许开战');
  await muster(guest).getByText(/眩龙/).first().waitFor();
  await waitReady(0);
  await guest.setViewportSize({width:390,height:844});
  await button(guest, '准备').scrollIntoViewIfNeeded();
  assert.equal(await muster(guest).evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
  assert.match(await muster(guest).innerText(), /代挡.*麻痹/);
  await guest.screenshot({path:capture('副本集结-手机准备')});
  await button(guest, '准备').click();
  await waitReady(1);
  await started().scrollIntoViewIfNeeded();
  await host.screenshot({path:capture('副本集结-房主开战')});
  await guest.setViewportSize({width:1360,height:880});
  console.log('PASS 队员重连恢复当前关卡并重新确认，手机布局无横向溢出');

  await started().click();
  await Promise.all([host, guest].map(async p => {
    await p.locator('[data-sheet="Combat"] .cb-raid-warning b').waitFor();
    await p.waitForFunction(() => window.raidBattle?.raid?.encounter?.encId === 'stun');
  }));
  console.log('PASS 全员确认后双端进入选定的眩龙战斗');
};
