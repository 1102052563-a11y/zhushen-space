'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// node scripts/verify-mvu-fill-repair.cjs [joint|split]
// 临时 local.test 上下文。只使用下方的模拟正文和档案，不读取系统剪贴板。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const story = '医师叶青走进大厅，抬手扶住圆框眼镜。你向她介绍自己是巡林人。';
const arrival = '<UpdateVariable><Analysis>Arrival.</Analysis><JSONPatch>' +
  JSON.stringify([{ op: 'insert', path: '/新增NPC/-', value: {
    姓名: '叶青', 身份: '医师', 类别: '契约者', 阶位: '一阶·Lv.2|医师',
  } }]) + '</JSONPatch></UpdateVariable>';
const look = '抬手扶住圆框眼镜，迎面走来|蓝布医袍的袖口挽到肘下|大厅入口的石阶旁|身形纤长，步伐轻快|镜片后双眼微眯';
const patch = '<JSONPatch>\n' +
  JSON.stringify([{ op: 'replace', path: '/在场NPC/C1/外观', value: look }], null, 2) + '\n</JSONPatch>';
const job = value => JSON.stringify({ op: 'replace', path: '/主角档案/职业', value }, null, 2);
const single = job('巡林人');

function progress(stores) {
  const npc = read(stores, 'drpg-npc').npcs?.C1;
  const character = read(stores, 'drpg-characters').characters?.C1;
  const items = read(stores, 'drpg-items');
  return {
    turn: read(stores, 'drpg-misc').turnCount,
    job: read(stores, 'drpg-player-evo').profile?.profession,
    hero: { coins: items.currency, bag: items.items },
    name: npc?.name, look: npc?.appearance5, present: npc?.onScene,
    gear: (npc?.items ?? []).filter(i => ['武器', '防具', '饰品', '法宝'].includes(i.category)),
    skills: character?.skills ?? [], talents: character?.traits ?? [],
  };
}

function checkMinimum({ live, chat }, before) {
  assert.deepEqual(chat, before.chat);
  assert.deepEqual(live.hero, before.live.hero);
  assert.equal(live.turn, 1);
  assert.equal(live.job, '');
  assert.equal(live.name, '叶青');
  assert.equal(live.present, true);
  assert.equal(live.look, look);
  for (const [list, size] of [[live.gear, 3], [live.skills, 3], [live.talents, 2]]) {
    assert.equal(list.length, size);
    assert.equal(new Set(list.map(row => row.name)).size, size);
    assert.ok(list.every(row => row.name?.trim()));
  }
}

async function reload({ page, composer }) {
  await page.evaluate(() => {
    if (location.origin !== 'https://local.test') throw Error('仅支持临时测试域名');
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  await page.reload();
  await composer.waitFor();
}

async function scenario(browser, mode) {
  const split = mode === 'split';
  // 两种完整操作数组。一个仅缺 Analysis，另一个连 UpdateVariable 外层也缺失。
  const partial = split ? patch : '<UpdateVariable>\n' + patch + '\n</UpdateVariable>';
  const calls = [], opening = split ? ['story', 'update'] : ['story'];
  let step = 'opening';
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-player-evo', 'drpg-items', 'drpg-npc', 'drpg-characters'],
    models: ['text'], progress,
    settings: { mvuContext: { tieredNpcs: false }, mvuSeparate: split, allowAutoEquipNpc: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      if (step === 'opening') {
        const update = prompt.includes('【MVU 独立更新');
        calls.push(update ? 'update' : 'story');
        return split ? (update ? arrival : story) : story + '\n' + arrival;
      }
      calls.push(step);
      return step === 'partial' ? partial : single;
    },
  });
  const { page, button } = game;
  const original = page.locator('pre[aria-label="本次补全档案的 MVU 代码"]');
  const fixed = page.locator('pre[aria-label="修复后的补全档案代码"]');
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: '取消', exact: true }) });

  async function fill(phase) {
    const prior = calls.length;
    await button('补全档案').click();
    await dialog.waitFor();
    assert.equal(calls.length, prior);
    step = phase;
    await dialog.getByRole('button', { name: '确定', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  }
  async function checkStory() {
    const control = page.getByRole('button', { name: /MVU 代码/ }).last();
    assert.match(await control.innerText(), /已应用/);
    if (await control.getAttribute('aria-expanded') !== 'true') await control.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').textContent(), arrival);
    await control.click();
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const before = await game.start('秋林');
    assert.deepEqual(calls, opening);
    assert.equal(before.live.job, '');
    assert.equal(before.live.look, '');
    assert.equal(before.live.gear.length, 3);
    assert.equal(before.live.skills.length, 3);
    assert.equal(before.live.talents.length, 2);
    await openSettlement(page);
    if (split) await page.setViewportSize({ width: 390, height: 844 });
    await fill('partial');
    assert.equal(await original.textContent(), partial);
    assert.ok((await fixed.textContent()).includes(look));
    const first = await game.until(s => s.live.look === look && s.live.talents.length === 2);
    checkMinimum(first, before);
    assert.deepEqual(calls, [...opening, 'partial']);
    assert.deepEqual(first.live, { ...before.live, look });
    await checkStory();
    // 第二次只给单个完整操作。新版自动恢复数组边界，无需编辑副本或额外确认。
    await fill('single');
    const saved = await game.until(s => s.live.job === '巡林人');
    const expected = [...opening, 'partial', 'single'];
    assert.deepEqual(saved.live, { ...first.live, job: '巡林人' });
    assert.deepEqual(saved.chat, before.chat);
    assert.equal(await button('本地修复补全档案').count(), 0);
    assert.equal(await original.textContent(), single);
    const body = (await fixed.textContent()).match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/);
    assert.ok(body);
    assert.deepEqual(JSON.parse(body[1]), [JSON.parse(single)]);
    assert.deepEqual(calls, expected);
    await checkStory();
    await reload(game);
    const restored = await game.current();
    assert.deepEqual(restored.live, saved.live);
    assert.deepEqual(restored.chat, before.chat);
    await openSettlement(page);
    assert.equal(await button('本地修复补全档案').count(), 0);
    await checkStory();
    assert.deepEqual(calls, expected);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'automatic fill, 3/3/2, missing tags and single operation, original preserved, reload', calls);
  } catch (error) {
    console.error(mode, step, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /档案|补全|修复|失败|未应用/.test(line)).slice(-12));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(error => { console.error(error); process.exitCode = 1; });
