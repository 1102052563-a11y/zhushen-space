'use strict';
// node scripts/verify-arena-turn.cjs [normal|cancel|close|write]
// 本地竞技场的榜单、查看对手、取消、重试与回退。Chrome 和离线模型沿用其他领域回归的临时上下文。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

function progress(stores) {
  const profile = read(stores, 'drpg-arena');
  const ladder = Object.values(profile.ladders || {}).find(l => l.entries?.length);
  const npcs = Object.values(read(stores, 'drpg-npc').npcs || {});
  const characters = read(stores, 'drpg-characters').characters || {};
  return {
    turn: read(stores, 'drpg-misc').turnCount,
    targets: ladder?.entries.filter(e => e.name.startsWith('试炼')).map(e => e.name) ?? [],
    opponents: npcs.filter(n => n.npcTag === '竞技对手').map(n => n.name).sort(),
    skills: Object.keys(characters).filter(cid => /^C\d+$/.test(cid) && characters[cid].skills?.length),
    pending: profile.pendingChallenge?.opponentCid ?? '',
  };
}

async function scenario(browser, mode) {
  let boards = 0, scouts = 0;
  let started;
  const blocked = new Promise(done => { started = done; });
  const { page, start, composer, until, current, settled, deliver, rollback, errors, close } = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-arena', 'drpg-npc', 'drpg-characters'], models: ['text', 'arena'], progress,
    delayed: mode === 'cancel' ? '待生成名次列表' : mode === 'close' ? '对手信息' : undefined,
    async respond({ model, prompt, gate }) {
      if (model === 'text') return '训练室的计分灯逐一亮起。';
      if (model !== 'arena') return '[]';
      if (prompt.includes('待生成名次列表')) {
        const round = ++boards;
        if (mode === 'cancel' && round === 1) { started(); await gate; }
        return JSON.stringify([{ rank: 1, name: '试炼盾卫' + round }, { rank: 2, name: '试炼斥候' + round }]);
      }
      if (prompt.includes('对手信息')) {
        const order = ++scouts;
        if (mode === 'close' && order === 1) { started(); await gate; }
        return JSON.stringify({ items: [{ name: '测试剑' + order, category: '武器' }] });
      }
      return '{}';
    },
  });
  try {
    const first = await start('竞技演练');
    await page.getByText('乐园设施', { exact: true }).first().click();
    await page.getByText('竞技场', { exact: true }).first().click();
    const panel = page.getByRole('dialog', { name: '竞技场', exact: true });
    const jump = async () => {
      await panel.getByPlaceholder('名次').fill('1');
      await panel.getByRole('button', { name: '跳转' }).click();
    };
    const show = name => panel.getByText(name, { exact: true }).click();
    const detail = page.getByRole('dialog', { name: '竞技对手', exact: true });
    const dismiss = () => detail.getByRole('button', { name: '关闭对手详情', exact: true }).click();
    const waitBlocked = async () => {
      await Promise.race([blocked, page.waitForTimeout(6500).then(() => { throw Error('未收到预期竞技请求'); })]);
    };
    if (mode === 'write') await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'drpg-arena' && value.includes('试炼盾卫1')) {
          Storage.prototype.setItem = set;
          throw new Error('模拟榜单写入失败');
        }
        return set.call(this, key, value);
      };
    });
    await jump();
    if (mode === 'cancel') {
      await waitBlocked();
      await panel.getByRole('button', { name: '取消生成' }).click();
      await jump();
      await panel.getByText('试炼盾卫2', { exact: true }).waitFor();
      await deliver();
    } else if (mode === 'write') {
      await panel.getByRole('alert').waitFor();
      assert.deepEqual((await current()).live.targets, []);
      await jump();
    }
    const n = mode === 'write' || mode === 'cancel' ? 2 : 1;
    await show('试炼盾卫' + n);
    if (mode === 'close') {
      await waitBlocked();
      await dismiss();
      await show('试炼斥候1');
      await detail.getByText('测试剑2', { exact: true }).waitFor();
      await deliver();
      assert.equal(await detail.getByText('测试剑1', { exact: true }).count(), 0);
    }
    for (const label of ['装备（6）', '技能（4）', '天赋（4）']) await detail.getByText(label, { exact: true }).waitFor();
    const preview = await until(s => s.live.opponents.length && s.live.skills.length);
    assert.deepEqual(preview.live.opponents, [mode === 'close' ? '试炼斥候1' : '试炼盾卫' + n]);
    assert.deepEqual(preview.live.targets, ['试炼盾卫' + n, '试炼斥候' + n]);
    await dismiss();
    const clean = await until(s => !s.live.opponents.length && !s.live.skills.length);
    assert.equal(clean.live.pending, '');
    await panel.getByRole('button', { name: '关闭竞技场', exact: true }).click();
    await composer.fill('结束训练。');
    await composer.press('Enter');
    const second = await settled(2);
    assert.deepEqual(second.undo, clean.live);
    assert.deepEqual(second.auto, { ...clean.live, turn: 2 });
    const restored = await rollback(1);
    assert.deepEqual(restored.live, clean.live);
    assert.deepEqual(restored.chat, first.chat);
    assert.deepEqual(errors, []);
    console.log('ARENA', mode, 'OK', boards, scouts, '2 → 1');
  } catch (e) {
    console.error(mode, boards, scouts, (await current()).live, errors);
    console.error((await page.locator('body').innerText()).split('📋').at(-1).slice(-410));
    throw e;
  } finally { await close(); }
}

run(scenario, ['normal', 'cancel', 'close', 'write'])
  .catch(error => { console.error(error); process.exitCode = 1; });
