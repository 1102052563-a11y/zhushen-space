'use strict';
// 临时玩家与本地 WebSocket 应答。不会连接线上聊天室或发送真实消息。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const { page, start, errors, close } = await openGame(browser, {
    keys: ['drpg-misc'], models: ['text'], settings: { uiTheme: mode === 'mobile' ? 'paradise-light' : 'paradise-watch' },
    progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount }),
    respond: () => '传送大厅的灯亮了。',
  });
  const you = { name: '守夜人', playerId: 'chat:11' };
  const friend = { name: '风铃', playerId: 'chat:13' };
  const sent = [];
  const fixture = {
    '/api/cloud/local': { token: 'test', user: { name: you.name } },
    '/api/chat/me': { uid: 11, name: you.name, chatToken: 'test' },
    '/api/chat/images': { images: [] },
    '/api/playtime/online': { online: 21, total: 1234, byCountry: [{ country: 'CN', n: 21 }] },
  };
  try {
    await page.addInitScript(() => localStorage.setItem('drpg-mp-base', location.origin));
    await page.route('**/api/**', route => {
      const json = fixture[new URL(route.request().url()).pathname];
      return json ? route.fulfill({ json }) : route.fallback();
    });
    await page.routeWebSocket('**/api/chat/ws**', socket => {
      const channel = new URL(socket.url()).searchParams.get('ch');
      socket.onMessage(raw => {
        if (raw === 'ping') return socket.send('pong');
        const msg = JSON.parse(raw);
        sent.push({ channel, ...msg });
        if (msg.type === 'chat') socket.send(JSON.stringify({
          type: 'message', message: { ...you, id: String(sent.length), text: msg.text, at: Date.now() },
        }));
      });
      socket.send(JSON.stringify({ type: 'hello', you, channel, roster: [you, friend],
        backlog: [{ ...friend, id: 'first', text: '欢迎来到大厅。', at: Date.now() }] }));
    });
    await start(you.name);
    if (mode === 'mobile') await page.setViewportSize({ width: 320, height: 640 });
    await page.locator('button[title="聊天室（可拖动）"]').click();
    const panel = page.getByRole('dialog', { name: '聊天室', exact: true });
    const button = name => panel.getByRole('button', { name, exact: typeof name === 'string' });
    const input = panel.getByRole('textbox', { name: '聊天消息' });
    const fit = async () => {
      const overflow = await panel.evaluate(root =>
        [root, ...root.querySelectorAll('header, nav, button, textarea, input, [role=log]')].filter(el => {
          const rect = el.getBoundingClientRect();
          return rect.width && (rect.left < -1 || rect.right > innerWidth + 1 ||
            (!el.matches('input,textarea') && el.scrollWidth > el.clientWidth + 3));
        }).map(el => el.className));
      assert.deepEqual(overflow, []);
    };
    await button(/本地登录/).waitFor();
    await fit();
    await button(/本地登录/).click();
    await panel.getByLabel('聊天昵称').fill(you.name);
    await button('进入聊天室').click();
    await page.getByRole('button', { name: '暂不', exact: true }).click();
    await panel.getByText('欢迎来到大厅。').waitFor();
    await fit();
    if (mode === 'mobile') {
      await button(/在线 2/).click();
      await panel.getByText('在线成员', { exact: false }).waitFor();
      await button('返回').click();
    } else {
      await button('隐藏名单').click();
      await button('在线名单').click();
    }
    await button('添加表情回应').click();
    await panel.locator('.cr-reactions button').first().click();
    await button('分享卡片').click();
    await panel.getByLabel('分享内容').waitFor();
    await button('分享卡片').click();
    await button('图片分享').click();
    await button('公共图池').click();
    await panel.getByText(/还没有图片/).waitFor();
    await button('公共图池').click();
    await fit();
    await input.fill('临时草稿');
    await button('个人设置').click();
    await button('霓虹').click();
    await fit();
    await button('返回聊天').click();
    assert.equal(await input.inputValue(), '临时草稿');
    await input.press('Shift+Enter');
    await input.press('Enter');
    await panel.getByText('临时草稿', { exact: true }).waitFor();
    assert.equal(await input.inputValue(), '');
    assert.deepEqual(sent.map(m => [m.type, m.channel]), [['react', 'lobby'], ['chat', 'images']]);
    await button('退出聊天室').click();
    await button('进入聊天室').waitFor();
    await button('关闭聊天室').click();
    await panel.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log('CHAT ROOM', mode, 'OK');
  } finally { await close(); }
}

run(scenario, ['desktop', 'mobile']).catch(e => { console.error(e); process.exitCode = 1; });
