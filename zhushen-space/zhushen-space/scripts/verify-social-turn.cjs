'use strict';
// node scripts/verify-social-turn.cjs。开局生成契约者，经 NPC 档案打开私信，独立模拟报价和迟到回复。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const merchant = '雾港哨兵';
const token = '拂晓徽记';
const chest = '雾港补给';
const replacement = '带潮汐印记的新补给';
const oldMessage = '昨天的口令还在吗';
const oldResponse = '旧口令是潮汐';
const newMessage = '今天的口令是什么';
const newResponse = '今日口令是蓝灯';
const bargain = '当前这桩交易';

function progress(stores) {
  const bag = read(stores, 'drpg-items');
  const messages = read(stores, 'drpg-dm').threads?.['c:C1']?.messages || [];
  return {
    turn: read(stores, 'drpg-misc').turnCount,
    npc: read(stores, 'drpg-npc').npcs?.C1?.npcTag,
    coin: bag.currency?.['乐园币'],
    tokens: (bag.items || []).filter(it => it.name === token).reduce((n, it) => n + it.quantity, 0),
    boxes: (bag.items || []).filter(it => it.name === chest).map(it => [it.id, it.addedAt, it.quantity, it.effect]),
    messages: messages.map(m => [m.from, m.text]),
    deals: messages.filter(m => m.deal).map(({ deal }) => [deal.kind, deal.status, deal.giveCurrency?.amount ?? deal.getCurrency?.amount]),
  };
}

async function scenario(browser, mode) {
  const calls = [], requests = [];
  const late = mode === 'accept' || mode === 'cancel';
  const transfer = mode === 'transfer';
  const sell = mode === 'stale';
  const { page, current, start, composer, until, settled, rollback, errors, deliver, close } = await openGame(browser, {
    keys: ['drpg-dm', 'drpg-misc', 'drpg-items', 'drpg-npc'],
    models: sell ? ['text', 'npc', 'channel', 'enhance'] : ['text', 'npc', 'channel'], progress,
    delayed: mode === 'reopen' ? oldMessage : late ? bargain : undefined,
    onDialog(dialog) {
      if (mode === 'reopen' && dialog.type() === 'confirm' && dialog.message().includes('删除私信「' + merchant)) return true;
    },
    async respond({ model, prompt, gate }) {
      if (model === 'text') {
        requests.push(prompt);
        if (requests.length > 1) return '哨兵转身离去。';
        return '雾港哨兵推开了仓库的门。\n<state>\ncurrency.乐园币 += 500\n</state>' +
          (sell ? '\n<upstore>\ncreateItem({"name":"雾港补给","category":"消耗品","subType":"宝箱","quantity":1,"gradeDesc":"白色"})\ncreateItem({"name":"雾港宝箱","category":"消耗品","quantity":1,"gradeDesc":"白色"})\n</upstore>' : '');
      }
      if (model === 'npc') {
        // 重开场景保留一次失败的提示，验证它不挡住会话控制。
        if (prompt.includes('NPC 初始物资')) return mode === 'reopen'
          ? '{"kits":[]}' : '{"kits":[{"npcId":"C1","storage":[{"name":"水壶"}]}]}';
        if (requests.length === 1) return '<upstore>\nadd("C1",{"1":"雾港哨兵|男","2":"一阶","npcTag":"契约者"})\n</upstore>';
      }
      if (model === 'enhance' && sell) {
        calls.push('open');
        const count = Number(prompt.match(/输出长度为 (\d+) 的 JSON 数组/)?.[1]);
        return JSON.stringify(Array.from({ length: count }, (_, i) => ({
          slot: i + 1, name: i ? '附赠品' + i : calls.filter(k => k === 'open').length === 1 ? '雾港干粮' : chest,
          effect: replacement, // 随机产出可能锁定为材料等类别，沿用槽位类型。
        })));
      }
      if (model === 'channel') {
        if (sell && prompt.includes('主角想把自己的【' + chest)) {
          calls.push('sell');
          return JSON.stringify({ accept: true, reply: '这箱我要了。', price: 25, currency: '乐园币' });
        }
        if (prompt.includes(bargain)) {
          calls.push('haggle');
          await gate;
          return JSON.stringify({ accept: true, reply: '算你便宜一些。', price: 3 });
        }
        if (prompt.includes('【向你购买】')) {
          calls.push('buy');
          return JSON.stringify({ available: 'have', reply: '这枚徽记五枚乐园币。', price: 5, currency: '乐园币',
            item: { name: token, category: '饰品', gradeDesc: '蓝色', effect: '侦察范围 +1' } });
        }
        if (prompt.includes('【转账】')) {
          calls.push('transfer');
          return JSON.stringify({ accept: true, reply: '好，已收到。', price: 900, currency: '灵魂钱币' });
        }
        if (prompt.includes(oldMessage)) { calls.push('old'); await gate; return oldResponse; }
        if (prompt.includes(newMessage)) { calls.push('new'); return newResponse; }
      }
      return '[]';
    },
  });
  const panel = page.locator('[data-sheet="Dm"]');
  const button = name => panel.getByRole('button', { name, exact: true });
  const send = async text => {
    const input = panel.getByPlaceholder('私信 ' + merchant);
    await input.fill(text);
    await input.press('Enter');
  };
  const open = async () => {
    await page.getByText('NPC', { exact: true }).first().click();
    await page.getByTitle('私信 ' + merchant).click();
    await panel.waitFor();
  };
  try {
    const first = await start('哨所测试');
    assert.equal(first.live.npc, '契约者');
    assert.ok(first.live.coin >= 500);
    await open();
    if (mode === 'reopen') {
      await send(oldMessage);
      await until(() => calls.includes('old'));
      await button('删除会话').click();
      await panel.getByRole('heading', { name: '发起私信' }).waitFor();
      await panel.locator('[data-sheet-close]').click();
      await open();
      await send(newMessage);
      await until(s => s.live.messages.some(m => m[1] === newResponse));
      await deliver();
      assert.deepEqual(calls, ['old', 'new']);
      assert.deepEqual((await current()).live.messages, [['player', newMessage], ['npc', newResponse]], '旧会话回包不能串入重建的同名会话');
      assert.deepEqual(errors, []);
      console.log('SOCIAL', mode, 'OK');
      return;
    }
    if (sell) {
      assert.equal(first.live.boxes.length, 1);
      await button('给予/出售').click();
      const option = panel.getByRole('option', { name: /雾港补给/ });
      await panel.getByRole('combobox').selectOption(await option.getAttribute('value'));
      await panel.getByPlaceholder(/^期望售价/).fill('25');
    } else if (transfer) {
      await button('转账').click();
      await panel.getByPlaceholder('转账金额').fill('17');
    } else {
      await button('购买').click();
      await panel.getByPlaceholder('想要的物品名').fill(token);
    }
    await button('发起').click();
    const accept = button('✓ 成交');
    await accept.waitFor();
    const [kind, amount] = sell ? ['sell', 25] : transfer ? ['transfer', 17] : ['buy', 5];
    const pending = (await current()).live;
    assert.equal(pending.coin, first.live.coin);
    assert.equal(pending.tokens, 0);
    assert.deepEqual(pending.deals, [[kind, 'pending', amount]]);
    if (transfer) assert.equal(await button('讨价还价').count(), 0, '转账不能由 NPC 改价');
    let boxes = pending.boxes;
    if (sell) {
      // 挂单后开掉原物，再从另一个箱子中得到与原物同名的新物品。禁止宝箱开出自身。
      await panel.locator('[data-sheet-close]').click();
      await page.getByText('开箱', { exact: true }).first().click();
      const dialog = page.getByRole('heading', { name: /开启宝箱/ }).locator('..').locator('..');
      const action = name => dialog.getByRole('button', { name });
      await action(/雾港补给/).click();
      await action(/开启（共 1 只/).click();
      await action(/全部收入/).click();
      await until(s => !s.live.boxes.length);
      await action(/雾港宝箱/).click();
      await action(/开启（共 1 只/).click();
      await action(/全部收入/).click();
      await until(s => s.live.boxes[0]?.[3] === replacement);
      await action('✕').click();
      boxes = (await until(s => s.live.boxes[0]?.[3] === replacement)).live.boxes;
      assert.equal(boxes.length, 1);
      assert.equal(boxes[0][2], 1);
      assert.notDeepEqual(boxes[0].slice(0, 2), pending.boxes[0].slice(0, 2));
      await open();
      await accept.click();
      await panel.getByText(/成交失败/).first().waitFor();
      assert.deepEqual((await current()).live.deals, pending.deals);
    }
    if (late) {
      await button('讨价还价').click();
      await panel.getByPlaceholder(/^如：太贵了/).fill('三枚行吗');
      await button('发出').click();
      await until(() => calls.includes('haggle'));
    }
    if (mode === 'retry') {
      // 模拟首笔收据保存失败，仅对这次成交生效，允许补偿与原卡重试。
      await page.evaluate(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === 'drpg-dm' && value.includes('"status":"done"')) {
            Storage.prototype.setItem = set;
            throw new DOMException('模拟交易写入失败', 'QuotaExceededError');
          }
          return set.call(this, key, value);
        };
      });
      await accept.click();
      await panel.getByText(/成交失败/).first().waitFor();
      const failed = (await current()).live;
      assert.deepEqual(failed.deals, pending.deals);
      assert.equal(failed.coin, pending.coin);
      assert.equal(failed.tokens, 0);
    }
    const cancelled = mode === 'cancel' || sell;
    if (cancelled) await button('取消').click();
    else await accept.evaluate(el => { el.click(); el.click(); });
    await panel.getByText(cancelled ? '已取消' : '✓ 已成交', { exact: true }).waitFor();
    if (late) await deliver();
    assert.deepEqual(calls, late ? ['buy', 'haggle'] : sell ? ['sell', 'open', 'open'] : [kind]);
    const { live } = await until(s => cancelled || s.live.coin !== first.live.coin);
    assert.deepEqual(live.deals, [[kind, cancelled ? 'cancelled' : 'done', amount]], '迟到议价不能覆盖原卡或补发新卡');
    assert.equal(live.coin, first.live.coin - (cancelled ? 0 : amount));
    assert.deepEqual(live.boxes, boxes, '已失效的旧报价不得消耗同名新物品');
    assert.equal(live.tokens, transfer || cancelled ? 0 : 1);
    assert.equal(live.messages.filter(m => m[0] === 'system' && m[1].includes('已与')).length, cancelled ? 0 : 1);
    await panel.locator('[data-sheet-close]').click();
    await composer.fill('继续巡逻。');
    await composer.press('Enter');
    const second = await settled(2);
    assert.deepEqual(second.undo, live);
    assert.deepEqual(second.auto, second.live);
    assert.deepEqual(second.live, { ...live, turn: 2 });
    const back = await rollback(1);
    assert.deepEqual(back.live, live);
    assert.deepEqual(back.chat, first.chat);
    assert.deepEqual(errors, []);
    console.log('SOCIAL', mode, 'OK');
  } catch (error) {
    console.error(mode, (await current()).live, calls, errors);
    console.error((await page.locator('body').innerText()).slice(-400));
    throw error;
  } finally { await close(); }
}

run(scenario, ['normal', 'accept', 'cancel', 'reopen', 'retry', 'transfer', 'stale'])
  .catch(error => { console.error(error); process.exitCode = 1; });
