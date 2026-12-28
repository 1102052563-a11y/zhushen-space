'use strict';
// node scripts/verify-mvu-npc-items.cjs [split|legacy]
// 仅使用 verify-domain-common 创建的独立 local.test 上下文和本文件的模拟回复。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const { openSettlement } = require('./verify-mvu-ui.cjs');

const rumor = { 名称: '石桥封路', 流传版本: '北门外的石桥今晚封路。' };
const story = '护卫曹坤走进大厅，身穿青铜护甲，随身带着两包止血散。他告诉你，城里正流传着一条消息：' + rumor.流传版本;
const items = [
  { 名称: '止血散', 类型: '灵药', 品级: '绿色', 数量: 2, 效果: '药包用蜡纸封好，供护卫在外巡逻时随身携带。' },
  { 名称: '青铜护甲', 类型: '护甲', 品级: '白色', 数量: 1, 效果: '胸前的铜片能挡住正面劈砍，侧面缝隙较大。' },
];
const withRumor = '<UpdateVariable><Analysis>Arrival and rumor.</Analysis><JSONPatch>\n' + JSON.stringify([
  { op: 'insert', path: '/NPC/曹坤', value: { 身份: '护卫', 新增物品: items } },
  { op: 'insert', path: '/新增传闻/-', value: rumor },
], null, 2) + '\n</JSONPatch></UpdateVariable>';
// 传闻表已退出精简版。独立测试旧字段被跳过时，合法人物与物品是否仍能保留。
const original = '<UpdateVariable><Analysis>Arrival.</Analysis><JSONPatch>\n' + JSON.stringify([
  { op: 'insert', path: '/NPC/曹坤', value: { 身份: '护卫', 新增物品: items } },
], null, 2) + '\n</JSONPatch></UpdateVariable>';
const truncated = original.slice(0, original.indexOf('止血散') + 3);

function progress(stores) {
  const misc = read(stores, 'drpg-misc'), wallet = read(stores, 'drpg-items');
  const cast = read(stores, 'drpg-npc').npcs ?? {};
  const ids = Object.keys(cast), npc = cast[ids[0]];
  return {
    turn: misc.turnCount, ids, name: npc?.name, present: npc?.onScene, items: npc?.items ?? [],
    rumors: (misc.rumors ?? []).map(r => ({ name: r.name, versions: r.nodes.map(node => node.told) })),
    player: { coins: wallet.currency, bag: wallet.items ?? [] },
  };
}

function checkApplied(state) {
  assert.equal(state.turn, 1);
  assert.equal(state.ids.length, 1);
  assert.equal(state.name, '曹坤');
  assert.equal(state.present, true);
  for (const [index, expected] of items.entries()) {
    const matches = state.items.filter(row => row.name === expected.名称);
    assert.equal(matches.length, 1, expected.名称 + ' 只能入库一次');
    const item = matches[0];
    assert.equal(item.category, index === 0 ? '消耗品' : '防具');
    assert.equal(item.gradeDesc, expected.品级);
    assert.equal(item.effect, expected.效果);
    assert.equal(item.quantity, expected.数量);
    if (index === 0) {
      assert.equal(item.subType, '灵药');
      assert.equal(item.equipped, false);
    }
    assert.ok(!state.player.bag.some(row => row.name === expected.名称));
  }
  assert.equal(state.items.filter(i => ['武器', '防具', '饰品', '法宝'].includes(i.category)).length, 3);
  assert.deepEqual(state.rumors, [], '已移除的传闻表不应静默写入');
}

async function reload(game) {
  await game.page.evaluate(() => {
    if (location.origin !== 'https://local.test') throw Error('必须为本次测试域名');
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  await game.page.reload();
  await game.composer.waitFor();
}

// 只替换由本脚本截断回复刚生成的失败楼，模拟旧版本拒绝物品类型时保留的原始返回。
async function simulateLegacy(page) {
  await page.evaluate(async ({ story, truncated, original }) => {
    if (location.origin !== 'https://local.test' || !(await indexedDB.databases()).some(db => db.name === 'drpg-chat'))
      throw Error('未找到本次测试对话');
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('drpg-chat');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('messages', 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error || Error('最新楼不匹配本次测试数据')); };
        const find = tx.objectStore('messages').openCursor(null, 'prev');
        find.onsuccess = () => {
          const cursor = find.result, row = cursor?.value;
          if (row?.role !== 'assistant' || !row.content.includes(story) || row.mvu?.code !== truncated ||
              !row.mvu.separate || !row.mvu.pending || row.mvu.receipt) return tx.abort();
          cursor.update({ ...row, mvu: { ...row.mvu, code: original, pending: 'MVU 人物更新失败：新增物品类型无效' } });
        };
      };
    });
  }, { story, truncated, original });
}

async function scenario(browser, mode) {
  const legacy = mode === 'legacy', removed = mode === 'removed', calls = [];
  const reply = removed ? withRumor : original;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-npc', 'drpg-items'], models: ['text'], progress,
    settings: { mvuContext: { tieredNpcs: false }, mvuSeparate: true, allowAutoEquipNpc: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      const update = prompt.includes('【MVU 独立更新');
      calls.push(update ? 'update' : 'story');
      return update ? (legacy ? truncated : reply) : story;
    },
  });
  const { page, button } = game;
  const repair = button('修复并重新应用 MVU');
  async function checkCode(applied) {
    await openSettlement(page);
    const code = page.getByRole('button', { name: /MVU 代码/ }).last();
    assert.match(await code.innerText(), removed ? /部分应用/ : applied ? /已应用/ : /未应用/);
    if (removed) {
      const reasons = await page.getByLabel('MVU 校验结果').innerText();
      assert.match(reasons, /传闻/);
      assert.match(reasons, /移除/);
    }
    if (await code.getAttribute('aria-expanded') !== 'true') await code.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').last().textContent(), reply);
    await code.click();
    if (applied) {
      const receipt = await page.locator('[data-mvu-receipt]').last().textContent();
      assert.match(receipt, /曹坤 · 技能 3 · 天赋 2 · 装备 3/);
      assert.match(receipt, /其他物品 1/);
      if (legacy) assert.match(receipt, /本地已修复/);
      assert.equal(await repair.count(), 0);
    }
    assert.deepEqual(calls, ['story', 'update']);
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const first = await game.start('秋林');
    assert.deepEqual(calls, ['story', 'update']);
    assert.ok(first.chat.at(-1)[1].includes(story));
    assert.doesNotMatch(first.chat.at(-1)[1], /JSONPatch|UpdateVariable/);
    let settled = first;
    if (legacy) {
      assert.deepEqual(first.live.ids, []);
      assert.deepEqual(first.live.rumors, []);
      await simulateLegacy(page);
      await reload(game);
      await checkCode(false);
      const preview = page.getByRole('dialog').filter({ hasText: '确认应用' });
      for (const decision of ['取消', '确认应用']) {
        await repair.click();
        const text = await preview.textContent();
        for (const label of ['曹坤', '止血散', '消耗品', '防具']) assert.ok(text.includes(label), label);
        assert.deepEqual((await game.current()).live, first.live);
        assert.deepEqual(calls, ['story', 'update']);
        await preview.getByRole('button', { name: decision, exact: true }).click();
        await preview.waitFor({ state: 'hidden' });
        if (decision === '取消') assert.deepEqual((await game.current()).live, first.live);
      }
      await repair.waitFor({ state: 'detached' });
      settled = await game.until(s => s.live.ids.length === 1 && s.live.rumors.length === 0);
      assert.deepEqual(settled.live.player, first.live.player);
      assert.deepEqual(settled.chat, first.chat);
    } else {
      assert.deepEqual(first.auto, first.live);
      assert.deepEqual(first.rolls.at(-1), first.live);
    }
    checkApplied(settled.live);
    await checkCode(true);
    await reload(game);
    await checkCode(true);
    const restored = await game.current();
    assert.deepEqual(restored.live, settled.live);
    assert.deepEqual(restored.chat, first.chat);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'NPC medicine and armor, retired rumor field, original response and reload', calls);
  } catch (error) {
    console.error(mode, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /未更新|未应用|未完成|修复|失败|传闻|类型/.test(line)).slice(-8));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['split', 'legacy', 'removed']).catch(error => { console.error(error); process.exitCode = 1; });
