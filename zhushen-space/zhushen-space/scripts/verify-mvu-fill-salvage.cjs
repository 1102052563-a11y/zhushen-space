'use strict';
const { openSettlement } = require('./verify-mvu-ui.cjs');
// node scripts/verify-mvu-fill-salvage.cjs [mixed|local]
// 每个场景都由创角页创建新角色，模型仅在临时 local.test 上下文中返回下列夹具。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const story = '医师叶青走进大厅。你亮出巡林人徽章，谨慎地检查周围。她耐心听你说完，逐条追问伤处，取出敷料前又确认了一遍。';
const block = operations => '<UpdateVariable><Analysis>Profile fixture.</Analysis><JSONPatch>\n' +
  JSON.stringify(operations, null, 2) + '\n</JSONPatch></UpdateVariable>';
const arrival = block([{ op: 'insert', path: '/新增NPC/-', value: {
  姓名: '叶青', 身份: '医师', 类别: '契约者', 阶位: '一阶·Lv.2|医师',
} }]);
const replace = (path, value) => ({ op: 'replace', path, value });
const valid = [
  replace('/主角档案/职业', '巡林人'),
  replace('/主角档案/性格', '谨慎'),
  replace('/在场NPC/C1/性格', '她看诊时耐心听人说完，再逐条追问伤处。取出敷料之前，还会再向病人确认一遍。'),
];
const invalid = [
  { op: 'insert', path: '/在场NPC/C1/新增经历/-', value: { 描述: '误写的病历' } },
  { op: 'delta', path: '/主角/乐园币', value: 999 },
  replace('/在场NPC/C99/性格', '不在现场的人物，不能在本楼补录档案。'),
];
// 第 2 条复现批量补录错误。首轮已处理装备，后续补全只取合规文字，不应重复发放。
const mixed = block([valid[0], invalid[0], valid[1], invalid[1], invalid[2], valid[2]]);

function progress(stores) {
  const hero = read(stores, 'drpg-player-evo').profile;
  const items = read(stores, 'drpg-items');
  const people = read(stores, 'drpg-npc').npcs ?? {};
  const npc = people.C1, character = read(stores, 'drpg-characters').characters?.C1;
  return {
    turn: read(stores, 'drpg-misc').turnCount,
    job: hero?.profession ?? '', personality: hero?.personality ?? '',
    possessions: { coins: items.currency, bag: items.items },
    ids: Object.keys(people), name: npc?.name, present: npc?.onScene,
    doctor: npc?.personality ?? '', deeds: npc?.deedLog ?? [],
    gear: (npc?.items ?? []).filter(i => ['武器', '防具', '饰品', '法宝'].includes(i.category)),
    skills: character?.skills ?? [], talents: character?.traits ?? [],
  };
}

function checkResult(snapshot, before, local) {
  const { live } = snapshot;
  assert.deepEqual(snapshot.chat, before.chat);
  assert.equal(live.turn, 1);
  assert.deepEqual(live.possessions, before.live.possessions);
  assert.deepEqual(live.deeds, before.live.deeds);
  assert.deepEqual(live.ids, ['C1']);
  assert.equal(live.name, '叶青');
  assert.equal(live.present, true);
  assert.equal(live.job, local ? '' : valid[0].value);
  assert.equal(live.personality, local ? '' : valid[1].value);
  assert.equal(live.doctor, local ? '' : valid[2].value);
  for (const [group, n] of [['gear', 3], ['skills', 3], ['talents', 2]]) {
    const names = live[group].map(entry => entry.name?.trim());
    assert.equal(names.length, n, group);
    assert.ok(names.every(Boolean));
    assert.equal(new Set(names).size, n, group + ' 出现重复条目');
  }
}

async function checkSkipped(container) {
  const panel = container.locator('[data-mvu-skipped]');
  assert.match(await panel.locator('summary').innerText(), /已跳过\s*·\s*3\s*项/);
  const rows = await panel.locator('li').allTextContents();
  assert.equal(rows.length, 3);
  const reasons = [/经历和记忆.*不在补档范围/, /不能扣除.*结算/, /在场 NPC 中没有该编号/];
  for (const [i, op] of invalid.entries()) {
    const path = op.path.replace('/在场NPC/', '/NPC/').replace('/新增经历/', '/经历/');
    const row = rows.find(text => text.includes(path));
    assert.ok(row, '回执缺少被跳过的路径 ' + op.path);
    assert.ok(row.includes('第' + [2, 4, 5][i] + '条'), '应按原回复位置定位错误 ' + row);
    assert.match(row.replace(path, ''), reasons[i],
      '跳过项目应说明原因 ' + op.path);
  }
}

async function scenario(browser, mode) {
  const local = mode === 'local';
  const calls = [], expected = local ? ['opening'] : ['opening', 'fill'];
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-player-evo', 'drpg-items', 'drpg-npc', 'drpg-characters'],
    models: ['text'], progress,
    settings: { mvuContext: { tieredNpcs: false }, mvuSeparate: false, allowAutoEquipNpc: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      const fill = prompt.includes('仅补全当前人物档案');
      calls.push(fill ? 'fill' : 'opening');
      return fill ? mixed : story + '\n' + arrival;
    },
  });
  const { page, button } = game;
  const dialog = page.getByRole('dialog', { name: /补全.*档案/ });
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const before = await game.start('秋林');
    assert.deepEqual(calls, ['opening']);
    assert.deepEqual(before.live.ids, ['C1']);
    assert.equal(before.live.name, '叶青');
    assert.equal(before.live.present, true);
    assert.ok(Number.isFinite(before.live.possessions.coins?.乐园币));
    for (const key of ['job', 'personality', 'doctor']) assert.equal(before.live[key], '');
    checkResult(before, before, true);
    assert.deepEqual(before.live, before.auto);
    if (local) await page.setViewportSize({ width: 390, height: 844 });
    await openSettlement(page);
    assert.equal(await button('仅本地补齐装备和能力').count(), 0);
    if (!local) {
      await button('补全档案').click();
      await dialog.waitFor();
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.deepEqual(await game.current(), before);
      await button('补全档案').click();
      await dialog.waitFor();
      assert.deepEqual(calls, ['opening']);
      await dialog.getByRole('button', { name: '确定', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.locator('[data-mvu-skipped]').waitFor();
      assert.equal(await button('本地修复补全档案').count(), 0);
      assert.equal(await page.locator('pre[aria-label="本次补全档案的 MVU 代码"]').textContent(), mixed);
      const repaired = await page.locator('pre[aria-label="修复后的补全档案代码"]').textContent();
      const body = repaired.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/);
      assert.ok(body, '应保留修复后的完整更新块');
      assert.deepEqual(JSON.parse(body[1]), valid.map(op => ({ ...op, path: op.path.replace('/在场NPC/', '/NPC/') })));
      await checkSkipped(page);
    }
    const after = local ? await game.current() : await game.until(s => s.live.job === '巡林人' && s.live.doctor === valid[2].value);
    checkResult(after, before, local);
    for (const group of ['gear', 'skills', 'talents']) assert.deepEqual(after.live[group], before.live[group]);
    assert.deepEqual(calls, expected);
    await page.evaluate(() => {
      if (location.origin !== 'https://local.test') throw Error('只允许刷新测试进度');
      localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
    });
    await page.reload();
    await game.composer.waitFor();
    const restored = await game.current();
    checkResult(restored, before, local);
    assert.deepEqual(restored.live, after.live);
    await openSettlement(page);
    const control = page.getByRole('button', { name: /MVU 代码/ }).last();
    if (await control.getAttribute('aria-expanded') !== 'true') await control.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').textContent(), arrival);
    assert.deepEqual(calls, expected);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'automatic 3/3/2, unchanged assets, reload', calls);
  } catch (error) {
    console.error(mode, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /补齐|补全|跳过|失败|未应用|修复|第.*条/.test(line)).slice(-12));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['mixed', 'local']).catch(error => { console.error(error); process.exitCode = 1; });
