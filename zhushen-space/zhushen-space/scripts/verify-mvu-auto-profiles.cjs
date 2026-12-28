'use strict';
// node scripts/verify-mvu-auto-profiles.cjs [joint|split]
// 公共创角流程在隔离的 local.test 上开局。所有模型请求均由本文件的固定回复处理。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const story = '医师叶青走进大厅，手握银针，向你演示针刺的手法。你亮出巡林人徽记，向她介绍自己。';
const skill = { 名称: '银针速刺', 类型: '主动', 等级: 'Lv.1', 品级: '普通',
  效果: '近身时反手用银针刺向对方手腕，造成物理伤害，迫使对手松开手中的兵器。隔着坚硬的护腕时难以刺入。' };
const talent = { 名称: '灵巧手指', 品级: 'D',
  效果: '双手灵活而稳定，能够准确拿起细小的银针，从容完成需要手指精细配合的动作。' };
const block = operations => '<UpdateVariable><Analysis>Local fixture.</Analysis><JSONPatch>\n' +
  JSON.stringify(operations, null, 2) + '\n</JSONPatch></UpdateVariable>';
const arrival = partial => block([{ op: 'insert', path: '/新增NPC/-', value: {
  姓名: '叶青', 身份: '医师', 类别: '契约者', 阶位: '一阶·Lv.2|医师',
  ...(partial ? { 新增技能: [skill], 新增天赋: [talent] } : {}),
} }]);
const denied = [
  { op: 'insert', path: '/在场NPC/C1/新增经历/-', value: { 描述: '不应被补录的经历' } },
  { op: 'delta', path: '/主角/乐园币', value: 999 },
  { op: 'replace', path: '/主角/生命值', value: 1 },
  { op: 'replace', path: '/主角/HR', value: 88 },
];
const fill = block([denied[0], { op: 'replace', path: '/主角档案/职业', value: '巡林人' }, ...denied.slice(1)]);

function progress(stores) {
  const cast = read(stores, 'drpg-npc').npcs ?? {};
  const npc = cast.C1, character = read(stores, 'drpg-characters').characters?.C1;
  const items = read(stores, 'drpg-items');
  return {
    turn: read(stores, 'drpg-misc').turnCount,
    job: read(stores, 'drpg-player-evo').profile?.profession ?? '',
    hp: read(stores, 'zhushen-save-v1').player?.hp,
    coins: items.currency?.乐园币, bag: items.items ?? [],
    ids: Object.keys(cast), name: npc?.name, onScene: npc?.onScene, deeds: npc?.deedLog ?? [],
    gear: (npc?.items ?? []).filter(i => ['武器', '防具', '饰品', '法宝'].includes(i.category)),
    skills: character?.skills ?? [], talents: character?.traits ?? [],
  };
}

function checkLoadout(state, partial) {
  assert.deepEqual(state.ids, ['C1']);
  assert.equal(state.name, '叶青');
  assert.equal(state.onScene, true);
  assert.ok(Number.isFinite(state.hp) && state.hp > 1);
  assert.ok(Number.isFinite(state.coins));
  for (const [group, n] of [['gear', 3], ['skills', 3], ['talents', 2]]) {
    const names = state[group].map(entry => entry.name?.trim());
    assert.equal(names.length, n, group + ' 数量');
    assert.ok(names.every(Boolean));
    assert.equal(new Set(names).size, n, group + ' 不能有重名条目');
  }
  for (const item of state.gear) {
    for (const field of ['combatStat', 'durability', 'score'])
      assert.match(String(item[field]), /\d/, item.name + ' 缺少 ' + field);
    assert.ok(Number.isFinite(item.numeric?.grade), item.name + ' 缺少数值品级');
  }
  for (const row of state.skills) {
    assert.ok(row.target?.trim(), row.name + ' 缺少技能目标');
    assert.match(String(row.cost), /\d/, row.name + ' 缺少消耗');
    assert.match(String(row.cooldown), /\d/, row.name + ' 缺少冷却');
    assert.ok(Number.isFinite(row.numeric?.grade), row.name + ' 缺少数值品级');
  }
  for (const row of state.talents) {
    assert.ok(row.level && row.category, row.name + ' 缺少天赋等级或类型');
    assert.match(String(row.attrBonus), /\d/, row.name + ' 缺少常驻加成');
    assert.ok(row.numeric?.rarity && row.numeric.profile && row.numeric.intensity, row.name + ' 缺少天赋数值');
  }
  if (partial) {
    const authored = state.skills.find(row => row.name === skill.名称);
    assert.equal(authored?.effect, skill.效果);
    assert.match(String(authored.damage), /\d/, '主动攻击技能需要明确威力');
    assert.equal(state.talents.find(row => row.name === talent.名称)?.effect, talent.效果);
  }
}

async function reload({ page, composer }) {
  await page.evaluate(() => {
    if (location.origin !== 'https://local.test') throw Error('只允许刷新临时测试页面');
    localStorage.setItem('drpg-pending-started', JSON.stringify({ __rf: 1, v: '1', t: Date.now() }));
  });
  await page.reload();
  await composer.waitFor();
}

async function scenario(browser, mode) {
  const split = mode === 'split', opening = arrival(split);
  const calls = [], perTurn = split ? ['story', 'update'] : ['story'];
  let turn = 1;
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-player-evo', 'drpg-npc', 'drpg-characters', 'drpg-items', 'zhushen-save-v1'],
    models: ['text'], progress,
    settings: { mvuContext: { tieredNpcs: false }, mvuSeparate: split, allowAutoEquipNpc: true, mvuBreak: { strategy: 'off', randomHeader: false } },
    respond({ prompt }) {
      if (prompt.includes('仅补全当前人物档案')) {
        calls.push('fill');
        return fill;
      }
      const update = prompt.includes('【MVU 独立更新');
      calls.push(update ? 'update' : 'story');
      const text = turn === 1 ? story : '叶青站在原处，等你看完手里的登记册。';
      const code = turn === 1 ? opening : block([]);
      return split ? (update ? code : text) : text + '\n' + code;
    },
  });
  const { page, button, composer } = game;
  const toggle = page.getByRole('button', { name: /^(展开|收起) MVU 结算$/ }).last();
  const code = page.getByRole('button', { name: /MVU 代码/ }).last();
  const reroll = button('重 Roll MVU');
  const complete = button('补全档案');
  async function checkPanel(raw) {
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await toggle.getAttribute('aria-label'), '展开 MVU 结算');
    assert.equal(await code.isVisible(), false);
    assert.equal(await reroll.isVisible(), false);
    assert.equal(await complete.isVisible(), false);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await toggle.getAttribute('aria-label'), '收起 MVU 结算');
    await reroll.waitFor();
    await complete.waitFor();
    assert.equal(await button('仅本地补齐装备和能力').count(), 0);
    assert.match(await code.innerText(), /已应用/);
    if (await code.getAttribute('aria-expanded') !== 'true') await code.click();
    assert.equal(await page.locator('pre[aria-label="MVU 原始代码"]').last().textContent(), raw);
    await code.click();
  }
  try {
    await page.addInitScript(() => {
      if (location.origin === 'https://local.test' && !localStorage.getItem('lunhui-next-game-variable-mode'))
        localStorage.setItem('lunhui-next-game-variable-mode', JSON.stringify({ version: 0, state: { mode: 'mvu' } }));
    });
    const first = await game.start('秋林');
    assert.deepEqual(calls, perTurn, '首遇自动补齐不能追加模型请求');
    assert.equal(first.live.job, '');
    checkLoadout(first.live, split);
    assert.deepEqual(first.auto, first.live);
    assert.deepEqual(first.rolls.at(-1), first.live);
    if (split) await page.setViewportSize({ width: 390, height: 844 });
    await checkPanel(opening);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await reload(game);
    const restored = await game.current();
    assert.deepEqual(restored.live, first.live);
    assert.deepEqual(restored.auto, first.auto);
    assert.deepEqual(restored.chat, first.chat);
    assert.deepEqual(calls, perTurn);
    await checkPanel(opening);

    await complete.click();
    const dialog = page.getByRole('dialog', { name: /补全.*档案/ });
    await dialog.waitFor();
    assert.deepEqual(calls, perTurn);
    await dialog.getByRole('button', { name: '确定', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const skipped = page.locator('[data-mvu-skipped]').last();
    await skipped.waitFor();
    assert.equal(await button('本地修复补全档案').count(), 0);
    const reasons = await skipped.locator('li').allTextContents();
    for (const operation of denied)
      assert.ok(reasons.some(text => text.includes(operation.path.replace('/在场NPC/', '/NPC/').replace('/新增经历/', '/经历/'))), '缺少跳过原因 ' + operation.path);
    const filled = await game.until(s => s.live.job === '巡林人');
    assert.deepEqual(filled.live, { ...first.live, job: '巡林人' });
    assert.deepEqual(filled.chat, first.chat);
    assert.deepEqual(calls, [...perTurn, 'fill'], '主动补录只能发一次，不重试、不重算收支');
    await toggle.click();

    turn = 2;
    await composer.fill('我留在原地翻看登记册。');
    await composer.press('Enter');
    const second = await game.settled(2);
    assert.deepEqual(second.live, { ...filled.live, turn: 2 }, '后续回合应保留原条目和编号');
    assert.deepEqual(second.auto, second.live);
    assert.deepEqual(second.rolls.at(-1), second.live);
    assert.deepEqual(second.chat.slice(0, 2), first.chat);
    await checkPanel(block([]));
    await reload(game);
    const final = await game.current();
    assert.deepEqual(final.live, second.live);
    assert.deepEqual(final.auto, second.auto);
    assert.deepEqual(final.chat, second.chat);
    assert.deepEqual(calls, [...perTurn, 'fill', ...perTurn]);
    assert.deepEqual(game.errors, []);
    console.log('PASS', mode, 'automatic 3/3/2, numeric fields, disclosure, partial fill, 2 turns and reloads', calls);
  } catch (error) {
    console.error(mode, turn, calls, (await page.locator('body').innerText()).split('\n')
      .filter(line => /结算|档案|失败|未应用|跳过|补全/.test(line)).slice(-10));
    throw error;
  } finally { await game.close(); }
}
run(scenario, ['joint', 'split']).catch(error => { console.error(error); process.exitCode = 1; });
